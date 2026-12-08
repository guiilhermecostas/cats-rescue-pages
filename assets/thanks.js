// Página de agradecimento: confirma o resultado REAL do pagamento com a Stripe antes de dizer "recebida".
// A Stripe devolve o cliente para cá com ?payment_intent=…&payment_intent_client_secret=…&redirect_status=…
(() => {
  "use strict";

  const cfg = JSON.parse(document.getElementById("checkout-config").textContent);
  const $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(window.location.search);
  const secret = query.get("payment_intent_client_secret") || "";

  function show(which) {
    $("thanks-loading").hidden = true;
    for (const id of ["success", "processing", "failed", "neutral"]) $(`thanks-${id}`).hidden = id !== which;
  }

  /** Conta a compra no Meta uma única vez por pagamento (a página pode ser recarregada). */
  function trackPurchase(intent) {
    const flag = `purchase_sent_${intent.id}`;
    try { if (sessionStorage.getItem(flag)) return; sessionStorage.setItem(flag, "1"); } catch { /* sem sessionStorage */ }
    const dollars = Math.round((intent.amount || 0) / 100);
    const eventId = window.MetaEvents ? window.MetaEvents.purchase(intent.id, dollars, "USD", cfg.slug) : "";
    fetch("/checkout/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug: cfg.slug, paymentIntentId: intent.id, eventId, params: window.Utm ? window.Utm.get() : {} }),
    }).catch(() => { /* o rastreamento nunca atrapalha o doador */ });
  }

  async function check() {
    if (!secret || !cfg.publishableKey || typeof window.Stripe !== "function") return show("neutral");
    try {
      const { paymentIntent, error } = await window.Stripe(cfg.publishableKey).retrievePaymentIntent(secret);
      if (error || !paymentIntent) return show("neutral");
      switch (paymentIntent.status) {
        case "succeeded": trackPurchase(paymentIntent); return show("success");
        case "processing": return show("processing");
        case "requires_payment_method": return show("failed");
        default: return show("neutral");
      }
    } catch {
      show("neutral");
    }
  }

  check();
})();
