// Aba "Pagamento": chaves da Stripe (secreta + publicável) e registro do domínio para o Apple Pay.
import { $, setBusy, showBanner, hideBanner, toast } from "./dom.js";
import { get, post } from "./api.js";

const MODE_NOTE = {
  inline: "Pronto: cartão, Apple Pay e Google Pay aparecem direto na página de doação.",
  hosted: "Funcionando pela página de pagamento da Stripe. Cole também a chave publicável para o formulário aparecer na própria página.",
  off: "Cole as chaves e salve para abrir as doações.",
};

function drawStatus(stripe) {
  const badge = $("pay-badge");
  if (!stripe.configured) {
    badge.className = "pill pill--warn";
    badge.textContent = "não configurado";
  } else {
    badge.className = `pill ${stripe.mode === "live" ? "pill--ok" : "pill--warn"}`;
    badge.textContent = `${stripe.mode === "live" ? "ativo (ao vivo)" : "modo teste"} · …${stripe.last4}${stripe.source === "env" ? " · ambiente" : ""}`;
  }
  const pk = stripe.publishable || { configured: false };
  $("pay-pk-status").textContent = pk.configured
    ? `Salva: …${pk.last4} (${pk.mode === "live" ? "ao vivo" : "teste"}). Cole outra para trocar.`
    : "Liga o formulário de cartão, Apple Pay e Google Pay na própria página. Sem ela, o botão Donate leva para a página de pagamento da Stripe.";
  $("pay-checkout").textContent = MODE_NOTE[stripe.checkout] || "";
  $("pay-clear").hidden = !((stripe.configured && stripe.source === "painel") || (pk.configured && pk.source === "painel"));
}

export async function loadPayment() {
  try {
    drawStatus((await get("/api/settings")).stripe);
  } catch (e) {
    showBanner($("pay-msg"), e.message);
  }
}

/** Campos em branco não vão no pedido (= não mexe). Remover manda os dois vazios. */
async function save(body, doneMessage) {
  hideBanner($("pay-msg"));
  setBusy($("pay-save"), true, "Testando…");
  try {
    const { stripe } = await post("/api/settings", body);
    drawStatus(stripe);
    $("pay-key").value = "";
    $("pay-publishable-key").value = "";
    const notes = [doneMessage];
    if (stripe.account) notes.push(`Conta: ${stripe.account}.`);
    if (stripe.limited) notes.push("Chave restrita: confirme que ela tem permissão de escrita em PaymentIntents e em Checkout Sessions.");
    if (stripe.warning) notes.push(stripe.warning);
    showBanner($("pay-msg"), notes.join(" "), stripe.warning || stripe.limited ? "warn" : "ok");
    toast("Configuração salva!");
  } catch (e) {
    showBanner($("pay-msg"), e.message);
  } finally {
    setBusy($("pay-save"), false);
  }
}

async function registerDomain() {
  const box = $("pay-domain-msg");
  hideBanner(box);
  const domain = $("pay-domain").value.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (!domain) return showBanner(box, "Digite o domínio do site (ex.: meusite.org).");
  setBusy($("pay-domain-save"), true, "Registrando…");
  try {
    const { domain: result } = await post("/api/settings/payment-domain", { domain });
    if (result.applePay === "active") showBanner(box, `Pronto: ${result.domain} está ativo para o Apple Pay.`, "ok");
    else showBanner(box, `A Stripe registrou ${result.domain}, mas o Apple Pay ainda está "${result.applePay}". Confira se o site abre por https neste domínio e tente de novo.`, "warn");
  } catch (e) {
    showBanner(box, e.message);
  } finally {
    setBusy($("pay-domain-save"), false);
  }
}

export function initPayment() {
  $("pay-save").addEventListener("click", () => {
    const secret = $("pay-key").value.trim();
    const publishable = $("pay-publishable-key").value.trim();
    if (!secret && !publishable) return showBanner($("pay-msg"), "Cole a chave secreta e a publicável (ou só a que quer trocar).");
    save({ ...(secret ? { stripeSecretKey: secret } : {}), ...(publishable ? { stripePublishableKey: publishable } : {}) }, "Chaves aceitas.");
  });
  for (const id of ["pay-key", "pay-publishable-key"]) {
    $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("pay-save").click(); } });
  }
  $("pay-clear").addEventListener("click", () => {
    if (confirm("Remover as chaves? As páginas ficarão sem doação online.")) save({ stripeSecretKey: "", stripePublishableKey: "" }, "Chaves removidas.");
  });
  $("pay-toggle").addEventListener("click", () => {
    const show = $("pay-key").type === "password";
    $("pay-key").type = show ? "text" : "password";
    $("pay-toggle").textContent = show ? "Ocultar" : "Mostrar";
    $("pay-toggle").setAttribute("aria-pressed", String(show));
  });
  $("pay-domain-save").addEventListener("click", registerDomain);
  $("pay-domain").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); registerDomain(); } });
  if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) $("pay-domain").value = location.hostname;
}
