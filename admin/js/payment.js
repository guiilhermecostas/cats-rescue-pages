// Aba "Pagamento": chave secreta geral da Stripe (valida na Stripe antes de salvar).
import { $, setBusy, showBanner, hideBanner, toast } from "./dom.js";
import { get, post } from "./api.js";

function drawStatus(stripe) {
  const badge = $("pay-badge");
  if (!stripe.configured) {
    badge.className = "pill pill--warn";
    badge.textContent = "não configurado";
  } else {
    badge.className = `pill ${stripe.mode === "live" ? "pill--ok" : "pill--warn"}`;
    badge.textContent = `${stripe.mode === "live" ? "ativo (ao vivo)" : "modo teste"} · …${stripe.last4}${stripe.source === "env" ? " · ambiente" : ""}`;
  }
  $("pay-clear").hidden = !(stripe.configured && stripe.source === "painel");
}

export async function loadPayment() {
  try {
    drawStatus((await get("/api/settings")).stripe);
  } catch (e) {
    showBanner($("pay-msg"), e.message);
  }
}

async function saveConfig(secretKey, publishableKey) {
  hideBanner($("pay-msg"));
  setBusy($("pay-save"), true, "Testando…");
  try {
    const { stripe } = await post("/api/settings", {
      stripeSecretKey: secretKey,
      stripePublishableKey: publishableKey,
    });
    drawStatus(stripe);
    $("pay-key").value = "";
    $("pay-publishable-key").value = publishableKey;
    showBanner($("pay-msg"), secretKey
      ? `Stripe aceita pela API${stripe.account ? ` (conta: ${stripe.account})` : ""}. Pagamento inline configurado.`
      : "Configuração removida.", "ok");
    toast(secretKey ? "Stripe configurada!" : "Configuração removida.");
  } catch (e) {
    showBanner($("pay-msg"), e.message);
  } finally {
    setBusy($("pay-save"), false);
  }
}

export function initPayment() {
  $("pay-save").addEventListener("click", () => {
    const secret = $("pay-key").value.trim();
    const publishable = $("pay-publishable-key").value.trim();
    if (!secret) return showBanner($("pay-msg"), "Cole a chave secreta primeiro.");
    if (!/^pk_(test|live)_/.test(publishable)) return showBanner($("pay-msg"), "Cole uma chave publicável válida, começando com pk_test_ ou pk_live_.");
    saveConfig(secret, publishable);
  });
  $("pay-key").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("pay-save").click(); } });
  $("pay-clear").addEventListener("click", () => {
    if (confirm("Remover as chaves? As páginas ficarão sem doação online.")) {
      $("pay-publishable-key").value = "";
      saveConfig("", "");
    }
  });
  $("pay-toggle").addEventListener("click", () => {
    const show = $("pay-key").type === "password";
    $("pay-key").type = show ? "text" : "password";
    $("pay-toggle").textContent = show ? "Ocultar" : "Mostrar";
    $("pay-toggle").setAttribute("aria-pressed", String(show));
  });
}
