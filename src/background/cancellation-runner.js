/**
 * Throttled sequential cancellation engine.
 *
 * Designed as a pure, dependency-injected state machine so the step sequence,
 * throttling delays, and immediate abort handling are easy to read, reason
 * about, and unit test outside Chrome.
 *
 * Per-item execution plan:
 *   1. Open one background tab for the subscription's cancel URL.
 *   2. Wait until the tab finishes loading (bounded by `tabLoadTimeoutMs`).
 *   3. Wait a randomized pre-cancel delay (default 1-2s).
 *   4. Run the cancel-page confirmation script inside that background tab.
 *   5. Close the background tab (if enabled in Settings).
 *   6. Wait a randomized post-cancel delay (default 1-2s) before the next item.
 *
 * Cancellation guarantee:
 *   Calling `cancel()` aborts the shared AbortSignal, immediately interrupting
 *   any in-flight wait timer, closing any pending tab that has not yet been
 *   submitted, and skipping all remaining items in the queue.
 */
(function initCancellationRunner(globalScope) {
  'use strict';

  const UAS = (globalScope.UAS = globalScope.UAS || {});
  const { PHASES } = UAS.CONSTANTS;
  const { buildCancelSubscriptionUrl } = UAS.UrlParser;
  const { sanitizeSettings, pickDelayMs } = UAS.Settings;

  /**
   * Error sentinel thrown internally when an abortable wait or tab step is
   * interrupted by the user clicking Cancel.
   */
  class AbortError extends Error {
    constructor(message = 'Bulk unsubscribe cancelled by user.') {
      super(message);
      this.name = 'AbortError';
    }
  }

  /**
   * Sleeps for `delayMs` milliseconds unless `signal` aborts first, in which
   * case the timer is cleared immediately and an `AbortError` is thrown.
   *
   * @param {number} delayMs
   * @param {AbortSignal} [signal]
   * @returns {Promise<void>}
   */
  function cancellableSleep(delayMs, signal) {
    if (signal && signal.aborted) {
      return Promise.reject(new AbortError());
    }

    const duration = Math.max(0, Math.round(Number(delayMs) || 0));
    if (duration === 0) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timerId);
        reject(new AbortError());
      };

      const timerId = setTimeout(() => {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        resolve();
      }, duration);

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  /**
   * Orchestrates sequential, throttled background cancellations for a list of
   * Amazon Subscribe & Save subscription IDs.
   */
  class CancellationRunner {
    /**
     * @param {{
     *   tabController: {
     *     openTab: (url: string, signal: AbortSignal) => Promise<number>,
     *     waitForTabLoad: (tabId: number, timeoutMs: number, signal: AbortSignal) => Promise<void>,
     *     cancelOnTab: (tabId: number, customSelector: string, signal: AbortSignal) => Promise<{ status: string, label?: string, reason?: string }>,
     *     closeTab: (tabId: number) => Promise<void>,
     *   },
     *   onProgress?: (snapshot: object) => void,
     *   sleep?: (delayMs: number, signal?: AbortSignal) => Promise<void>,
     *   pickDelay?: (minMs: number, maxMs: number) => number,
     *   buildCancelUrl?: (subscriptionId: string, origin?: string) => string,
     * }} dependencies
     */
    constructor(dependencies) {
      this.tabController = dependencies.tabController;
      this.onProgress = dependencies.onProgress || (() => {});
      this.sleep = dependencies.sleep || cancellableSleep;
      this.pickDelay = dependencies.pickDelay || pickDelayMs;
      this.buildCancelUrl = dependencies.buildCancelUrl || buildCancelSubscriptionUrl;

      this._abortController = null;
      this._running = false;
      this._activeTabId = null;
    }

    /** Returns true while a batch is actively executing. */
    isRunning() {
      return this._running;
    }

    /**
     * Immediately interrupts the active batch, cancelling any pending wait
     * timers and closing any unsubmitted background tab.
     */
    cancel() {
      if (this._abortController && !this._abortController.signal.aborted) {
        this._abortController.abort();
      }
    }

    /**
     * Runs the throttled cancellation sequence for `subscriptionIds`.
     *
     * @param {{
     *   subscriptionIds: string[],
     *   origin?: string,
     *   settings?: object,
     * }} params
     * @returns {Promise<{
     *   status: 'completed' | 'cancelled',
     *   total: number,
     *   processed: number,
     *   succeeded: number,
     *   failed: number,
     *   results: Array<{ subscriptionId: string, status: string, reason?: string }>,
     * }>}
     */
    async run({ subscriptionIds, origin, settings: rawSettings }) {
      if (this._running) {
        throw new Error('A bulk unsubscribe batch is already running.');
      }

      const queue = Array.from(
        new Set(
          (Array.isArray(subscriptionIds) ? subscriptionIds : [])
            .map((id) => (typeof id === 'string' ? id.trim() : ''))
            .filter(Boolean)
        )
      );

      if (queue.length === 0) {
        throw new Error('No subscription IDs were provided to unsubscribe.');
      }

      const settings = sanitizeSettings(rawSettings);
      this._abortController = new AbortController();
      const { signal } = this._abortController;
      this._running = true;
      this._activeTabId = null;

      const results = [];
      let processed = 0;
      let succeeded = 0;
      let failed = 0;

      const emit = (phase, currentIndex, currentSubscriptionId, message) => {
        this.onProgress({
          phase,
          total: queue.length,
          processed,
          succeeded,
          failed,
          currentIndex,
          currentSubscriptionId,
          percent: Math.round((processed / queue.length) * 100),
          message,
        });
      };

      try {
        for (let index = 0; index < queue.length; index += 1) {
          if (signal.aborted) {
            throw new AbortError();
          }

          const subscriptionId = queue[index];
          const itemLabel = `${index + 1} of ${queue.length}`;
          const cancelUrl = this.buildCancelUrl(subscriptionId, origin);

          // Step 1: Open one background tab for the current subscription.
          emit(
            PHASES.OPENING_TAB,
            index,
            subscriptionId,
            `Opening cancellation page (${itemLabel})...`
          );

          const tabId = await this.tabController.openTab(cancelUrl, signal);
          this._activeTabId = tabId;

          try {
            // Step 2: Wait for the cancel page to finish loading.
            await this.tabController.waitForTabLoad(
              tabId,
              settings.tabLoadTimeoutMs,
              signal
            );

            // Step 3: Wait the configured pre-cancel delay (default 1-2s).
            const preDelayMs = this.pickDelay(
              settings.preCancelDelayMinMs,
              settings.preCancelDelayMaxMs
            );
            emit(
              PHASES.WAITING_BEFORE_CANCEL,
              index,
              subscriptionId,
              `Waiting ${(preDelayMs / 1000).toFixed(1)}s before cancelling item ${itemLabel}...`
            );
            await this.sleep(preDelayMs, signal);

            // Step 4: Trigger cancellation on the background cancel page.
            emit(
              PHASES.CANCELLING_ITEM,
              index,
              subscriptionId,
              `Cancelling subscription ${itemLabel}...`
            );

            const outcome = await this.tabController.cancelOnTab(
              tabId,
              settings.customCancelSelector,
              signal
            );

            const itemSucceeded =
              outcome &&
              (outcome.status === 'clicked' ||
                outcome.status === 'already_cancelled');

            processed += 1;
            if (itemSucceeded) {
              succeeded += 1;
            } else {
              failed += 1;
            }

            results.push({
              subscriptionId,
              status: outcome ? outcome.status : 'error',
              reason: outcome ? outcome.reason : 'Unknown cancellation result.',
            });
          } finally {
            // Step 5: Always clean up the background tab when configured or on abort.
            const shouldCloseTab = settings.closeBackgroundTabs || signal.aborted;
            if (this._activeTabId !== null && shouldCloseTab) {
              const tabToClose = this._activeTabId;
              this._activeTabId = null;
              await this._safeCloseTab(tabToClose);
            } else {
              this._activeTabId = null;
            }
          }

          if (signal.aborted) {
            throw new AbortError();
          }

          // Step 6: Wait the configured post-cancel delay (default 1-2s) before next item.
          const hasMoreItems = index < queue.length - 1;
          if (hasMoreItems) {
            const postDelayMs = this.pickDelay(
              settings.postCancelDelayMinMs,
              settings.postCancelDelayMaxMs
            );
            emit(
              PHASES.WAITING_NEXT_ITEM,
              index,
              subscriptionId,
              `Waiting ${(postDelayMs / 1000).toFixed(1)}s before next subscription (${processed}/${queue.length} done)...`
            );
            await this.sleep(postDelayMs, signal);
          }
        }

        const summary = {
          status: 'completed',
          total: queue.length,
          processed,
          succeeded,
          failed,
          results,
        };

        emit(
          PHASES.COMPLETED,
          queue.length - 1,
          null,
          failed > 0
            ? `Finished: ${succeeded} cancelled, ${failed} could not be confirmed.`
            : `Completed! Cancelled ${succeeded} of ${queue.length} subscription${queue.length === 1 ? '' : 's'}.`
        );

        return summary;
      } catch (error) {
        // Ensure any dangling background tab is closed immediately on abort or error.
        if (this._activeTabId !== null) {
          const tabToClose = this._activeTabId;
          this._activeTabId = null;
          await this._safeCloseTab(tabToClose);
        }

        if (error instanceof AbortError || signal.aborted) {
          emit(
            PHASES.CANCELLED,
            processed,
            null,
            `Cancelled after ${processed} of ${queue.length} item${queue.length === 1 ? '' : 's'}.`
          );

          return {
            status: 'cancelled',
            total: queue.length,
            processed,
            succeeded,
            failed,
            results,
          };
        }

        throw error;
      } finally {
        this._running = false;
        this._abortController = null;
        this._activeTabId = null;
      }
    }

    /** Safely closes a tab without throwing if it was already closed. */
    async _safeCloseTab(tabId) {
      try {
        await this.tabController.closeTab(tabId);
      } catch (_ignore) {
        // Tab may already have been closed by the user or navigation.
      }
    }
  }

  UAS.CancellationRunner = Object.freeze({
    AbortError,
    cancellableSleep,
    CancellationRunner,
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UAS.CancellationRunner;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
