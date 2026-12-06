// Pré-carregado nos testes (node --import): troca o fetch para a API da Stripe por uma Stripe de mentira
// que só registra o que recebeu em STUB_LOG. Nenhum teste fala com a Stripe de verdade.
import fs from "node:fs";

const real = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const u = String(url);
  if (!u.startsWith("https://api.stripe.com")) return real(url, options);
  const body = Object.fromEntries(new URLSearchParams(options.body || ""));
  const auth = options.headers?.authorization || "";
  fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ url: u, method: options.method || "GET", auth, body }) + "\n");
  const reply = (status, data) => ({ ok: status < 400, status, json: async () => data });

  if (auth.includes("sk_test_BADKEY")) return reply(401, { error: { message: "Invalid API Key provided" } });
  if (u.endsWith("/v1/account")) return reply(200, { id: "acct_test", business_profile: { name: "Conta de Teste" } });
  if (u.endsWith("/v1/checkout/sessions")) {
    if (body["line_items[0][price_data][product_data][name]"]?.includes("FAILME")) {
      return reply(400, { error: { message: "segredo interno da configuracao" } });
    }
    return reply(200, { url: "https://checkout.stripe.test/session" });
  }
  if (u.endsWith("/v1/payment_intents")) {
    if (body.amount === "1000" && body.description === "online payment 004") {
      return reply(400, { error: { message: "segredo interno da configuracao" } });
    }
    if (body["metadata[page]"] === "cat902") {
      return reply(400, { error: { message: "segredo interno da configuracao" } });
    }
    return reply(200, { id: "pi_test", client_secret: "pi_test_secret" });
  }
  return reply(404, { error: { message: "rota desconhecida" } });
};
