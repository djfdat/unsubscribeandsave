/**
 * Extension toolbar popup controller: shows active delay/selection defaults
 * and provides quick navigation to the Amazon Subscribe & Save page or Settings.
 */
(function initPopup() {
  'use strict';

  const { URLS } = window.UAS.CONSTANTS;
  const { loadSettings } = window.UAS.Settings;

  const autoSelectEl = document.getElementById('summary-autoselect');
  const preCancelEl = document.getElementById('summary-precancel');
  const postCancelEl = document.getElementById('summary-postcancel');
  const openManagerBtn = document.getElementById('open-manager-btn');
  const openSettingsBtn = document.getElementById('open-settings-btn');

  /** Formats a millisecond delay range into concise seconds (e.g. "1.0–2.0s"). */
  function formatRangeSeconds(minMs, maxMs) {
    const low = (minMs / 1000).toFixed(1);
    const high = (maxMs / 1000).toFixed(1);
    return low === high ? `${low}s` : `${low}–${high}s`;
  }

  openManagerBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: URLS.MANAGER_PAGE });
    window.close();
  });

  openSettingsBtn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });

  async function init() {
    const settings = await loadSettings();
    autoSelectEl.textContent = settings.autoSelectAll ? 'On' : 'Off';
    preCancelEl.textContent = formatRangeSeconds(
      settings.preCancelDelayMinMs,
      settings.preCancelDelayMaxMs
    );
    postCancelEl.textContent = formatRangeSeconds(
      settings.postCancelDelayMinMs,
      settings.postCancelDelayMaxMs
    );
  }

  init();
})();
