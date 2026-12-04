/**
 * Self-contained DOM script injected into each background Amazon
 * `/auto-deliveries/cancelSubscription` tab via `chrome.scripting.executeScript`.
 *
 * IMPORTANT: Because `chrome.scripting.executeScript` serializes `func.toString()`,
 * `executeCancellationOnPage` must NOT depend on any outer-scope variables or helpers.
 */
(function initCancelPageScript(globalScope) {
  'use strict';

  const UAS = (globalScope.UAS = globalScope.UAS || {});

  /**
   * Locates and clicks the cancellation confirmation button on Amazon's
   * Subscribe & Save cancel page.
   *
   * Execution steps inside the cancel tab:
   *   1. Check whether the page already indicates the subscription was cancelled.
   *   2. Poll briefly (up to ~2.5s) for the confirmation button in case Amazon
   *      hydrates the form asynchronously after page load.
   *   3. Match using an optional user-provided CSS selector first, then known
   *      Amazon Subscribe & Save selectors, then accessible button labels while
   *      explicitly excluding "Keep" / "Go back" buttons.
   *   4. Click the confirmation button and return a structured result payload.
   *
   * @param {string} customSelector Optional CSS selector override from Settings.
   * @returns {Promise<{ status: 'clicked' | 'already_cancelled' | 'not_found' | 'error', label?: string, reason?: string }>}
   */
  async function executeCancellationOnPage(customSelector) {
    const POLL_TIMEOUT_MS = 2500;
    const POLL_INTERVAL_MS = 150;

    /** Returns normalized, single-space text for label matching. */
    function normalizeText(value) {
      return (value || '').replace(/\s+/g, ' ').trim();
    }

    /** Checks whether a DOM element is visible and interactive. */
    function isInteractable(element) {
      if (!element || element.disabled) {
        return false;
      }
      if (element.getAttribute('aria-disabled') === 'true') {
        return false;
      }
      const style = window.getComputedStyle(element);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.opacity === '0'
      ) {
        return false;
      }
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    /**
     * Resolves the human-visible label of a button/input, including Amazon's
     * AUI `.a-button` pattern where `<input class="a-button-input">` gets its
     * label from `aria-labelledby` or a sibling `.a-button-text` span.
     */
    function getAccessibleLabel(element) {
      const parts = [];

      const ariaLabel = element.getAttribute('aria-label');
      if (ariaLabel) {
        parts.push(ariaLabel);
      }

      const labelledBy = element.getAttribute('aria-labelledby');
      if (labelledBy) {
        for (const id of labelledBy.split(/\s+/)) {
          const refEl = document.getElementById(id);
          if (refEl && refEl.textContent) {
            parts.push(refEl.textContent);
          }
        }
      }

      if (typeof element.value === 'string' && element.value.trim()) {
        parts.push(element.value);
      }

      if (element.textContent && element.textContent.trim()) {
        parts.push(element.textContent);
      }

      const auiButton = element.closest('.a-button');
      if (auiButton) {
        const auiText = auiButton.querySelector('.a-button-text');
        if (auiText && auiText.textContent) {
          parts.push(auiText.textContent);
        }
      }

      return normalizeText(parts.join(' '));
    }

    /** Ensures we never click a "Keep my subscription" or "Go back" button. */
    const EXCLUDED_LABEL_PATTERN =
      /\b(keep|don'?t\s+cancel|do\s+not\s+cancel|go\s+back|back\s+to|never\s*mind|continue\s+subscription|skip\s+delivery)\b/i;

    /** Matches affirmative cancellation confirmation labels. */
    const POSITIVE_LABEL_PATTERN =
      /\b(cancel\s+(my\s+|this\s+)?subscription|confirm\s+cancel(?:lation)?|yes,?\s*cancel|end\s+(my\s+)?subscription)\b/i;

    /** Detects pages where the subscription is already cancelled. */
    function isAlreadyCancelledPage() {
      const bodyText = normalizeText(document.body ? document.body.innerText : '');
      return /your\s+subscription\s+(has\s+been|is\s+already)\s+cancel(?:l)?ed|this\s+subscription\s+has\s+already\s+been\s+cancel(?:l)?ed/i.test(
        bodyText
      );
    }

    /** Resolves an actionable clickable control from a matched element. */
    function resolveClickableControl(element) {
      if (!element) {
        return null;
      }
      if (
        element.matches('button, input[type="submit"], input[type="button"], a[href]')
      ) {
        return element;
      }
      const nested = element.querySelector(
        'input.a-button-input, button, input[type="submit"], input[type="button"], a[href]'
      );
      return nested || element;
    }

    /** Searches the current DOM for the cancellation confirmation control. */
    function findCancelConfirmButton() {
      // Priority 1: Explicit CSS selector configured by the user in Settings.
      if (typeof customSelector === 'string' && customSelector.trim()) {
        try {
          const customMatch = document.querySelector(customSelector.trim());
          const control = resolveClickableControl(customMatch);
          if (control && isInteractable(control)) {
            return control;
          }
        } catch (_selectorError) {
          // Ignore invalid user selector and continue with built-in heuristics.
        }
      }

      // Priority 2: Known Amazon Subscribe & Save cancel confirmation selectors.
      const knownSelectors = [
        '#cancelSubscriptionButton',
        '#confirm-cancel-subscription-button',
        '#confirmCancelButton',
        '[data-testid*="cancel-subscription" i]',
        '[data-action*="cancel-subscription" i] input.a-button-input',
        '[data-action*="cancel-subscription" i] button',
        'input[name="cancelSubscription"]',
        'input[name*="confirmCancel" i]',
        '[id*="confirmCancel" i] input.a-button-input',
        '[id*="confirmCancel" i] button',
        '[id*="cancelSubscription" i] input.a-button-input',
        '[id*="cancelSubscription" i] button',
        'form[action*="cancelSubscription" i] input[type="submit"]',
        'form[action*="cancelSubscription" i] button[type="submit"]',
      ];

      for (const selector of knownSelectors) {
        const matches = document.querySelectorAll(selector);
        for (const match of matches) {
          const control = resolveClickableControl(match);
          if (!control || !isInteractable(control)) {
            continue;
          }
          const label = getAccessibleLabel(control);
          if (label && EXCLUDED_LABEL_PATTERN.test(label)) {
            continue;
          }
          return control;
        }
      }

      // Priority 3: Accessible label scan across interactive controls.
      const interactiveCandidates = document.querySelectorAll(
        'input.a-button-input, button, input[type="submit"], input[type="button"], a.a-button-text, [role="button"]'
      );

      for (const candidate of interactiveCandidates) {
        if (!isInteractable(candidate)) {
          continue;
        }
        const label = getAccessibleLabel(candidate);
        if (!label || EXCLUDED_LABEL_PATTERN.test(label)) {
          continue;
        }
        if (POSITIVE_LABEL_PATTERN.test(label)) {
          return candidate;
        }
      }

      return null;
    }

    try {
      const deadline = Date.now() + POLL_TIMEOUT_MS;

      while (Date.now() <= deadline) {
        if (isAlreadyCancelledPage()) {
          return {
            status: 'already_cancelled',
            reason: 'Subscription was already cancelled.',
          };
        }

        const confirmButton = findCancelConfirmButton();
        if (confirmButton) {
          const label = getAccessibleLabel(confirmButton) || confirmButton.tagName;
          confirmButton.focus();
          confirmButton.click();
          return {
            status: 'clicked',
            label,
          };
        }

        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      }

      return {
        status: 'not_found',
        reason:
          'Could not locate the cancel confirmation button on the Amazon cancel page. You can specify a custom selector in Settings.',
      };
    } catch (error) {
      return {
        status: 'error',
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  UAS.CancelPageScript = Object.freeze({
    executeCancellationOnPage,
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = UAS.CancelPageScript;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
