/**
 * Settings validation, randomization helpers, and `chrome.storage` persistence.
 *
 * All settings read from storage or submitted from the Options page pass
 * through `sanitizeSettings()` so downstream code can always rely on valid,
 * bounded values and consistent min/max delay ranges.
 */
(function initSettings(globalScope) {
  'use strict';

  const UAS = (globalScope.UAS = globalScope.UAS || {});
  const { DEFAULT_SETTINGS, SETTINGS_BOUNDS } = UAS.CONSTANTS;

  /**
   * Clamps a numeric setting to its configured min/max bounds, falling back to
   * `fallbackValue` when the input is missing or non-finite.
   *
   * @param {unknown} value
   * @param {number} fallbackValue
   * @param {{ min: number, max: number }} bounds
   * @returns {number}
   */
  function clampNumber(value, fallbackValue, bounds) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      return fallbackValue;
    }
    const rounded = Math.round(parsed);
    return Math.min(bounds.max, Math.max(bounds.min, rounded));
  }

  /**
   * Coerces an unknown value to boolean, falling back to `fallbackValue` if
   * the value is neither boolean nor a recognizable string representation.
   *
   * @param {unknown} value
   * @param {boolean} fallbackValue
   * @returns {boolean}
   */
  function coerceBoolean(value, fallbackValue) {
    if (typeof value === 'boolean') {
      return value;
    }
    if (value === 'true') {
      return true;
    }
    if (value === 'false') {
      return false;
    }
    return fallbackValue;
  }

  /**
   * Produces a complete, validated settings object by merging `rawSettings`
   * onto `DEFAULT_SETTINGS`, enforcing bounds, and ensuring min <= max for
   * every delay window.
   *
   * @param {Partial<typeof DEFAULT_SETTINGS> | null | undefined} rawSettings
   * @returns {typeof DEFAULT_SETTINGS}
   */
  function sanitizeSettings(rawSettings) {
    const source = rawSettings && typeof rawSettings === 'object' ? rawSettings : {};

    let preCancelDelayMinMs = clampNumber(
      source.preCancelDelayMinMs,
      DEFAULT_SETTINGS.preCancelDelayMinMs,
      SETTINGS_BOUNDS.preCancelDelayMinMs
    );
    let preCancelDelayMaxMs = clampNumber(
      source.preCancelDelayMaxMs,
      DEFAULT_SETTINGS.preCancelDelayMaxMs,
      SETTINGS_BOUNDS.preCancelDelayMaxMs
    );
    if (preCancelDelayMinMs > preCancelDelayMaxMs) {
      [preCancelDelayMinMs, preCancelDelayMaxMs] = [
        preCancelDelayMaxMs,
        preCancelDelayMinMs,
      ];
    }

    let postCancelDelayMinMs = clampNumber(
      source.postCancelDelayMinMs,
      DEFAULT_SETTINGS.postCancelDelayMinMs,
      SETTINGS_BOUNDS.postCancelDelayMinMs
    );
    let postCancelDelayMaxMs = clampNumber(
      source.postCancelDelayMaxMs,
      DEFAULT_SETTINGS.postCancelDelayMaxMs,
      SETTINGS_BOUNDS.postCancelDelayMaxMs
    );
    if (postCancelDelayMinMs > postCancelDelayMaxMs) {
      [postCancelDelayMinMs, postCancelDelayMaxMs] = [
        postCancelDelayMaxMs,
        postCancelDelayMinMs,
      ];
    }

    const tabLoadTimeoutMs = clampNumber(
      source.tabLoadTimeoutMs,
      DEFAULT_SETTINGS.tabLoadTimeoutMs,
      SETTINGS_BOUNDS.tabLoadTimeoutMs
    );

    const customCancelSelector =
      typeof source.customCancelSelector === 'string'
        ? source.customCancelSelector.trim()
        : DEFAULT_SETTINGS.customCancelSelector;

    return {
      autoSelectAll: coerceBoolean(
        source.autoSelectAll,
        DEFAULT_SETTINGS.autoSelectAll
      ),
      preCancelDelayMinMs,
      preCancelDelayMaxMs,
      postCancelDelayMinMs,
      postCancelDelayMaxMs,
      tabLoadTimeoutMs,
      closeBackgroundTabs: coerceBoolean(
        source.closeBackgroundTabs,
        DEFAULT_SETTINGS.closeBackgroundTabs
      ),
      refreshOnFinish: coerceBoolean(
        source.refreshOnFinish,
        DEFAULT_SETTINGS.refreshOnFinish
      ),
      customCancelSelector,
    };
  }

  /**
   * Picks a random integer delay (in milliseconds) within `[minMs, maxMs]`.
   * Randomizing within the configured window (default 1000-2000ms) keeps
   * requests throttled naturally between 1 and 2 seconds.
   *
   * @param {number} minMs
   * @param {number} maxMs
   * @param {() => number} [randomFn]
   * @returns {number}
   */
  function pickDelayMs(minMs, maxMs, randomFn = Math.random) {
    const low = Math.max(0, Math.round(Math.min(minMs, maxMs)));
    const high = Math.max(low, Math.round(Math.max(minMs, maxMs)));
    if (low === high) {
      return low;
    }
    const sample = Math.min(0.999999, Math.max(0, Number(randomFn()) || 0));
    return low + Math.floor(sample * (high - low + 1));
  }

  /**
   * Resolves the preferred Chrome storage area (`sync` when available, else `local`).
   *
   * @param {chrome.storage.StorageArea} [explicitArea]
   * @returns {chrome.storage.StorageArea | null}
   */
  function getStorageArea(explicitArea) {
    if (explicitArea) {
      return explicitArea;
    }
    if (typeof chrome !== 'undefined' && chrome.storage) {
      return chrome.storage.sync || chrome.storage.local || null;
    }
    return null;
  }

  /**
   * Loads and sanitizes the user's extension settings from storage.
   *
   * @param {chrome.storage.StorageArea} [storageArea]
   * @returns {Promise<typeof DEFAULT_SETTINGS>}
   */
  async function loadSettings(storageArea) {
    const area = getStorageArea(storageArea);
    if (!area) {
      return sanitizeSettings(DEFAULT_SETTINGS);
    }

    try {
      const stored = await area.get(Object.keys(DEFAULT_SETTINGS));
      return sanitizeSettings(stored);
    } catch (_error) {
      return sanitizeSettings(DEFAULT_SETTINGS);
    }
  }

  /**
   * Merges, validates, and persists updated settings.
   *
   * @param {Partial<typeof DEFAULT_SETTINGS>} partialSettings
   * @param {chrome.storage.StorageArea} [storageArea]
   * @returns {Promise<typeof DEFAULT_SETTINGS>}
   */
  async function saveSettings(partialSettings, storageArea) {
    const current = await loadSettings(storageArea);
    const next = sanitizeSettings({ ...current, ...partialSettings });
    const area = getStorageArea(storageArea);
    if (area) {
      await area.set(next);
    }
    return next;
  }

  /**
   * Restores all settings to `DEFAULT_SETTINGS`.
   *
   * @param {chrome.storage.StorageArea} [storageArea]
   * @returns {Promise<typeof DEFAULT_SETTINGS>}
   */
  async function resetSettings(storageArea) {
    const defaults = sanitizeSettings(DEFAULT_SETTINGS);
    const area = getStorageArea(storageArea);
    if (area) {
      await area.set(defaults);
    }
    return defaults;
  }

  /**
   * Subscribes to live settings updates so open tabs immediately reflect changes
   * saved on the Settings page.
   *
   * @param {(settings: typeof DEFAULT_SETTINGS) => void} onChange
   * @returns {() => void} Unsubscribe callback
   */
  function subscribeToSettingsChanges(onChange) {
    if (
      typeof chrome === 'undefined' ||
      !chrome.storage ||
      !chrome.storage.onChanged
    ) {
      return () => {};
    }

    const listener = async (_changes, areaName) => {
      if (areaName !== 'sync' && areaName !== 'local') {
        return;
      }
      const updated = await loadSettings();
      onChange(updated);
    };

    chrome.storage.onChanged.addListener(listener);
    return () => {
      chrome.storage.onChanged.removeListener(listener);
    };
  }

  UAS.Settings = Object.freeze({
    sanitizeSettings,
    pickDelayMs,
    loadSettings,
    saveSettings,
    resetSettings,
    subscribeToSettingsChanges,
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UAS.Settings;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
