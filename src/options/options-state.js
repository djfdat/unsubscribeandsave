/**
 * Pure state-comparison helpers for the Settings (Options) page.
 *
 * Tracks per-item dirty state (current draft vs. last saved settings) and
 * non-default state (current draft vs. `DEFAULT_SETTINGS`) so the UI can:
 *   - Enable "Save Settings" only when at least one setting has unsaved changes.
 *   - Show a per-item Undo arrow whenever that item has a dirty change.
 *   - Show a per-item "Reset to default" button whenever that item's value
 *     differs from `DEFAULT_SETTINGS`.
 */
(function initOptionsState(globalScope) {
  'use strict';

  const UAS = (globalScope.UAS = globalScope.UAS || {});
  const { DEFAULT_SETTINGS } = UAS.CONSTANTS;

  /**
   * Logical setting groups displayed on the Options page.
   * Delay ranges group their min/max keys into a single row item so Undo and
   * Reset to Default operate on the whole range cleanly.
   */
  const SETTING_ITEMS = Object.freeze([
    Object.freeze({
      id: 'autoSelectAll',
      label: 'Auto-select all items',
      keys: Object.freeze(['autoSelectAll']),
    }),
    Object.freeze({
      id: 'preCancelDelay',
      label: 'Wait before cancelling item',
      keys: Object.freeze(['preCancelDelayMinMs', 'preCancelDelayMaxMs']),
    }),
    Object.freeze({
      id: 'postCancelDelay',
      label: 'Wait before next item',
      keys: Object.freeze(['postCancelDelayMinMs', 'postCancelDelayMaxMs']),
    }),
    Object.freeze({
      id: 'tabLoadTimeoutMs',
      label: 'Background tab load timeout',
      keys: Object.freeze(['tabLoadTimeoutMs']),
    }),
    Object.freeze({
      id: 'closeBackgroundTabs',
      label: 'Close background cancel tabs automatically',
      keys: Object.freeze(['closeBackgroundTabs']),
    }),
    Object.freeze({
      id: 'refreshOnFinish',
      label: 'Refresh page when completed or cancelled',
      keys: Object.freeze(['refreshOnFinish']),
    }),
    Object.freeze({
      id: 'customCancelSelector',
      label: 'Custom cancel button CSS selector',
      keys: Object.freeze(['customCancelSelector']),
    }),
  ]);

  /**
   * Compares a single setting key's draft value against a reference value.
   * Empty or non-numeric strings in a numeric field are treated as unequal to
   * any saved/default number so the Undo arrow stays available while editing.
   *
   * @param {string} key
   * @param {unknown} draftValue
   * @param {unknown} referenceValue
   * @returns {boolean}
   */
  function areFieldValuesEqual(key, draftValue, referenceValue) {
    if (typeof referenceValue === 'boolean') {
      return Boolean(draftValue) === referenceValue;
    }
    if (typeof referenceValue === 'number') {
      if (draftValue === '' || draftValue === null || draftValue === undefined) {
        return false;
      }
      const parsed = Number(draftValue);
      return Number.isFinite(parsed) && parsed === referenceValue;
    }
    if (typeof referenceValue === 'string') {
      const normalizedDraft =
        typeof draftValue === 'string' ? draftValue.trim() : '';
      return normalizedDraft === referenceValue.trim();
    }
    return draftValue === referenceValue;
  }

  /**
   * Computes dirty and non-default flags for every setting item as well as
   * form-level `isDirty` and `hasAnyNonDefault` booleans.
   *
   * @param {Record<string, unknown>} draftSettings
   * @param {Record<string, unknown>} savedSettings
   * @param {Record<string, unknown>} [defaultSettings]
   */
  function evaluateOptionsState(
    draftSettings,
    savedSettings,
    defaultSettings = DEFAULT_SETTINGS
  ) {
    const items = {};
    let isDirty = false;
    let hasAnyNonDefault = false;

    for (const item of SETTING_ITEMS) {
      let itemDirty = false;
      let itemNonDefault = false;

      for (const key of item.keys) {
        if (!areFieldValuesEqual(key, draftSettings[key], savedSettings[key])) {
          itemDirty = true;
        }
        if (!areFieldValuesEqual(key, draftSettings[key], defaultSettings[key])) {
          itemNonDefault = true;
        }
      }

      items[item.id] = {
        isDirty: itemDirty,
        isNonDefault: itemNonDefault,
      };

      if (itemDirty) {
        isDirty = true;
      }
      if (itemNonDefault) {
        hasAnyNonDefault = true;
      }
    }

    return {
      isDirty,
      hasAnyNonDefault,
      items,
    };
  }

  UAS.OptionsState = Object.freeze({
    SETTING_ITEMS,
    areFieldValuesEqual,
    evaluateOptionsState,
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UAS.OptionsState;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
