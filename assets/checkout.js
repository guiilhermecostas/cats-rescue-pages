// Checkout público (só Stripe): valor -> dados -> cartão / Apple Pay / Google Pay.
//
// Modos (decididos pelo servidor, em #checkout-config):
//   inline  : Stripe Elements na própria página (cartão + botões de carteira). Pagamento criado no clique.
//   hosted  : sem chave publicável: o botão leva para a página de pagamento da Stripe.
//   off     : sem chave secreta: doação ainda não aberta.
// Os dados do cartão ficam só dentro dos iframes da Stripe; este script nunca os vê.
(() => {
  "use strict";

  const cfg = JSON.parse(document.getElementById("checkout-config").textContent);
  const $ = (id) => document.getElementById(id);
  const MIN = 1;
  const MAX = 10000;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  const newAttempt = () => String(globalThis.crypto?.randomUUID?.() || `${Date.now()}${Math.random().toString(16).slice(2)}`).replace(/[^A-Za-z0-9-]/g, "").slice(0, 60);
  const tracking = () => (window.Utm && typeof window.Utm.get === "function" ? window.Utm.get() : {});

  const state = { amount: 10, busy: false, mode: cfg.mode, attempt: newAttempt(), stripe: null, elements: null };

  /* ---------- mensagens e botão ---------- */
  const say = (message, kind) => {
    const box = $("stripe-status");
    box.textContent = message || "";
    box.classList.toggle("is-info", kind === "info");
  };

  function updateButton() {
    const button = $("btn-donate");
    if (state.mode === "off") {
      button.disabled = true;
      button.textContent = "Donations are not open yet";
      return;
    }
    button.disabled = state.busy || !state.amount;
    button.classList.toggle("is-busy", state.busy);
    button.textContent = state.busy ? "Processing…" : state.amount ? `Donate $${state.amount}` : "Donate";
  }

  /* ---------- valor ---------- */
  function parseAmount(raw) {
    const text = String(raw).trim();
    if (!/^\d{1,5}$/.test(text)) return 0;
    const n = Number(text);
    return n >= MIN && n <= MAX ? n : 0;
  }

  function setAmount(raw, { syncInput = true } = {}) {
    const n = parseAmount(raw);
    state.amount = n;
    $("custom-amount-error").hidden = n > 0;
    if (syncInput && n) $("custom-amount").value = String(n);
    document.querySelectorAll(".amount-chip").forEach((chip) => {
      const on = Number(chip.dataset.amount) === n;
      chip.classList.toggle("is-selected", on);
      chip.setAttribute("aria-pressed", String(on));
    });
    const text = n ? `$${n.toFixed(2)}` : "—";
    $("summary-donation").textContent = text;
    $("summary-total").textContent = text;
    updateButton();
    if (n && state.elements) {
      try { state.elements.update({ amount: n * 100 }); } catch { /* o formulário ainda está carregando */ }
    }
  }

  /* ---------- servidor ---------- */
  async function postJson(url, body) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
    return data;
  }

  /* ---------- modo "hosted": página da Stripe ---------- */
  async function payHosted() {
    if (state.busy || !state.amount) return;
    say("");
    state.busy = true;
    updateButton();
    try {
      const { url } = await postJson("/checkout/session", { slug: cfg.slug, amount: state.amount, params: tracking() });
      let host = "";
      try { host = new URL(url).hostname; } catch { /* inválida */ }
      if (!/(^|\.)stripe\.com$/.test(host)) throw new Error("Payment unavailable. Please try again.");
      if (window.MetaEvents) window.MetaEvents.initiateCheckout(state.amount, "USD", cfg.slug);
      window.location.assign(url);
    } catch (e) {
      state.busy = false;
      updateButton();
      say(e.message);
    }
  }

  /* ---------- modo "inline": Stripe Elements ---------- */
  function fallbackToHosted() {
    state.mode = "hosted";
    applyMode();
  }

  function initStripe() {
    if (typeof window.Stripe !== "function") throw new Error("Stripe.js did not load");
    state.stripe = window.Stripe(cfg.publishableKey);
    state.elements = state.stripe.elements({
      mode: "payment",
      amount: (state.amount || MIN) * 100,
      currency: "usd",
      // Sem paymentMethodTypes: o servidor cria o pagamento com métodos automáticos (Dashboard da Stripe) e a Stripe
      // não deixa misturar os dois modos ("cannot be confirmed through the API configured with automatic payment methods").
      locale: "en",
      appearance: { theme: "stripe", variables: { fontFamily: '"DM Sans", system-ui, sans-serif', colorPrimary: "#274a34", colorText: "#232323", borderRadius: "10px" } },
    });

    // Apple Pay / Google Pay: só aparecem se o aparelho/navegador tiver uma carteira pronta
    const express = state.elements.create("expressCheckout", {
      buttonHeight: 48,
      buttonType: { applePay: "donate", googlePay: "donate" },
      paymentMethods: { applePay: "auto", googlePay: "auto", link: "never", paypal: "never", amazonPay: "never" },
    });
    express.on("ready", (event) => { $("express-checkout-wrap").hidden = !event.availablePaymentMethods; });
    express.on("confirm", (event) => pay(event));
    express.mount("#express-checkout-element");

    // Cartão
    const card = state.elements.create("payment", {
      layout: { type: "tabs" },
      wallets: { applePay: "never", googlePay: "never" }, // as carteiras ficam nos botões de cima
      fields: { billingDetails: { email: "never" } }, // o e-mail vem do campo da página
    });
    const clearLoading = () => $("stripe-payment-element").querySelector(".pay-loading")?.remove();
    card.on("ready", clearLoading);
    card.on("loaderror", () => { clearLoading(); fallbackToHosted(); });
    card.mount("#stripe-payment-element");
  }

  async function pay(expressEvent) {
    if (state.busy || state.mode !== "inline") return;
    say("");
    const fail = (message) => {
      state.busy = false;
      updateButton();
      say(message);
      if (expressEvent) expressEvent.paymentFailed({ reason: "fail" });
    };

    if (!state.amount) return fail("Please enter an amount between $1 and $10,000.");
    let email;
    let name;
    if (expressEvent) {
      email = expressEvent.billingDetails?.email || "";
      name = expressEvent.billingDetails?.name || "";
    } else {
      email = $("donor-email").value.trim();
      if (!EMAIL_RE.test(email)) { $("donor-email").focus(); return fail("Please enter a valid email address so we can send your receipt."); }
      name = [$("donor-first-name").value, $("donor-last-name").value].map((s) => s.trim()).filter(Boolean).join(" ");
    }

    state.busy = true;
    updateButton();
    try {
      const { error: formError } = await state.elements.submit(); // a Stripe valida os campos do cartão
      if (formError) return fail(formError.message || "Please check your payment details.");

      if (window.MetaEvents) window.MetaEvents.initiateCheckout(state.amount, "USD", cfg.slug);
      const intent = await postJson("/checkout/intent", { slug: cfg.slug, amount: state.amount, email, attempt: state.attempt, params: tracking() });

      const confirmParams = { return_url: intent.returnUrl };
      if (!expressEvent) confirmParams.payment_method_data = { billing_details: { email, ...(name ? { name } : {}) } };
      const { error } = await state.stripe.confirmPayment({ elements: state.elements, clientSecret: intent.clientSecret, confirmParams });
      if (error) {
        if (error.code === "payment_intent_unexpected_state") state.attempt = newAttempt();
        return fail(error.message || "Your payment could not be completed.");
      }
      // sem erro: o navegador está sendo levado para a página de agradecimento
    } catch (e) {
      fail(e.message || "Something went wrong. Please try again.");
    }
  }

  /* ---------- modo da página ---------- */
  function applyMode() {
    $("pay-section").hidden = state.mode !== "inline";
    if (state.mode === "off") say("Online donations are not available yet. Please check back soon.", "info");
    updateButton();
  }

  /* ---------- início ---------- */
  document.querySelectorAll(".field--float .field__input").forEach((input) => {
    const sync = () => input.closest(".field--float").classList.toggle("is-filled", input.value !== "");
    input.addEventListener("input", sync);
    input.addEventListener("change", sync);
    sync();
  });

  document.querySelectorAll(".amount-chip").forEach((chip) => chip.addEventListener("click", () => setAmount(chip.dataset.amount)));
  $("custom-amount").addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/\D/g, "").slice(0, 5);
    setAmount(e.target.value, { syncInput: false });
  });
  $("btn-donate").addEventListener("click", () => (state.mode === "inline" ? pay() : state.mode === "hosted" ? payHosted() : undefined));

  if (state.mode === "inline") {
    try { initStripe(); } catch (e) { console.error("[checkout]", e.message); state.mode = "hosted"; }
  }
  applyMode();
  setAmount(state.amount);
})();
