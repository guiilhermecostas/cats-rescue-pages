// Tudo que fala com a Stripe: chaves guardadas, pagamento na página (PaymentIntent), página hospedada e domínio do Apple Pay.
// A chave secreta nunca sai deste arquivo; a publicável (pk_) é a única que vai para o navegador.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.mjs";
import { UserError } from "./tiktok.mjs";
import { persist } from "./persist.mjs";

const FILE = path.join(config.data, "settings.json");
const SECRET_RE = /^(sk|rk)_(test|live)_[A-Za-z0-9]{16,}$/;
const PUBLISHABLE_RE = /^pk_(test|live)_[A-Za-z0-9]{16,}$/;
const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

const modeOf = (key) => key.match(/^[a-z]{2}_(test|live)_/)?.[1] || "";
const accountPart = (key) => key.replace(/^[a-z]{2}_(?:test|live)_/, "").slice(0, 14); // trecho que identifica a conta
const describe = (key) => ({ configured: true, mode: modeOf(key) || "?", last4: key.slice(-4) });

/** "off" = sem chave secreta · "hosted" = só página da Stripe · "inline" = formulário na própria página. */
function checkoutMode(secret, publishable) {
  if (!secret) return "off";
  return publishable && modeOf(secret) === modeOf(publishable) ? "inline" : "hosted";
}

/* ---------- arquivo de configurações (permissão 600, gravações em fila) ---------- */
async function load() {
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8"));
  } catch {
    return {};
  }
}

let queue = Promise.resolve();
/** Lê, altera e grava sem que duas gravações se atropelem. Se `change` lançar erro, nada é gravado. */
function mutate(change) {
  const run = queue.then(async () => {
    const settings = await load();
    const result = await change(settings);
    await fs.mkdir(path.dirname(FILE), { recursive: true });
    await fs.writeFile(FILE, JSON.stringify(settings, null, 2), { mode: 0o600 });
    await fs.chmod(FILE, 0o600);
    await persist.saveDataFile("settings.json", { critical: true });
    return result;
  });
  queue = run.catch(() => {});
  return run;
}

/* ---------- chaves de uma página ou as gerais ---------- */
/** A página usa a chave PRÓPRIA (com a publicável própria) se tiver; senão a geral do painel; senão as do .env. */
export async function resolveStripe(slug) {
  const s = await load();
  const own = slug && s.pageKeys?.[slug];
  const secretKey = own || s.stripeSecretKey || process.env.STRIPE_SECRET_KEY || "";
  const publishable = own ? s.pagePublishableKeys?.[slug] || "" : s.stripePublishableKey || process.env.STRIPE_PUBLISHABLE_KEY || "";
  const checkout = checkoutMode(secretKey, publishable);
  return { secretKey, publishableKey: checkout === "inline" ? publishable : "", checkout };
}
export const getSecretKey = async (slug) => (await resolveStripe(slug)).secretKey;

/** Estado seguro para o painel: nunca devolve a chave inteira. */
export async function stripeStatus() {
  const s = await load();
  const secret = s.stripeSecretKey || process.env.STRIPE_SECRET_KEY || "";
  const publishable = s.stripePublishableKey || process.env.STRIPE_PUBLISHABLE_KEY || "";
  const sourceOf = (saved) => (saved ? "painel" : "env");
  return {
    ...(secret ? { ...describe(secret), source: sourceOf(s.stripeSecretKey) } : { configured: false }),
    publishable: publishable ? { ...describe(publishable), source: sourceOf(s.stripePublishableKey) } : { configured: false },
    checkout: checkoutMode(secret, publishable),
  };
}

export async function pageKeyStatus(slug) {
  const s = await load();
  const secret = s.pageKeys?.[slug] || "";
  const publishable = s.pagePublishableKeys?.[slug] || "";
  return {
    ...(secret ? describe(secret) : { configured: false }),
    publishable: publishable ? describe(publishable) : { configured: false },
    checkout: checkoutMode(secret, publishable),
  };
}

/* ---------- chamadas à API ---------- */
async function api(key, method, pathname, form, { idempotencyKey } = {}) {
  let res;
  try {
    res = await fetch("https://api.stripe.com" + pathname, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      body: form ? new URLSearchParams(form).toString() : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new UserError("Não consegui falar com a Stripe agora. Tente de novo em instantes.", 502);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new UserError(res.status === 401 ? "A Stripe recusou essa chave (inválida ou revogada)." : "Stripe: " + (data?.error?.message || `respondeu ${res.status}`));
    error.stripeStatus = res.status;
    throw error;
  }
  return data;
}

/** Confere o formato e pergunta à Stripe se a chave secreta vale. Chave restrita (rk_) sem leitura da conta também é aceita. */
async function validateSecret(raw) {
  const key = String(raw || "").trim();
  if (key.startsWith("pk_")) throw new UserError("Essa é a chave PUBLICÁVEL (pk_). Neste campo vai a chave SECRETA (sk_ ou rk_).");
  if (!SECRET_RE.test(key)) throw new UserError("Formato inválido. A chave secreta começa com sk_live_, sk_test_ ou rk_live_ (restrita).");
  try {
    const account = await api(key, "GET", "/v1/account");
    return { key, account: account.business_profile?.name || account.settings?.dashboard?.display_name || account.id, limited: false };
  } catch (e) {
    if (e.stripeStatus === 403 && key.startsWith("rk_")) return { key, account: "", limited: true }; // chave válida, sem permissão de ler a conta
    throw e;
  }
}

function validatePublishable(raw) {
  const key = String(raw || "").trim();
  if (/^(sk|rk)_/.test(key)) throw new UserError("Essa é a chave SECRETA. Neste campo vai a chave PUBLICÁVEL (pk_).");
  if (!PUBLISHABLE_RE.test(key)) throw new UserError("Formato inválido. A chave publicável começa com pk_live_ ou pk_test_.");
  return key;
}

/** A secreta e a publicável precisam ser do mesmo modo (teste ou ao vivo). Devolve um aviso se parecerem de contas diferentes. */
function checkPair(secret, publishable) {
  if (!secret || !publishable) return "";
  if (modeOf(secret) !== modeOf(publishable)) throw new UserError("A chave publicável e a secreta não combinam: uma é de teste e a outra é ao vivo.");
  return accountPart(secret) === accountPart(publishable) ? "" : "Atenção: as duas chaves parecem ser de contas Stripe diferentes. Confira se copiou as duas da mesma conta.";
}

/**
 * Chaves gerais. Cada campo: undefined = não mexe · "" = remove · valor = valida e salva.
 * Devolve o estado novo + { account, limited, warning }.
 */
export async function saveStripeKeys({ secret, publishable }) {
  const checkedSecret = secret ? await validateSecret(secret) : null; // pergunta à Stripe antes de gravar qualquer coisa
  const checkedPublishable = publishable ? validatePublishable(publishable) : null;
  let warning = "";
  await mutate((s) => {
    if (secret === "") delete s.stripeSecretKey; else if (checkedSecret) s.stripeSecretKey = checkedSecret.key;
    if (publishable === "") delete s.stripePublishableKey; else if (checkedPublishable) s.stripePublishableKey = checkedPublishable;
    warning = checkPair(s.stripeSecretKey || process.env.STRIPE_SECRET_KEY, s.stripePublishableKey || process.env.STRIPE_PUBLISHABLE_KEY);
  });
  return { ...(await stripeStatus()), account: checkedSecret?.account || "", limited: Boolean(checkedSecret?.limited), warning };
}

/** Chaves próprias de uma página (opcional). A publicável própria só vale junto com a secreta própria. */
export async function savePageKeys(slug, { secret, publishable }) {
  const checkedSecret = secret ? await validateSecret(secret) : null;
  const checkedPublishable = publishable ? validatePublishable(publishable) : null;
  let warning = "";
  await mutate((s) => {
    s.pageKeys ||= {};
    s.pagePublishableKeys ||= {};
    if (secret === "") { delete s.pageKeys[slug]; delete s.pagePublishableKeys[slug]; } else if (checkedSecret) s.pageKeys[slug] = checkedSecret.key;
    if (publishable === "") delete s.pagePublishableKeys[slug]; else if (checkedPublishable) s.pagePublishableKeys[slug] = checkedPublishable;
    if (s.pagePublishableKeys[slug] && !s.pageKeys[slug]) throw new UserError("A chave publicável própria só vale junto com a chave secreta própria da página.");
    warning = checkPair(s.pageKeys[slug], s.pagePublishableKeys[slug]);
  });
  return { ...(await pageKeyStatus(slug)), account: checkedSecret?.account || "", limited: Boolean(checkedSecret?.limited), warning };
}

/** Apaga as chaves próprias de uma página (ao excluir a página). */
export const clearPageKeys = (slug) => savePageKeys(slug, { secret: "", publishable: "" });

/* ---------- doação ---------- */
const metadataOf = (params) => Object.fromEntries(Object.entries(params).map(([k, v]) => [`metadata[${k}]`, v]));

/** Cria o pagamento na Stripe (valor, título real da campanha e parâmetros de anúncio). A página o confirma com o cartão/carteira. */
export async function createPaymentIntent({ cents, slug, title, orgName, params = {}, email = "", attempt = "" }) {
  const { secretKey, checkout } = await resolveStripe(slug);
  if (checkout !== "inline") throw new UserError("Online donations are not available yet.");
  const idempotencyKey = attempt
    ? `donate-${slug}-${attempt}-${cents}-${crypto.createHash("sha256").update(email).digest("hex").slice(0, 10)}`
    : undefined;
  const intent = await api(secretKey, "POST", "/v1/payment_intents", {
    ...metadataOf(params),
    amount: String(cents),
    currency: "usd",
    // Contas novas da Stripe não aceitam mais "payment_method_types": os métodos vêm do Dashboard (cartão, Apple Pay e Google Pay).
    // "never" deixa de fora os que exigem redirecionamento para outro site; a página só mostra cartão e carteiras.
    "automatic_payment_methods[enabled]": "true",
    "automatic_payment_methods[allow_redirects]": "never",
    description: `Donation to ${orgName}: ${title}`.slice(0, 300),
    "metadata[page]": slug,
    "metadata[campaign]": title.slice(0, 200),
    ...(email ? { receipt_email: email } : {}),
  }, { idempotencyKey });
  return { id: intent.id, clientSecret: intent.client_secret };
}

/** Lê um pagamento (para conferir que deu certo antes de contar a compra). */
export async function retrievePaymentIntent(slug, id) {
  if (!/^pi_[A-Za-z0-9]+$/.test(String(id || ""))) throw new UserError("Invalid payment.");
  const { secretKey } = await resolveStripe(slug);
  if (!secretKey) throw new UserError("Online donations are not available yet.");
  const intent = await api(secretKey, "GET", `/v1/payment_intents/${encodeURIComponent(id)}`);
  return { status: intent.status, amount: intent.amount_received || intent.amount || 0, currency: intent.currency || "usd", metadata: intent.metadata || {} };
}

/** Página de pagamento hospedada pela Stripe (usada quando não há chave publicável). Devolve a URL. */
export async function createCheckoutSession({ title, orgName, cents, slug, params = {}, successUrl, cancelUrl }) {
  const { secretKey } = await resolveStripe(slug);
  if (!secretKey) throw new UserError("Online donations are not available yet.");
  const session = await api(secretKey, "POST", "/v1/checkout/sessions", {
    ...metadataOf(params),
    ...Object.fromEntries(Object.entries(params).map(([k, v]) => [`payment_intent_data[metadata][${k}]`, v])),
    mode: "payment",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(cents),
    "line_items[0][price_data][product_data][name]": title.slice(0, 250),
    "payment_intent_data[description]": `Donation to ${orgName}: ${title}`.slice(0, 300),
    "metadata[page]": slug,
    "payment_intent_data[metadata][page]": slug,
    success_url: successUrl,
    cancel_url: cancelUrl,
  });
  return session.url;
}

/* ---------- Apple Pay: a Stripe precisa conhecer o domínio do site ---------- */
/** Registra (e valida) o domínio público do site na Stripe. Sem isso o Apple Pay não aparece. */
export async function registerPaymentDomain(domain) {
  const name = String(domain || "").trim().toLowerCase();
  if (!HOST_RE.test(name) || name === "localhost") throw new UserError("Informe um domínio público (ex.: meusite.org). O Apple Pay não funciona em localhost.");
  const { secretKey } = await resolveStripe("");
  if (!secretKey) throw new UserError("Salve a chave secreta antes.");
  let found;
  try {
    found = await api(secretKey, "POST", "/v1/payment_method_domains", { domain_name: name });
  } catch (e) {
    const list = await api(secretKey, "GET", `/v1/payment_method_domains?domain_name=${encodeURIComponent(name)}`).catch(() => null);
    found = list?.data?.[0];
    if (!found) throw e;
  }
  const checked = await api(secretKey, "POST", `/v1/payment_method_domains/${encodeURIComponent(found.id)}/validate`).catch(() => found);
  return { domain: name, applePay: checked.apple_pay?.status || "unknown", googlePay: checked.google_pay?.status || "unknown" };
}
