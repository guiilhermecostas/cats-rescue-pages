(function () {
  function scrollToCheckout(el) {
    if (typeof window.gfmScrollIntoView === 'function') {
      window.gfmScrollIntoView(el, 'start');
      return;
    }
    if (!el || typeof el.scrollIntoView !== 'function') return;
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      el.scrollIntoView(true);
    }
  }

  var DEFAULT_AMOUNT = 10;
  var PAYPAL_ENABLED = false;
  var selectedAmount = DEFAULT_AMOUNT;
  var STRIPE_JS_URL = 'https://js.stripe.com/v3/';
  var stripeJsPromise = null;
  var stripeInstance = null;
  var stripeElements = null;
  var stripePaymentElement = null;
  var stripeExpressElement = null;
  var stripeIntent = null;
  var stripeSyncToken = 0;
  var stripeMountPromise = null;
  var stripePendingAmount = null;
  var stripePreloadEnabled = false;
  var paymentStep = 0;
  var paypalMountToken = 0;
  var CAMPAIGN_NAME = 'lavenders (my cats) eye surgery';
  var META_CONTENT_NAME = 'lavenders (my cats) eye surgery — somaya khan';
  var amountGrid = document.getElementById('amount-grid');
  var customInput = document.getElementById('custom-amount');
  var customAmountBox = document.getElementById('custom-amount-box');
  var customAmountError = document.getElementById('custom-amount-error');
  var summaryDonation = document.getElementById('summary-donation');
  var summaryTotal = document.getElementById('summary-total');
  var btnDonate = document.getElementById('btn-donate');
  var donateButtons = document.querySelectorAll('#btn-donate, #btn-donate-sheet');
  var donorFirstName = document.getElementById('donor-first-name');
  var donorLastName = document.getElementById('donor-last-name');
  var anonymousCheckbox = document.getElementById('anonymous');
  var donorEmail = document.getElementById('donor-email');
  var stripeHost = document.getElementById('stripe-payment-element');
  var expressCheckoutHost = document.getElementById('express-checkout-element');
  var expressCheckoutWrap = document.getElementById('express-checkout-wrap');
  var checkoutSticky = document.getElementById('checkout-sticky');
  var paymentCardPanel = document.getElementById('payment-card-panel');
  var pmOptionGoogle = document.getElementById('pm-option-google');
  var pmOptionApple = document.getElementById('pm-option-apple');
  var pmOptionPayPal = document.getElementById('pm-option-paypal');
  var pmOptionCard = document.getElementById('pm-option-card');
  var pmRadioGoogle = document.getElementById('pm-radio-google');
  var pmRadioApple = document.getElementById('pm-radio-apple');
  var pmRadioPayPal = document.getElementById('pm-radio-paypal');
  var pmRadioCard = document.getElementById('pm-radio-card');
  var saveCardFutureLabel = document.getElementById('save-card-future-label');
  var stripeStatus = document.getElementById('stripe-status');
  var paypalCheckoutWrap = document.getElementById('paypal-checkout-wrap');
  var paypalButtonsHost = document.getElementById('paypal-buttons');
  var paypalStatus = document.getElementById('paypal-status');
  var selectedPaymentMethod = 'google_pay';
  var availableWallets = { googlePay: true, applePay: true };
  var expressCheckoutBound = false;
  var paymentMethodInitialized = true;
  var stripePaymentReady = false;
  var paypalSdkPromise = null;
  var paypalButtonsInstance = null;
  var paypalConfigCache = null;
  var paypalSdkCurrency = '';
  var paypalMountPromise = null;
  var paypalButtonsReady = false;
  var paymentSheet = document.getElementById('payment-sheet');
  var paymentSheetBack = document.getElementById('payment-sheet-back') || document.getElementById('btn-checkout-back');
  var paymentSheetAmount = document.getElementById('payment-sheet-amount');
  var paymentStepIdentity = document.getElementById('payment-step-identity');
  var paymentStepStripe = document.getElementById('payment-step-stripe');
  var checkoutPanelAmount = document.getElementById('checkout-panel-amount');
  var checkoutCardTitle = document.getElementById('checkout-card-title');
  var checkoutCard = document.getElementById('checkout');
  var currencySelect = document.getElementById('currency-select');

  function isInlineCheckout() {
    return !!window.GFM_INLINE_CHECKOUT;
  }

  function hasIdentityStep() {
    return !!paymentStepIdentity;
  }

  function getCheckoutCurrency() {
    if (currencySelect && currencySelect.value) {
      return String(currencySelect.value).toLowerCase();
    }
    return 'usd';
  }

  function getCheckoutCurrencyCode() {
    return getCheckoutCurrency().toUpperCase();
  }

  function setStripeStatus(message) {
    if (!stripeStatus) return;
    stripeStatus.textContent = message || '';
  }

  function resolveCheckoutApiUrl(fileName) {
    if (window.GFM_CHECKOUT_API_BASE) {
      var base = String(window.GFM_CHECKOUT_API_BASE);
      return (base.endsWith('/') ? base : base + '/') + fileName;
    }
    return new URL('api/' + fileName, window.location.href).toString();
  }

  function visitorCountryCode() {
    var code = String(window.GFM_VISITOR_COUNTRY || '').toUpperCase();
    return /^[A-Z]{2}$/.test(code) ? code : '';
  }

  function markCountryFromIp() {
    fetch(resolveCheckoutApiUrl('visitor-country.php'), { credentials: 'same-origin' })
      .then(function (res) {
        return res.json();
      })
      .then(function (data) {
        var country = data && data.country ? String(data.country).toLowerCase() : '';
        if (!/^[a-z]{2}$/.test(country)) return;
        window.GFM_VISITOR_COUNTRY = country.toUpperCase();
        if (window.GfmCheckoutCurrency && typeof window.GfmCheckoutCurrency.markVisitorCountry === 'function') {
          window.GfmCheckoutCurrency.markVisitorCountry(country);
        }
      })
      .catch(function () {});
  }

  function getReturnBaseUrl() {
    if (window.location.protocol === 'file:') return '';
    return window.location.origin + window.location.pathname;
  }

  function buildThankYouUrl(transactionId, amount) {
    try {
      var thankYouPath = window.GFM_THANKYOU_URL || 'thank-you.html';
      var thankYou = new URL(thankYouPath, window.location.href);
      if (transactionId) {
        thankYou.searchParams.set('transaction_id', transactionId);
      }
      if (Number.isFinite(amount) && amount > 0) {
        thankYou.searchParams.set('value', String(amount));
      }
      thankYou.searchParams.set('currency', getCheckoutCurrencyCode());
      return thankYou.toString();
    } catch (e) {
      return '';
    }
  }

  function getSuccessUrl() {
    return buildThankYouUrl('', getDonationAmount());
  }

  function getCancelUrl() {
    var base = getReturnBaseUrl();
    if (!base) return '';
    return base + '?payment=cancelled';
  }

  function loadStripeJs(retryCount) {
    if (typeof window.Stripe === 'function') return Promise.resolve(window.Stripe);
    if (stripeJsPromise && !retryCount) return stripeJsPromise;
    if (retryCount) stripeJsPromise = null;

    stripeJsPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = STRIPE_JS_URL;
      script.async = true;
      script.onload = function () {
        if (typeof window.Stripe === 'function') resolve(window.Stripe);
        else reject(new Error('Stripe.js loaded without the Stripe function.'));
      };
      script.onerror = function () {
        reject(new Error('Could not load Stripe.js.'));
      };
      document.head.appendChild(script);
    }).catch(function (err) {
      if (!retryCount) {
        return loadStripeJs(1);
      }
      stripeJsPromise = null;
      throw err;
    });

    return stripeJsPromise;
  }

  function setStripePreload(enabled) {
    stripePreloadEnabled = !!enabled;
    if (!paymentStepStripe || isInlineCheckout()) return;

    if (stripePreloadEnabled && paymentStep === 1) {
      paymentStepStripe.hidden = false;
      paymentStepStripe.classList.add('is-preloading');
      paymentStepStripe.classList.remove('is-active');
      return;
    }

    paymentStepStripe.classList.remove('is-preloading');
    if (paymentStep !== 2) {
      paymentStepStripe.hidden = true;
    }
  }

  function isStripePreloadActive() {
    return (
      stripePreloadEnabled &&
      paymentStep === 1 &&
      paymentStepStripe &&
      paymentStepStripe.classList.contains('is-preloading')
    );
  }

  function whenStripePanelVisible() {
    return new Promise(function (resolve) {
      if (isInlineCheckout()) {
        requestAnimationFrame(function () {
          requestAnimationFrame(resolve);
        });
        return;
      }

      if (!paymentStepStripe) {
        resolve();
        return;
      }

      function done() {
        requestAnimationFrame(function () {
          requestAnimationFrame(resolve);
        });
      }

      function isSheetOpen() {
        if (!paymentSheet || paymentSheet.hidden) return true;
        return paymentSheet.classList.contains('is-open');
      }

      function isReady() {
        if (!isSheetOpen()) return false;
        if (paymentStep === 2 && !paymentStepStripe.hidden) return true;
        if (isStripePreloadActive()) return true;
        return false;
      }

      if (isReady()) {
        done();
        return;
      }

      var settled = false;
      function finish() {
        if (settled) return;
        settled = true;
        done();
      }

      var attempts = 0;
      var interval = setInterval(function () {
        attempts++;
        if (isReady() || attempts >= 40) {
          clearInterval(interval);
          finish();
        }
      }, 50);
    });
  }

  function whenPaymentSheetOpen() {
    return new Promise(function (resolve) {
      if (isInlineCheckout() || !paymentSheet || paymentSheet.hidden) {
        resolve();
        return;
      }
      function done() {
        requestAnimationFrame(function () {
          requestAnimationFrame(resolve);
        });
      }
      if (paymentSheet.classList.contains('is-open')) {
        done();
        return;
      }
      var settled = false;
      function finish() {
        if (settled) return;
        settled = true;
        done();
      }
      var timeout = setTimeout(finish, 700);
      if (typeof MutationObserver === 'function') {
        var observer = new MutationObserver(function () {
          if (paymentSheet.classList.contains('is-open')) {
            clearTimeout(timeout);
            observer.disconnect();
            finish();
          }
        });
        observer.observe(paymentSheet, { attributes: true, attributeFilter: ['class'] });
      } else {
        setTimeout(finish, 350);
      }
    });
  }

  function showWalletLoading() {
    if (!stripeHost) return;
    if (stripePaymentElement) return;
    stripeHost.classList.add('is-wallet-loading');
    stripeHost.innerHTML = '';
  }

  function hideWalletLoading() {
    if (stripeHost) stripeHost.classList.remove('is-wallet-loading');
  }

  function showStripeMountError(message) {
    hideWalletLoading();
    if (paymentStep === 1 && stripePreloadEnabled) {
      setStripeStatus('');
      return;
    }
    if (!stripeHost) return;
    stripeHost.classList.remove('is-wallet-loading');
    stripeHost.innerHTML = '';
    var errorEl = document.createElement('p');
    errorEl.className = 'stripe-mount-error';
    errorEl.textContent = message || 'Could not load payment form.';
    stripeHost.appendChild(errorEl);
  }

  function destroyExpressCheckoutOnly() {
    if (stripeExpressElement && typeof stripeExpressElement.destroy === 'function') {
      try {
        stripeExpressElement.destroy();
      } catch (e) {}
    }
    stripeExpressElement = null;
    expressCheckoutBound = false;
    if (expressCheckoutHost) expressCheckoutHost.innerHTML = '';
    if (expressCheckoutWrap) {
      expressCheckoutWrap.hidden = true;
      expressCheckoutWrap.style.display = '';
    }
  }

  function destroyStripeElement() {
    hideWalletLoading();
    if (stripePaymentElement && typeof stripePaymentElement.destroy === 'function') {
      stripePaymentElement.destroy();
    }
    destroyExpressCheckoutOnly();
    stripePaymentElement = null;
    stripeElements = null;
    stripeIntent = null;
    stripePaymentReady = false;
    setSaveCardVisible(false);
    if (checkoutSticky) checkoutSticky.classList.remove('is-wallet-mode');
  }

  function setSaveCardVisible(visible) {
    if (saveCardFutureLabel) saveCardFutureLabel.hidden = !visible;
  }

  function isWalletPaymentMethod(method) {
    return method === 'google_pay' || method === 'apple_pay';
  }

  function isPayPalPaymentMethod(method) {
    return PAYPAL_ENABLED && method === 'paypal';
  }

  function syncPayPalOptionVisibility() {
    if (!pmOptionPayPal) return;
    pmOptionPayPal.hidden = !PAYPAL_ENABLED;
    if (!pmRadioPayPal) return;
    if (PAYPAL_ENABLED) {
      pmRadioPayPal.disabled = false;
    } else {
      pmRadioPayPal.checked = false;
      pmRadioPayPal.disabled = true;
    }
  }

  function setPayPalStatus(message) {
    if (paypalStatus) paypalStatus.textContent = message || '';
  }

  function destroyPayPalButtons() {
    paypalMountToken += 1;
    paypalMountPromise = null;
    paypalButtonsReady = false;
    if (paypalButtonsInstance && typeof paypalButtonsInstance.close === 'function') {
      try {
        paypalButtonsInstance.close();
      } catch (e) {}
    }
    paypalButtonsInstance = null;
    if (paypalButtonsHost) paypalButtonsHost.innerHTML = '';
  }

  function collectCheckoutAttribution() {
    var keys = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_content',
      'utm_term',
      'gclid',
      'fbclid',
      'ttclid',
      'msclkid',
      'wbraid',
      'gbraid',
      'xcod',
      'sck',
    ];
    var out = {};

    function take(key, value) {
      if (out[key] || value == null) return;
      var text = String(value).trim();
      if (!text) return;
      out[key] = text.slice(0, 120);
    }

    try {
      var params = new URLSearchParams(window.location.search);
      keys.forEach(function (key) {
        take(key, params.get(key));
      });
    } catch (e) {}

    try {
      keys.forEach(function (key) {
        take(key, sessionStorage.getItem(key));
        take(key, localStorage.getItem(key));
      });
    } catch (e) {}

    try {
      ['utmify', '__utmify', 'utmifyData', 'utm_params'].forEach(function (storageKey) {
        var raw = localStorage.getItem(storageKey) || sessionStorage.getItem(storageKey);
        if (!raw) return;
        var parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return;
        keys.forEach(function (key) {
          take(key, parsed[key]);
        });
      });
    } catch (e) {}

    return out;
  }

  function fetchPayPalConfig() {
    if (paypalConfigCache) return Promise.resolve(paypalConfigCache);
    return fetch(resolveCheckoutApiUrl('paypal-config.php'), {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(function (res) {
        return res.json().catch(function () {
          return { ok: false };
        });
      })
      .then(function (data) {
        if (data && data.enabled && data.clientId) {
          paypalConfigCache = data;
        }
        return data || { ok: false };
      })
      .catch(function () {
        return { ok: false, enabled: false };
      });
  }

  function loadPayPalSdk(clientId, currency) {
    var wanted = String(currency || 'BRL').toUpperCase();

    if (
      typeof window.paypal !== 'undefined' &&
      window.paypal.Buttons &&
      paypalSdkCurrency === wanted
    ) {
      return Promise.resolve(window.paypal);
    }

    if (paypalSdkPromise && paypalSdkCurrency === wanted) {
      return paypalSdkPromise;
    }

    // Currency is baked into the PayPal SDK URL — reload if it changed.
    paypalSdkPromise = null;
    paypalSdkCurrency = '';
    try {
      delete window.paypal;
    } catch (e) {
      window.paypal = undefined;
    }
    var stale = document.querySelectorAll('script[data-gfm-paypal-sdk="1"]');
    stale.forEach(function (node) {
      if (node && node.parentNode) node.parentNode.removeChild(node);
    });

    paypalSdkCurrency = wanted;
    paypalSdkPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src =
        'https://www.paypal.com/sdk/js?client-id=' +
        encodeURIComponent(clientId) +
        '&currency=' +
        encodeURIComponent(wanted) +
        '&intent=capture&components=buttons';
      script.async = true;
      script.dataset.gfmPaypalSdk = '1';
      script.dataset.gfmPaypalCurrency = wanted;
      script.onload = function () {
        if (window.paypal) resolve(window.paypal);
        else {
          paypalSdkPromise = null;
          paypalSdkCurrency = '';
          reject(new Error('PayPal SDK failed to load.'));
        }
      };
      script.onerror = function () {
        paypalSdkPromise = null;
        paypalSdkCurrency = '';
        reject(new Error('PayPal SDK failed to load.'));
      };
      document.head.appendChild(script);
    });

    return paypalSdkPromise;
  }

  function parseJsonResponse(res) {
    return res.text().then(function (body) {
      var data = {};
      if (body) {
        try {
          data = JSON.parse(body);
        } catch (e) {
          if (!res.ok) {
            throw new Error(
              'Payment server error (' + res.status + '). Empty or invalid response from capture API.'
            );
          }
          throw new Error('Invalid payment server response.');
        }
      }
      if (!res.ok) {
        var error =
          (data && (data.error || data.message)) ||
          'PayPal request failed (' + res.status + ').';
        var err = new Error(error);
        err.issue = data && data.issue ? data.issue : '';
        err.details = data && data.details ? data.details : null;
        throw err;
      }
      return data || {};
    });
  }

  function createPayPalOrderOnServer() {
    var amount = getDonationAmount();
    if (amount < getMinimumDonation()) {
      showDonationAmountError();
      return Promise.reject(new Error('Please enter a valid donation amount.'));
    }

    var donorPayload = buildStripeCheckoutPayload(amount);
    var attribution = collectCheckoutAttribution();
    var body = {
      amount: amount,
      currency: getCheckoutCurrencyCode(),
      country: visitorCountryCode(),
      name: donorPayload.name,
      email: donorPayload.email,
      billing_address_given_name: donorPayload.billing_address_given_name,
      billing_address_family_name: donorPayload.billing_address_family_name,
      customer_email: donorPayload.customer_email,
      anonymous: donorPayload.anonymous,
      success_url: donorPayload.success_url,
      cancel_url: donorPayload.cancel_url,
      attribution: attribution,
    };
    Object.keys(attribution).forEach(function (key) {
      body[key] = attribution[key];
    });

    return fetch(resolveCheckoutApiUrl('create-paypal-order.php'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    }).then(function (res) {
      return parseJsonResponse(res).then(function (data) {
        if (!data || !data.id) {
          throw new Error((data && data.error) || 'Could not create PayPal order.');
        }
        return data.id;
      });
    });
  }

  function capturePayPalOrderOnServer(orderID) {
    return fetch(resolveCheckoutApiUrl('capture-paypal-order.php'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ orderID: orderID }),
    }).then(function (res) {
      return parseJsonResponse(res).then(function (data) {
        if (!data || !data.ok) {
          throw new Error((data && data.error) || 'Could not capture PayPal payment.');
        }
        return data;
      });
    });
  }

  function handlePayPalSuccess(capture) {
    var total = Number(capture.amount);
    if (!Number.isFinite(total) || total <= 0) total = getDonationAmount();
    var currency = String(capture.currency || getCheckoutCurrencyCode()).toUpperCase();
    var transactionId = String(capture.transactionId || capture.orderId || '').trim();
    if (!transactionId) throw new Error('Missing PayPal transaction id.');

    rememberPendingPurchase(transactionId, total);
    trackTikTokPurchase(transactionId, total, currency);
    return trackMetaPurchase(transactionId, total, currency).finally(function () {
      var thankYouUrl = buildThankYouUrl(transactionId, total);
      if (thankYouUrl) {
        window.location.href = thankYouUrl;
      }
    });
  }

  function mountPayPalButtons() {
    if (!paypalButtonsHost) return Promise.resolve();
    if (!isPayPalPaymentMethod(selectedPaymentMethod)) return Promise.resolve();
    // Already interactive — never remount (avoids infinite reload loop).
    if (paypalButtonsReady && paypalButtonsInstance) return Promise.resolve();
    // Single-flight: reuse in-progress mount instead of stacking destroys/renders.
    if (paypalMountPromise) return paypalMountPromise;

    var token = ++paypalMountToken;
    paypalButtonsReady = false;
    setPayPalStatus('Loading PayPal...');

    paypalMountPromise = fetchPayPalConfig()
      .then(function (cfg) {
        if (token !== paypalMountToken || !isPayPalPaymentMethod(selectedPaymentMethod)) {
          return null;
        }
        if (!cfg || !cfg.enabled || !cfg.clientId) {
          throw new Error('PayPal is not available.');
        }
        return loadPayPalSdk(cfg.clientId, cfg.currency || 'BRL').then(function (paypal) {
          return { paypal: paypal, cfg: cfg };
        });
      })
      .then(function (ctx) {
        if (!ctx || token !== paypalMountToken || !isPayPalPaymentMethod(selectedPaymentMethod)) {
          return null;
        }
        if (paypalButtonsReady && paypalButtonsInstance) return null;

        if (paypalButtonsHost) paypalButtonsHost.innerHTML = '';
        setPayPalStatus('');
        paypalButtonsInstance = ctx.paypal.Buttons({
          style: {
            layout: 'vertical',
            color: 'gold',
            shape: 'rect',
            label: 'paypal',
            height: 48,
          },
          createOrder: function () {
            setPayPalStatus('Creating PayPal order...');
            return createPayPalOrderOnServer()
              .then(function (orderId) {
                setPayPalStatus('');
                return orderId;
              })
              .catch(function (err) {
                setPayPalStatus(err.message || 'Could not create PayPal order.');
                throw err;
              });
          },
          onApprove: function (data) {
            setPayPalStatus('Confirming PayPal payment...');
            return capturePayPalOrderOnServer(data.orderID)
              .then(function (capture) {
                return handlePayPalSuccess(capture);
              })
              .catch(function (err) {
                setPayPalStatus(err.message || 'PayPal payment failed.');
                throw err;
              });
          },
          onCancel: function () {
            setPayPalStatus('PayPal payment cancelled.');
          },
          onError: function (err) {
            var msg =
              (err && err.message) ||
              (typeof err === 'string' ? err : '') ||
              'PayPal error. Please try card payment or another method.';
            setPayPalStatus(msg);
          },
        });

        return paypalButtonsInstance.render(paypalButtonsHost).then(function () {
          if (token !== paypalMountToken || !isPayPalPaymentMethod(selectedPaymentMethod)) {
            destroyPayPalButtons();
            return;
          }
          paypalButtonsReady = true;
          setPayPalStatus('');
        });
      })
      .catch(function (err) {
        if (token !== paypalMountToken) return;
        paypalButtonsInstance = null;
        paypalButtonsReady = false;
        setPayPalStatus(err.message || 'Could not load PayPal.');
      })
      .finally(function () {
        if (token === paypalMountToken) {
          paypalMountPromise = null;
        }
      });

    return paypalMountPromise;
  }

  function getStripeAppearance() {
    // Keep floating-label geometry under Stripe control.
    // Do not override Input padding/height or Label transform/top — that misaligns resting labels.
    return {
      theme: 'stripe',
      labels: 'floating',
      variables: {
        fontFamily: '"DM Sans", ui-sans-serif, system-ui, sans-serif',
        fontSizeBase: '16px',
        colorPrimary: '#4a9d44',
        colorBackground: '#ffffff',
        colorText: '#232323',
        colorTextSecondary: '#6f6f6f',
        colorTextPlaceholder: '#6f6f6f',
        colorDanger: '#df1b41',
        borderRadius: '8px',
        spacingUnit: '4px',
      },
      rules: {
        '.Input': {
          border: '1px solid #d8d8d8',
          boxShadow: 'none',
          backgroundColor: '#ffffff',
          color: '#232323',
        },
        '.Input:focus': {
          border: '1px solid #4a9d44',
          boxShadow: '0 0 0 2px rgba(74, 157, 68, 0.2)',
        },
        '.Input--invalid': {
          border: '1px solid #df1b41',
          boxShadow: 'none',
        },
        '.Label': {
          color: '#6f6f6f',
          fontWeight: '400',
        },
        '.Tab': {
          border: '1px solid #e9e9e9',
          borderRadius: '8px',
        },
        '.Tab--selected': {
          borderColor: '#4a9d44',
          color: '#232323',
        },
      },
    };
  }

  function withCardPanelForMount(task) {
    if (!paymentCardPanel) return Promise.resolve(task());

    var shouldKeepOpen = selectedPaymentMethod === 'card';
    paymentCardPanel.hidden = false;
    paymentCardPanel.classList.add('is-open', 'is-stripe-mounting');

    return Promise.resolve()
      .then(task)
      .then(function (result) {
        paymentCardPanel.classList.remove('is-stripe-mounting');
        if (!shouldKeepOpen) {
          paymentCardPanel.classList.remove('is-open');
          paymentCardPanel.hidden = true;
        }
        return result;
      })
      .catch(function (err) {
        paymentCardPanel.classList.remove('is-stripe-mounting');
        if (!shouldKeepOpen) {
          paymentCardPanel.classList.remove('is-open');
          paymentCardPanel.hidden = true;
        }
        throw err;
      });
  }

  function syncPaymentMethodUi() {
    var method = selectedPaymentMethod;
    var isWallet = isWalletPaymentMethod(method);
    var isPayPal = isPayPalPaymentMethod(method);

    if (pmOptionGoogle) pmOptionGoogle.classList.toggle('is-selected', method === 'google_pay');
    if (pmOptionApple) pmOptionApple.classList.toggle('is-selected', method === 'apple_pay');
    if (pmOptionPayPal) pmOptionPayPal.classList.toggle('is-selected', method === 'paypal');
    if (pmOptionCard) pmOptionCard.classList.toggle('is-selected', method === 'card');

    if (pmRadioGoogle) pmRadioGoogle.checked = method === 'google_pay';
    if (pmRadioApple) pmRadioApple.checked = method === 'apple_pay';
    if (pmRadioPayPal) pmRadioPayPal.checked = method === 'paypal';
    if (pmRadioCard) pmRadioCard.checked = method === 'card';

    if (paymentCardPanel && !paymentCardPanel.classList.contains('is-stripe-mounting')) {
      paymentCardPanel.classList.toggle('is-open', method === 'card');
      paymentCardPanel.hidden = method !== 'card';
    }

    if (checkoutSticky) {
      checkoutSticky.classList.toggle('is-wallet-mode', isWallet);
      checkoutSticky.classList.toggle('is-paypal-mode', isPayPal);
    }

    if (expressCheckoutWrap) {
      expressCheckoutWrap.hidden = !isWallet;
    }

    if (paypalCheckoutWrap) {
      var showPayPal = isPayPal;
      if (paypalCheckoutWrap.hidden === showPayPal) {
        paypalCheckoutWrap.hidden = !showPayPal;
      }
    }

    if (btnDonate) {
      btnDonate.hidden = isWallet || isPayPal;
    }

    setSaveCardVisible(method === 'card' && stripePaymentReady);
  }

  function isAppleDevice() {
    var ua = String(navigator.userAgent || '');
    if (/iPhone|iPod|iPad/i.test(ua)) return true;
    if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;
    return false;
  }

  function getStripeAmountMinorUnits(major) {
    var amount = Number(major);
    if (!Number.isFinite(amount) || amount <= 0) amount = DEFAULT_AMOUNT;
    var currency = getCheckoutCurrency();
    var zeroDecimal = {
      bif: 1, clp: 1, djf: 1, gnf: 1, jpy: 1, kmf: 1, krw: 1, mga: 1,
      pyg: 1, rwf: 1, ugx: 1, vnd: 1, vuv: 1, xaf: 1, xof: 1, xpf: 1,
    };
    if (zeroDecimal[currency]) return Math.max(1, Math.round(amount));
    return Math.max(50, Math.round(amount * 100));
  }

  function pickDefaultPaymentMethod() {
    // Prefer Google Pay when both are possible — it was reliably rendering.
    // On iPhone/iPad, prefer Apple Pay.
    if (isAppleDevice()) return 'apple_pay';
    return 'google_pay';
  }

  function revealWalletOptions() {
    availableWallets.googlePay = true;
    availableWallets.applePay = true;
    if (pmOptionGoogle) pmOptionGoogle.hidden = false;
    if (pmOptionApple) pmOptionApple.hidden = false;
  }

  function getExpressCheckoutPaymentMethods(mode) {
    var base = {
      link: 'never',
      paypal: 'never',
      amazonPay: 'never',
      klarna: 'never',
    };
    if (mode === 'apple_pay') {
      base.applePay = 'always';
      base.googlePay = 'never';
      return base;
    }
    if (mode === 'google_pay') {
      base.applePay = 'never';
      base.googlePay = 'always';
      return base;
    }
    base.applePay = 'never';
    base.googlePay = 'never';
    return base;
  }

  function bindExpressCheckoutConfirm() {
    if (!stripeExpressElement || !stripeInstance || !stripeElements || expressCheckoutBound) return;
    expressCheckoutBound = true;

    stripeExpressElement.on('availablepaymentmethodschange', function (event) {
      var methods = event && event.paymentMethods ? event.paymentMethods : null;
      if (!methods) return;

      var appleOk =
        methods.applePay === true ||
        (methods.applePay && methods.applePay.available === true);
      var googleOk =
        methods.googlePay === true ||
        (methods.googlePay && methods.googlePay.available === true);

      // If Apple cannot render on this device, fall back to Google Pay automatically.
      if (selectedPaymentMethod === 'apple_pay' && !appleOk && googleOk) {
        selectedPaymentMethod = 'google_pay';
        paymentMethodInitialized = true;
        mountExpressCheckoutForSelection();
      }
    });

    stripeExpressElement.on('click', function (event) {
      if (typeof event.resolve !== 'function') return;
      var total = getDonationAmount();
      if (total < getMinimumDonation()) {
        showDonationAmountError();
        event.reject();
        return;
      }
      event.resolve({
        emailRequired: true,
        billingAddressRequired: false,
        lineItems: [
          {
            name: CAMPAIGN_NAME,
            amount: getStripeAmountMinorUnits(total),
          },
        ],
      });
    });

    stripeExpressElement.on('confirm', function () {
      var total = getDonationAmount();
      if (total < getMinimumDonation()) {
        showDonationAmountError();
        setStripeStatus('Please enter a valid donation amount.');
        return;
      }

      var pendingPiId = stripeIntent && stripeIntent.paymentIntentId ? stripeIntent.paymentIntentId : '';
      rememberPendingPurchase(pendingPiId, total);
      setStripeStatus('Confirming payment...');

      var submitPromise =
        typeof stripeElements.submit === 'function'
          ? stripeElements.submit()
          : Promise.resolve({});

      submitPromise
        .then(function (submitResult) {
          if (submitResult && submitResult.error) {
            throw new Error(submitResult.error.message || 'Could not prepare wallet payment.');
          }
          return syncDonorDetailsBeforeConfirm(total);
        })
        .then(function () {
          return stripeInstance.confirmPayment({
            elements: stripeElements,
            redirect: 'if_required',
            confirmParams: getStripeConfirmParams(),
          });
        })
        .then(function (result) {
          handleStripePaymentResult(result, total);
        })
        .catch(function (err) {
          setStripeStatus(err.message || 'Error processing payment.');
        });
    });
  }

  function createExpressCheckoutElement(mode) {
    if (!stripeElements || typeof stripeElements.create !== 'function') return null;
    try {
      return stripeElements.create('expressCheckout', {
        buttonType: {
          applePay: 'plain',
          googlePay: 'plain',
        },
        buttonTheme: {
          applePay: 'black',
          googlePay: 'black',
        },
        buttonHeight: 52,
        layout: {
          maxColumns: 1,
          maxRows: 1,
          overflow: 'auto',
        },
        paymentMethods: getExpressCheckoutPaymentMethods(mode),
      });
    } catch (e) {
      return null;
    }
  }

  function mountExpressCheckoutForSelection() {
    if (!stripeElements || !expressCheckoutHost) return Promise.resolve();

    destroyExpressCheckoutOnly();

    if (!isWalletPaymentMethod(selectedPaymentMethod)) {
      syncPaymentMethodUi();
      return Promise.resolve();
    }

    stripeExpressElement = createExpressCheckoutElement(selectedPaymentMethod);
    if (!stripeExpressElement) {
      selectedPaymentMethod = 'card';
      syncPaymentMethodUi();
      return Promise.resolve();
    }

    bindExpressCheckoutConfirm();
    expressCheckoutHost.innerHTML = '';

    if (checkoutSticky) checkoutSticky.classList.add('is-wallet-mode');
    if (expressCheckoutWrap) {
      expressCheckoutWrap.hidden = false;
      expressCheckoutWrap.style.display = 'block';
      expressCheckoutWrap.classList.add('is-active');
    }
    syncPaymentMethodUi();

    return Promise.resolve(stripeExpressElement.mount(expressCheckoutHost)).catch(function () {
      destroyExpressCheckoutOnly();
      // Do not steal an explicit PayPal selection if a wallet mount fails in the background.
      if (isPayPalPaymentMethod(selectedPaymentMethod)) {
        return;
      }
      if (selectedPaymentMethod === 'apple_pay') {
        selectedPaymentMethod = 'google_pay';
        return mountExpressCheckoutForSelection();
      }
      selectedPaymentMethod = 'card';
      syncPaymentMethodUi();
    });
  }

  function probeAndMountExpressCheckout() {
    revealWalletOptions();
    // Stripe remount must not steal an explicit PayPal/card selection — that caused
    // PayPal buttons to destroy/recreate in a loop while the PI was syncing.
    if (isPayPalPaymentMethod(selectedPaymentMethod) || selectedPaymentMethod === 'card') {
      paymentMethodInitialized = true;
      syncPaymentMethodUi();
      return Promise.resolve();
    }
    if (!isWalletPaymentMethod(selectedPaymentMethod)) {
      selectedPaymentMethod = pickDefaultPaymentMethod();
    }
    paymentMethodInitialized = true;
    syncPaymentMethodUi();
    return mountExpressCheckoutForSelection();
  }

  function setSelectedPaymentMethod(method) {
    if (
      method !== 'card' &&
      method !== 'google_pay' &&
      method !== 'apple_pay' &&
      method !== 'paypal'
    ) {
      return;
    }
    if (method === 'paypal' && !PAYPAL_ENABLED) return;

    var previous = selectedPaymentMethod;

    // Same method again: do not tear down / remount PayPal (that caused the reload loop).
    if (previous === method) {
      if (isPayPalPaymentMethod(method)) {
        syncPaymentMethodUi();
        if (!paypalButtonsReady && !paypalMountPromise) {
          mountPayPalButtons();
        }
      }
      return;
    }

    selectedPaymentMethod = method;
    paymentMethodInitialized = true;
    revealWalletOptions();
    syncPaymentMethodUi();

    if (isPayPalPaymentMethod(method)) {
      destroyExpressCheckoutOnly();
      mountPayPalButtons();
      return;
    }

    destroyPayPalButtons();
    setPayPalStatus('');

    if (!stripeElements) return;

    if (isWalletPaymentMethod(method)) {
      mountExpressCheckoutForSelection();
    } else {
      destroyExpressCheckoutOnly();
      syncPaymentMethodUi();
    }
  }

  function bindPaymentMethodPicker() {
    var radios = document.querySelectorAll('input[name="payment_method_choice"]');
    radios.forEach(function (radio) {
      radio.addEventListener('change', function () {
        if (!radio.checked) return;
        setSelectedPaymentMethod(radio.value);
      });
    });
  }

  function syncFloatingFieldState(field) {
    if (!field) return;
    var input = field.querySelector('.field__input');
    if (!input) return;
    var hasValue = String(input.value || '').trim().length > 0;
    field.classList.toggle('is-filled', hasValue);
    field.classList.toggle('is-focused', document.activeElement === input);
  }

  function bindFloatingLabels() {
    var fields = document.querySelectorAll('.payment-method__identity .field--float');
    fields.forEach(function (field) {
      var input = field.querySelector('.field__input');
      if (!input) return;
      syncFloatingFieldState(field);
      input.addEventListener('focus', function () {
        field.classList.add('is-focused');
      });
      input.addEventListener('blur', function () {
        field.classList.remove('is-focused');
        syncFloatingFieldState(field);
      });
      input.addEventListener('input', function () {
        syncFloatingFieldState(field);
      });
      input.addEventListener('change', function () {
        syncFloatingFieldState(field);
      });
    });
    // Autofill can populate after load without firing input.
    window.setTimeout(function () {
      fields.forEach(syncFloatingFieldState);
    }, 300);
    window.setTimeout(function () {
      fields.forEach(syncFloatingFieldState);
    }, 1000);
  }

  function getStripeConfirmParams() {
    var piId = stripeIntent && stripeIntent.paymentIntentId ? stripeIntent.paymentIntentId : '';
    var returnUrl =
      buildThankYouUrl(piId, getDonationAmount()) || getReturnBaseUrl() || window.location.href;
    var billing = getBillingDetails();
    return {
      return_url: returnUrl,
      payment_method_data: {
        billing_details: {
          name: billing.name,
          email: billing.email,
          phone: typeof billing.phone === 'string' ? billing.phone : '',
        },
      },
    };
  }

  function handleStripePaymentResult(result, total) {
    if (result && result.error) {
      throw new Error(result.error.message || 'Failed to confirm payment.');
    }

    var status = result && result.paymentIntent ? result.paymentIntent.status : '';
    if (status === 'succeeded' || status === 'processing') {
      var pi = result.paymentIntent;
      var currency = String(pi.currency || getCheckoutCurrencyCode()).toUpperCase();
      rememberPendingPurchase(pi.id, total);
      var thankYouUrl = buildThankYouUrl(pi.id, total);

      trackTikTokPurchase(pi.id, total, currency);
      Promise.all([
        trackMetaPurchase(pi.id, total, currency),
        trackUtmifyPaidCard(pi.id, total, currency),
      ]).finally(function () {
        if (thankYouUrl) {
          window.location.href = thankYouUrl;
          return;
        }
        setStripeStatus('Payment submitted successfully.');
        closePaymentSheet();
      });
      return;
    }

    setStripeStatus('Payment not completed. Please try again.');
  }

  function isAnonymousDonation() {
    if (!hasIdentityStep()) return true;
    return !!(anonymousCheckbox && anonymousCheckbox.checked);
  }

  function getDonorName() {
    if (isAnonymousDonation()) return 'Anonymous';
    var first = donorFirstName && donorFirstName.value ? donorFirstName.value.trim() : '';
    var last = donorLastName && donorLastName.value ? donorLastName.value.trim() : '';
    return [first, last].filter(Boolean).join(' ');
  }

  function getBillingDetails() {
    var first = donorFirstName && donorFirstName.value ? donorFirstName.value.trim() : '';
    var last = donorLastName && donorLastName.value ? donorLastName.value.trim() : '';
    var name = [first, last].filter(Boolean).join(' ');
    var email = donorEmail && donorEmail.value ? donorEmail.value.trim() : '';
    // Always send string keys — Stripe requires phone when Payment Element uses fields.billingDetails.phone: 'never'.
    return {
      name: name || '',
      email: email || '',
      phone: '',
    };
  }

  function trackTikTok(eventFn, params) {
    if (!window.GfmTiktok || typeof window.GfmTiktok[eventFn] !== 'function') return;
    window.GfmTiktok[eventFn](params).catch(function () {});
  }

  function getMetaTrackingParams(extra) {
    var email = donorEmail && donorEmail.value ? donorEmail.value.trim() : '';
    var firstName = donorFirstName && donorFirstName.value ? donorFirstName.value.trim() : '';
    var lastName = donorLastName && donorLastName.value ? donorLastName.value.trim() : '';
    var base = {
      amount: getDonationAmount(),
      currency: getCheckoutCurrencyCode(),
      content_name: META_CONTENT_NAME,
      email: email,
      first_name: firstName,
      last_name: lastName,
    };
    if (!extra) return base;
    for (var key in extra) {
      if (Object.prototype.hasOwnProperty.call(extra, key)) {
        base[key] = extra[key];
      }
    }
    return base;
  }

  function trackMetaPixel(eventFn, params) {
    if (!window.GfmMetaPixel || typeof window.GfmMetaPixel[eventFn] !== 'function') {
      return Promise.resolve();
    }
    var result = window.GfmMetaPixel[eventFn](params);
    if (result && typeof result.then === 'function') {
      return result.catch(function () {});
    }
    return Promise.resolve();
  }

  function getReportedConversionAmount(amount, ratio) {
    var n = Number(amount);
    var factor = Number(ratio);
    if (!Number.isFinite(n) || n <= 0) return 0;
    if (!Number.isFinite(factor) || factor <= 0) factor = 0.5;
    return Math.round(n * factor * 100) / 100;
  }

  function trackTikTokPurchase(transactionId, amount, currency) {
    if (!transactionId || !window.GfmTiktok || typeof window.GfmTiktok.trackPurchase !== 'function') return;
    var reportedAmount = getReportedConversionAmount(amount, 0.5);
    window.GfmTiktok.trackPurchase({
      transactionId: transactionId,
      amount: reportedAmount,
      currency: currency || getCheckoutCurrencyCode(),
      content_name: CAMPAIGN_NAME,
    }).catch(function () {});
  }

  function trackMetaPurchase(transactionId, amount, currency) {
    if (!transactionId) return Promise.resolve();
    var reportedAmount = getReportedConversionAmount(amount, 0.3);
    return trackMetaPixel('trackPurchase', getMetaTrackingParams({
      transactionId: transactionId,
      amount: reportedAmount,
      currency: currency || getCheckoutCurrencyCode(),
    }));
  }


  function trackUtmifyPaidCard(transactionId, amount, currency) {
    if (!transactionId || String(transactionId).indexOf('pi_') !== 0) {
      return Promise.resolve();
    }
    var email = donorEmail && donorEmail.value ? donorEmail.value.trim() : '';
    var firstName = donorFirstName && donorFirstName.value ? donorFirstName.value.trim() : '';
    var lastName = donorLastName && donorLastName.value ? donorLastName.value.trim() : '';
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () {
      if (controller) controller.abort();
    }, 8000);
    var options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        paymentIntentId: transactionId,
        transaction_id: transactionId,
        amount: amount,
        currency: currency || getCheckoutCurrencyCode(),
        country: visitorCountryCode(),
        email: email,
        first_name: firstName,
        last_name: lastName,
        name: getDonorName(),
        attribution: collectCheckoutAttribution(),
      }),
    };
    if (controller) options.signal = controller.signal;
    return fetch(resolveCheckoutApiUrl('utmify-order.php'), options)
      .then(function (res) {
        return res.json().catch(function () { return {}; });
      })
      .catch(function () { return {}; })
      .finally(function () { clearTimeout(timer); });
  }

  function paymentIntentIdFromClientSecret(clientSecret) {
    if (!clientSecret) return '';
    var match = String(clientSecret).match(/^(pi_[^_]+)/);
    return match ? match[1] : '';
  }

  function rememberPendingPurchase(paymentIntentId, amount) {
    if (!paymentIntentId) return;
    var email = donorEmail && donorEmail.value ? donorEmail.value.trim() : '';
    var firstName = donorFirstName && donorFirstName.value ? donorFirstName.value.trim() : '';
    var lastName = donorLastName && donorLastName.value ? donorLastName.value.trim() : '';
    try {
      sessionStorage.setItem('gfm_pending_pi_id', paymentIntentId);
      sessionStorage.setItem('gfm_pending_amount', String(amount));
      sessionStorage.setItem('gfm_pending_currency', getCheckoutCurrencyCode());
      if (email) {
        sessionStorage.setItem('gfm_pending_email', email);
      }
      if (firstName) {
        sessionStorage.setItem('gfm_pending_first_name', firstName);
      }
      if (lastName) {
        sessionStorage.setItem('gfm_pending_last_name', lastName);
      }
      try {
        sessionStorage.setItem(
          'gfm_pending_attribution',
          JSON.stringify(collectCheckoutAttribution())
        );
      } catch (attrErr) {}
    } catch (e) {}
  }

  function handlePaymentReturn() {
    try {
      var url = new URL(window.location.href);
      var redirectStatus = url.searchParams.get('redirect_status') || '';
      var piFromUrl = url.searchParams.get('payment_intent') || '';
      var isLegacySuccess = url.searchParams.get('payment') === 'success';
      var isStripeReturn =
        redirectStatus === 'succeeded' || redirectStatus === 'processing' || !!piFromUrl;
      if (!isLegacySuccess && !isStripeReturn) return;

      var piId = piFromUrl || sessionStorage.getItem('gfm_pending_pi_id') || '';
      var amount = Number(sessionStorage.getItem('gfm_pending_amount') || getDonationAmount());
      var thankYouUrl = buildThankYouUrl(piId, amount);
      if (thankYouUrl) {
        window.location.replace(thankYouUrl);
      }
    } catch (e) {}
  }

  function buildStripeCheckoutPayload(amount) {
    var firstName = donorFirstName && donorFirstName.value ? donorFirstName.value.trim() : '';
    var lastName = donorLastName && donorLastName.value ? donorLastName.value.trim() : '';
    var email = donorEmail && donorEmail.value ? donorEmail.value.trim() : '';

    return {
      amount: amount,
      currency: getCheckoutCurrency(),
      country: visitorCountryCode(),
      name: getDonorName(),
      email: email,
      billing_address_given_name: isAnonymousDonation() ? '' : firstName,
      billing_address_family_name: isAnonymousDonation() ? '' : lastName,
      customer_email: email,
      donor_message: '',
      anonymous: isAnonymousDonation(),
      success_url: getSuccessUrl(),
      cancel_url: getCancelUrl(),
    };
  }

  function createPaymentIntentViaApi(payload) {
    return fetch(resolveCheckoutApiUrl('create-transaction.php'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(function (res) {
      return res
        .text()
        .then(function (body) {
          var data = {};
          if (body) {
            try {
              data = JSON.parse(body);
            } catch (e) {
              if (!res.ok) {
                throw new Error(
                  'Payment server error (' + res.status + '). Check that PHP api/ is deployed.'
                );
              }
              throw new Error('Invalid payment server response.');
            }
          }
          if (!res.ok) {
            var error = data.error || data.message || 'Failed to create payment (' + res.status + ').';
            throw new Error(error);
          }
          return data;
        });
    });
  }

  function updatePaymentIntentViaApi(amount) {
    if (!stripeIntent || !stripeIntent.paymentIntentId) {
      return Promise.reject(new Error('Payment unavailable.'));
    }

    var payload = buildStripeCheckoutPayload(amount);

    return fetch(resolveCheckoutApiUrl('update-transaction.php'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: payload.amount,
        currency: payload.currency,
        paymentIntentId: stripeIntent.paymentIntentId,
        name: payload.name,
        email: payload.email,
        billing_address_given_name: payload.billing_address_given_name,
        billing_address_family_name: payload.billing_address_family_name,
        customer_email: payload.customer_email,
        donor_message: payload.donor_message,
        anonymous: payload.anonymous,
      }),
    }).then(function (res) {
      if (!res.ok) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            var error = data.error || data.message || 'Failed to update payment.';
            throw new Error(error);
          });
      }
      return res.json();
    });
  }

  function syncDonorDetailsBeforeConfirm(total) {
    return updatePaymentIntentViaApi(total).catch(function () {
      // Amount/donor sync is best-effort; confirm still uses the same client params.
      return null;
    });
  }

  function mountStripe(donation, token) {
    if (!stripeHost) return Promise.reject(new Error('Stripe container not found.'));
    if (window.location.protocol === 'file:') {
      return Promise.reject(new Error('Open checkout on a server with PHP to use payments.'));
    }

    var mountTimedOut = setTimeout(function () {
      if (token !== stripeSyncToken || stripePaymentElement) return;
      showStripeMountError('Payment is taking too long. Check your connection and try again.');
      setStripeStatus('Payment is taking too long. Check your connection and try again.');
    }, 25000);

    function clearMountTimeout() {
      clearTimeout(mountTimedOut);
    }

    function abortIfStale() {
      if (token === stripeSyncToken) return false;
      clearMountTimeout();
      return true;
    }

    destroyStripeElement();
    showWalletLoading();
    setStripeStatus('');

    var payload = buildStripeCheckoutPayload(donation);

    return whenStripePanelVisible()
      .then(function () {
        if (abortIfStale()) return Promise.reject(new Error('STRIPE_MOUNT_ABORTED'));
        return createPaymentIntentViaApi(payload);
      })
      .then(function (intentData) {
        if (abortIfStale()) return Promise.reject(new Error('STRIPE_MOUNT_ABORTED'));
        if (!intentData.publishableKey || !intentData.clientSecret) {
          throw new Error('Invalid Stripe response: missing initialization keys.');
        }
        return loadStripeJs().then(function (StripeCtor) {
          if (abortIfStale()) return Promise.reject(new Error('STRIPE_MOUNT_ABORTED'));
          stripeInstance = StripeCtor(intentData.publishableKey, { locale: 'en' });
          stripeElements = stripeInstance.elements({
            clientSecret: intentData.clientSecret,
            appearance: getStripeAppearance(),
            loader: 'auto',
          });

          stripePaymentElement = stripeElements.create('payment', {
            layout: {
              type: 'tabs',
              defaultCollapsed: false,
            },
            business: { name: CAMPAIGN_NAME },
            fields: {
              billingDetails: {
                name: 'never',
                email: 'never',
                phone: 'never',
                address: 'auto',
              },
            },
            wallets: {
              applePay: 'never',
              googlePay: 'never',
            },
            paymentMethodOrder: ['card', 'link'],
          });
          hideWalletLoading();
          stripeHost.innerHTML = '';
          stripeHost.classList.remove('is-wallet-loading');
          setSaveCardVisible(false);
          stripePaymentReady = false;

          return withCardPanelForMount(function () {
            return Promise.resolve(stripePaymentElement.mount(stripeHost));
          }).then(function () {
            if (abortIfStale()) return Promise.reject(new Error('STRIPE_MOUNT_ABORTED'));
            return probeAndMountExpressCheckout();
          });
        })
        .then(function () {
          if (abortIfStale()) return;
          clearMountTimeout();
          if (stripePaymentElement && typeof stripePaymentElement.on === 'function') {
            stripePaymentElement.on('ready', function () {
              stripePaymentReady = true;
              if (selectedPaymentMethod === 'card') {
                setSaveCardVisible(true);
              }
              if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost') {
                setStripeStatus('Apple Pay and Google Pay require HTTPS and a domain registered with Stripe.');
              }
            });
          }
          setStripeStatus('');
          syncPaymentMethodUi();
          trackTikTok('trackAddPaymentInfo', {
            amount: donation,
            currency: getCheckoutCurrencyCode(),
            content_name: CAMPAIGN_NAME,
          });
          trackMetaPixel('trackAddPaymentInfo', getMetaTrackingParams({
            amount: donation,
            currency: getCheckoutCurrencyCode(),
          }));

          stripeIntent = {
            amount: donation,
            clientSecret: intentData.clientSecret,
            publishableKey: intentData.publishableKey,
            paymentIntentId: intentData.paymentIntentId || paymentIntentIdFromClientSecret(intentData.clientSecret),
          };
        });
      })
      .catch(function (err) {
        clearMountTimeout();
        if (abortIfStale() || (err && err.message === 'STRIPE_MOUNT_ABORTED')) return;
        showStripeMountError(err.message || 'Could not prepare payment.');
        setStripeStatus(err.message || 'Could not prepare payment.');
        throw err;
      });
  }

  function flushStripeSync() {
    var donation = stripePendingAmount;
    if (!Number.isFinite(donation) || donation < 1) {
      return Promise.resolve();
    }

    if (stripeIntent && stripeIntent.amount === donation && stripePaymentElement) {
      stripePendingAmount = null;
      return Promise.resolve();
    }

    // Join an in-flight mount without bumping the abort token (that was aborting the first load).
    if (stripeMountPromise) {
      return stripeMountPromise
        .catch(function () {})
        .then(function () {
          if (stripeIntent && stripePaymentElement && stripeIntent.amount === donation) {
            stripePendingAmount = null;
            return;
          }
          return flushStripeSync();
        });
    }

    if (stripeIntent && stripePaymentElement && stripeElements) {
      var updateToken = ++stripeSyncToken;
      return updatePaymentIntentViaApi(donation)
        .then(function (data) {
          if (updateToken !== stripeSyncToken) return;
          stripeIntent.amount = donation;
          if (data && data.clientSecret) {
            stripeIntent.clientSecret = data.clientSecret;
          }
          if (typeof stripeElements.fetchUpdates === 'function') {
            return stripeElements.fetchUpdates();
          }
        })
        .then(function () {
          if (updateToken !== stripeSyncToken) return;
          stripePendingAmount = null;
        })
        .catch(function () {
          if (updateToken !== stripeSyncToken) return;
          return mountStripe(donation, updateToken).then(function () {
            if (stripePendingAmount !== donation) {
              return flushStripeSync();
            }
          });
        });
    }

    var token = ++stripeSyncToken;
    stripeMountPromise = mountStripe(donation, token)
      .then(function () {
        if (stripePendingAmount !== donation) {
          return flushStripeSync();
        }
        stripePendingAmount = null;
      })
      .catch(function (err) {
        if (err && err.message === 'STRIPE_MOUNT_ABORTED') return;
        throw err;
      })
      .finally(function () {
        stripeMountPromise = null;
      });

    return stripeMountPromise;
  }

  function syncStripeAmount() {
    if (isInlineCheckout()) {
      stripePendingAmount = getDonationAmount();
      return flushStripeSync();
    }
    if (paymentStep < 1) return Promise.resolve();
    if (paymentStep === 1 && !stripePreloadEnabled) {
      return Promise.resolve();
    }
    stripePendingAmount = getDonationAmount();
    return flushStripeSync();
  }

  function prewarmStripeCheckout() {
    loadStripeJs().catch(function () {});
    if (isInlineCheckout()) {
      return syncStripeAmount();
    }
    if (paymentStep === 2) {
      return syncStripeAmount();
    }
    setStripePreload(true);
    return whenPaymentSheetOpen().then(function () {
      return syncStripeAmount();
    });
  }

  function ensureStripeReady() {
    return whenPaymentSheetOpen()
      .then(function () {
        return whenStripePanelVisible();
      })
      .then(function () {
        return syncStripeAmount();
      });
  }

  function toIntegerAmount(value) {
    var digits = String(value || '').replace(/\D/g, '');
    if (!digits) return NaN;
    var n = Number(digits);
    return Number.isFinite(n) ? n : NaN;
  }

  function getMinimumDonation() {
    if (window.GfmCheckoutCurrency && typeof window.GfmCheckoutCurrency.getMinimumCharge === 'function') {
      return window.GfmCheckoutCurrency.getMinimumCharge(getCheckoutCurrencyCode());
    }
    return 1;
  }

  function formatMoney(value) {
    var n = Number(value);
    if (!Number.isFinite(n)) n = 0;
    var code = getCheckoutCurrencyCode();
    var minFrac = 2;
    var maxFrac = 2;
    if (window.GfmCheckoutCurrency && typeof window.GfmCheckoutCurrency.getFractionDigits === 'function') {
      var digits = window.GfmCheckoutCurrency.getFractionDigits(code);
      minFrac = digits.min;
      maxFrac = digits.max;
    }
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: minFrac,
      maximumFractionDigits: maxFrac,
    }).format(n);
  }

  function formatMoneyWhole(value) {
    var n = Number(value);
    if (!Number.isFinite(n)) n = 0;
    var code = getCheckoutCurrencyCode();
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(n);
  }

  function onCurrencyChanged() {
    if (typeof window.GfmCheckoutCurrency !== 'undefined' && window.GfmCheckoutCurrency.refreshLabels) {
      window.GfmCheckoutCurrency.refreshLabels();
    }
    initDonorTickerAmounts();
    destroyStripeElement();
    stripeIntent = null;
    stripeSyncToken++;
    updateSummaryText();
    if (paymentStep === 2) {
      ensureStripeReady().catch(function (err) {
        if (err && err.message !== 'STRIPE_MOUNT_ABORTED') {
          setStripeStatus(err.message || 'Could not prepare payment.');
        }
      });
    }
  }

  function isCustomAmountActive() {
    var customCard = document.getElementById('dbox-custom-card');
    if (!customInput || !customCard) return !!customInput;
    var active = document.activeElement;
    return (
      customCard.classList.contains('is-selected') ||
      active === customInput ||
      (active && customCard.contains && customCard.contains(active))
    );
  }

  function showDonationAmountError() {
    if (customAmountError) {
      customAmountError.textContent = 'Please enter at least ' + formatMoney(getMinimumDonation());
      customAmountError.hidden = false;
    }
    if (customAmountBox) customAmountBox.classList.add('is-error');
    if (customInput) customInput.focus();
  }

  function clearDonationAmountError() {
    if (customAmountBox) customAmountBox.classList.remove('is-error');
    if (customAmountError) customAmountError.hidden = true;
  }

  function syncDonationAmountError() {
    if (getDonationAmount() >= getMinimumDonation()) {
      clearDonationAmountError();
    }
  }

  function getDonationAmount() {
    if (customInput && isCustomAmountActive()) {
      var custom = toIntegerAmount(customInput.value);
      if (Number.isFinite(custom) && custom > 0) return custom;
    }
    return selectedAmount;
  }

  function updateSummaryText() {
    var donation = getDonationAmount();
    if (summaryDonation) summaryDonation.textContent = formatMoney(donation);
    if (summaryTotal) summaryTotal.textContent = formatMoney(donation);
    if (paymentSheetAmount) {
      paymentSheetAmount.textContent = 'Total: ' + formatMoney(donation);
    }
  }

  function updateSummary() {
    updateSummaryText();
    trackTikTok('trackAddToCart', {
      amount: getDonationAmount(),
      currency: getCheckoutCurrencyCode(),
      content_name: CAMPAIGN_NAME,
    });
    syncStripeAmount().catch(function () {});
  }

  function getAmountOptionElements() {
    if (!amountGrid) return [];
    return amountGrid.querySelectorAll('.amount-chip, .amount-card[data-amount], .dbox-card[data-amount]');
  }

  function setSelectedChip(amount) {
    selectedAmount = amount;
    if (customInput) {
      if (document.getElementById('dbox-custom-card')) {
        customInput.value = '';
      } else {
        customInput.value = String(amount);
      }
    }
    getAmountOptionElements().forEach(function (chip) {
      var chipAmount = Number(chip.dataset.amount);
      chip.classList.toggle('is-selected', chipAmount === amount);
    });
    var customCard = document.getElementById('dbox-custom-card');
    if (customCard) customCard.classList.remove('is-selected');
    syncDonationAmountError();
    updateSummary();
  }

  function setDonateButtonLabel(btn, label) {
    var labelNode = btn.querySelector('.btn-donate__label');
    if (labelNode) {
      labelNode.textContent = label;
      return;
    }
    var icon = btn.querySelector('.bi');
    btn.textContent = '';
    btn.appendChild(document.createTextNode(label));
    if (icon) {
      btn.appendChild(document.createTextNode(' '));
      btn.appendChild(icon);
    }
  }

  function updateDonateButtonLabel() {
    var label;
    if (isInlineCheckout()) {
      label = window.GFM_CHECKOUT_PRIMARY_LABEL || 'Donate now';
    } else if (paymentStep === 1) {
      label = 'Continue';
    } else if (paymentStep === 2) {
      label = 'Donate now';
    } else {
      label = window.GFM_CHECKOUT_PRIMARY_LABEL || 'Donate now';
    }
    donateButtons.forEach(function (btn) {
      setDonateButtonLabel(btn, label);
    });
  }

  function updateCheckoutChrome() {
    var titles = {
      0: 'Choose amount',
      1: 'Your details',
      2: 'Payment',
    };
    if (checkoutCardTitle) {
      checkoutCardTitle.textContent = titles[paymentStep] || titles[0];
    }
    if (paymentSheetBack) {
      paymentSheetBack.hidden = paymentStep === 0;
    }
    if (checkoutCard) {
      checkoutCard.classList.toggle('is-step-identity', hasIdentityStep() && paymentStep === 1);
      checkoutCard.classList.toggle('is-step-payment', paymentStep === 2);
    }
  }

  function setPaymentStep(step) {
    paymentStep = step;
    var isStep0 = step === 0;
    var isStep1 = step === 1;
    var isStep2 = step === 2;

    if (checkoutPanelAmount) {
      checkoutPanelAmount.hidden = !isStep0;
    }

    if (isInlineCheckout()) {
      if (paymentStepIdentity) {
        paymentStepIdentity.classList.add('is-active');
        paymentStepIdentity.hidden = false;
      }
      if (paymentStepStripe) {
        paymentStepStripe.classList.add('is-active');
        paymentStepStripe.hidden = false;
        paymentStepStripe.classList.remove('is-preloading');
      }
      setStripePreload(false);
      updateCheckoutChrome();
      updateDonateButtonLabel();
      return;
    }

    if (paymentStepIdentity) {
      paymentStepIdentity.classList.toggle('is-active', isStep1);
      paymentStepIdentity.hidden = !isStep1;
    }
    if (paymentStepStripe) {
      paymentStepStripe.classList.toggle('is-active', isStep2);
      paymentStepStripe.hidden = !isStep2 && !isStep1;
      if (isStep2) {
        paymentStepStripe.classList.remove('is-preloading');
        setStripePreload(false);
      } else if (isStep1) {
        setStripePreload(true);
      } else {
        setStripePreload(false);
      }
    }
    if (paymentSheet) {
      paymentSheet.classList.toggle('is-step-two', isStep2);
    }
    updateCheckoutChrome();
    updateDonateButtonLabel();
  }

  function trackInitiateCheckout() {
    var payload = {
      amount: getDonationAmount(),
      currency: getCheckoutCurrencyCode(),
    };
    trackTikTok('trackInitiateCheckout', {
      amount: payload.amount,
      currency: payload.currency,
      content_name: CAMPAIGN_NAME,
    });
    trackMetaPixel('trackInitiateCheckout', getMetaTrackingParams({
      amount: payload.amount,
      currency: payload.currency,
    }));
  }

  function openPaymentSheet() {
    if (!hasIdentityStep()) {
      setPaymentStep(2);
      updateSummaryText();
      if (isInlineCheckout()) {
        if (checkoutCard) {
          scrollToCheckout(checkoutCard);
        }
        ensureStripeReady().catch(function (err) {
          if (err && err.message !== 'STRIPE_MOUNT_ABORTED') {
            setStripeStatus(err.message || 'Could not prepare payment.');
          }
        });
      } else if (paymentSheet) {
        paymentSheet.hidden = false;
        document.body.classList.add('payment-sheet-open');
        requestAnimationFrame(function () {
          paymentSheet.classList.add('is-open');
          ensureStripeReady().catch(function (err) {
            if (err && err.message !== 'STRIPE_MOUNT_ABORTED') {
              setStripeStatus(err.message || 'Could not prepare payment.');
            }
          });
        });
      }
      trackInitiateCheckout();
      return;
    }

    setPaymentStep(1);
    if (isInlineCheckout()) {
      if (checkoutCard) {
        scrollToCheckout(checkoutCard);
      }
      prewarmStripeCheckout().catch(function () {});
      trackInitiateCheckout();
      return;
    }
    if (!paymentSheet) return;
    paymentSheet.hidden = false;
    document.body.classList.add('payment-sheet-open');
    requestAnimationFrame(function () {
      paymentSheet.classList.add('is-open');
    });
    prewarmStripeCheckout().catch(function () {});
    trackInitiateCheckout();
  }

  function closePaymentSheet() {
    setStripePreload(false);
    if (isInlineCheckout()) {
      setPaymentStep(0);
      destroyStripeElement();
      setStripeStatus('');
      return;
    }
    if (!paymentSheet) return;
    paymentSheet.classList.remove('is-open');
    document.body.classList.remove('payment-sheet-open');
    setTimeout(function () {
      if (!paymentSheet.classList.contains('is-open')) {
        paymentSheet.hidden = true;
        setPaymentStep(0);
        destroyStripeElement();
        setStripeStatus('');
      }
    }, 320);
  }

  function goBackCheckout() {
    if (paymentStep === 2) {
      if (hasIdentityStep()) {
        goBackToIdentityStep();
      } else {
        closePaymentSheet();
      }
      return;
    }
    if (paymentStep === 1) {
      closePaymentSheet();
    }
  }

  function syncAnonymousFields() {
    // Public anonymity only — keep name fields available for billing.
  }

  function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
  }

  function validateIdentityStep() {
    // Apple Pay / Google Pay collect payer details in the wallet sheet.
    if (isWalletPaymentMethod(selectedPaymentMethod)) return true;

    var email = donorEmail && donorEmail.value ? donorEmail.value.trim() : '';
    if (!email) {
      alert('Please enter your email address.');
      if (donorEmail) donorEmail.focus();
      return false;
    }
    if (!isValidEmail(email)) {
      alert('Please enter a valid email address.');
      if (donorEmail) donorEmail.focus();
      return false;
    }
    return true;

  }

  function goToPaymentStep() {
    if (!validateIdentityStep()) return;
    setPaymentStep(2);
    updateSummaryText();
    requestAnimationFrame(function () {
      ensureStripeReady().catch(function (err) {
        if (err && err.message !== 'STRIPE_MOUNT_ABORTED') {
          setStripeStatus(err.message || 'Could not prepare payment.');
        }
      });
    });
  }

  function goBackToIdentityStep() {
    setPaymentStep(1);
    setStripeStatus('');
  }

  function submitDonation() {
    var total = getDonationAmount();
    var pendingPiId = stripeIntent && stripeIntent.paymentIntentId ? stripeIntent.paymentIntentId : '';
    rememberPendingPurchase(pendingPiId, total);

    trackTikTok('trackClickButton', {
      amount: total,
      currency: getCheckoutCurrencyCode(),
      button_name: 'Donate now',
      content_name: CAMPAIGN_NAME,
    });
    trackTikTok('trackSubmitForm', {
      amount: total,
      currency: getCheckoutCurrencyCode(),
      content_name: CAMPAIGN_NAME,
    });

    ensureStripeReady()
      .then(function () {
        if (!stripeInstance || !stripeElements || !stripeIntent) {
          throw new Error('Payment is not ready yet.');
        }
        setStripeStatus('Confirming payment...');
        return syncDonorDetailsBeforeConfirm(total);
      })
      .then(function () {
        return stripeInstance.confirmPayment({
          elements: stripeElements,
          redirect: 'if_required',
          confirmParams: getStripeConfirmParams(),
        });
      })
      .then(function (result) {
        handleStripePaymentResult(result, total);
      })
      .catch(function (err) {
        setStripeStatus(err.message || 'Error processing payment.');
      });
  }

  if (amountGrid) {
    amountGrid.addEventListener('click', function (ev) {
      var chip = ev.target.closest('.amount-chip, .amount-card[data-amount], .dbox-card[data-amount]');
      if (!chip) return;
      var amount = Number(chip.dataset.amount);
      if (!Number.isFinite(amount)) return;
      setSelectedChip(amount);
    });
  }

  if (customInput) customInput.addEventListener('input', function () {
    customInput.value = customInput.value.replace(/\D/g, '');
    var parsed = toIntegerAmount(customInput.value);
    if (Number.isFinite(parsed) && parsed > 0) {
      selectedAmount = parsed;
    } else {
      selectedAmount = 0;
    }
    getAmountOptionElements().forEach(function (chip) {
      chip.classList.remove('is-selected');
    });
    var customCard = document.getElementById('dbox-custom-card');
    if (customCard) customCard.classList.add('is-selected');
    syncDonationAmountError();
    updateSummary();
  });

  if (customInput) customInput.addEventListener('blur', function () {
    var customCard = document.getElementById('dbox-custom-card');
    if (customCard) {
      if (!customCard.classList.contains('is-selected')) return;
      var customValue = toIntegerAmount(customInput.value);
      if (!Number.isFinite(customValue) || customValue < 1) {
        customCard.classList.remove('is-selected');
        customInput.value = '';
        selectedAmount = 0;
        updateSummary();
        return;
      }
      selectedAmount = customValue;
      customInput.value = String(customValue);
      updateSummary();
      return;
    }
    var n = toIntegerAmount(customInput.value);
    if (!Number.isFinite(n) || n < 1) {
      selectedAmount = 0;
      customInput.value = '';
      getAmountOptionElements().forEach(function (chip) {
        chip.classList.remove('is-selected');
      });
      updateSummary();
      return;
    }
    selectedAmount = n;
    customInput.value = String(n);
    updateSummary();
  });

  if (anonymousCheckbox) {
    anonymousCheckbox.addEventListener('change', syncAnonymousFields);
  }

  function onDonateButtonClick() {
    if (isInlineCheckout()) {
      if (getDonationAmount() < getMinimumDonation()) {
        showDonationAmountError();
        return;
      }
      clearDonationAmountError();
      if (hasIdentityStep() && !validateIdentityStep()) return;
      submitDonation();
      return;
    }

    if (paymentStep === 0) {
      if (getDonationAmount() < getMinimumDonation()) {
        showDonationAmountError();
        return;
      }
      clearDonationAmountError();
      openPaymentSheet();
      return;
    }
    if (paymentStep === 1 && hasIdentityStep()) {
      goToPaymentStep();
      return;
    }
    submitDonation();
  }

  donateButtons.forEach(function (btn) {
    btn.addEventListener('click', onDonateButtonClick);
  });

  if (paymentSheetBack) {
    paymentSheetBack.addEventListener('click', function () {
      if (isInlineCheckout()) {
        goBackCheckout();
      } else {
        goBackToIdentityStep();
      }
    });
  }

  if (paymentSheet) {
    paymentSheet.querySelectorAll('[data-payment-close]').forEach(function (trigger) {
      trigger.addEventListener('click', closePaymentSheet);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (paymentSheet.classList.contains('is-open')) {
        closePaymentSheet();
      } else if (isInlineCheckout() && paymentStep > 0) {
        goBackCheckout();
      }
    });
  } else if (isInlineCheckout()) {
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && paymentStep > 0) {
        goBackCheckout();
      }
    });
  }

  var DONOR_TICKS = [
    { type: 'summary', text: 'Lara Archetti + 20 others donated' },
    { name: 'Lara Archetti', amount: '18', currency: 'usd' },
    { name: 'Anonymous', amount: '52', currency: 'usd' },
    { name: 'ביאנה קריץ', amount: '15', currency: 'usd' },
    { name: 'Charlie Wookey', amount: '10', currency: 'usd' },
    { name: 'alexia georgiou', amount: '10', currency: 'usd' },
    { name: 'James Morrison', amount: '8', currency: 'usd' },
    { name: 'Priya Shah', amount: '8', currency: 'usd' },
    { name: 'Marcus Lee', amount: '9', currency: 'usd' },
  ];

  function formatDonorTickAmount(amount, currencyCode) {
    var code = String(currencyCode || getCheckoutCurrencyCode()).toUpperCase();
    try {
      return new Intl.NumberFormat('en', {
        style: 'currency',
        currency: code,
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }).format(Number(amount));
    } catch (e) {
      return formatMoneyWhole(Number(amount));
    }
  }

  function initDonorTickerAmounts() {
    var el = document.getElementById('donor-ticker-text');
    if (!el || !el._gfmTickIndex) return;
    var item = DONOR_TICKS[el._gfmTickIndex % DONOR_TICKS.length];
    if (item && item.type !== 'summary') {
      el.textContent = item.name + ' donated ' + formatDonorTickAmount(item.amount, item.currency);
    }
  }

  function initDonorTicker() {
    var bar = document.getElementById('donor-ticker');
    var el = document.getElementById('donor-ticker-text');
    if (!bar || !el) return;

    var index = 0;

    function formatTick(item) {
      if (item.type === 'summary') return item.text;
      return item.name + ' donated ' + formatDonorTickAmount(item.amount, item.currency);
    }

    function showNext() {
      bar.classList.add('is-fading');
      setTimeout(function () {
        el.textContent = formatTick(DONOR_TICKS[index]);
        el._gfmTickIndex = index;
        index = (index + 1) % DONOR_TICKS.length;
        bar.classList.remove('is-fading');
      }, 350);
    }

    el.textContent = formatTick(DONOR_TICKS[0]);
    el._gfmTickIndex = 0;
    index = 1;
    setInterval(showNext, 4000);
  }

  function initGuaranteeSheet() {
    var sheet = document.getElementById('guarantee-sheet');
    if (!sheet) return;

    var trigger = document.getElementById('cb5cc0de-d74e-f89f-9d2c-009c8b77d7c7');
    var closeTriggers = sheet.querySelectorAll('[data-guarantee-close]');

    function openSheet() {
      sheet.hidden = false;
      requestAnimationFrame(function () {
        sheet.classList.add('is-open');
      });
      document.body.classList.add('guarantee-sheet-open');
    }

    function closeSheet() {
      sheet.classList.remove('is-open');
      document.body.classList.remove('guarantee-sheet-open');
      setTimeout(function () {
        if (!sheet.classList.contains('is-open')) {
          sheet.hidden = true;
        }
      }, 320);
    }

    if (trigger) {
      trigger.addEventListener('click', function (e) {
        e.preventDefault();
        openSheet();
      });
    }

    closeTriggers.forEach(function (node) {
      node.addEventListener('click', closeSheet);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && sheet.classList.contains('is-open')) {
        closeSheet();
      }
    });
  }

  function hideCheckoutSkeleton() {
    if (!document.body.classList.contains('is-checkout-loading')) return;
    document.body.classList.remove('is-checkout-loading');
    var skeleton = document.getElementById('checkout-skeleton');
    if (skeleton) {
      skeleton.setAttribute('aria-busy', 'false');
      skeleton.setAttribute('aria-hidden', 'true');
    }
  }

  function initCheckout() {
    syncPayPalOptionVisibility();
    bindPaymentMethodPicker();
    bindFloatingLabels();
    revealWalletOptions();
    selectedPaymentMethod = pickDefaultPaymentMethod();
    paymentMethodInitialized = true;
    syncPaymentMethodUi();

    if (isInlineCheckout()) {
      setPaymentStep(2);
    } else {
      setPaymentStep(0);
    }

    // Set amount without kicking off Stripe yet — avoid racing ensureStripeReady.
    selectedAmount = DEFAULT_AMOUNT;
    if (customInput) {
      if (document.getElementById('dbox-custom-card')) {
        customInput.value = '';
      } else {
        customInput.value = String(DEFAULT_AMOUNT);
      }
    }
    getAmountOptionElements().forEach(function (chip) {
      var chipAmount = Number(chip.dataset.amount);
      chip.classList.toggle('is-selected', chipAmount === DEFAULT_AMOUNT);
    });
    var customCard = document.getElementById('dbox-custom-card');
    if (customCard) customCard.classList.remove('is-selected');
    clearDonationAmountError();
    updateSummaryText();
    handlePaymentReturn();
    markCountryFromIp();
    syncAnonymousFields();

    // Reveal checkout as soon as UI is wired — do not wait on Stripe (avoids stuck skeleton).
    var skeletonFallback = window.setTimeout(hideCheckoutSkeleton, 2800);
    window.requestAnimationFrame(function () {
      window.setTimeout(function () {
        window.clearTimeout(skeletonFallback);
        hideCheckoutSkeleton();
      }, 180);
    });

    // IC already fires from gfm-meta-pixel on checkout load; keep as backup (session-deduped).
    trackInitiateCheckout();

    if (isInlineCheckout()) {
      ensureStripeReady().catch(function (err) {
        if (err && err.message !== 'STRIPE_MOUNT_ABORTED') {
          setStripeStatus(err.message || 'Could not prepare payment.');
        }
      });
    } else {
      loadStripeJs().catch(function () {});
    }
    if (typeof window.GfmCheckoutCurrency !== 'undefined' && window.GfmCheckoutCurrency.refreshLabels) {
      window.GfmCheckoutCurrency.refreshLabels();
    }
  }

  if (currencySelect) {
    currencySelect.addEventListener('change', onCurrencyChanged);
  }

  window.GfmCheckout = {
    formatMoneyWhole: formatMoneyWhole,
    getCheckoutCurrencyCode: getCheckoutCurrencyCode,
  };

  initDonorTicker();
  initGuaranteeSheet();
  initCheckout();
})();
