/**
 * Options page controller:
 *   - Loads saved settings into the form and tracks them as the clean baseline.
 *   - Enables "Save Settings" only when at least one setting has dirty changes.
 *   - Shows a per-item Undo arrow button whenever an item differs from its
 *     last saved value, restoring that item back to the saved baseline.
 *   - Shows a per-item "Reset to default" button whenever an item's current
 *     value differs from `DEFAULT_SETTINGS`.
 */
(function initOptionsPage() {
  'use strict';

  const { DEFAULT_SETTINGS } = window.UAS.CONSTANTS;
  const { loadSettings, saveSettings, resetSettings } = window.UAS.Settings;
  const { SETTING_ITEMS, evaluateOptionsState } = window.UAS.OptionsState;

  const form = document.getElementById('settings-form');
  const saveBtn = document.getElementById('save-btn');
  const resetBtn = document.getElementById('reset-btn');
  const statusEl = document.getElementById('status-message');

  const fields = {
    autoSelectAll: document.getElementById('autoSelectAll'),
    preCancelDelayMinMs: document.getElementById('preCancelDelayMinMs'),
    preCancelDelayMaxMs: document.getElementById('preCancelDelayMaxMs'),
    postCancelDelayMinMs: document.getElementById('postCancelDelayMinMs'),
    postCancelDelayMaxMs: document.getElementById('postCancelDelayMaxMs'),
    tabLoadTimeoutMs: document.getElementById('tabLoadTimeoutMs'),
    closeBackgroundTabs: document.getElementById('closeBackgroundTabs'),
    refreshOnFinish: document.getElementById('refreshOnFinish'),
    customCancelSelector: document.getElementById('customCancelSelector'),
  };

  /** Clean baseline matching what is currently persisted in storage. */
  let savedSettings = { ...DEFAULT_SETTINGS };
  let statusTimer = null;

  /** Map of `item.id` -> `{ row, undoBtn, resetDefaultBtn }`. */
  const itemControls = new Map();

  /** Creates a crisp inline SVG undo arrow icon without relying on fonts. */
  function createUndoArrowSvg() {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('item-action-icon');

    const arrowHead = document.createElementNS(svgNS, 'path');
    arrowHead.setAttribute('d', 'M7 5L3 9l4 4');

    const curve = document.createElementNS(svgNS, 'path');
    curve.setAttribute('d', 'M3.5 9H12a4.5 4.5 0 1 1 0 9H9');

    svg.append(arrowHead, curve);
    return svg;
  }

  /** Builds per-item Undo and Reset to Default buttons inside each setting row. */
  function buildPerItemControls() {
    for (const item of SETTING_ITEMS) {
      const row = document.querySelector(`[data-setting-item="${item.id}"]`);
      const container = document.querySelector(
        `[data-item-actions="${item.id}"]`
      );
      if (!row || !container) {
        continue;
      }

      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'item-action-btn item-undo-btn';
      undoBtn.hidden = true;
      undoBtn.title = `Undo unsaved change to ${item.label}`;
      undoBtn.setAttribute('aria-label', `Undo change to ${item.label}`);
      undoBtn.append(createUndoArrowSvg());
      undoBtn.addEventListener('click', () => undoItemChanges(item));

      const resetDefaultBtn = document.createElement('button');
      resetDefaultBtn.type = 'button';
      resetDefaultBtn.className = 'item-action-btn item-reset-btn';
      resetDefaultBtn.textContent = 'Reset to default';
      resetDefaultBtn.hidden = true;
      resetDefaultBtn.title = `Reset ${item.label} to its default value`;
      resetDefaultBtn.setAttribute(
        'aria-label',
        `Reset ${item.label} to default`
      );
      resetDefaultBtn.addEventListener('click', () => resetItemToDefault(item));

      container.append(undoBtn, resetDefaultBtn);
      itemControls.set(item.id, { row, undoBtn, resetDefaultBtn });
    }
  }

  /** Writes a single setting key into its corresponding DOM input. */
  function writeFieldValue(key, value) {
    const input = fields[key];
    if (!input) {
      return;
    }
    if (input.type === 'checkbox') {
      input.checked = Boolean(value);
    } else {
      input.value = String(value);
    }
  }

  /** Populates all form inputs from a settings object. */
  function renderForm(settings) {
    for (const key of Object.keys(fields)) {
      writeFieldValue(key, settings[key]);
    }
  }

  /**
   * Reads live draft values directly from form inputs, preserving empty
   * numeric fields as `''` so dirty detection accurately flags cleared inputs.
   */
  function readDraftForm() {
    const draft = {};
    for (const [key, input] of Object.entries(fields)) {
      if (input.type === 'checkbox') {
        draft[key] = input.checked;
      } else if (input.type === 'number') {
        const trimmed = input.value.trim();
        draft[key] = trimmed === '' ? '' : Number(trimmed);
      } else {
        draft[key] = input.value.trim();
      }
    }
    return draft;
  }

  /**
   * Re-evaluates dirty & non-default status for every setting item and updates:
   *   - Each item's Undo arrow and Reset to Default button visibility
   *   - The form's Save Settings button disabled state
   *   - The form's Reset All to Defaults button disabled state
   */
  function syncActionStates() {
    const draft = readDraftForm();
    const evaluation = evaluateOptionsState(
      draft,
      savedSettings,
      DEFAULT_SETTINGS
    );

    saveBtn.disabled = !evaluation.isDirty;
    saveBtn.title = evaluation.isDirty
      ? 'Save your changes'
      : 'No unsaved changes';

    resetBtn.disabled = !evaluation.hasAnyNonDefault;

    for (const item of SETTING_ITEMS) {
      const controls = itemControls.get(item.id);
      const itemState = evaluation.items[item.id];
      if (!controls || !itemState) {
        continue;
      }

      controls.row.classList.toggle('is-dirty', itemState.isDirty);
      controls.undoBtn.hidden = !itemState.isDirty;
      controls.resetDefaultBtn.hidden = !itemState.isNonDefault;
    }
  }

  /** Reverts a single setting item back to its last saved value. */
  function undoItemChanges(item) {
    for (const key of item.keys) {
      writeFieldValue(key, savedSettings[key]);
    }
    syncActionStates();
  }

  /** Sets a single setting item to its default value (marked dirty if saved differed). */
  function resetItemToDefault(item) {
    for (const key of item.keys) {
      writeFieldValue(key, DEFAULT_SETTINGS[key]);
    }
    syncActionStates();
  }

  /** Displays a temporary status message beside the Save/Reset buttons. */
  function showStatus(message, isError = false) {
    clearTimeout(statusTimer);
    statusEl.textContent = message;
    statusEl.className = isError
      ? 'status-message error'
      : 'status-message success';

    statusTimer = setTimeout(() => {
      statusEl.textContent = '';
      statusEl.className = 'status-message';
    }, 3200);
  }

  /** Validates optional CSS selector syntax before saving. */
  function isValidCssSelector(selector) {
    if (!selector) {
      return true;
    }
    try {
      document.querySelector(selector);
      return true;
    } catch (_error) {
      return false;
    }
  }

  /** Attach live input/change listeners so dirty state updates immediately. */
  function bindFieldListeners() {
    for (const input of Object.values(fields)) {
      input.addEventListener('input', syncActionStates);
      input.addEventListener('change', syncActionStates);
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saveBtn.disabled) {
      return;
    }

    const raw = readDraftForm();
    if (!isValidCssSelector(raw.customCancelSelector)) {
      showStatus('Custom CSS selector is invalid. Please check its syntax.', true);
      fields.customCancelSelector.focus();
      return;
    }

    try {
      const saved = await saveSettings(raw);
      savedSettings = { ...saved };
      renderForm(savedSettings);
      syncActionStates();
      showStatus('Settings saved.');
    } catch (error) {
      showStatus(`Failed to save settings: ${error.message}`, true);
    }
  });

  resetBtn.addEventListener('click', async () => {
    try {
      const defaults = await resetSettings();
      savedSettings = { ...defaults };
      renderForm(savedSettings);
      syncActionStates();
      showStatus('Restored default settings.');
    } catch (error) {
      showStatus(`Failed to reset settings: ${error.message}`, true);
    }
  });

  /** Initializes per-item controls and loads persisted settings on page load. */
  async function init() {
    buildPerItemControls();
    bindFieldListeners();
    savedSettings = await loadSettings();
    renderForm(savedSettings);
    syncActionStates();
  }

  init();
})();
