(function () {
  'use strict';

  /* Checkout currencies — base + CEE/LatAm (PL, CZ, HU, RO, BG, BR, CL, CR, PA, UY; EUR covers EE/LV/LT/HR/GR/MT/SI/SK) */
  var STRIPE_CURRENCIES = [
    'usd', 'gbp', 'cad', 'aud', 'nzd', 'eur', 'chf', 'sek', 'nok', 'dkk',
    'pln', 'czk', 'huf', 'ron', 'bgn', 'brl', 'clp', 'crc', 'pab', 'uyu',
  ];

  var CURRENCY_FLAGS = {
    aud: 'au', bgn: 'bg', brl: 'br', cad: 'ca', chf: 'ch', clp: 'cl', crc: 'cr', czk: 'cz',
    dkk: 'dk', eur: 'eu', gbp: 'gb', huf: 'hu', nok: 'no', nzd: 'nz', pab: 'pa', pln: 'pl',
    ron: 'ro', sek: 'se', usd: 'us', uyu: 'uy',
  };

  var currencyNames =
    typeof Intl !== 'undefined' && Intl.DisplayNames
      ? new Intl.DisplayNames(['en'], { type: 'currency' })
      : null;

  var currencySet = {};
  STRIPE_CURRENCIES.forEach(function (code) {
    currencySet[code] = true;
  });

  /* Stripe zero-decimal presentment currencies (amount = minor units) */
  var ZERO_DECIMAL_CURRENCIES = {
    bif: true, clp: true, djf: true, gnf: true, jpy: true, kmf: true, krw: true, mga: true, pyg: true, rwf: true,
    vnd: true, vuv: true, xaf: true, xof: true, xpf: true,
  };

  var THREE_DECIMAL_CURRENCIES = {
    bhd: true, jod: true, kwd: true, omr: true, tnd: true,
  };

  /* Stripe minimum charge amounts by settlement/presentment currency */
  var MIN_CHARGE_AMOUNTS = {
    usd: 0.5, aed: 2, ars: 0.5, aud: 0.5, bgn: 1, brl: 0.5, cad: 0.5, chf: 0.5, clp: 50, cop: 0.5,
    crc: 50, czk: 15, dkk: 2.5, eur: 0.5, gbp: 0.3, hkd: 4, huf: 175, idr: 0.5, ils: 0.5, inr: 0.5,
    jpy: 50, krw: 50, mxn: 10, myr: 2, nok: 3, nzd: 0.5, pab: 0.5, php: 0.5, pln: 2, ron: 2, rub: 0.5,
    sek: 3, sgd: 0.5, thb: 10, uyu: 15, zar: 0.5,
  };

  function getExponent(code) {
    var c = String(code || '').toLowerCase();
    if (ZERO_DECIMAL_CURRENCIES[c]) return 0;
    if (THREE_DECIMAL_CURRENCIES[c]) return 3;
    return 2;
  }

  function isZeroDecimalDisplay(code) {
    return !!ZERO_DECIMAL_CURRENCIES[String(code || '').toLowerCase()];
  }

  function getFractionDigits(code) {
    var c = String(code || '').toLowerCase();
    if (ZERO_DECIMAL_CURRENCIES[c]) return { min: 0, max: 0 };
    if (THREE_DECIMAL_CURRENCIES[c]) return { min: 3, max: 3 };
    return { min: 2, max: 2 };
  }

  function getMinimumCharge(code) {
    var c = String(code || '').toLowerCase();
    if (MIN_CHARGE_AMOUNTS[c] !== undefined) return MIN_CHARGE_AMOUNTS[c];
    var exp = getExponent(c);
    if (exp === 0) return 50;
    return 0.5;
  }

  function toMinorUnits(amount, code) {
    var n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return 0;
    var exp = getExponent(code);
    if (exp === 0) return Math.round(n);
    return Math.round(n * Math.pow(10, exp));
  }

  function updateDecimalSuffixVisibility() {
    var hide = isZeroDecimalDisplay(getCurrency());
    document.querySelectorAll('.custom-amount__suffix').forEach(function (el) {
      el.style.display = hide ? 'none' : '';
    });
    document.querySelectorAll('.custom-amount').forEach(function (el) {
      el.classList.toggle('custom-amount--no-decimals', hide);
    });
  }

  function getCurrencyName(code) {
    var upper = code.toUpperCase();
    if (currencyNames) {
      try {
        return currencyNames.of(upper) || upper;
      } catch (e) {
        return upper;
      }
    }
    return upper;
  }

  function buildCurrencyLabel(code) {
    var upper = code.toUpperCase();
    return getCurrencyName(code) + ' (' + upper + ')';
  }

  function getFlagCode(code) {
    return CURRENCY_FLAGS[code] || 'un';
  }

  function applyRawFlag(el, flagCode) {
    if (!el) return;
    var flag = String(flagCode || '').toLowerCase();
    if (!/^[a-z]{2}$/.test(flag)) flag = 'us';
    var preserved = [];
    el.classList.forEach(function (cls) {
      if (cls.indexOf('fi-') !== 0 && cls !== 'fi' && cls !== 'fis') {
        preserved.push(cls);
      }
    });
    el.className = preserved.join(' ');
    el.classList.add('fi', 'fi-' + flag, 'fis');
  }

  function applyFlagClass(el, code) {
    if (!el) return;
    var flag = getFlagCode(code);
    var preserved = [];
    el.classList.forEach(function (cls) {
      if (cls.indexOf('fi-') !== 0 && cls !== 'fi' && cls !== 'fis') {
        preserved.push(cls);
      }
    });
    el.className = preserved.join(' ');
    el.classList.add('fi', 'fi-' + flag, 'fis');
  }

  function getSymbolForCurrency(code) {
    var upper = code.toUpperCase();
    try {
      var parts = new Intl.NumberFormat('en', {
        style: 'currency',
        currency: upper,
        currencyDisplay: 'narrowSymbol',
      }).formatToParts(1);
      var currencyPart = null;
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].type === 'currency') {
          currencyPart = parts[i];
          break;
        }
      }
      if (currencyPart && currencyPart.value) {
        return currencyPart.value;
      }
    } catch (e) {}
    return upper;
  }

  var visitorCountry = '';

  function getCurrency() {
    var select = document.getElementById('currency-select');
    var value = select && select.value ? String(select.value).toLowerCase() : 'usd';
    return currencySet[value] ? value : 'usd';
  }

  function getSymbol() {
    return getSymbolForCurrency(getCurrency());
  }

  function formatChipAmount(amount) {
    if (window.GfmCheckout && typeof window.GfmCheckout.formatMoneyWhole === 'function') {
      return window.GfmCheckout.formatMoneyWhole(amount);
    }
    return getSymbol() + amount;
  }

  function updateTriggerDisplay(code) {
    var currency = currencySet[code] ? code : 'usd';
    var upper = currency.toUpperCase();
    var triggerText = document.getElementById('currency-trigger-text');
    var triggerFlag = document.getElementById('currency-trigger-flag');

    if (triggerText) {
      triggerText.textContent = upper;
    }
    if (currency === 'usd' && visitorCountry) {
      applyRawFlag(triggerFlag, visitorCountry);
      if (triggerFlag) triggerFlag.setAttribute('title', visitorCountry.toUpperCase());
    } else {
      applyFlagClass(triggerFlag, currency);
      if (triggerFlag) triggerFlag.removeAttribute('title');
    }
  }

  function markVisitorCountry(countryCode) {
    var code = String(countryCode || '').toLowerCase();
    if (!/^[a-z]{2}$/.test(code)) return;
    visitorCountry = code;
    updateTriggerDisplay(getCurrency());
  }

  function updateSheetSelection(code) {
    var list = document.getElementById('currency-sheet-list');
    if (!list) return;

    list.querySelectorAll('.currency-sheet__option').forEach(function (btn) {
      var isSelected = btn.getAttribute('data-currency') === code;
      btn.classList.toggle('is-selected', isSelected);
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    });
  }

  function refreshLabels() {
    var symbol = getSymbol();
    var code = getCurrency().toUpperCase();

    document.querySelectorAll('[data-amount-display]').forEach(function (el) {
      var amount = Number(el.getAttribute('data-amount-display'));
      if (!Number.isFinite(amount) || amount <= 0) return;
      el.textContent = formatChipAmount(amount);
    });

    document.querySelectorAll('.js-currency-symbol').forEach(function (el) {
      el.textContent = symbol;
    });

    document.querySelectorAll('.js-currency-code').forEach(function (el) {
      el.textContent = code;
    });

    updateTriggerDisplay(getCurrency());
    updateSheetSelection(getCurrency());
    updateDecimalSuffixVisibility();
  }

  function setCurrency(code) {
    var select = document.getElementById('currency-select');
    if (!select || !currencySet[code]) return;

    if (select.value === code) {
      refreshLabels();
      return;
    }

    select.value = code;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    refreshLabels();
  }

  function initCurrencySelect() {
    var select = document.getElementById('currency-select');
    if (!select) return;

    var previous = (select.value || 'usd').toLowerCase();
    var codes = STRIPE_CURRENCIES.slice().sort(function (a, b) {
      return getCurrencyName(a).localeCompare(getCurrencyName(b), 'en');
    });

    select.textContent = '';
    codes.forEach(function (code) {
      var option = document.createElement('option');
      option.value = code;
      option.textContent = buildCurrencyLabel(code);
      select.appendChild(option);
    });

    select.value = currencySet[previous] ? previous : 'usd';
  }

  function initCurrencySheet() {
    var sheet = document.getElementById('currency-sheet');
    var list = document.getElementById('currency-sheet-list');
    var trigger = document.getElementById('currency-trigger');
    var triggerWrap = document.getElementById('currency-trigger-wrap');

    if (!sheet || !list) return;

    var closeTriggers = sheet.querySelectorAll('[data-currency-close]');
    var codes = STRIPE_CURRENCIES.slice().sort(function (a, b) {
      return getCurrencyName(a).localeCompare(getCurrencyName(b), 'en');
    });

    list.textContent = '';
    codes.forEach(function (code) {
      var upper = code.toUpperCase();
      var name = getCurrencyName(code);
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'currency-sheet__option';
      btn.setAttribute('data-currency', code);
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', 'false');

      var flag = document.createElement('span');
      flag.className = 'currency-sheet__flag fi fis';
      applyFlagClass(flag, code);

      var codeEl = document.createElement('span');
      codeEl.className = 'currency-sheet__code';
      codeEl.textContent = upper;

      var nameEl = document.createElement('span');
      nameEl.className = 'currency-sheet__name';
      nameEl.textContent = name;

      var check = document.createElement('i');
      check.className = 'bi bi-check-lg currency-sheet__check';
      check.setAttribute('aria-hidden', 'true');

      btn.appendChild(flag);
      btn.appendChild(codeEl);
      btn.appendChild(nameEl);
      btn.appendChild(check);

      btn.addEventListener('click', function () {
        setCurrency(code);
        closeSheet();
      });

      li.appendChild(btn);
      list.appendChild(li);
    });

    function openSheet() {
      sheet.hidden = false;
      requestAnimationFrame(function () {
        sheet.classList.add('is-open');
      });
      document.body.classList.add('currency-sheet-open');
      if (trigger) trigger.setAttribute('aria-expanded', 'true');
      updateSheetSelection(getCurrency());
    }

    function closeSheet() {
      sheet.classList.remove('is-open');
      document.body.classList.remove('currency-sheet-open');
      if (trigger) trigger.setAttribute('aria-expanded', 'false');
      setTimeout(function () {
        if (!sheet.classList.contains('is-open')) {
          sheet.hidden = true;
        }
      }, 320);
    }

    function handleOpenClick(e) {
      e.preventDefault();
      openSheet();
    }

    if (triggerWrap) {
      triggerWrap.addEventListener('click', handleOpenClick);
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

  window.GfmCheckoutCurrency = {
    refreshLabels: refreshLabels,
    getCurrency: getCurrency,
    markVisitorCountry: markVisitorCountry,
    currencies: STRIPE_CURRENCIES,
    getExponent: getExponent,
    getMinimumCharge: getMinimumCharge,
    getFractionDigits: getFractionDigits,
    isZeroDecimalDisplay: isZeroDecimalDisplay,
    toMinorUnits: toMinorUnits,
  };

  initCurrencySelect();
  initCurrencySheet();

  var currencySelect = document.getElementById('currency-select');
  if (currencySelect) {
    currencySelect.addEventListener('change', refreshLabels);
  }

  refreshLabels();
})();
