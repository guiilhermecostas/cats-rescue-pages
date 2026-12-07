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

  window.fbq("init", pixelId);

  var pageEventId = eventIds.PageView || (eventIds.PageView = uid("pv"));
  window.fbq("track", "PageView", {}, { eventID: pageEventId });

  window.MetaEvents = {
    pageView: function () { window.fbq("track", "PageView", {}, { eventID: pageEventId }); },
    initiateCheckout: function (amount, currency, slug) {
      var id = eventIds.InitiateCheckout || (eventIds.InitiateCheckout = uid("ic"));
      window.fbq("track", "InitiateCheckout", {
        value: Number(amount || 0),
        currency: String(currency || "USD").toUpperCase(),
        content_name: "online payment 004",
        content_ids: slug ? [slug] : [],
        content_type: "product",
      }, { eventID: id });
      sessionStorage.setItem("meta_initiate_checkout_id", id);
    },
    purchase: function (paymentIntentId, amount, currency, slug) {
      var id = uid("purchase");
      window.fbq("track", "Purchase", {
        value: Number(amount || 0),
        currency: String(currency || "USD").toUpperCase(),
        content_name: "online payment 004",
        content_ids: slug ? [slug] : [],
        content_type: "product",
      }, { eventID: id });
      return id;
    },
  };
})();
