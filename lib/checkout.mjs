import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.mjs";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Renderiza exatamente o checkout da pasta saveweb2zip-com-aid-mission-com/checkout. */
export async function renderCheckout({ slug, title, orgName, ready }) {
  const templatePath = path.join(config.templateAssets, "checkout", "index.html");
  let html = await fs.readFile(templatePath, "utf8");
  const titleText = esc(title);

  html = html
    .replace(/<title>[^<]*<\/title>/, `<title>Donate — ${titleText} | ${esc(orgName)}</title>`)
    .replace(/Help Single Mom Fight Stage 4 Lung and Brain Cancer/g, titleText)
    .replace(/lavenders \(my cats\) eye surgery/g, titleText)
    .replace(/href="(css\/[^"?#]+)"/g, 'href="/checkout-template/$1"')
    .replace(/src="(js\/[^"?#]+)"/g, 'src="/checkout-template/$1"')
    .replace(/src="(images\/[^"?#]+)"/g, 'src="/checkout-template/$1"')
    .replace(/href="(images\/[^"?#]+)"/g, 'href="/checkout-template/$1"')
    .replace(/<script src="js\/checkout-currency\.js"><\/script>\s*<script src="js\/app\.js"><\/script>/g, "")
    .replace(/<script src="js\/checkout-currency\.js"[^>]*><\/script>/g, "")
    .replace(/<script src="js\/app\.js"[^>]*><\/script>/g, "")
    .replace(/<script src="\/checkout-template\/js\/checkout-currency\.js"[^>]*><\/script>/g, "")
    .replace(/<script src="\/checkout-template\/js\/app\.js"[^>]*><\/script>/g, "");

  const bridge = `<script>
    window.GFM_INLINE_CHECKOUT = true;
    window.GFM_CHECKOUT_API_BASE = '/checkout/session';
    window.GFM_THANKYOU_URL = '/${esc(slug)}/thanks';
  </script>
  <script src="/assets/utm.js"></script>
  <script>
  (function () {
    var slug = ${JSON.stringify(slug)};
    var ready = ${ready ? "true" : "false"};
    var amount = 10;
    var $ = function (id) { return document.getElementById(id); };

    function setAmount(value) {
      amount = Math.max(1, Math.min(10000, parseInt(value, 10) || 0));
      var input = $("custom-amount");
      var chipButtons = document.querySelectorAll(".amount-chip");
      if (input) input.value = amount;
      chipButtons.forEach(function (button) {
        button.classList.toggle("is-selected", Number(button.dataset.amount) === amount);
      });
      var t = "$" + amount.toFixed(2);
      if ($("summary-donation")) $("summary-donation").textContent = t;
      if ($("summary-total")) $("summary-total").textContent = t;
      if ($("payment-sheet-amount")) $("payment-sheet-amount").textContent = "Total: " + t;
      var button = $("btn-donate");
      if (button) button.textContent = ready ? "Donate " + (amount ? "$" + amount : "") : "Donations are not open yet";
    }

    document.querySelectorAll(".amount-chip").forEach(function (button) {
      button.addEventListener("click", function () { setAmount(button.dataset.amount); });
    });

    var custom = $("custom-amount");
    if (custom) {
      custom.addEventListener("input", function () {
        this.value = this.value.replace(/[^0-9]/g, "").slice(0, 5);
        setAmount(this.value);
      });
    }

    var card = $("pm-radio-card");
    var apple = $("pm-radio-apple");
    var google = $("pm-radio-google");
    function syncWalletState() {
              var walletSelected = (apple && apple.checked) || (google && google.checked);
              if (expressWrap) expressWrap.hidden = !walletSelected;
              if (walletSelected) {
                donate.hidden = true;
              } else {
                donate.hidden = false;
              }
            }
            [card, apple, google].forEach(function (radio) {
              if (radio) radio.addEventListener("change", syncWalletState);
            });
            syncWalletState();

    var donate = $("btn-donate");
    if (donate) donate.addEventListener("click", function () {
      if (!ready) return;
      if (amount < 1 || amount > 10000) return;
      donate.disabled = true;
      donate.textContent = "Opening secure payment…";
      if (window.MetaEvents) window.MetaEvents.initiateCheckout(amount, "USD", slug);
      fetch("/checkout/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ intent: true, slug: slug, amount: amount, params: window.Utm ? window.Utm.get() : {} })
      }).then(function (response) { return response.json().then(function (data) { if (!response.ok) throw new Error(data.error || "Payment unavailable."); return data; }); })
        .then(async function (data) {
          if (!data.clientSecret || !data.publishableKey) throw new Error("Stripe inline configuration is incomplete.");
          if (!window.Stripe) {
            await new Promise(function (resolve, reject) {
              var script = document.createElement("script");
              script.src = "https://js.stripe.com/v3/";
              script.onload = resolve;
              script.onerror = function () { reject(new Error("Could not load Stripe.js.")); };
              document.head.appendChild(script);
            });
          }
          var stripe = window.Stripe(data.publishableKey);
          var elements = stripe.elements({ clientSecret: data.clientSecret });
          var cardPanel = $("payment-card-panel");
          var cardRadio = $("pm-radio-card");
          var host = $("stripe-payment-element");
          if (cardPanel) cardPanel.hidden = false;
          if (host) {
            host.innerHTML = "";
            host.hidden = false;
            var paymentElement = elements.create("payment", {
              wallets: { applePay: "auto", googlePay: "auto" },
              fields: { billingDetails: "auto" },
              business: { name: "online payment 004" }
            });
            paymentElement.mount(host);
          }
          var expressWrap = $("express-checkout-wrap");
          var expressHost = $("express-checkout-element");
          var expressElement = null;
          if (expressHost) {
            expressElement = elements.create("expressCheckout", {
              paymentMethodOrder: ["apple_pay", "google_pay"]
            });
            expressElement.mount(expressHost);
          }
          if (expressElement) {
              expressElement.on("confirm", async function (event) {
                donate.disabled = true;
                var result = await stripe.confirmPayment({
                  elements: elements,
                  confirmParams: { return_url: window.location.origin + "/" + slug + "/thanks" }
                });
                if (result.error) {
                  donate.disabled = false;
                  alert(result.error.message || "Payment failed.");
                } else {
                  var paymentIntentId = result.paymentIntent ? result.paymentIntent.id : "";
                  var eventId = window.MetaEvents ? window.MetaEvents.purchase(paymentIntentId, amount, "USD", slug) : "";
                  if (paymentIntentId) {
                    fetch("/checkout/confirm", {
                      method: "POST",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify({ slug: slug, paymentIntentId: paymentIntentId, eventId: eventId, params: window.Utm ? window.Utm.get() : {} })
                    }).catch(function () {});
                  }
                }
              });
            }
          donate.disabled = false;
          donate.textContent = "Confirm donation";
          donate.onclick = async function () {
            var walletSelected = (apple && apple.checked) || (google && google.checked);
            if (walletSelected) return;
            donate.disabled = true;
            var result = await stripe.confirmPayment({ elements: elements, confirmParams: { return_url: window.location.origin + "/" + slug + "/thanks" } });
            if (result.error) {
              donate.disabled = false;
              donate.textContent = "Confirm donation";
              alert(result.error.message || "Payment failed.");
            } else {
              var paymentIntentId = result.paymentIntent ? result.paymentIntent.id : "";
              var eventId = window.MetaEvents ? window.MetaEvents.purchase(paymentIntentId, amount, "USD", slug) : "";
              if (paymentIntentId) {
                fetch("/checkout/confirm", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ slug: slug, paymentIntentId: paymentIntentId, eventId: eventId, params: window.Utm ? window.Utm.get() : {} })
                }).catch(function () {});
              }
            }
          };
        })
        .catch(function (error) {
          donate.disabled = false;
          donate.textContent = "Donate " + (amount ? "$" + amount : "");
          alert(error.message || "Payment unavailable.");
        });
    });

    document.body.classList.remove("is-checkout-loading");
    setAmount(10);
  })();
  </script>`;

  const trackingTags = '<script src="/assets/utm.js"></script><script src="/assets/meta-pixel.js"></script>';
  html = html.replace(/<\/body>/i, `${bridge}\n${trackingTags}\n</body>`);
  return html;
}

export function renderThanks({ slug, title, orgName }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Thank you | ${esc(orgName)}</title><link rel="stylesheet" href="/checkout-template/css/styles.css"><style>.thanks-wrap{max-width:480px;margin:0 auto;padding:80px 24px;text-align:center}.thanks-wrap h1{margin-bottom:12px}.thanks-wrap a{display:inline-block;margin-top:24px}</style></head><body><main class="thanks-wrap"><h1>Thank you for your kindness</h1><p>Your donation to <strong>${esc(title)}</strong> was received.</p><a class="btn-donate" href="/${esc(slug)}/">Back to the story</a></main></body></html>`;
}
