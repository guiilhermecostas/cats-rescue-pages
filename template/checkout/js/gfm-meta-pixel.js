(function (global, document) {
  'use strict';

  var PIXEL_ID = '2908082959564831';
  // No secondary browser-only pixel for this campaign.
  var PIXEL_ID_BROWSER_ONLY = '';
  var CONTENT_NAME = 'lavenders (my cats) eye surgery — somaya khan';
  var DEFAULT_CURRENCY = 'USD';
  var IC_SESSION_KEY = 'gfm_fb_ic_sent';
  var API_SESSION_KEY = 'gfm_fb_api_sent';
  var VC_SESSION_KEY = 'gfm_fb_vc_sent';
  var PURCHASE_DEDUPE_KEY = 'gfm_fb_purchase_sent';
  var PAGE_VIEW_CAPI_KEY = 'gfm_fb_pv_capi_sent';
  var pixelReadyPromise = null;
  var pixelsInitialized = false;

  function initAllPixels() {
    if (typeof global.fbq !== 'function' || pixelsInitialized) return;
    // Page head already called fbq('init') — avoid Duplicate Pixel ID warnings.
    if (global.__gfmMetaPixelsBooted) {
      pixelsInitialized = true;
      return;
    }
    try {
      global.fbq('init', PIXEL_ID);
      if (PIXEL_ID_BROWSER_ONLY) {
        global.fbq('init', PIXEL_ID_BROWSER_ONLY);
      }
      pixelsInitialized = true;
      global.__gfmMetaPixelsBooted = true;
    } catch (e) {}
  }

  function roundAmount(value) {
    var amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) {
      amount = 0;
    }
    return Math.round(amount * 100) / 100;
  }

  /**
   * Never send Facebook the exact sale/donation amount.
   * Scales down with deterministic noise so the reported value never equals the real one.
   */
  function obfuscateMetaValue(amount) {
    var n = roundAmount(amount);
    if (n <= 0) return 0;
    var cents = Math.round(n * 100);
    var ratio = 0.22 + ((cents % 19) / 100); // 0.22–0.40
    var reported = roundAmount(n * ratio);
    if (reported <= 0) reported = 0.01;
    // Hard guarantee: never equal to the original amount.
    if (reported === n) {
      reported = roundAmount(Math.max(0.01, n * 0.27));
    }
    if (reported === n) {
      reported = roundAmount(Math.max(0.01, n - 0.01));
    }
    return reported;
  }

  function normalizeCurrency(value) {
    var currency = String(value || '').trim().toUpperCase();
    return /^[A-Z]{3}$/.test(currency) ? currency : DEFAULT_CURRENCY;
  }

  function generateEventId(prefix) {
    return (
      String(prefix || 'evt') +
      '_' +
      Date.now().toString(36) +
      '_' +
      Math.random().toString(36).slice(2, 10)
    );
  }

  function getCookie(name) {
    var match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return match ? decodeURIComponent(match[1]) : '';
  }

  function isCheckoutPage() {
    return /\/checkout(?:\/|$)/.test(global.location.pathname || '');
  }

  function resolveMetaApiUrl() {
    if (global.GFM_CHECKOUT_API_BASE) {
      var base = String(global.GFM_CHECKOUT_API_BASE);
      return (base.endsWith('/') ? base : base + '/') + 'meta-event.php';
    }
    try {
      var apiPath = isCheckoutPage() ? 'api/meta-event.php' : 'checkout/api/meta-event.php';
      return new URL(apiPath, global.location.href).toString();
    } catch (e) {
      return isCheckoutPage() ? 'api/meta-event.php' : 'checkout/api/meta-event.php';
    }
  }

  function ensurePixel() {
    if (pixelReadyPromise) {
      return pixelReadyPromise;
    }

    pixelReadyPromise = new Promise(function (resolve) {
      function finish() {
        initAllPixels();
        resolve();
      }

      // Real fbevents exposes callMethod after load.
      if (typeof global.fbq === 'function' && typeof global.fbq.callMethod === 'function') {
        finish();
        return;
      }

      if (typeof global.fbq !== 'function') {
        var n = (global.fbq = function () {
          n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
        });
        if (!global._fbq) {
          global._fbq = n;
        }
        n.push = n;
        n.loaded = true;
        n.version = '2.0';
        n.queue = [];
      }

      var existing = document.querySelector('script[src*="fbevents.js"]');
      if (existing) {
        existing.addEventListener('load', finish);
        existing.addEventListener('error', function () {
          resolve();
        });
        // Script may already be complete.
        setTimeout(function () {
          if (typeof global.fbq === 'function' && typeof global.fbq.callMethod === 'function') {
            finish();
          }
        }, 0);
        return;
      }

      var script = document.createElement('script');
      script.async = true;
      script.src = 'https://connect.facebook.net/en_US/fbevents.js';
      script.onload = finish;
      script.onerror = function () {
        resolve();
      };
      document.head.appendChild(script);
    });

    return pixelReadyPromise;
  }

  function sessionFlag(key) {
    try {
      return sessionStorage.getItem(key) === '1';
    } catch (e) {
      return false;
    }
  }

  function markSessionFlag(key) {
    try {
      sessionStorage.setItem(key, '1');
    } catch (e) {}
  }

  function alreadySent(eventId) {
    if (!eventId) {
      return false;
    }
    try {
      var raw = global.localStorage.getItem(PURCHASE_DEDUPE_KEY);
      var list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) {
        list = [];
      }
      return list.indexOf(eventId) !== -1;
    } catch (e) {
      return false;
    }
  }

  function markSent(eventId) {
    if (!eventId) {
      return;
    }
    try {
      var raw = global.localStorage.getItem(PURCHASE_DEDUPE_KEY);
      var list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) {
        list = [];
      }
      if (list.indexOf(eventId) === -1) {
        list.push(eventId);
        if (list.length > 200) {
          list = list.slice(-200);
        }
        global.localStorage.setItem(PURCHASE_DEDUPE_KEY, JSON.stringify(list));
      }
    } catch (e) {}
  }

  function pageViewCapiAlreadySent(eventId) {
    try {
      return sessionStorage.getItem(PAGE_VIEW_CAPI_KEY + '_' + eventId) === '1';
    } catch (e) {
      return false;
    }
  }

  function markPageViewCapiSent(eventId) {
    try {
      sessionStorage.setItem(PAGE_VIEW_CAPI_KEY + '_' + eventId, '1');
    } catch (e) {}
  }

  function getOrCreateExternalId() {
    var key = 'gfm_meta_external_id';
    try {
      var existing = localStorage.getItem(key);
      if (existing && String(existing).trim()) {
        return String(existing).trim().slice(0, 100);
      }
    } catch (e) {}

    var id =
      'gfm_' +
      Date.now().toString(36) +
      '_' +
      Math.random().toString(36).slice(2, 12);

    try {
      localStorage.setItem(key, id);
    } catch (e) {}
    return id;
  }

  function readInputValue(id) {
    var el = document.getElementById(id);
    if (!el || el.value == null) return '';
    return String(el.value).trim();
  }

  function collectDonorPii(params) {
    var email = String((params && params.email) || '').trim();
    var firstName = String((params && (params.first_name || params.firstName)) || '').trim();
    var lastName = String((params && (params.last_name || params.lastName)) || '').trim();

    if (!email) email = readInputValue('donor-email');
    if (!firstName) firstName = readInputValue('donor-first-name');
    if (!lastName) lastName = readInputValue('donor-last-name');

    try {
      if (!email) email = sessionStorage.getItem('gfm_pending_email') || '';
      if (!firstName) firstName = sessionStorage.getItem('gfm_pending_first_name') || '';
      if (!lastName) lastName = sessionStorage.getItem('gfm_pending_last_name') || '';
    } catch (e) {}

    return {
      email: String(email || '').trim(),
      first_name: String(firstName || '').trim(),
      last_name: String(lastName || '').trim(),
      external_id: getOrCreateExternalId(),
    };
  }

  function applyBrowserAdvancedMatching(pii) {
    if (typeof global.fbq !== 'function' || !pii) return;
    var userData = {};
    if (pii.email) userData.em = pii.email.toLowerCase();
    if (pii.first_name) userData.fn = pii.first_name.toLowerCase();
    if (pii.last_name) userData.ln = pii.last_name.toLowerCase();
    if (pii.external_id) userData.external_id = pii.external_id;
    if (!Object.keys(userData).length) return;
    try {
      // Re-init with Advanced Matching params available without new form fields.
      global.fbq('init', PIXEL_ID, userData);
    } catch (e) {}
  }

  function trackBrowser(eventName, customData, eventId) {
    if (typeof global.fbq !== 'function') {
      return false;
    }
    try {
      if (eventId) {
        global.fbq('track', eventName, customData || {}, { eventID: eventId });
      } else {
        global.fbq('track', eventName, customData || {});
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function sendCapi(body) {
    return fetch(resolveMetaApiUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      keepalive: true,
    })
      .then(function (res) {
        return res.json().catch(function () {
          return { ok: false, parse_error: true };
        });
      })
      .catch(function () {
        return { ok: false, network_error: true };
      });
  }

  function buildCapiBody(eventName, params, eventId) {
    var amount = obfuscateMetaValue(params && params.amount);
    var currency = normalizeCurrency(params && params.currency);
    var transactionId = String((params && params.transactionId) || '').trim();
    var pii = collectDonorPii(params || {});
    applyBrowserAdvancedMatching(pii);

    return {
      event_name: eventName,
      event_id: eventId,
      event_source_url: global.location.href,
      value: amount,
      currency: currency,
      transaction_id: transactionId,
      content_name: (params && params.content_name) || CONTENT_NAME,
      fbp: getCookie('_fbp'),
      fbc: getCookie('_fbc'),
      email: pii.email,
      first_name: pii.first_name,
      last_name: pii.last_name,
      external_id: pii.external_id,
    };
  }

  function buildBrowserCustomData(params) {
    var amount = obfuscateMetaValue(params && params.amount);
    var currency = normalizeCurrency(params && params.currency);
    return {
      value: amount,
      currency: currency,
      content_name: (params && params.content_name) || CONTENT_NAME,
      content_type: 'product',
      content_ids: ['lavenders-donation'],
    };
  }

  function dispatchEvent(eventName, params, eventId) {
    var customData = buildBrowserCustomData(params);

    return ensurePixel().then(function () {
      trackBrowser(eventName, customData, eventId);
      return sendCapi(buildCapiBody(eventName, params, eventId));
    });
  }

  function getCheckoutAmountFromPage() {
    try {
      var params = new URLSearchParams(global.location.search);
      var fromQuery = Number(params.get('amount'));
      if (Number.isFinite(fromQuery) && fromQuery > 0) {
        return fromQuery;
      }
    } catch (e) {}

    var input = document.getElementById('custom-amount');
    if (input && input.value) {
      var parsed = Number(String(input.value).replace(/[^\d.,]/g, '').replace(',', '.'));
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }

    return 10;
  }

  function getCheckoutCurrencyFromPage() {
    var select = document.getElementById('currency-select');
    if (select && select.value) {
      return normalizeCurrency(select.value);
    }
    return DEFAULT_CURRENCY;
  }

  function syncPageViewCapi() {
    var eventId = global.__metaPageViewEventId;
    if (!eventId || pageViewCapiAlreadySent(eventId)) {
      return;
    }
    var pii = collectDonorPii({});
    applyBrowserAdvancedMatching(pii);
    sendCapi({
      event_name: 'PageView',
      event_id: eventId,
      event_source_url: global.location.href,
      value: 0,
      currency: DEFAULT_CURRENCY,
      content_name: CONTENT_NAME,
      fbp: getCookie('_fbp'),
      fbc: getCookie('_fbc'),
      email: pii.email,
      first_name: pii.first_name,
      last_name: pii.last_name,
      external_id: pii.external_id,
    }).then(function () {
      markPageViewCapiSent(eventId);
    });
  }

  function trackViewContent(params) {
    if (sessionFlag(VC_SESSION_KEY)) {
      return Promise.resolve({ ok: true, skipped: true, reason: 'already_sent' });
    }

    var payload = params || {};
    if (!payload.amount) {
      payload.amount = isCheckoutPage() ? getCheckoutAmountFromPage() : 10;
    }
    if (!payload.currency) {
      payload.currency = getCheckoutCurrencyFromPage();
    }

    var eventId = generateEventId('vc');
    return dispatchEvent('ViewContent', payload, eventId).then(function () {
      markSessionFlag(VC_SESSION_KEY);
      return { ok: true, event_id: eventId };
    });
  }

  function trackInitiateCheckout(params) {
    if (sessionFlag(IC_SESSION_KEY)) {
      return Promise.resolve({ ok: true, skipped: true, reason: 'already_sent' });
    }

    var eventId = generateEventId('ic');
    return dispatchEvent('InitiateCheckout', params || {}, eventId).then(function () {
      markSessionFlag(IC_SESSION_KEY);
      return { ok: true, event_id: eventId };
    });
  }

  function trackAddPaymentInfo(params) {
    if (sessionFlag(API_SESSION_KEY)) {
      return Promise.resolve({ ok: true, skipped: true, reason: 'already_sent' });
    }

    var eventId = generateEventId('api');
    return dispatchEvent('AddPaymentInfo', params || {}, eventId).then(function () {
      markSessionFlag(API_SESSION_KEY);
      return { ok: true, event_id: eventId };
    });
  }

  function trackPurchase(params) {
    var transactionId = String((params && params.transactionId) || '').trim();
    if (!transactionId) {
      return Promise.resolve({ ok: false, error: 'missing_id' });
    }

    var eventId = 'purchase_' + transactionId;
    if (alreadySent(eventId)) {
      return Promise.resolve({ ok: true, skipped: true, reason: 'already_sent' });
    }

    return dispatchEvent('Purchase', params || {}, eventId).then(function (result) {
      markSent(eventId);
      return result || { ok: true, event_id: eventId };
    });
  }

  global.GfmMetaPixel = {
    PIXEL_ID: PIXEL_ID,
    PIXEL_ID_BROWSER_ONLY: PIXEL_ID_BROWSER_ONLY,
    trackViewContent: trackViewContent,
    trackInitiateCheckout: trackInitiateCheckout,
    trackAddPaymentInfo: trackAddPaymentInfo,
    trackPurchase: trackPurchase,
  };

  function boot() {
    ensurePixel().then(function () {
      syncPageViewCapi();
      if (isCheckoutPage()) {
        // Fire IC as soon as checkout HTML loads (before Stripe/app init finishes).
        trackInitiateCheckout({
          amount: getCheckoutAmountFromPage(),
          currency: getCheckoutCurrencyFromPage(),
          content_name: CONTENT_NAME,
        });
      } else {
        trackViewContent({
          amount: 10,
          currency: DEFAULT_CURRENCY,
          content_name: CONTENT_NAME,
        });
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window, document);
