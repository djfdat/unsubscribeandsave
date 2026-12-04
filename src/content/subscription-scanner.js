/**
 * Pure DOM scanner for discovering Amazon Subscribe & Save items inside
 * `.hub-subscriptions-amabot-slot`.
 *
 * Each subscription item contains a `div[data-edit-url]` whose URL includes
 * the `subscriptionId` query parameter. This module extracts and deduplicates
 * those items cleanly so the UI and cancellation runner operate on a stable list.
 */
(function initSubscriptionScanner(globalScope) {
  'use strict';

  const UAS = (globalScope.UAS = globalScope.UAS || {});
  const { SELECTORS, URLS } = UAS.CONSTANTS;
  const { extractSubscriptionId } = UAS.UrlParser;

  /**
   * Locates the Amazon Subscribe & Save list root container in `doc`.
   *
   * @param {Document} [doc]
   * @returns {Element | null}
   */
  function findSubscriptionListContainer(doc = document) {
    if (!doc || typeof doc.querySelector !== 'function') {
      return null;
    }
    return doc.querySelector(SELECTORS.SUBSCRIPTION_LIST);
  }

  /**
   * Scans `listContainer` for `div[data-edit-url]` elements (falling back to
   * any `[data-edit-url]` element) and returns deduplicated subscription items
   * in DOM order.
   *
   * @param {Element | null} listContainer
   * @param {string} [origin]
   * @returns {Array<{ subscriptionId: string, editUrl: string, element: Element }>}
   */
  function scanSubscriptions(listContainer, origin = URLS.DEFAULT_ORIGIN) {
    if (!listContainer || typeof listContainer.querySelectorAll !== 'function') {
      return [];
    }

    let candidates = Array.from(
      listContainer.querySelectorAll(SELECTORS.EDIT_URL_ITEM)
    );
    if (candidates.length === 0) {
      candidates = Array.from(
        listContainer.querySelectorAll(SELECTORS.EDIT_URL_FALLBACK)
      );
    }

    const seenIds = new Set();
    const items = [];

    for (const element of candidates) {
      const editUrl = element.getAttribute('data-edit-url');
      const subscriptionId = extractSubscriptionId(editUrl, origin);
      if (!subscriptionId || seenIds.has(subscriptionId)) {
        continue;
      }

      seenIds.add(subscriptionId);
      items.push({
        subscriptionId,
        editUrl: editUrl || '',
        element,
      });
    }

    return items;
  }

  UAS.SubscriptionScanner = Object.freeze({
    findSubscriptionListContainer,
    scanSubscriptions,
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UAS.SubscriptionScanner;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
