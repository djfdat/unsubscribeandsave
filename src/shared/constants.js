/**
 * Shared constants, configuration defaults, message types, and DOM selectors
 * used across the content scripts, background service worker, options page,
 * and popup.
 *
 * Extension execution plan at a glance:
 *   1. Manager content script locates `.hub-subscriptions-amabot-slot` and injects
 *      the "Bulk Unsubscribe" toolbar button.
 *   2. Clicking "Bulk Unsubscribe" toggles selection mode: the button under the
 *      cursor becomes "Cancel", "Start Unsubscribe" appears beside it, and all
 *      `div[data-edit-url]` items become selectable (pre-selected per settings).
 *   3. Clicking "Start Unsubscribe" opens a long-lived port to the background
 *      service worker with the queued `subscriptionId` values.
 *   4. The background runner processes one subscription at a time:
 *        open background tab -> wait for load -> wait pre-cancel delay (1-2s)
 *        -> trigger cancellation -> close tab -> wait post-cancel delay (1-2s)
 *      emitting live progress updates back to the manager page.
 *   5. Cancelling interrupts active timers and closes any pending tab immediately.
 *      When finished or cancelled, the manager page refreshes to show the
 *      updated list of active subscriptions.
 */
(function initConstants(globalScope) {
  'use strict';

  const UAS = (globalScope.UAS = globalScope.UAS || {});

  /** DOM selectors on the Amazon Subscribe & Save manager page. */
  const SELECTORS = Object.freeze({
    SUBSCRIPTION_LIST: '.hub-subscriptions-amabot-slot',
    EDIT_URL_ITEM: 'div[data-edit-url]',
    EDIT_URL_FALLBACK: '[data-edit-url]',
  });

  /** Canonical URLs and query parameters used by the extension. */
  const URLS = Object.freeze({
    MANAGER_PAGE: 'https://www.amazon.com/gp/subscribe-and-save/manager/viewsubscriptions',
    DEFAULT_ORIGIN: 'https://amazon.com',
    CANCEL_PATH: '/auto-deliveries/cancelSubscription',
    CANCEL_QUERY_PARAMS: Object.freeze({
      clientName: 'mydHub',
      enableMydExperience: '1',
    }),
  });

  /** Default user-configurable settings. */
  const DEFAULT_SETTINGS = Object.freeze({
    /** Whether all discovered subscriptions are selected when entering selection mode. */
    autoSelectAll: true,
    /** Minimum wait (ms) after the cancel page finishes loading before clicking cancel. */
    preCancelDelayMinMs: 1000,
    /** Maximum wait (ms) after the cancel page finishes loading before clicking cancel. */
    preCancelDelayMaxMs: 2000,
    /** Minimum wait (ms) after cancelling one item before opening the next item. */
    postCancelDelayMinMs: 1000,
    /** Maximum wait (ms) after cancelling one item before opening the next item. */
    postCancelDelayMaxMs: 2000,
    /** Maximum time (ms) to wait for a background cancel tab to finish loading. */
    tabLoadTimeoutMs: 15000,
    /** Automatically close each background cancel tab once its cancellation attempt finishes. */
    closeBackgroundTabs: true,
    /** Automatically refresh the manager page when the batch completes or is cancelled. */
    refreshOnFinish: true,
    /** Optional CSS selector override for the confirmation button on Amazon's cancel page. */
    customCancelSelector: '',
  });

  /** Validation bounds enforced on numeric settings. */
  const SETTINGS_BOUNDS = Object.freeze({
    preCancelDelayMinMs: Object.freeze({ min: 0, max: 30000 }),
    preCancelDelayMaxMs: Object.freeze({ min: 0, max: 30000 }),
    postCancelDelayMinMs: Object.freeze({ min: 0, max: 30000 }),
    postCancelDelayMaxMs: Object.freeze({ min: 0, max: 30000 }),
    tabLoadTimeoutMs: Object.freeze({ min: 3000, max: 60000 }),
  });

  /** Chrome runtime port channel name for streaming batch progress. */
  const PORT_NAME = 'uas-bulk-unsubscribe';

  /** Messages exchanged between the manager page and the background service worker. */
  const MESSAGE_TYPES = Object.freeze({
    START_BATCH: 'UAS_START_BATCH',
    CANCEL_BATCH: 'UAS_CANCEL_BATCH',
    OPEN_OPTIONS: 'UAS_OPEN_OPTIONS',
    PROGRESS_UPDATE: 'UAS_PROGRESS_UPDATE',
    BATCH_COMPLETE: 'UAS_BATCH_COMPLETE',
    BATCH_CANCELLED: 'UAS_BATCH_CANCELLED',
    BATCH_ERROR: 'UAS_BATCH_ERROR',
  });

  /** Granular lifecycle phases reported in progress updates. */
  const PHASES = Object.freeze({
    IDLE: 'idle',
    OPENING_TAB: 'opening_tab',
    WAITING_BEFORE_CANCEL: 'waiting_before_cancel',
    CANCELLING_ITEM: 'cancelling_item',
    WAITING_NEXT_ITEM: 'waiting_next_item',
    COMPLETED: 'completed',
    CANCELLED: 'cancelled',
    ERROR: 'error',
  });

  /** Delay before refreshing the manager page so the user can see the final state. */
  const REFRESH_NOTICE_DELAY_MS = 900;

  UAS.CONSTANTS = Object.freeze({
    SELECTORS,
    URLS,
    DEFAULT_SETTINGS,
    SETTINGS_BOUNDS,
    PORT_NAME,
    MESSAGE_TYPES,
    PHASES,
    REFRESH_NOTICE_DELAY_MS,
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UAS.CONSTANTS;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
