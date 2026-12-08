(function () {
  "use strict";

  var pixelId = "1831168188120899";
  var eventIds = window.__metaEventIds || (window.__metaEventIds = {});

  function uid(prefix) {
    return prefix + "_" + Date.now() + "_" + Math.random().toString(36).slice(2, 10);
  }

  window.dataLayer = window.dataLayer || [];
  if (!window.fbq) {
    var fbq = function () { fbq.callMethod ? fbq.callMethod.apply(fbq, arguments) : fbq.queue.push(arguments); };
    fbq.queue = [];
    fbq.loaded = true;
    fbq.version = "2.0";
    window.fbq = fbq;
  }
  if (!document.querySelector('script[src*="connect.facebook.net/en_US/fbevents.js"]')) {
    var sdk = document.createElement("script");
    sdk.async = true;
    sdk.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(sdk);
  }

  window.fbq("init", pixelId);

  var pageEventId = eventIds.PageView || (eventIds.PageView = uid("pv"));
  window.fbq("track", "PageView", {}, { eventID: pageEventId });

  /** Título real da campanha (a página o declara em <meta name="campaign-title">); senão o nome da página. */
  function contentName(slug) {
    var meta = document.querySelector('meta[name="campaign-title"]');
    return (meta && meta.content) || slug || "donation";
  }

  window.MetaEvents = {
    pageView: function () { window.fbq("track", "PageView", {}, { eventID: pageEventId }); },
    initiateCheckout: function (amount, currency, slug) {
      var id = uid("ic");
      window.fbq("track", "InitiateCheckout", {
        value: Number(amount || 0),
        currency: String(currency || "USD").toUpperCase(),
        content_name: contentName(slug),
        content_ids: slug ? [slug] : [],
        content_type: "product",
      }, { eventID: id });
      sessionStorage.setItem("meta_initiate_checkout_id", id);
    },
    purchase: function (paymentIntentId, amount, currency, slug) {
      var stable = String(paymentIntentId || "payment_confirmed").replace(/[^a-zA-Z0-9]/g, "").slice(-24);
      var id = "purchase_" + stable;
      window.fbq("track", "Purchase", {
        value: Number(amount || 0),
        currency: String(currency || "USD").toUpperCase(),
        content_name: contentName(slug),
        content_ids: slug ? [slug] : [],
        content_type: "product",
      }, { eventID: id });
      sessionStorage.setItem("meta_purchase_event_id", id);
      return id;
    },
  };

  document.addEventListener("click", function (event) {
    var link = event.target && event.target.closest ? event.target.closest("a[href*='/donate'], button[data-donate], .btn-donate") : null;
    if (!link || /\/donate(?:[/?]|$)/.test(location.pathname) === false && !/\/donate(?:[/?]|$)/.test(link.getAttribute("href") || "")) return;
    var slugMatch = location.pathname.match(/^\/([a-z0-9-]+)/);
    var slug = slugMatch ? slugMatch[1] : "";
    window.MetaEvents.initiateCheckout(10, "USD", slug);
  }, true);
})();
