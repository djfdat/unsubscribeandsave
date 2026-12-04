/**
 * Zero-dependency unit & integration test suite for Unsubscribe & Save.
 *
 * Runs directly on macOS JavaScriptCore (`jsc tests/run-tests.js`) or Node.js
 * (`node tests/run-tests.js`).
 */
(function runTestSuite(globalScope) {
  'use strict';

  // Minimal AbortController / AbortSignal polyfill for JavaScriptCore CLI,
  // which does not expose Web DOM globals like AbortController by default.
  if (typeof globalScope.AbortController === 'undefined') {
    class SimpleAbortSignal {
      constructor() {
        this.aborted = false;
        this._listeners = [];
      }
      addEventListener(type, fn) {
        if (type === 'abort') {
          this._listeners.push(fn);
        }
      }
      removeEventListener(type, fn) {
        if (type === 'abort') {
          this._listeners = this._listeners.filter((item) => item !== fn);
        }
      }
      _dispatchAbort() {
        if (this.aborted) return;
        this.aborted = true;
        const copy = this._listeners.slice();
        this._listeners = [];
        for (const fn of copy) {
          fn();
        }
      }
    }

    class SimpleAbortController {
      constructor() {
        this.signal = new SimpleAbortSignal();
      }
      abort() {
        this.signal._dispatchAbort();
      }
    }

    globalScope.AbortController = SimpleAbortController;
  }

  // Minimal URL / URLSearchParams polyfill for JavaScriptCore CLI if absent.
  if (typeof globalScope.URL === 'undefined') {
    class SimpleURLSearchParams {
      constructor(queryString = '') {
        this._entries = [];
        const clean = String(queryString).replace(/^\?/, '');
        if (clean) {
          for (const pair of clean.split('&')) {
            if (!pair) continue;
            const eq = pair.indexOf('=');
            const rawKey = eq >= 0 ? pair.slice(0, eq) : pair;
            const rawVal = eq >= 0 ? pair.slice(eq + 1) : '';
            this._entries.push([
              decodeURIComponent(rawKey.replace(/\+/g, ' ')),
              decodeURIComponent(rawVal.replace(/\+/g, ' ')),
            ]);
          }
        }
      }
      get(key) {
        const hit = this._entries.find(([k]) => k === key);
        return hit ? hit[1] : null;
      }
      set(key, value) {
        const strVal = String(value);
        const existingIndex = this._entries.findIndex(([k]) => k === key);
        if (existingIndex >= 0) {
          this._entries[existingIndex][1] = strVal;
        } else {
          this._entries.push([key, strVal]);
        }
      }
      toString() {
        return this._entries
          .map(
            ([k, v]) =>
              `${encodeURIComponent(k)}=${encodeURIComponent(v)}`
          )
          .join('&');
      }
    }

    class SimpleURL {
      constructor(input, base) {
        let full = String(input);
        if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(full)) {
          if (!base) {
            throw new TypeError(`Invalid URL: ${input}`);
          }
          const baseUrl = new SimpleURL(base);
          const sep = full.startsWith('/') ? '' : '/';
          full = `${baseUrl.origin}${sep}${full}`;
        }
        const match = full.match(
          /^([a-zA-Z][a-zA-Z0-9+.-]*:)\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/
        );
        if (!match) {
          throw new TypeError(`Invalid URL: ${input}`);
        }
        this.protocol = match[1].toLowerCase();
        this.host = match[2];
        this.hostname = this.host.split(':')[0].toLowerCase();
        this.origin = `${this.protocol}//${this.host}`;
        this.pathname = match[3] || '/';
        this.searchParams = new SimpleURLSearchParams(match[4] || '');
        this.hash = match[5] || '';
      }
      toString() {
        const qs = this.searchParams.toString();
        return `${this.origin}${this.pathname}${qs ? '?' + qs : ''}${this.hash}`;
      }
    }

    globalScope.URL = SimpleURL;
    globalScope.URLSearchParams = SimpleURLSearchParams;
  }

  // Load extension modules under test in the exact same order as the extension.
  if (typeof load === 'function') {
    // JavaScriptCore CLI (`jsc`)
    load('src/shared/constants.js');
    load('src/shared/url-parser.js');
    load('src/shared/settings.js');
    load('src/options/options-state.js');
    load('src/content/subscription-scanner.js');
    load('src/content/toolbar-ui.js');
    load('src/background/cancellation-runner.js');
  } else if (typeof require === 'function') {
    // Node.js
    require('../src/shared/constants.js');
    require('../src/shared/url-parser.js');
    require('../src/shared/settings.js');
    require('../src/options/options-state.js');
    require('../src/content/subscription-scanner.js');
    require('../src/content/toolbar-ui.js');
    require('../src/background/cancellation-runner.js');
  }

  const {
    UrlParser,
    Settings,
    OptionsState,
    SubscriptionScanner,
    ToolbarUI,
    CancellationRunner,
    CONSTANTS,
  } = globalScope.UAS;

  const log = typeof print === 'function' ? print : console.log;
  const tests = [];

  function test(name, fn) {
    tests.push({ name, fn });
  }

  function assertEqual(actual, expected, message = '') {
    if (actual !== expected) {
      throw new Error(
        `${message ? message + ': ' : ''}Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
      );
    }
  }

  function assertDeepEqual(actual, expected, message = '') {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) {
      throw new Error(
        `${message ? message + ': ' : ''}Expected ${b}, got ${a}`
      );
    }
  }

  function assert(condition, message = 'Assertion failed') {
    if (!condition) {
      throw new Error(message);
    }
  }

  // --- URL Parser Tests ---

  test('extractSubscriptionId parses relative and absolute data-edit-url values', () => {
    assertEqual(
      UrlParser.extractSubscriptionId(
        '/auto-deliveries/subscriptionDetails?foo=1&subscriptionId=SUB-12345&bar=2',
        'https://www.amazon.com'
      ),
      'SUB-12345'
    );
    assertEqual(
      UrlParser.extractSubscriptionId(
        'https://amazon.com/gp/subscribe-and-save/edit?subscriptionId=ABC_987%2F1'
      ),
      'ABC_987/1'
    );
    assertEqual(UrlParser.extractSubscriptionId(''), null);
    assertEqual(UrlParser.extractSubscriptionId('/no-param-here'), null);
  });

  test('buildCancelSubscriptionUrl builds canonical cancel URL and rejects unsafe origins', () => {
    assertEqual(
      UrlParser.buildCancelSubscriptionUrl('SUB-42'),
      'https://amazon.com/auto-deliveries/cancelSubscription?clientName=mydHub&enableMydExperience=1&subscriptionId=SUB-42'
    );
    assertEqual(
      UrlParser.buildCancelSubscriptionUrl('SUB-42', 'https://www.amazon.com'),
      'https://www.amazon.com/auto-deliveries/cancelSubscription?clientName=mydHub&enableMydExperience=1&subscriptionId=SUB-42'
    );
    assertEqual(
      UrlParser.buildCancelSubscriptionUrl('SUB-42', 'https://evil.example.com'),
      'https://amazon.com/auto-deliveries/cancelSubscription?clientName=mydHub&enableMydExperience=1&subscriptionId=SUB-42'
    );
  });

  // --- Settings Tests ---

  test('sanitizeSettings enforces defaults, clamps bounds, and swaps inverted min/max', () => {
    const defaults = Settings.sanitizeSettings({});
    assertEqual(defaults.autoSelectAll, true);
    assertEqual(defaults.preCancelDelayMinMs, 1000);
    assertEqual(defaults.preCancelDelayMaxMs, 2000);
    assertEqual(defaults.postCancelDelayMinMs, 1000);
    assertEqual(defaults.postCancelDelayMaxMs, 2000);
    assertEqual(defaults.closeBackgroundTabs, true);
    assertEqual(defaults.refreshOnFinish, true);

    const sanitized = Settings.sanitizeSettings({
      autoSelectAll: false,
      preCancelDelayMinMs: 2500,
      preCancelDelayMaxMs: 1200,
      postCancelDelayMinMs: -500,
      postCancelDelayMaxMs: 999999,
      tabLoadTimeoutMs: 500,
      customCancelSelector: '  #cancelSubscriptionButton  ',
    });

    assertEqual(sanitized.autoSelectAll, false);
    assertEqual(sanitized.preCancelDelayMinMs, 1200);
    assertEqual(sanitized.preCancelDelayMaxMs, 2500);
    assertEqual(sanitized.postCancelDelayMinMs, 0);
    assertEqual(sanitized.postCancelDelayMaxMs, 30000);
    assertEqual(sanitized.tabLoadTimeoutMs, 3000);
    assertEqual(sanitized.customCancelSelector, '#cancelSubscriptionButton');
  });

  test('pickDelayMs stays within [min, max] bounds', () => {
    assertEqual(Settings.pickDelayMs(1000, 2000, () => 0), 1000);
    assertEqual(Settings.pickDelayMs(1000, 2000, () => 0.999999), 2000);
    assertEqual(Settings.pickDelayMs(1500, 1500, () => 0.5), 1500);
  });

  test('settings load/save/reset round-trip with storage area', async () => {
    const store = {};
    const mockStorage = {
      async get(keys) {
        const result = {};
        for (const k of keys) {
          if (Object.prototype.hasOwnProperty.call(store, k)) {
            result[k] = store[k];
          }
        }
        return result;
      },
      async set(values) {
        Object.assign(store, values);
      },
    };

    const saved = await Settings.saveSettings(
      { autoSelectAll: false, preCancelDelayMinMs: 1500 },
      mockStorage
    );
    assertEqual(saved.autoSelectAll, false);
    assertEqual(saved.preCancelDelayMinMs, 1500);

    const reloaded = await Settings.loadSettings(mockStorage);
    assertEqual(reloaded.autoSelectAll, false);
    assertEqual(reloaded.preCancelDelayMinMs, 1500);

    const reset = await Settings.resetSettings(mockStorage);
    assertEqual(reset.autoSelectAll, true);
    assertEqual(reset.preCancelDelayMinMs, 1000);
  });

  // --- Options Page State Tests ---

  test('evaluateOptionsState tracks per-item dirty and non-default states accurately', () => {
    const defaults = CONSTANTS.DEFAULT_SETTINGS;

    // 1. Clean default baseline: Save disabled, no Undo arrows, no Reset buttons.
    const clean = OptionsState.evaluateOptionsState(
      { ...defaults },
      { ...defaults },
      defaults
    );
    assertEqual(clean.isDirty, false);
    assertEqual(clean.hasAnyNonDefault, false);
    assertEqual(clean.items.autoSelectAll.isDirty, false);
    assertEqual(clean.items.autoSelectAll.isNonDefault, false);

    // 2. Editing one range value marks only that item dirty & non-default.
    const edited = OptionsState.evaluateOptionsState(
      { ...defaults, preCancelDelayMinMs: 1500 },
      { ...defaults },
      defaults
    );
    assertEqual(edited.isDirty, true);
    assertEqual(edited.items.preCancelDelay.isDirty, true);
    assertEqual(edited.items.preCancelDelay.isNonDefault, true);
    assertEqual(edited.items.postCancelDelay.isDirty, false);
    assertEqual(edited.items.postCancelDelay.isNonDefault, false);

    // 3. Saved non-default setting: Save disabled & no Undo, but Reset to default shown.
    const savedCustom = { ...defaults, autoSelectAll: false };
    const savedState = OptionsState.evaluateOptionsState(
      { ...savedCustom },
      savedCustom,
      defaults
    );
    assertEqual(savedState.isDirty, false);
    assertEqual(savedState.hasAnyNonDefault, true);
    assertEqual(savedState.items.autoSelectAll.isDirty, false);
    assertEqual(savedState.items.autoSelectAll.isNonDefault, true);

    // 4. Resetting that item to default in draft: dirty (Save & Undo shown), not non-default.
    const resetInDraft = OptionsState.evaluateOptionsState(
      { ...savedCustom, autoSelectAll: true },
      savedCustom,
      defaults
    );
    assertEqual(resetInDraft.isDirty, true);
    assertEqual(resetInDraft.items.autoSelectAll.isDirty, true);
    assertEqual(resetInDraft.items.autoSelectAll.isNonDefault, false);

    // 5. Cleared numeric input counts as dirty so Undo arrow is available.
    const clearedNumber = OptionsState.evaluateOptionsState(
      { ...defaults, tabLoadTimeoutMs: '' },
      { ...defaults },
      defaults
    );
    assertEqual(clearedNumber.isDirty, true);
    assertEqual(clearedNumber.items.tabLoadTimeoutMs.isDirty, true);
    assertEqual(clearedNumber.items.tabLoadTimeoutMs.isNonDefault, true);
  });

  // --- Subscription Scanner Tests ---

  test('scanSubscriptions extracts unique subscription IDs from div[data-edit-url]', () => {
    const makeDiv = (url) => ({
      getAttribute(attr) {
        return attr === 'data-edit-url' ? url : null;
      },
    });

    const mockContainer = {
      querySelectorAll(selector) {
        assertEqual(selector, CONSTANTS.SELECTORS.EDIT_URL_ITEM);
        return [
          makeDiv('/auto-deliveries/edit?subscriptionId=ID-1&x=1'),
          makeDiv('/auto-deliveries/edit?subscriptionId=ID-1&duplicate=true'),
          makeDiv('/auto-deliveries/edit?missingId=true'),
          makeDiv('https://www.amazon.com/auto-deliveries/edit?subscriptionId=ID-2'),
        ];
      },
    };

    const items = SubscriptionScanner.scanSubscriptions(
      mockContainer,
      'https://www.amazon.com'
    );
    assertEqual(items.length, 2);
    assertEqual(items[0].subscriptionId, 'ID-1');
    assertEqual(items[1].subscriptionId, 'ID-2');
  });

  // --- ToolbarUI Button State Tests ---

  test('ToolbarUI disables Start Unsubscribe, Select All, and Deselect All outside selection mode and requires >1 item to start', () => {
    const createFakeElement = (tagName) => ({
      tagName: tagName.toUpperCase(),
      id: '',
      className: '',
      type: '',
      textContent: '',
      title: '',
      hidden: false,
      disabled: false,
      style: {},
      children: [],
      attributes: {},
      classList: {
        _set: new Set(),
        add(...names) {
          names.forEach((n) => this._set.add(n));
        },
        remove(...names) {
          names.forEach((n) => this._set.delete(n));
        },
      },
      setAttribute(k, v) {
        this.attributes[k] = String(v);
      },
      addEventListener() {},
      append(...nodes) {
        this.children.push(...nodes);
      },
    });

    const prevDocument = globalScope.document;
    globalScope.document = {
      createElement: createFakeElement,
      getElementById: () => null,
    };

    try {
      const ui = new ToolbarUI.ToolbarUI({
        onPrimaryAction: () => {},
        onStartUnsubscribe: () => {},
        onSelectAll: () => {},
        onUnselectAll: () => {},
        onOpenSettings: () => {},
      });

      const { primaryBtn, startBtn, selectAllBtn, unselectAllBtn } = ui.elements;

      // Idle state (initial): only Bulk Unsubscribe is enabled.
      assertEqual(primaryBtn.disabled, false);
      assertEqual(startBtn.disabled, true, 'Start Unsubscribe disabled initially');
      assertEqual(selectAllBtn.disabled, true, 'Select All disabled initially');
      assertEqual(unselectAllBtn.disabled, true, 'Deselect All disabled initially');
      assertEqual(unselectAllBtn.textContent, 'Deselect All');

      // Selection mode with 0 selected: Select All enabled, Start & Deselect disabled.
      ui.setSelectionMode(0, 3);
      assertEqual(startBtn.disabled, true, 'Start disabled when 0 selected');
      assertEqual(selectAllBtn.disabled, false, 'Select All enabled when 0 of 3 selected');
      assertEqual(unselectAllBtn.disabled, true, 'Deselect All disabled when 0 selected');

      // Selection mode with 1 selected: Start STILL disabled (>1 required).
      ui.setSelectionMode(1, 3);
      assertEqual(startBtn.disabled, true, 'Start disabled when only 1 item selected');
      assertEqual(selectAllBtn.disabled, false);
      assertEqual(unselectAllBtn.disabled, false);

      // Selection mode with 2 selected: Start enabled (2 > 1).
      ui.setSelectionMode(2, 3);
      assertEqual(startBtn.disabled, false, 'Start enabled when >1 item selected');
      assertEqual(selectAllBtn.disabled, false);
      assertEqual(unselectAllBtn.disabled, false);

      // Selection mode with all 3 selected: Start enabled, Select All disabled, Deselect enabled.
      ui.setSelectionMode(3, 3);
      assertEqual(startBtn.disabled, false);
      assertEqual(selectAllBtn.disabled, true);
      assertEqual(unselectAllBtn.disabled, false);

      // Running mode: Start, Select All, and Deselect All all disabled again.
      ui.setRunningMode(3);
      assertEqual(primaryBtn.disabled, false);
      assertEqual(startBtn.disabled, true, 'Start disabled while running');
      assertEqual(selectAllBtn.disabled, true, 'Select All disabled while running');
      assertEqual(unselectAllBtn.disabled, true, 'Deselect All disabled while running');

      // Back to idle mode: Start, Select All, and Deselect All remain disabled.
      ui.setIdleMode();
      assertEqual(primaryBtn.disabled, false);
      assertEqual(startBtn.disabled, true, 'Start disabled back in idle');
      assertEqual(selectAllBtn.disabled, true, 'Select All disabled back in idle');
      assertEqual(unselectAllBtn.disabled, true, 'Deselect All disabled back in idle');
    } finally {
      globalScope.document = prevDocument;
    }
  });

  // --- Cancellation Runner Tests ---

  test('CancellationRunner executes strict one-at-a-time throttled sequence', async () => {
    const events = [];
    const progressSnapshots = [];
    let nextTabId = 100;

    const runner = new CancellationRunner.CancellationRunner({
      tabController: {
        async openTab(url) {
          const tabId = nextTabId++;
          events.push(`open:${tabId}:${url}`);
          return tabId;
        },
        async waitForTabLoad(tabId) {
          events.push(`load:${tabId}`);
        },
        async cancelOnTab(tabId) {
          events.push(`cancel:${tabId}`);
          return { status: 'clicked', label: 'Cancel my subscription' };
        },
        async closeTab(tabId) {
          events.push(`close:${tabId}`);
        },
      },
      sleep: async (ms) => {
        events.push(`sleep:${ms}`);
      },
      pickDelay: (min, max) => Math.round((min + max) / 2),
      onProgress: (snap) => progressSnapshots.push(snap),
    });

    const summary = await runner.run({
      subscriptionIds: ['SUB-A', 'SUB-B'],
      origin: 'https://amazon.com',
      settings: {
        preCancelDelayMinMs: 1000,
        preCancelDelayMaxMs: 2000,
        postCancelDelayMinMs: 1200,
        postCancelDelayMaxMs: 1800,
      },
    });

    assertEqual(summary.status, 'completed');
    assertEqual(summary.total, 2);
    assertEqual(summary.processed, 2);
    assertEqual(summary.succeeded, 2);
    assertEqual(summary.failed, 0);

    assertDeepEqual(events, [
      'open:100:https://amazon.com/auto-deliveries/cancelSubscription?clientName=mydHub&enableMydExperience=1&subscriptionId=SUB-A',
      'load:100',
      'sleep:1500',
      'cancel:100',
      'close:100',
      'sleep:1500',
      'open:101:https://amazon.com/auto-deliveries/cancelSubscription?clientName=mydHub&enableMydExperience=1&subscriptionId=SUB-B',
      'load:101',
      'sleep:1500',
      'cancel:101',
      'close:101',
    ]);

    const finalProgress = progressSnapshots[progressSnapshots.length - 1];
    assertEqual(finalProgress.phase, CONSTANTS.PHASES.COMPLETED);
    assertEqual(finalProgress.percent, 100);
  });

  test('CancellationRunner aborts during pre-cancel wait without cancelling the item or opening remaining items', async () => {
    const events = [];
    let runner;

    runner = new CancellationRunner.CancellationRunner({
      tabController: {
        async openTab(url) {
          events.push(`open:${url}`);
          return 201;
        },
        async waitForTabLoad(tabId) {
          events.push(`load:${tabId}`);
        },
        async cancelOnTab(tabId) {
          events.push(`cancel:${tabId}`);
          return { status: 'clicked' };
        },
        async closeTab(tabId) {
          events.push(`close:${tabId}`);
        },
      },
      sleep: async (_ms, signal) => {
        // Simulate user clicking Cancel while waiting before cancellation.
        runner.cancel();
        if (signal.aborted) {
          throw new CancellationRunner.AbortError();
        }
      },
    });

    const summary = await runner.run({
      subscriptionIds: ['SUB-1', 'SUB-2', 'SUB-3'],
      origin: 'https://amazon.com',
    });

    assertEqual(summary.status, 'cancelled');
    assertEqual(summary.processed, 0);
    assertEqual(summary.succeeded, 0);
    assert(
      !events.some((e) => e.startsWith('cancel:')),
      'No item should have been cancelled after aborting during pre-cancel wait'
    );
    assert(
      events.includes('close:201'),
      'Open background tab must be closed on abort'
    );
    assertEqual(
      events.filter((e) => e.startsWith('open:')).length,
      1,
      'Remaining queued items must not be opened after cancel'
    );
  });

  test('CancellationRunner aborts during post-cancel wait and skips remaining items', async () => {
    const opened = [];
    let sleepCalls = 0;
    let runner;

    runner = new CancellationRunner.CancellationRunner({
      tabController: {
        async openTab(url) {
          opened.push(url);
          return 300 + opened.length;
        },
        async waitForTabLoad() {},
        async cancelOnTab() {
          return { status: 'clicked' };
        },
        async closeTab() {},
      },
      sleep: async (_ms, signal) => {
        sleepCalls += 1;
        // 1st sleep is pre-cancel for item 1; 2nd sleep is post-cancel wait before item 2.
        if (sleepCalls === 2) {
          runner.cancel();
          if (signal.aborted) {
            throw new CancellationRunner.AbortError();
          }
        }
      },
    });

    const summary = await runner.run({
      subscriptionIds: ['SUB-1', 'SUB-2', 'SUB-3'],
      origin: 'https://amazon.com',
    });

    assertEqual(summary.status, 'cancelled');
    assertEqual(summary.processed, 1);
    assertEqual(summary.succeeded, 1);
    assertEqual(opened.length, 1);
  });

  test('CancellationRunner tracks unconfirmed items as failed without halting queue', async () => {
    let call = 0;
    const runner = new CancellationRunner.CancellationRunner({
      tabController: {
        async openTab() {
          return 400 + ++call;
        },
        async waitForTabLoad() {},
        async cancelOnTab(tabId) {
          return tabId === 401
            ? { status: 'not_found', reason: 'Missing button' }
            : { status: 'already_cancelled' };
        },
        async closeTab() {},
      },
      sleep: async () => {},
    });

    const summary = await runner.run({
      subscriptionIds: ['SUB-X', 'SUB-Y'],
      origin: 'https://amazon.com',
    });

    assertEqual(summary.status, 'completed');
    assertEqual(summary.processed, 2);
    assertEqual(summary.succeeded, 1);
    assertEqual(summary.failed, 1);
  });

  // Execute all tests sequentially and report results.
  (async function executeAll() {
    let passed = 0;
    let failed = 0;

    for (const entry of tests) {
      try {
        await entry.fn();
        passed += 1;
        log(`PASS: ${entry.name}`);
      } catch (error) {
        failed += 1;
        log(`FAIL: ${entry.name}\n  ${error && error.stack ? error.stack : error}`);
      }
    }

    log(`\nResults: ${passed} passed, ${failed} failed.`);
    if (failed > 0) {
      if (typeof quit === 'function') {
        quit(1);
      } else if (typeof process !== 'undefined' && process.exit) {
        process.exit(1);
      }
    }
  })();
})(typeof globalThis !== 'undefined' ? globalThis : this);
