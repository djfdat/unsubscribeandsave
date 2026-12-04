<img src="assets/icon.svg" width="64" height="64" alt="Unsubscribe & Save">

# Unsubscribe & Save

A Manifest V3 browser extension for bulk-unsubscribing from Amazon Subscribe & Save items on `https://amazon.com/gp/subscribe-and-save/manager/viewsubscriptions`.

## How It Works

1. **Toolbar Injection**
   When the Amazon Subscribe & Save manager page loads, the extension locates `.hub-subscriptions-amabot-slot` and injects a **Bulk Unsubscribe** button right above the subscription list.
2. **Item Selection Mode**
   Clicking **Bulk Unsubscribe** keeps the same button anchored under your cursor (switching its label to **Cancel**) and enables **Select All**, **Deselect All**, and **Start Unsubscribe** (available when more than 1 item is selected). Every `div[data-edit-url]` item in the list becomes selectable, with its `subscriptionId` parsed from `data-edit-url` and all items selected by default (configurable in Settings).
3. **Throttled Background Cancellation**
   Clicking **Start Unsubscribe** opens a long-lived connection to the background service worker and processes each selected item one at a time in a background tab:
   - Opens `https://amazon.com/auto-deliveries/cancelSubscription?clientName=mydHub&enableMydExperience=1&subscriptionId=%id%` (preserving your active `amazon.com` origin).
   - Waits for the page to load, then pauses **1–2 seconds** (configurable).
   - Confirms cancellation on the page and closes the background tab.
   - Pauses **1–2 seconds** (configurable) before moving on to the next item.
4. **Live Progress, Instant Cancel & Auto-Refresh**
   A progress bar on the Subscribe & Save page displays the active step, completion percentage, and processed count. Clicking **Cancel** at any time immediately interrupts pending waits, closes any unsubmitted background tab, and skips remaining items. When the run completes or is cancelled, the page automatically refreshes to display your updated list of active subscriptions.

## Installation (Load Unpacked)

1. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
2. Enable **Developer mode** in the top right.
3. Click **Load unpacked** and select this repository folder.
4. Navigate to [Amazon Subscribe & Save](https://www.amazon.com/gp/subscribe-and-save/manager/viewsubscriptions).

## Settings Page

Open **Settings** directly from the injected toolbar on Amazon, from the extension's toolbar popup, or via **Extension options** in `chrome://extensions`:

- **Auto-select all items** (default: enabled)
- **Wait before cancelling item** min/max range in ms (default: `1000`–`2000` ms)
- **Wait before next item** min/max range in ms (default: `1000`–`2000` ms)
- **Background tab load timeout** in ms (default: `15000` ms)
- **Close background cancel tabs automatically** (default: enabled)
- **Refresh page when completed or cancelled** (default: enabled)
- **Custom cancel button CSS selector** (optional override if Amazon changes its cancel page markup)

## Project Structure

```text
manifest.json
assets/
  icon.svg
  icons/                        # 16/32/48/128 PNG extension icons
src/
  shared/
    constants.js                # Selectors, URL templates, defaults, message types
    url-parser.js               # subscriptionId extraction & cancel URL builder
    settings.js                 # Validation, delay randomization, chrome.storage sync
  background/
    cancel-page-script.js       # Self-contained confirm-cancel script injected into tabs
    cancellation-runner.js      # Throttled sequential state machine with AbortController
    service-worker.js           # MV3 service worker bridging Chrome tabs & runtime ports
  content/
    subscription-scanner.js     # DOM discovery for .hub-subscriptions-amabot-slot
    toolbar-ui.js               # Toolbar controls & live progress bar component
    manager-page.js             # Content script coordinator on the S&S manager page
    styles.css                  # Scoped `uas-` styles for toolbar & item selection
  options/
    options.html / .css / .js   # Extension Settings page
  popup/
    popup.html / .css / .js     # Extension toolbar popup
tests/
  run-tests.js                  # Unit & integration tests
```

## Running Tests

On macOS (using built-in JavaScriptCore):

```bash
/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc tests/run-tests.js
```

Or with Node.js:

```bash
node tests/run-tests.js
```
