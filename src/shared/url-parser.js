/**
 * Pure URL parsing and construction helpers for Amazon Subscribe & Save.
 *
 * Responsibilities:
 *   - Parse `subscriptionId` from an item's `data-edit-url` attribute.
 *   - Validate Amazon origins before constructing cancel URLs.
 *   - Build the canonical cancel-subscription URL for a given `subscriptionId`.
 */
(function initUrlParser(globalScope) {
  'use strict';

  const UAS = (globalScope.UAS = globalScope.UAS || {});
  const { URLS } = UAS.CONSTANTS;

  /**
   * Returns true when `origin` is an HTTPS Amazon.com origin
   * (either `https://amazon.com` or `https://<subdomain>.amazon.com`).
   *
   * @param {string} origin
   * @returns {boolean}
   */
  function isSafeAmazonOrigin(origin) {
    if (typeof origin !== 'string' || !origin.trim()) {
      return false;
    }

    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== 'https:') {
        return false;
      }
      const host = parsed.hostname.toLowerCase();
      return host === 'amazon.com' || host.endsWith('.amazon.com');
    } catch (_error) {
      return false;
    }
  }

  /**
   * Extracts the `subscriptionId` query parameter from a `data-edit-url` value.
   * Supports both relative paths (`/auto-deliveries/...`) and full URLs.
   *
   * @param {string | null | undefined} editUrl
   * @param {string} [baseOrigin]
   * @returns {string | null}
   */
  function extractSubscriptionId(editUrl, baseOrigin = URLS.DEFAULT_ORIGIN) {
    if (typeof editUrl !== 'string') {
      return null;
    }

    const trimmed = editUrl.trim();
    if (!trimmed) {
      return null;
    }

    // Step 1: Parse using the standard URL API so relative URLs and encoded
    // query parameters are decoded reliably.
    try {
      const safeBase = isSafeAmazonOrigin(baseOrigin)
        ? baseOrigin
        : URLS.DEFAULT_ORIGIN;
      const parsed = new URL(trimmed, safeBase);
      const id = parsed.searchParams.get('subscriptionId');
      if (id && id.trim()) {
        return id.trim();
      }
    } catch (_error) {
      // Fall through to regex extraction for malformed or partial query strings.
    }

    // Step 2: Fallback extraction in case `data-edit-url` is not a full RFC URL.
    const match = trimmed.match(/(?:^|[?&])subscriptionId=([^&#]+)/i);
    if (!match || !match[1]) {
      return null;
    }

    try {
      const decoded = decodeURIComponent(match[1]).trim();
      return decoded || null;
    } catch (_error) {
      return match[1].trim() || null;
    }
  }

  /**
   * Builds the background cancellation URL for a single subscription:
   *   https://amazon.com/auto-deliveries/cancelSubscription?clientName=mydHub&enableMydExperience=1&subscriptionId=%id%
   *
   * Preserves the caller's HTTPS Amazon origin (e.g. `https://www.amazon.com`)
   * when provided so existing session cookies match without an extra redirect.
   *
   * @param {string} subscriptionId
   * @param {string} [origin]
   * @returns {string}
   */
  function buildCancelSubscriptionUrl(subscriptionId, origin = URLS.DEFAULT_ORIGIN) {
    if (typeof subscriptionId !== 'string' || !subscriptionId.trim()) {
      throw new Error('A non-empty subscriptionId is required to build a cancel URL.');
    }

    const resolvedOrigin = isSafeAmazonOrigin(origin)
      ? new URL(origin).origin
      : URLS.DEFAULT_ORIGIN;

    const url = new URL(URLS.CANCEL_PATH, resolvedOrigin);
    url.searchParams.set('clientName', URLS.CANCEL_QUERY_PARAMS.clientName);
    url.searchParams.set(
      'enableMydExperience',
      URLS.CANCEL_QUERY_PARAMS.enableMydExperience
    );
    url.searchParams.set('subscriptionId', subscriptionId.trim());

    return url.toString();
  }

  UAS.UrlParser = Object.freeze({
    isSafeAmazonOrigin,
    extractSubscriptionId,
    buildCancelSubscriptionUrl,
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UAS.UrlParser;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
