import fs from "node:fs/promises";
import path from "node:path";
import { config, SLUG_RE } from "./config.mjs";
import { UserError } from "./tiktok.mjs";
import { clientIp, rateLimited, readJson, guardRequest } from "./http.mjs";
import { createCheckoutSession, createPaymentIntent } from "./stripe.mjs";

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

/**
 * Todos os parâmetros de rastreamento da URL de entrada (utm_*, ttclid, fbclid, gclid, campaign_id, ad_id...).
 * Só filtra o que a Stripe não aceita como metadado: chave ≤ 40 caracteres simples, valor texto ≤ 500, até 40 chaves.
 */
export function cleanParams(input) {
  const out = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const [k, v] of Object.entries(input)) {
    if (Object.keys(out).length >= 40) break;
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

/** POST /checkout/session  { slug, amount, params }  ->  { url } da página de pagamento da Stripe. */
export async function checkoutSession(req) {
  guardRequest(req, { requireJson: true });
  if (rateLimited("checkout:" + clientIp(req), config.checkoutRateMax)) throw new UserError("Too many attempts. Please wait a minute and try again.", 429);
  const b = await readJson(req);
  const slug = String(b.slug || "");
  const meta = SLUG_RE.test(slug) ? await readMeta(slug) : null;
  if (!meta) throw new UserError("Page not found.");
  const amount = Number(b.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > 10000) throw new UserError("Please enter an amount between $1 and $10,000.");
  const base = siteOrigin(req);
  const params = cleanParams(b.params);
  const qs = queryString(params);
  try {
    if (b.intent === true) {
      return await createPaymentIntent({ cents: amount * 100, slug, params });
    }
    const url = await createCheckoutSession({
      title: meta.title, cents: amount * 100, slug, params,
      successUrl: `${base}/${slug}/thanks${qs ? "?" + qs : ""}`, cancelUrl: `${base}/${slug}/donate${qs ? "?" + qs : ""}`,
    });
    return { url };
  } catch (e) {
    if (b.intent === true && e instanceof UserError) throw e.status === 502 ? e : new UserError("We couldn't open the payment form. Please try again.", 502);
    if (e instanceof UserError && /not available|Publishable key/i.test(e.message)) throw e;
    console.error("[payment-intent]", e.message);
    throw new UserError("We couldn't open the payment form. Please try again.", 502);
  }
}
