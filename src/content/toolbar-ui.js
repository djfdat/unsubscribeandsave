/**
 * Toolbar and progress bar UI component rendered above
 * `.hub-subscriptions-amabot-slot` on the Amazon Subscribe & Save page.
 *
 * Layout design note:
 *   The primary toggle button sits anchored in the leftmost slot of the action
 *   row so that clicking "Bulk Unsubscribe" transforms that exact button under
 *   the user's cursor into "Cancel" without shifting position, while
 *   "Start Unsubscribe", "Select All", and "Unselect All" appear beside it.
 */
(function initToolbarUi(globalScope) {
  'use strict';

  const UAS = (globalScope.UAS = globalScope.UAS || {});

  const TOOLBAR_ID = 'uas-bulk-toolbar';

  /**
   * Manages the injected toolbar DOM and exposes clear, declarative state
   * update methods for `manager-page.js`.
   */
  class ToolbarUI {
    /**
     * @param {{
     *   onPrimaryAction: () => void,
     *   onStartUnsubscribe: () => void,
     *   onSelectAll: () => void,
     *   onUnselectAll: () => void,
     *   onOpenSettings: () => void,
     * }} handlers
     */
    constructor(handlers) {
      this.handlers = handlers;
      this.root = null;
      this.elements = {};
      this._buildDom();
    }

    /** Creates the toolbar markup using safe DOM APIs (no innerHTML). */
    _buildDom() {
      const root = document.createElement('section');
      root.id = TOOLBAR_ID;
      root.className = 'uas-toolbar';
      root.setAttribute('aria-label', 'Bulk Unsubscribe Controls');

      // Top action row: anchored left-to-right so primary button never shifts.
      const actionRow = document.createElement('div');
      actionRow.className = 'uas-action-row';

      const leftGroup = document.createElement('div');
      leftGroup.className = 'uas-button-group';

      const primaryBtn = document.createElement('button');
      primaryBtn.type = 'button';
      primaryBtn.className = 'uas-btn uas-btn-primary';
      primaryBtn.textContent = 'Bulk Unsubscribe';
      primaryBtn.addEventListener('click', () => this.handlers.onPrimaryAction());

      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'uas-btn uas-btn-danger';
      startBtn.textContent = 'Start Unsubscribe';
      startBtn.disabled = true;
      startBtn.title = 'Click Bulk Unsubscribe to enter selection mode';
      startBtn.addEventListener('click', () => this.handlers.onStartUnsubscribe());

      const selectAllBtn = document.createElement('button');
      selectAllBtn.type = 'button';
      selectAllBtn.className = 'uas-btn uas-btn-secondary';
      selectAllBtn.textContent = 'Select All';
      selectAllBtn.disabled = true;
      selectAllBtn.addEventListener('click', () => this.handlers.onSelectAll());

      const unselectAllBtn = document.createElement('button');
      unselectAllBtn.type = 'button';
      unselectAllBtn.className = 'uas-btn uas-btn-secondary';
      unselectAllBtn.textContent = 'Deselect All';
      unselectAllBtn.disabled = true;
      unselectAllBtn.addEventListener('click', () => this.handlers.onUnselectAll());

      const selectionCount = document.createElement('span');
      selectionCount.className = 'uas-selection-count';
      selectionCount.hidden = true;

      leftGroup.append(
        primaryBtn,
        startBtn,
        selectAllBtn,
        unselectAllBtn,
        selectionCount
      );

      const rightGroup = document.createElement('div');
      rightGroup.className = 'uas-right-group';

      const settingsBtn = document.createElement('button');
      settingsBtn.type = 'button';
      settingsBtn.className = 'uas-btn uas-btn-link';
      settingsBtn.textContent = 'Settings';
      settingsBtn.title = 'Open Unsubscribe & Save settings';
      settingsBtn.addEventListener('click', () => this.handlers.onOpenSettings());

      rightGroup.append(settingsBtn);
      actionRow.append(leftGroup, rightGroup);

      // Optional inline notice for edge cases (e.g., 0 subscriptions found or error).
      const notice = document.createElement('div');
      notice.className = 'uas-notice';
      notice.setAttribute('role', 'status');
      notice.hidden = true;

      // Progress panel displayed while the background cancellation batch runs.
      const progressPanel = document.createElement('div');
      progressPanel.className = 'uas-progress-panel';
      progressPanel.hidden = true;

      const progressHeader = document.createElement('div');
      progressHeader.className = 'uas-progress-header';

      const progressStatus = document.createElement('span');
      progressStatus.className = 'uas-progress-status';
      progressStatus.textContent = 'Preparing...';

      const progressMetrics = document.createElement('span');
      progressMetrics.className = 'uas-progress-metrics';
      progressMetrics.textContent = '0 / 0 (0%)';

      progressHeader.append(progressStatus, progressMetrics);

      const progressTrack = document.createElement('div');
      progressTrack.className = 'uas-progress-track';
      progressTrack.setAttribute('role', 'progressbar');
      progressTrack.setAttribute('aria-valuemin', '0');
      progressTrack.setAttribute('aria-valuemax', '100');
      progressTrack.setAttribute('aria-valuenow', '0');

      const progressFill = document.createElement('div');
      progressFill.className = 'uas-progress-fill';
      progressFill.style.width = '0%';
      progressTrack.append(progressFill);

      progressPanel.append(progressHeader, progressTrack);

      root.append(actionRow, notice, progressPanel);

      this.root = root;
      this.elements = {
        primaryBtn,
        startBtn,
        selectAllBtn,
        unselectAllBtn,
        selectionCount,
        settingsBtn,
        notice,
        progressPanel,
        progressStatus,
        progressMetrics,
        progressTrack,
        progressFill,
      };
    }

    /**
     * Mounts the toolbar directly before `.hub-subscriptions-amabot-slot` so
     * it stays visible even if Amazon refreshes inner nodes inside the slot.
     *
     * @param {Element} listContainer
     */
    mount(listContainer) {
      if (!listContainer || !listContainer.parentNode) {
        return;
      }
      const existing = document.getElementById(TOOLBAR_ID);
      if (existing && existing !== this.root) {
        existing.remove();
      }
      if (!this.root.isConnected) {
        listContainer.parentNode.insertBefore(this.root, listContainer);
      }
    }

    /**
     * Renders the default idle state: "Bulk Unsubscribe" is enabled while
     * selection-mode actions remain disabled until selection mode is entered.
     */
    setIdleMode() {
      const {
        primaryBtn,
        startBtn,
        selectAllBtn,
        unselectAllBtn,
        selectionCount,
        progressPanel,
      } = this.elements;

      primaryBtn.textContent = 'Bulk Unsubscribe';
      primaryBtn.className = 'uas-btn uas-btn-primary';
      primaryBtn.disabled = false;

      startBtn.textContent = 'Start Unsubscribe';
      startBtn.disabled = true;
      startBtn.title = 'Click Bulk Unsubscribe to enter selection mode';

      selectAllBtn.disabled = true;
      unselectAllBtn.disabled = true;

      selectionCount.hidden = true;
      progressPanel.hidden = true;
      this.clearNotice();
    }

    /**
     * Renders selection mode: primary button under the cursor becomes "Cancel",
     * "Select All" and "Deselect All" become active, and "Start Unsubscribe"
     * is enabled only when more than 1 item is selected.
     *
     * @param {number} selectedCount
     * @param {number} totalCount
     */
    setSelectionMode(selectedCount, totalCount) {
      const {
        primaryBtn,
        startBtn,
        selectAllBtn,
        unselectAllBtn,
        selectionCount,
        progressPanel,
      } = this.elements;

      primaryBtn.textContent = 'Cancel';
      primaryBtn.className = 'uas-btn uas-btn-secondary';
      primaryBtn.disabled = false;

      const canStart = selectedCount > 1;
      startBtn.disabled = !canStart;
      startBtn.textContent =
        selectedCount > 0
          ? `Start Unsubscribe (${selectedCount})`
          : 'Start Unsubscribe';
      startBtn.title = canStart
        ? ''
        : 'Select more than 1 item to start bulk unsubscribe';

      selectAllBtn.disabled = totalCount === 0 || selectedCount === totalCount;
      unselectAllBtn.disabled = selectedCount === 0;

      selectionCount.hidden = false;
      selectionCount.textContent = `${selectedCount} of ${totalCount} selected`;

      progressPanel.hidden = true;
    }

    /**
     * Renders active batch execution mode with the live progress bar and an
     * enabled "Cancel" button to interrupt remaining cancellations.
     *
     * @param {number} totalCount
     */
    setRunningMode(totalCount) {
      const {
        primaryBtn,
        startBtn,
        selectAllBtn,
        unselectAllBtn,
        selectionCount,
        progressPanel,
        progressFill,
      } = this.elements;

      primaryBtn.textContent = 'Cancel';
      primaryBtn.className = 'uas-btn uas-btn-danger-outline';
      primaryBtn.disabled = false;

      startBtn.disabled = true;
      startBtn.title = 'Bulk unsubscribe is currently running';
      selectAllBtn.disabled = true;
      unselectAllBtn.disabled = true;
      selectionCount.hidden = true;

      this.clearNotice();
      progressFill.classList.remove(
        'uas-progress-fill-done',
        'uas-progress-fill-cancelled'
      );
      progressPanel.hidden = false;

      this.updateProgress({
        processed: 0,
        total: totalCount,
        succeeded: 0,
        failed: 0,
        percent: 0,
        message: `Starting bulk unsubscribe for ${totalCount} subscription${totalCount === 1 ? '' : 's'}...`,
      });
    }

    /** Disables the Cancel button immediately once a stop request has been sent. */
    setCancellingState() {
      const { primaryBtn, progressStatus } = this.elements;
      primaryBtn.textContent = 'Cancelling...';
      primaryBtn.disabled = true;
      progressStatus.textContent =
        'Stopping remaining cancellations and cleaning up...';
    }

    /**
     * Updates the progress bar percentage, counts, and current step message.
     *
     * @param {{
     *   processed: number,
     *   total: number,
     *   succeeded?: number,
     *   failed?: number,
     *   percent?: number,
     *   message?: string,
     *   phase?: string,
     * }} snapshot
     */
    updateProgress(snapshot) {
      const { progressStatus, progressMetrics, progressTrack, progressFill } =
        this.elements;

      const total = Math.max(0, Number(snapshot.total) || 0);
      const processed = Math.max(0, Number(snapshot.processed) || 0);
      const failed = Math.max(0, Number(snapshot.failed) || 0);
      const percent =
        typeof snapshot.percent === 'number'
          ? Math.min(100, Math.max(0, snapshot.percent))
          : total > 0
            ? Math.round((processed / total) * 100)
            : 0;

      progressStatus.textContent = snapshot.message || 'Processing...';

      const failedSuffix = failed > 0 ? ` • ${failed} unconfirmed` : '';
      progressMetrics.textContent = `${processed} / ${total} (${percent}%)${failedSuffix}`;

      progressTrack.setAttribute('aria-valuenow', String(percent));
      progressFill.style.width = `${percent}%`;
    }

    /**
     * Displays the terminal progress state ("completed" or "cancelled") right
     * before refreshing the page.
     *
     * @param {'completed' | 'cancelled'} status
     * @param {string} message
     * @param {{ processed: number, total: number, failed?: number }} summary
     */
    setFinishedState(status, message, summary) {
      const {
        primaryBtn,
        startBtn,
        selectAllBtn,
        unselectAllBtn,
        progressFill,
      } = this.elements;
      primaryBtn.disabled = true;
      startBtn.disabled = true;
      selectAllBtn.disabled = true;
      unselectAllBtn.disabled = true;

      if (status === 'completed') {
        progressFill.classList.add('uas-progress-fill-done');
      } else {
        progressFill.classList.add('uas-progress-fill-cancelled');
      }

      this.updateProgress({
        processed: summary.processed,
        total: summary.total,
        failed: summary.failed,
        percent:
          status === 'completed'
            ? 100
            : summary.total > 0
              ? Math.round((summary.processed / summary.total) * 100)
              : 0,
        message,
      });
    }

    /** Displays an inline warning or info message under the action row. */
    showNotice(message, isError = false) {
      const { notice } = this.elements;
      notice.textContent = message;
      notice.className = isError
        ? 'uas-notice uas-notice-error'
        : 'uas-notice uas-notice-info';
      notice.hidden = false;
    }

    /** Hides the inline notice banner. */
    clearNotice() {
      const { notice } = this.elements;
      notice.hidden = true;
      notice.textContent = '';
    }
  }

  UAS.ToolbarUI = Object.freeze({
    TOOLBAR_ID,
    ToolbarUI,
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UAS.ToolbarUI;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
