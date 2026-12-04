/**
 * Manifest V3 background service worker for Unsubscribe & Save.
 *
 * Responsibilities:
 *   1. Accept long-lived port connections (`uas-bulk-unsubscribe`) from the
 *      Amazon Subscribe & Save manager page so progress updates stream in
 *      real time and the MV3 service worker remains alive for the full batch.
 *   2. Bridge `CancellationRunner` to Chrome's `tabs` and `scripting` APIs.
 *   3. Immediately cancel any running batch if the user clicks Cancel or
 *      closes/navigates away from the manager tab.
 */

// Load shared modules when running inside a Chromium MV3 service worker.
// Firefox MV3 loads these files via `background.scripts` in manifest.json.
if (typeof importScripts === 'function') {
  importScripts(
    '/src/shared/constants.js',
    '/src/shared/url-parser.js',
    '/src/shared/settings.js',
    '/src/background/cancel-page-script.js',
    '/src/background/cancellation-runner.js'
  );
}

(function initServiceWorker() {
  'use strict';

  const { PORT_NAME, MESSAGE_TYPES } = self.UAS.CONSTANTS;
  const { loadSettings } = self.UAS.Settings;
  const { executeCancellationOnPage } = self.UAS.CancelPageScript;
  const { CancellationRunner, AbortError, cancellableSleep } =
    self.UAS.CancellationRunner;

  /** Time to allow Amazon's cancel form submission request to finish before closing the tab. */
  const POST_CLICK_SETTLE_MAX_MS = 4000;
  const POST_CLICK_MIN_WAIT_MS = 1000;

  /**
   * Builds a Chrome-backed tab controller for a specific manager tab context.
   *
   * @param {chrome.tabs.Tab | undefined} sourceTab
   */
  function createChromeTabController(sourceTab) {
    /**
     * Waits until `tabId` reports `status === 'complete'`, or rejects on abort.
     * Times out gracefully so a sluggish third-party tracker on Amazon never
     * stalls the entire queue indefinitely.
     */
    function waitForTabLoad(tabId, timeoutMs, signal) {
      if (signal && signal.aborted) {
        return Promise.reject(new AbortError());
      }

      return new Promise((resolve, reject) => {
        let settled = false;

        const cleanup = () => {
          chrome.tabs.onUpdated.removeListener(onUpdated);
          chrome.tabs.onRemoved.removeListener(onRemoved);
          clearTimeout(timeoutId);
          if (signal) {
            signal.removeEventListener('abort', onAbort);
          }
        };

        const finishResolve = () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve();
        };

        const finishReject = (error) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(error);
        };

        const onUpdated = (updatedTabId, changeInfo) => {
          if (updatedTabId === tabId && changeInfo.status === 'complete') {
            finishResolve();
          }
        };

        const onRemoved = (removedTabId) => {
          if (removedTabId === tabId) {
            finishReject(new Error('Background cancellation tab was closed early.'));
          }
        };

        const onAbort = () => {
          finishReject(new AbortError());
        };

        const timeoutId = setTimeout(() => {
          // Proceed even if secondary page assets are still loading so the
          // cancel button can still be inspected.
          finishResolve();
        }, timeoutMs);

        chrome.tabs.onUpdated.addListener(onUpdated);
        chrome.tabs.onRemoved.addListener(onRemoved);
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }

        // Guard against the race condition where the tab finished loading
        // before our onUpdated listener was registered.
        chrome.tabs
          .get(tabId)
          .then((tab) => {
            if (tab && tab.status === 'complete') {
              finishResolve();
            }
          })
          .catch(() => {
            finishReject(new Error('Background cancellation tab no longer exists.'));
          });
      });
    }

    /**
     * After clicking the confirmation button, waits briefly for Amazon's
     * cancellation request or redirect to complete before closing the tab.
     */
    async function waitForPostClickSubmission(tabId, signal) {
      let sawNavigationStart = false;

      await new Promise((resolve) => {
        let settled = false;

        const done = () => {
          if (settled) return;
          settled = true;
          chrome.tabs.onUpdated.removeListener(onUpdated);
          chrome.tabs.onRemoved.removeListener(onRemoved);
          clearTimeout(maxTimer);
          clearTimeout(minTimer);
          if (signal) {
            signal.removeEventListener('abort', done);
          }
          resolve();
        };

        const onUpdated = (updatedTabId, changeInfo) => {
          if (updatedTabId !== tabId) return;
          if (changeInfo.status === 'loading') {
            sawNavigationStart = true;
          } else if (changeInfo.status === 'complete' && sawNavigationStart) {
            done();
          }
        };

        const onRemoved = (removedTabId) => {
          if (removedTabId === tabId) {
            done();
          }
        };

        const minTimer = setTimeout(() => {
          // If the cancel action was handled via XHR/fetch without a full page
          // navigation, settle after the minimum grace window.
          if (!sawNavigationStart) {
            done();
          }
        }, POST_CLICK_MIN_WAIT_MS);

        const maxTimer = setTimeout(done, POST_CLICK_SETTLE_MAX_MS);

        chrome.tabs.onUpdated.addListener(onUpdated);
        chrome.tabs.onRemoved.addListener(onRemoved);
        if (signal) {
          signal.addEventListener('abort', done, { once: true });
        }
      });
    }

    return {
      async openTab(url, signal) {
        if (signal && signal.aborted) {
          throw new AbortError();
        }

        const createOptions = {
          url,
          active: false,
        };

        if (sourceTab && typeof sourceTab.windowId === 'number') {
          createOptions.windowId = sourceTab.windowId;
        }
        if (sourceTab && typeof sourceTab.index === 'number') {
          createOptions.index = sourceTab.index + 1;
        }

        const createdTab = await chrome.tabs.create(createOptions);
        if (typeof createdTab.id !== 'number') {
          throw new Error('Failed to create background cancellation tab.');
        }
        return createdTab.id;
      },

      waitForTabLoad,

      async cancelOnTab(tabId, customSelector, signal) {
        if (signal && signal.aborted) {
          throw new AbortError();
        }

        const injectionResults = await chrome.scripting.executeScript({
          target: { tabId },
          func: executeCancellationOnPage,
          args: [customSelector || ''],
        });

        const outcome =
          Array.isArray(injectionResults) && injectionResults[0]
            ? injectionResults[0].result
            : { status: 'error', reason: 'No result returned from cancel page script.' };

        if (outcome && outcome.status === 'clicked') {
          await waitForPostClickSubmission(tabId, signal);
        }

        return outcome;
      },

      async closeTab(tabId) {
        await chrome.tabs.remove(tabId);
      },
    };
  }

  /** Safely posts a message on a port without throwing if the page disconnected. */
  function safePostMessage(port, payload) {
    try {
      port.postMessage(payload);
    } catch (_ignore) {
      // Manager page tab closed or reloaded.
    }
  }

  /**
   * Handles long-lived port sessions opened by the Subscribe & Save manager page.
   */
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== PORT_NAME) {
      return;
    }

    let activeRunner = null;
    const sourceTab = port.sender ? port.sender.tab : undefined;

    port.onMessage.addListener(async (message) => {
      if (!message || typeof message.type !== 'string') {
        return;
      }

      if (message.type === MESSAGE_TYPES.CANCEL_BATCH) {
        if (activeRunner) {
          activeRunner.cancel();
        }
        return;
      }

      if (message.type === MESSAGE_TYPES.START_BATCH) {
        if (activeRunner && activeRunner.isRunning()) {
          safePostMessage(port, {
            type: MESSAGE_TYPES.BATCH_ERROR,
            error: 'A bulk unsubscribe batch is already in progress.',
          });
          return;
        }

        try {
          const settings = await loadSettings();
          const tabController = createChromeTabController(sourceTab);

          activeRunner = new CancellationRunner({
            tabController,
            sleep: cancellableSleep,
            onProgress: (snapshot) => {
              safePostMessage(port, {
                type: MESSAGE_TYPES.PROGRESS_UPDATE,
                payload: snapshot,
              });
            },
          });

          const summary = await activeRunner.run({
            subscriptionIds: message.subscriptionIds,
            origin: message.origin,
            settings,
          });

          safePostMessage(port, {
            type:
              summary.status === 'cancelled'
                ? MESSAGE_TYPES.BATCH_CANCELLED
                : MESSAGE_TYPES.BATCH_COMPLETE,
            payload: summary,
          });
        } catch (error) {
          safePostMessage(port, {
            type: MESSAGE_TYPES.BATCH_ERROR,
            error: error instanceof Error ? error.message : String(error),
          });
        } finally {
          activeRunner = null;
        }
      }
    });

    // If the manager tab closes or navigates away, abort any active batch so
    // background tabs are not left running unsupervised.
    port.onDisconnect.addListener(() => {
      if (activeRunner) {
        activeRunner.cancel();
        activeRunner = null;
      }
    });
  });

  /** Handles one-off utility messages such as opening the extension Settings page. */
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message && message.type === MESSAGE_TYPES.OPEN_OPTIONS) {
      chrome.runtime.openOptionsPage();
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });
})();
