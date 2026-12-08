import fs from "node:fs/promises";
import path from "node:path";
import { config, SLUG_RE } from "./config.mjs";
import { UserError } from "./tiktok.mjs";
import { clientIp, rateLimited, readJson, guardRequest } from "./http.mjs";
import { createCheckoutSession, createPaymentIntent, retrievePaymentIntent, resolveStripe } from "./stripe.mjs";
import { sendMetaPurchase } from "./meta-purchase.mjs";

/** Título da campanha: meta.json (páginas criadas pelo painel) ou o <title> do HTML (páginas antigas). */
export async function readMeta(slug) {
  const dir = path.join(config.sites, slug);
  try {
    return JSON.parse(await fs.readFile(path.join(dir, "meta.json"), "utf8"));
  } catch { /* página antiga: lê do HTML */ }
  const html = await fs.readFile(path.join(dir, "index.html"), "utf8").catch(() => null);
  if (html === null) return null;
  const t = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || slug;
  const title = t.replace(/\s\|\s[^|]*$/, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  return { title };
}

// Parâmetros que a Stripe acrescenta ao voltar do pagamento (inclui o client_secret): não são rastreio.
const STRIPE_RETURN_PARAMS = /^(payment_intent|payment_intent_client_secret|setup_intent|setup_intent_client_secret|redirect_status|session_id)$/;

/**
 * Todos os parâmetros de rastreamento da URL de entrada (utm_*, ttclid, fbclid, gclid, campaign_id, ad_id...).
 * Só filtra o que a Stripe não aceita como metadado: chave ≤ 40 caracteres simples, valor texto ≤ 500, até 40 chaves.
 */
export function cleanParams(input) {
  const out = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const [k, v] of Object.entries(input)) {
    if (Object.keys(out).length >= 40) break;
    if (STRIPE_RETURN_PARAMS.test(k)) continue; // retorno da Stripe (inclui client_secret): nunca vira rastreio/metadado
    if (/^[A-Za-z0-9_.-]{1,40}$/.test(k) && typeof v === "string") out[k] = v.slice(0, 500);
  }
  return out;
}

/** Monta ?a=b&c=d para as URLs de retorno, sem passar de ~3000 caracteres (limite da Stripe é 5000). */
export function queryString(params) {
  let qs = "";
  for (const [k, v] of Object.entries(params)) {
    const part = new URLSearchParams({ [k]: v }).toString();
    if (qs.length + part.length + 1 > 3000) break;
    qs += (qs ? "&" : "") + part;
  }
  return qs;
}

/** Endereço público do site, para a Stripe devolver a pessoa ao lugar certo. */
function siteOrigin(req) {
  if (config.publicUrl) return config.publicUrl;
  const host = String(req.headers.host || "");
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) throw new UserError("Host inválido.");
  const fwd = config.trustProxy ? String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() : "";
  return `${fwd === "https" ? "https" : "http"}://${host}`;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ATTEMPT_RE = /^[A-Za-z0-9-]{8,64}$/;

/** Parte comum das rotas públicas de pagamento: proteção, limite de tentativas, página e valor válidos. */
async function openDonation(req) {
  guardRequest(req, { requireJson: true });
  if (rateLimited("checkout:" + clientIp(req), config.checkoutRateMax)) throw new UserError("Too many attempts. Please wait a minute and try again.", 429);
  const body = await readJson(req);
  const slug = String(body.slug || "");
  const meta = SLUG_RE.test(slug) ? await readMeta(slug) : null;
  if (!meta) throw new UserError("Page not found.");
  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > 10000) throw new UserError("Please enter an amount between $1 and $10,000.");
  const params = cleanParams(body.params);
  const qs = queryString(params);
  return { body, slug, meta, amount, params, qs, base: siteOrigin(req) };
}

const unavailable = (e) => e instanceof UserError && /not available yet/.test(e.message);
function donorSafe(e, where) {
  if (unavailable(e)) return e;
  console.error(`[${where}]`, e.message); // o doador não vê detalhes da configuração
  return new UserError("We couldn't open the payment form. Please try again in a moment.", 502);
}

/** POST /checkout/session  { slug, amount, params }  ->  { url }  (página de pagamento hospedada pela Stripe). */
export async function checkoutSession(req) {
  const { slug, meta, amount, params, qs, base } = await openDonation(req);
  try {
    const url = await createCheckoutSession({
      title: meta.title, orgName: config.org, cents: amount * 100, slug, params,
      successUrl: `${base}/${slug}/thanks${qs ? "?" + qs : ""}`, cancelUrl: `${base}/${slug}/donate${qs ? "?" + qs : ""}`,
    });
    return { url };
  } catch (e) {
    throw donorSafe(e, "checkout");
  }
}

/** POST /checkout/intent  { slug, amount, email, attempt, params }  ->  { clientSecret, returnUrl }  (pagamento na própria página). */
export async function checkoutIntent(req) {
  const { body, slug, meta, amount, params, qs, base } = await openDonation(req);
  const email = String(body.email || "").trim();
  if (email && (email.length > 254 || !EMAIL_RE.test(email))) throw new UserError("Please enter a valid email address.");
  const attempt = ATTEMPT_RE.test(String(body.attempt || "")) ? String(body.attempt) : "";
  try {
    const { clientSecret } = await createPaymentIntent({ cents: amount * 100, slug, title: meta.title, orgName: config.org, params, email, attempt });
    return { clientSecret, returnUrl: `${base}/${slug}/thanks${qs ? "?" + qs : ""}` };
  } catch (e) {
    throw donorSafe(e, "payment-intent");
  }
}

/**
 * POST /checkout/confirm  { slug, paymentIntentId, eventId, params }
 * Depois de pago, conta a compra no Meta (API de Conversões). Só conta pagamento que a Stripe confirma como pago e que é desta página.
 */
export async function confirmPurchase(req) {
  guardRequest(req, { requireJson: true });
  if (rateLimited("confirm:" + clientIp(req), config.checkoutRateMax)) throw new UserError("Too many attempts.", 429);
  const body = await readJson(req);
  const slug = String(body.slug || "");
  const meta = SLUG_RE.test(slug) ? await readMeta(slug) : null;
  if (!meta || !/^pi_[A-Za-z0-9]+$/.test(String(body.paymentIntentId || ""))) throw new UserError("Invalid payment confirmation.");
  if (!process.env.META_ACCESS_TOKEN) return { ok: true, skipped: true }; // Meta não configurado: nada a enviar
  let intent;
  try {
    intent = await retrievePaymentIntent(slug, body.paymentIntentId);
  } catch (e) {
    console.error("[confirm]", e.message);
    throw new UserError("Payment could not be verified.", 502);
  }
  if (intent.status !== "succeeded" || intent.metadata.page !== slug) throw new UserError("Payment is not confirmed.", 409);
  try {
    return await sendMetaPurchase({
      paymentIntentId: body.paymentIntentId, slug, contentName: meta.title, amount: Math.round(intent.amount / 100), currency: intent.currency,
      sourceUrl: String(req.headers.referer || ""), clientIp: clientIp(req), userAgent: String(req.headers["user-agent"] || ""),
      fbp: String(req.headers.cookie || "").match(/(?:^|;\s*)_fbp=([^;]+)/)?.[1] || "",
      fbc: String(req.headers.cookie || "").match(/(?:^|;\s*)_fbc=([^;]+)/)?.[1] || "",
      params: cleanParams(body.params),
    });
  } catch (e) {
    console.error("[meta-purchase]", e.message); // falha no rastreamento nunca atrapalha o doador
    return { ok: false };
  }
}

/** Modo do checkout de uma página + chave publicável (a única que vai ao navegador). */
export const checkoutSetup = async (slug) => {
  const { checkout, publishableKey } = await resolveStripe(slug);
  return { mode: checkout, publishableKey };
};
