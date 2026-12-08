// Pré-carregado nos testes (node --import): troca o fetch para a Stripe e para a API de Conversões do Meta por versões de mentira
// que só registram o que receberam em STUB_LOG. Nenhum teste fala com a Stripe nem com o Meta de verdade.
import fs from "node:fs";

const real = globalThis.fetch;
const log = (entry) => fs.appendFileSync(process.env.STUB_LOG, JSON.stringify(entry) + "\n");
const reply = (status, data) => ({ ok: status < 400, status, json: async () => data });

globalThis.fetch = async (url, options = {}) => {
  const u = String(url);

  if (u.startsWith("https://graph.facebook.com")) {
    log({ url: u.replace(/access_token=[^&]+/, "access_token=***"), method: options.method || "GET", meta: JSON.parse(options.body || "{}") });
    return reply(200, { events_received: 1 });
  }
  if (!u.startsWith("https://api.stripe.com")) return real(url, options);

  const body = Object.fromEntries(new URLSearchParams(options.body || ""));
  const auth = options.headers?.authorization || "";
  log({ url: u, method: options.method || "GET", auth, body, idempotencyKey: options.headers?.["idempotency-key"] || "" });

  if (auth.includes("sk_test_BADKEY")) return reply(401, { error: { message: "Invalid API Key provided" } });
  if (u.endsWith("/v1/account")) {
    if (auth.includes("rk_test_LIMITED")) return reply(403, { error: { message: "The provided key does not have the required permissions for this endpoint" } });
    return reply(200, { id: "acct_test", business_profile: { name: "Conta de Teste" } });
  }

  // A Stripe real recusa este parâmetro em contas novas (foi o que quebrou o checkout em produção).
  if (Object.keys(body).some((k) => k.startsWith("payment_method_types"))) {
    return reply(400, { error: { message: "The `payment_method_types` parameter is no longer supported. Payment methods are now managed from your Dashboard settings." } });
  }

  if (u.endsWith("/v1/checkout/sessions")) {
    if (body["line_items[0][price_data][product_data][name]"]?.includes("FAILME")) return reply(400, { error: { message: "segredo interno da configuracao" } });
    return reply(200, { url: "https://checkout.stripe.com/c/pay/test_session" });
  }

  if (u.endsWith("/v1/payment_intents")) {
    if (body["metadata[campaign]"]?.includes("FAILME")) return reply(400, { error: { message: "segredo interno da configuracao" } });
    return reply(200, { id: "pi_test", client_secret: "pi_test_secret" });
  }
  const pi = u.match(/\/v1\/payment_intents\/(pi_[A-Za-z0-9]+)$/);
  if (pi && (options.method || "GET") === "GET") {
    // o id diz como o pagamento de mentira está: pi_paidcat901 (pago, da página cat901), pi_unpaid, pi_otherpage
    const id = pi[1];
    if (id === "pi_unpaid") return reply(200, { id, status: "requires_payment_method", amount: 2500, currency: "usd", metadata: { page: "cat901" } });
    if (id === "pi_otherpage") return reply(200, { id, status: "succeeded", amount: 2500, amount_received: 2500, currency: "usd", metadata: { page: "outra" } });
    return reply(200, { id, status: "succeeded", amount: 2500, amount_received: 2500, currency: "usd", metadata: { page: id.replace(/^pi_paid/, "") } });
  }

  if (u.endsWith("/v1/payment_method_domains")) return reply(200, { id: "pmd_1", domain_name: body.domain_name, apple_pay: { status: "inactive" }, google_pay: { status: "active" } });
  if (u.endsWith("/v1/payment_method_domains/pmd_1/validate")) return reply(200, { id: "pmd_1", apple_pay: { status: "active" }, google_pay: { status: "active" } });

  return reply(404, { error: { message: "rota desconhecida" } });
};
