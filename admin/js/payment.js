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
    badge.textContent = `${stripe.mode === "live" ? "ativo (ao vivo)" : "modo teste"} · …${stripe.last4}`;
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

async function saveKey(key) {
  hideBanner($("pay-msg"));
  setBusy($("pay-save"), true, "Testando…");
  try {
    const { stripe } = await post("/api/settings", { stripeSecretKey: key });
    drawStatus(stripe);
    $("pay-key").value = "";
    showBanner($("pay-msg"), key
      ? `Chave aceita pela Stripe${stripe.account ? ` (conta: ${stripe.account})` : ""}. As doações já funcionam.`
      : "Chave removida. As páginas ficam sem doação online até você colar outra.", "ok");
    toast(key ? "Stripe configurada!" : "Chave removida.");
  } catch (e) {
    showBanner($("pay-msg"), e.message);
  } finally {
    setBusy($("pay-save"), false);
  }
}

export function initPayment() {
  $("pay-save").addEventListener("click", () => {
    const key = $("pay-key").value.trim();
    if (!key) return showBanner($("pay-msg"), "Cole a chave secreta primeiro.");
    saveKey(key);
  });
  $("pay-key").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("pay-save").click(); } });
  $("pay-clear").addEventListener("click", () => {
    if (confirm("Remover a chave? As páginas ficarão sem doação online.")) saveKey("");
  });
  $("pay-toggle").addEventListener("click", () => {
    const show = $("pay-key").type === "password";
    $("pay-key").type = show ? "text" : "password";
    $("pay-toggle").textContent = show ? "Ocultar" : "Mostrar";
    $("pay-toggle").setAttribute("aria-pressed", String(show));
  });
}
