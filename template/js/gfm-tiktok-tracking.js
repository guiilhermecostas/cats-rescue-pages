(function (global, document) {
  var PIXEL_ID = '7579687755546951698';
  var ACCESS_TOKEN = 'LzIm8wtSnjrM5u2O2QurbdaHJO18KuuDC3eg';
  var CAMPAIGN_NAME = 'lavenders (my cats) eye surgery';
  var CAMPAIGN_ID = 'lavenders-eye-surgery';
  var PURCHASE_DEDUPE_KEY = 'gfm_tt_purchase_sent';
  var INITIATE_SESSION_KEY = 'gfm_tt_initiate_sent';
  var VIEW_CONTENT_SESSION_KEY = 'gfm_tt_view_content_sent';
  var MAX_DEDUPE = 500;
  var readyPromise = null;

  function isCheckoutPage() {
    return /\/checkout(?:\/|$)/.test(global.location.pathname);
  }

  function roundAmount(value) {
    var amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) amount = 0;
    return Math.round(amount * 100) / 100;
  }

  function normalizeCurrency(value) {
    var currency = String(value || '').trim().toUpperCase();
    return /^[A-Z]{3}$/.test(currency) ? currency : 'USD';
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

  function buildPayload(params) {
    var amount = roundAmount(params && params.amount);
    var currency = normalizeCurrency(params && params.currency);
    var contentName = (params && params.content_name) || CAMPAIGN_NAME;
    var contentId = (params && params.content_id) || CAMPAIGN_ID;
    var payload = {
      value: amount,
      currency: currency,
      content_type: 'product',
      content_name: contentName,
      content_id: contentId,
      contents: [
        {
          content_id: contentId,
          content_type: 'product',
          content_name: contentName,
          quantity: 1,
          price: amount,
        },
      ],
    };

    if (params && params.description) payload.description = params.description;
    if (params && params.query) payload.query = params.query;
    if (params && params.button_name) payload.button_name = params.button_name;
    if (params && params.event_id) payload.event_id = params.event_id;

    return payload;
  }

  function readDedupe() {
    try {
      var raw = global.localStorage.getItem(PURCHASE_DEDUPE_KEY);
      var data = raw ? JSON.parse(raw) : {};
      return typeof data === 'object' && data ? data : {};
    } catch (e) {
      return {};
    }
  }

  function alreadySent(eventId) {
    return !!readDedupe()[eventId];
  }

  function markSent(eventId) {
    try {
      var data = readDedupe();
      data[eventId] = Date.now();
      var keys = Object.keys(data);
      if (keys.length > MAX_DEDUPE) {
        keys
          .sort(function (a, b) {
            return data[a] - data[b];
          })
          .slice(0, keys.length - MAX_DEDUPE)
          .forEach(function (key) {
            delete data[key];
          });
      }
      global.localStorage.setItem(PURCHASE_DEDUPE_KEY, JSON.stringify(data));
    } catch (e) {}
  }

  function isPixelLoaded() {
    return !!(global.ttq && global.ttq._i && global.ttq._i[PIXEL_ID]);
  }

  function ensurePixel() {
    if (readyPromise) return readyPromise;

    readyPromise = new Promise(function (resolve) {
      if (isPixelLoaded()) {
        resolve(global.ttq);
        return;
      }

      if (global.ttq && typeof global.ttq.load === 'function') {
        try {
          global.ttq.load(PIXEL_ID);
          global.ttq.page();
        } catch (e) {}
        resolve(global.ttq);
        return;
      }

      !(function (w, d, t) {
        w.TiktokAnalyticsObject = t;
        var ttq = (w[t] = w[t] || []);
        ttq.methods = [
          'page',
          'track',
          'identify',
          'instances',
          'debug',
          'on',
          'off',
          'once',
          'ready',
          'alias',
          'group',
          'enableCookie',
          'disableCookie',
          'holdConsent',
          'revokeConsent',
          'grantConsent',
        ];
        ttq.setAndDefer = function (target, method) {
          target[method] = function () {
            target.push([method].concat(Array.prototype.slice.call(arguments, 0)));
          };
        };
        for (var i = 0; i < ttq.methods.length; i++) {
          ttq.setAndDefer(ttq, ttq.methods[i]);
        }
        ttq.instance = function (id) {
          var instance = ttq._i[id] || [];
          for (var j = 0; j < ttq.methods.length; j++) {
            ttq.setAndDefer(instance, ttq.methods[j]);
          }
          return instance;
        };
        ttq.load = function (id, options) {
          var url = 'https://analytics.tiktok.com/i18n/pixel/events.js';
          var partner = options && options.partner;
          ttq._i = ttq._i || {};
          ttq._i[id] = [];
          ttq._i[id]._u = url;
          ttq._t = ttq._t || {};
          ttq._t[id] = +new Date();
          ttq._o = ttq._o || {};
          ttq._o[id] = options || {};
          var script = d.createElement('script');
          script.type = 'text/javascript';
          script.async = true;
          script.src = url + '?sdkid=' + id + '&lib=' + t;
          var firstScript = d.getElementsByTagName('script')[0];
          firstScript.parentNode.insertBefore(script, firstScript);
          return partner;
        };

        ttq.load(PIXEL_ID);
        ttq.page();
      })(global, document, 'ttq');

      resolve(global.ttq);
    });

    return readyPromise;
  }

  function track(eventName, params) {
    return ensurePixel().then(function () {
      if (!global.ttq || typeof global.ttq.track !== 'function') return;
      global.ttq.track(eventName, params || {});
    });
  }

  function sessionOnce(key) {
    try {
      if (sessionStorage.getItem(key) === '1') return true;
      sessionStorage.setItem(key, '1');
      return false;
    } catch (e) {
      return false;
    }
  }

  function getCheckoutAmountFromPage() {
    try {
      var params = new URLSearchParams(global.location.search);
      var fromQuery = Number(params.get('amount'));
      if (Number.isFinite(fromQuery) && fromQuery > 0) return fromQuery;
    } catch (e) {}

    var input = document.getElementById('custom-amount');
    if (input && input.value) {
      var parsed = Number(String(input.value).replace(/[^\d.,]/g, '').replace(',', '.'));
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }

    return 5;
  }

  function getCheckoutCurrencyFromPage() {
    var select = document.getElementById('currency-select');
    if (select && select.value) {
      return normalizeCurrency(select.value);
    }
      return 'USD';
  }

  function trackViewContent(params) {
    if (sessionOnce(VIEW_CONTENT_SESSION_KEY)) {
      return Promise.resolve({ ok: true, skipped: true, reason: 'already_sent' });
    }
    var payload = buildPayload(params);
    payload.event_id = payload.event_id || generateEventId('view');
    return track('ViewContent', payload);
  }

  function trackClickButton(params) {
    var payload = buildPayload(params);
    payload.event_id = generateEventId('click');
    payload.button_name = (params && params.button_name) || 'Donate now';
    return track('ClickButton', payload);
  }

  function trackAddToCart(params) {
    var payload = buildPayload(params);
    payload.event_id = generateEventId('cart');
    return track('AddToCart', payload);
  }

  function trackInitiateCheckout(params) {
    if (sessionOnce(INITIATE_SESSION_KEY)) {
      return Promise.resolve({ ok: true, skipped: true, reason: 'already_sent' });
    }
    var payload = buildPayload(params);
    payload.event_id = payload.event_id || generateEventId('checkout');
    return track('InitiateCheckout', payload);
  }

  function trackAddPaymentInfo(params) {
    var payload = buildPayload(params);
    payload.event_id = generateEventId('payment_info');
    return track('AddPaymentInfo', payload);
  }

  function trackSubmitForm(params) {
    var payload = buildPayload(params);
    payload.event_id = generateEventId('submit');
    return track('SubmitForm', payload);
  }

  function trackCompletePayment(params) {
    return trackPurchase(params);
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

    var payload = buildPayload(params);
    payload.order_id = transactionId;
    payload.event_id = eventId;

    return track('Purchase', payload).then(function () {
      markSent(eventId);
      track('CompletePayment', payload);
      return { ok: true };
    });
  }

  function identifyUser(params) {
    if (!params || (!params.email && !params.phone)) return Promise.resolve();
    return ensurePixel().then(function () {
      if (!global.ttq || typeof global.ttq.identify !== 'function') return;
      var data = {};
      if (params.email) data.email = String(params.email).trim().toLowerCase();
      if (params.phone) data.phone_number = String(params.phone).trim();
      global.ttq.identify(data);
    });
  }

  function firePageEvents() {
    var amount = getCheckoutAmountFromPage();
    var base = {
      amount: amount,
      currency: getCheckoutCurrencyFromPage(),
      content_name: CAMPAIGN_NAME,
      content_id: CAMPAIGN_ID,
    };

    trackViewContent(base);

    if (isCheckoutPage()) {
      trackInitiateCheckout(base);
    }
  }

  function bindLandingDonateClicks() {
    if (isCheckoutPage()) return;

    document.addEventListener(
      'click',
      function (ev) {
        var link = ev.target.closest('a[href*="checkout"]');
        if (!link) return;
        trackClickButton({
          amount: 0,
          currency: 'USD',
          button_name: (link.textContent || 'Donate now').trim(),
        });
      },
      true
    );
  }

  function bootTikTok() {
    ensurePixel().then(function () {
      firePageEvents();
      bindLandingDonateClicks();
    });
  }

  if (isCheckoutPage()) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootTikTok);
    } else {
      bootTikTok();
    }
  } else {
    // Campaign page: delay SDK until engagement or idle (Lighthouse unused-JS / LCP).
    (function deferLandingBoot() {
      var started = false;
      function start() {
        if (started) return;
        started = true;
        bootTikTok();
      }
      window.addEventListener('scroll', start, { passive: true, once: true });
      window.addEventListener('touchstart', start, { passive: true, once: true });
      window.addEventListener('click', start, true);
      window.addEventListener('load', function () {
        if (typeof requestIdleCallback === 'function') {
          requestIdleCallback(start, { timeout: 3000 });
        } else {
          setTimeout(start, 2000);
        }
      });
    })();
  }

  global.GfmTiktok = {
    PIXEL_ID: PIXEL_ID,
    ACCESS_TOKEN: ACCESS_TOKEN,
    CAMPAIGN_NAME: CAMPAIGN_NAME,
    CAMPAIGN_ID: CAMPAIGN_ID,
    track: track,
    trackViewContent: trackViewContent,
    trackClickButton: trackClickButton,
    trackAddToCart: trackAddToCart,
    trackInitiateCheckout: trackInitiateCheckout,
    trackAddPaymentInfo: trackAddPaymentInfo,
    trackSubmitForm: trackSubmitForm,
    trackCompletePayment: trackCompletePayment,
    trackPurchase: trackPurchase,
    identifyUser: identifyUser,
    buildPayload: buildPayload,
  };
})(typeof window !== 'undefined' ? window : this, document);
