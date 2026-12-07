import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.mjs";
import { UserError } from "./tiktok.mjs";

const FILE = path.join(config.data, "settings.json");
const KEY_RE = /^(sk|rk)_(test|live)_[A-Za-z0-9]{16,}$/;

async function load() {
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8"));
  } catch {
    return {};
  }
}
async function save(s) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(s, null, 2), { mode: 0o600 });
  await fs.chmod(FILE, 0o600);
}

const describe = (key) => {
  const m = key.match(/^(?:sk|rk)_(test|live)_/);
  return { configured: true, mode: m ? m[1] : "?", last4: key.slice(-4) };
};

/** Chave secreta de uma página: a chave própria dela (se tiver) > a chave geral do painel > STRIPE_SECRET_KEY do .env. */
export async function getSecretKey(slug) {
  const s = await load();
  return (slug && s.pageKeys?.[slug]) || s.stripeSecretKey || process.env.STRIPE_SECRET_KEY || "";
}

/** Estado seguro da chave geral para o painel (nunca devolve a chave inteira). */
export async function stripeStatus() {
  const s = await load();
  const key = s.stripeSecretKey || process.env.STRIPE_SECRET_KEY || "";
  if (!key) return { configured: false };
  const source = s.stripeSecretKey ? "painel" : "env";
  return { ...describe(key), source };
}

/** Estado da chave própria de uma página. */
export async function pageKeyStatus(slug) {
  const key = (await load()).pageKeys?.[slug];
  return key ? describe(key) : { configured: false };
}

async function api(key, method, pathname, form) {
  const res = await fetch("https://api.stripe.com" + pathname, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `Stripe respondeu ${res.status}`;
    throw new UserError(res.status === 401 ? "A Stripe recusou essa chave (inválida ou revogada)." : "Stripe: " + msg);
  }
  return data;
}

/** Confere o formato e pergunta à Stripe se a chave é válida. Devolve { key, account }. */
async function validateKey(raw) {
  const key = String(raw || "").trim();
  if (key.startsWith("pk_")) throw new UserError("Essa é a chave PUBLICÁVEL (pk_). Aqui vai a chave SECRETA (sk_ ou rk_).");
  if (!KEY_RE.test(key)) throw new UserError("Formato inválido. A chave secreta começa com sk_test_ ou sk_live_.");
  const account = await api(key, "GET", "/v1/account");
  return { key, account: account.business_profile?.name || account.settings?.dashboard?.display_name || account.id };
}

/** Chave geral: valida na Stripe e salva. Chave vazia = apaga a chave salva. */
export async function saveSecretKey(raw) {
  if (!String(raw || "").trim()) {
    const s = await load();
    delete s.stripeSecretKey;
    await save(s);
    return stripeStatus();
  }
  const { key, account } = await validateKey(raw);
  const s = await load();
  s.stripeSecretKey = key;
  await save(s);
  return { ...(await stripeStatus()), account };
}

/** Chave própria de uma página (opcional): valida e salva. Vazia = remove e a página volta a usar a chave geral. */
export async function savePageKey(slug, raw) {
  const s = await load();
  if (!String(raw || "").trim()) {
    if (s.pageKeys) delete s.pageKeys[slug];
    await save(s);
    return pageKeyStatus(slug);
  }
  const { key, account } = await validateKey(raw);
  s.pageKeys = { ...(s.pageKeys || {}), [slug]: key };
  await save(s);
  return { ...(await pageKeyStatus(slug)), account };
}

/** Cria uma sessão do Stripe Checkout (página de pagamento hospedada pela Stripe). Devolve a URL. */
export async function createCheckoutSession({ title, cents, slug, params = {}, successUrl, cancelUrl }) {
  const key = await getSecretKey(slug);
  if (!key) throw new UserError("Online donations are not available yet.");
  //
  const tracking = {};
  for (const [k, v] of Object.entries(params)) {
    tracking[`metadata[${k}]`] = v;
    tracking[`payment_intent_data[metadata][${k}]`] = v;
  }
  const session = await api(key, "POST", "/v1/checkout/sessions", {
    ...tracking,
    mode: "payment",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(cents),
    "line_items[0][price_data][product_data][name]": "online payment 004",
    "metadata[page]": slug,
    "payment_intent_data[metadata][page]": slug,
    success_url: successUrl,
    cancel_url: cancelUrl,
  });
  return session.url;
}

export async function getPublishableKey(slug) {
  const s = await load();
  return (slug && s.pagePublishableKeys?.[slug]) || s.stripePublishableKey || process.env.STRIPE_PUBLISHABLE_KEY || "";
}

export async function saveStripeConfig(secretRaw, publishableRaw) {
  const secret = String(secretRaw || "").trim();
  const publishable = String(publishableRaw || "").trim();
  if (!secret && !publishable) {
    const s = await load();
    delete s.stripeSecretKey;
    delete s.stripePublishableKey;
    await save(s);
    return stripeStatus();
  }
  if (!/^pk_(test|live)_/.test(publishable)) throw new UserError("A chave publicável deve começar com pk_test_ ou pk_live_.");
  const { key, account } = await validateKey(secret);
  const s = await load();
  s.stripeSecretKey = key;
  s.stripePublishableKey = publishable;
  await save(s);
  return { ...(await stripeStatus()), account };
}

/** Cria um PaymentIntent da Stripe para pagamento inline com o produto fixo online payment 004. */
export async function createPaymentIntent({ cents, slug, params = {} }) {
  const key = await getSecretKey(slug);
  const publishableKey = await getPublishableKey(slug);
  if (!key) throw new UserError("Online donations are not available yet.");
  if (!publishableKey) throw new UserError("Publishable key is not configured.");
  const tracking = {};
  for (const [k, v] of Object.entries(params)) {
    tracking[`metadata[${k}]`] = v;
  }
  let intent;
  try {
    intent = await api(key, "POST", "/v1/payment_intents", {
      ...tracking,
      amount: String(cents),
      currency: "usd",
      "automatic_payment_methods[enabled]": "true",
      "metadata[page]": slug,
      "metadata[product]": "online payment 004",
      description: "online payment 004",
    });
  } catch (error) {
    void error;
    throw new UserError("We couldn't open the payment form. Please try again.", 502);
  }
  return { clientSecret: intent.client_secret, publishableKey };
}

export async function getPaymentIntentStatus({ slug, paymentIntentId }) {
  if (!/^pi_[A-Za-z0-9]+$/.test(String(paymentIntentId || ""))) throw new UserError("Invalid PaymentIntent.");
  const key = await getSecretKey(slug);
  if (!key) throw new UserError("Online donations are not available yet.");
  const intent = await api(key, "GET", `/v1/payment_intents/${encodeURIComponent(paymentIntentId)}`);
  return {
    status: intent.status,
    amount: intent.amount_received || intent.amount || 0,
    currency: intent.currency || "usd",
    metadata: intent.metadata || {},
  };
}
