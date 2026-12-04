/**
 * Content script coordinator for the Amazon Subscribe & Save manager page
 * (`https://amazon.com/gp/subscribe-and-save/manager/viewsubscriptions`).
 *
 * Lifecycle plan:
 *   1. Observe the DOM until `.hub-subscriptions-amabot-slot` is present and
 *      mount the "Bulk Unsubscribe" toolbar directly above it.
 *   2. When the user clicks "Bulk Unsubscribe":
 *        - Scan all `div[data-edit-url]` items inside the list container.
 *        - Attach selection checkboxes/highlights to every discovered item.
 *        - Pre-select all items when `settings.autoSelectAll` is enabled.
 *        - Switch the toolbar to selection mode ("Cancel" under cursor,
 *          "Start Unsubscribe", "Select All", "Unselect All").
 *   3. When the user clicks "Start Unsubscribe":
 *        - Open a Chrome runtime port to the background service worker.
 *        - Send the selected `subscriptionId` values and page origin.
 *        - Stream real-time progress updates into the progress bar.
 *   4. Clicking "Cancel" while running immediately interrupts the background
 *      runner so unprocessed items are not cancelled.
 *   5. When the batch completes or is cancelled, refresh the page (when
 *      `settings.refreshOnFinish` is enabled) to display the updated list.
 */
(function initManagerPage() {
  'use strict';

  const {
    PORT_NAME,
    MESSAGE_TYPES,
    REFRESH_NOTICE_DELAY_MS,
  } = window.UAS.CONSTANTS;
  const { loadSettings, subscribeToSettingsChanges } = window.UAS.Settings;
  const { findSubscriptionListContainer, scanSubscriptions } =
    window.UAS.SubscriptionScanner;
  const { ToolbarUI } = window.UAS.ToolbarUI;

  /** Tracks the interactive state of the manager page session. */
  const state = {
    mode: 'idle', // 'idle' | 'selecting' | 'running' | 'finishing'
    listContainer: null,
    settings: null,
    /** @type {Array<{ subscriptionId: string, editUrl: string, element: Element, checkbox?: HTMLInputElement, badge?: HTMLElement, clickHandler?: (e: Event) => void }>} */
    items: [],
    /** @type {Set<string>} */
    selectedIds: new Set(),
    /** @type {chrome.runtime.Port | null} */
    port: null,
  };

  /** Single toolbar UI instance bound to our workflow handlers. */
  const toolbar = new ToolbarUI({
    onPrimaryAction: handlePrimaryAction,
    onStartUnsubscribe: handleStartUnsubscribe,
    onSelectAll: handleSelectAll,
    onUnselectAll: handleUnselectAll,
    onOpenSettings: handleOpenSettings,
  });

  /**
   * Handles clicks on the primary leftmost button, whose role changes by mode:
   *   - idle      -> enter selection mode ("Bulk Unsubscribe")
   *   - selecting -> exit selection mode ("Cancel")
   *   - running   -> interrupt active background batch ("Cancel")
   */
  async function handlePrimaryAction() {
    if (state.mode === 'idle') {
      await enterSelectionMode();
      return;
    }

    if (state.mode === 'selecting') {
      exitSelectionMode();
      return;
    }

    if (state.mode === 'running') {
      requestCancelRunningBatch();
    }
  }

  /**
   * Discovers subscription items inside `.hub-subscriptions-amabot-slot`,
   * attaches selection overlays, and applies the `autoSelectAll` default.
   */
  async function enterSelectionMode() {
    const listContainer = findSubscriptionListContainer(document);
    if (!listContainer) {
      toolbar.showNotice(
        'Could not find the Subscribe & Save list container on this page.',
        true
      );
      return;
    }

    state.listContainer = listContainer;
    state.settings = await loadSettings();

    const discovered = scanSubscriptions(listContainer, window.location.origin);
    if (discovered.length === 0) {
      toolbar.showNotice(
        'No active Subscribe & Save items with subscription IDs were found on this page.',
        false
      );
      return;
    }

    toolbar.clearNotice();
    state.mode = 'selecting';
    state.selectedIds.clear();
    state.items = discovered.map((item) => ({ ...item }));

    if (state.settings.autoSelectAll) {
      for (const item of state.items) {
        state.selectedIds.add(item.subscriptionId);
      }
    }

    attachItemSelectionControls();
    syncSelectionUi();
  }

  /**
   * Removes all selection overlays/listeners and returns the page to idle mode.
   */
  function exitSelectionMode() {
    detachItemSelectionControls();
    state.items = [];
    state.selectedIds.clear();
    state.mode = 'idle';
    toolbar.setIdleMode();
  }

  /**
   * Injects a selection checkbox badge onto each `div[data-edit-url]` item and
   * intercepts card clicks while in selection mode so clicking an item toggles
   * selection rather than navigating into Amazon's edit dialog.
   */
  function attachItemSelectionControls() {
    for (const item of state.items) {
      const el = item.element;
      el.classList.add('uas-selectable-item');

      const badge = document.createElement('label');
      badge.className = 'uas-item-selector';
      badge.title = 'Select item to unsubscribe';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'uas-item-checkbox';
      checkbox.checked = state.selectedIds.has(item.subscriptionId);
      checkbox.setAttribute(
        'aria-label',
        `Select subscription ${item.subscriptionId} for bulk unsubscribe`
      );

      const labelText = document.createElement('span');
      labelText.className = 'uas-item-selector-text';
      labelText.textContent = 'Unsubscribe';

      checkbox.addEventListener('change', (event) => {
        event.stopPropagation();
        if (state.mode !== 'selecting') {
          checkbox.checked = state.selectedIds.has(item.subscriptionId);
          return;
        }
        setItemSelected(item.subscriptionId, checkbox.checked);
      });

      badge.addEventListener('click', (event) => {
        event.stopPropagation();
      });

      badge.append(checkbox, labelText);
      el.append(badge);

      // Capture-phase click handler toggles selection when clicking anywhere on
      // the item card during selection mode.
      const clickHandler = (event) => {
        if (state.mode !== 'selecting') {
          return;
        }
        if (badge.contains(event.target)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const nextChecked = !state.selectedIds.has(item.subscriptionId);
        setItemSelected(item.subscriptionId, nextChecked);
      };

      el.addEventListener('click', clickHandler, true);

      item.checkbox = checkbox;
      item.badge = badge;
      item.clickHandler = clickHandler;
    }
  }

  /** Cleans up injected checkboxes, CSS classes, and capture listeners. */
  function detachItemSelectionControls() {
    for (const item of state.items) {
      if (item.clickHandler) {
        item.element.removeEventListener('click', item.clickHandler, true);
      }
      if (item.badge && item.badge.parentNode) {
        item.badge.remove();
      }
      item.element.classList.remove(
        'uas-selectable-item',
        'uas-item-selected',
        'uas-item-locked'
      );
    }
  }

  /** Updates a single item's selection membership and refreshes UI highlights. */
  function setItemSelected(subscriptionId, isSelected) {
    if (isSelected) {
      state.selectedIds.add(subscriptionId);
    } else {
      state.selectedIds.delete(subscriptionId);
    }
    syncSelectionUi();
  }

  /** Selects every discovered subscription item. */
  function handleSelectAll() {
    if (state.mode !== 'selecting') {
      return;
    }
    for (const item of state.items) {
      state.selectedIds.add(item.subscriptionId);
    }
    syncSelectionUi();
  }

  /** Clears selection from every discovered subscription item. */
  function handleUnselectAll() {
    if (state.mode !== 'selecting') {
      return;
    }
    state.selectedIds.clear();
    syncSelectionUi();
  }

  /** Synchronizes item checkboxes, card highlights, and toolbar counters. */
  function syncSelectionUi() {
    for (const item of state.items) {
      const selected = state.selectedIds.has(item.subscriptionId);
      if (item.checkbox) {
        item.checkbox.checked = selected;
        item.checkbox.disabled = state.mode !== 'selecting';
      }
      item.element.classList.toggle('uas-item-selected', selected);
      item.element.classList.toggle('uas-item-locked', state.mode === 'running');
    }

    if (state.mode === 'selecting') {
      toolbar.setSelectionMode(state.selectedIds.size, state.items.length);
    }
  }

  /**
   * Starts the throttled background cancellation batch for all currently
   * selected `subscriptionId` values.
   */
  function handleStartUnsubscribe() {
    if (state.mode !== 'selecting') {
      return;
    }

    const queuedIds = state.items
      .filter((item) => state.selectedIds.has(item.subscriptionId))
      .map((item) => item.subscriptionId);

    if (queuedIds.length <= 1) {
      toolbar.showNotice(
        'Select more than 1 subscription to start bulk unsubscribe.',
        false
      );
      return;
    }

    state.mode = 'running';
    syncSelectionUi();
    toolbar.setRunningMode(queuedIds.length);

    openBatchPortAndStart(queuedIds);
  }

  /**
   * Opens a long-lived Chrome runtime port to the service worker and streams
   * progress and terminal lifecycle events back into the toolbar.
   *
   * @param {string[]} subscriptionIds
   */
  function openBatchPortAndStart(subscriptionIds) {
    disconnectPort();

    let port;
    try {
      port = chrome.runtime.connect({ name: PORT_NAME });
    } catch (error) {
      state.mode = 'selecting';
      syncSelectionUi();
      toolbar.showNotice(
        `Could not connect to extension background worker: ${error.message}`,
        true
      );
      return;
    }

    state.port = port;

    port.onMessage.addListener((message) => {
      if (!message || typeof message.type !== 'string') {
        return;
      }

      if (message.type === MESSAGE_TYPES.PROGRESS_UPDATE && message.payload) {
        toolbar.updateProgress(message.payload);
        return;
      }

      if (message.type === MESSAGE_TYPES.BATCH_COMPLETE && message.payload) {
        finishBatch('completed', message.payload);
        return;
      }

      if (message.type === MESSAGE_TYPES.BATCH_CANCELLED && message.payload) {
        finishBatch('cancelled', message.payload);
        return;
      }

      if (message.type === MESSAGE_TYPES.BATCH_ERROR) {
        disconnectPort();
        state.mode = 'selecting';
        syncSelectionUi();
        toolbar.showNotice(
          message.error || 'An error occurred while unsubscribing.',
          true
        );
      }
    });

    port.onDisconnect.addListener(() => {
      if (state.mode === 'running') {
        state.port = null;
        state.mode = 'selecting';
        syncSelectionUi();
        toolbar.showNotice(
          'Connection to the background worker ended unexpectedly.',
          true
        );
      }
    });

    port.postMessage({
      type: MESSAGE_TYPES.START_BATCH,
      subscriptionIds,
      origin: window.location.origin,
    });
  }

  /** Sends an immediate stop signal to the background worker. */
  function requestCancelRunningBatch() {
    if (state.mode !== 'running' || !state.port) {
      return;
    }
    toolbar.setCancellingState();
    try {
      state.port.postMessage({ type: MESSAGE_TYPES.CANCEL_BATCH });
    } catch (_ignore) {
      finishBatch('cancelled', { processed: 0, total: state.selectedIds.size });
    }
  }

  /**
   * Handles both completed and user-cancelled batch outcomes, then refreshes
   * the page so the user immediately sees their updated active subscriptions.
   *
   * @param {'completed' | 'cancelled'} status
   * @param {{ processed: number, total: number, succeeded?: number, failed?: number }} summary
   */
  function finishBatch(status, summary) {
    state.mode = 'finishing';
    disconnectPort();

    const shouldRefresh =
      !state.settings || state.settings.refreshOnFinish !== false;

    const baseMessage =
      status === 'completed'
        ? summary.failed > 0
          ? `Finished: ${summary.succeeded} cancelled, ${summary.failed} unconfirmed.`
          : `Completed! Cancelled ${summary.succeeded ?? summary.processed} of ${summary.total} subscription${summary.total === 1 ? '' : 's'}.`
        : `Cancelled after ${summary.processed} of ${summary.total} item${summary.total === 1 ? '' : 's'}.`;

    const finalMessage = shouldRefresh
      ? `${baseMessage} Refreshing page...`
      : baseMessage;

    toolbar.setFinishedState(status, finalMessage, summary);

    if (shouldRefresh) {
      setTimeout(() => {
        window.location.reload();
      }, REFRESH_NOTICE_DELAY_MS);
    } else {
      // Allow the user to inspect results and click Bulk Unsubscribe again.
      setTimeout(() => {
        exitSelectionMode();
        toolbar.showNotice(baseMessage, false);
      }, 1800);
    }
  }

  /** Cleanly closes the active Chrome runtime port if open. */
  function disconnectPort() {
    if (state.port) {
      try {
        state.port.disconnect();
      } catch (_ignore) {
        // Ignore already-disconnected port.
      }
      state.port = null;
    }
  }

  /** Asks the service worker to open the extension's Settings page. */
  function handleOpenSettings() {
    try {
      chrome.runtime.sendMessage({ type: MESSAGE_TYPES.OPEN_OPTIONS });
    } catch (_ignore) {
      // Extension context may have been reloaded.
    }
  }

  /**
   * Ensures the toolbar is mounted whenever `.hub-subscriptions-amabot-slot`
   * exists in the DOM (including after Amazon's asynchronous hydration).
   */
  function ensureMounted() {
    const listContainer = findSubscriptionListContainer(document);
    if (!listContainer) {
      return false;
    }

    state.listContainer = listContainer;
    toolbar.mount(listContainer);
    return true;
  }

  /** Bootstraps the content script once the Subscribe & Save page loads. */
  async function bootstrap() {
    state.settings = await loadSettings();
    subscribeToSettingsChanges((updatedSettings) => {
      state.settings = updatedSettings;
    });

    ensureMounted();

    // Watch for Amazon dynamically rendering or replacing the subscription slot.
    const observer = new MutationObserver(() => {
      if (!toolbar.root.isConnected) {
        ensureMounted();
      }
    });

    if (document.body) {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }
  }

  bootstrap();
})();
