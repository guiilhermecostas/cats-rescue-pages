// Páginas públicas de pagamento: /<nome>/donate e /<nome>/thanks (modelos em views/).
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.mjs";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** JSON seguro dentro de <script type="application/json">: nenhum "<" ou "&" pode fechar a tag ou virar HTML. */
const jsonForHtml = (value) => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

const cache = new Map();
async function view(name) {
  if (!cache.has(name)) cache.set(name, fs.readFile(path.join(config.views, name), "utf8"));
  return cache.get(name);
}

/** O script da Stripe só entra quando há formulário na página. Tem que vir direto de js.stripe.com (exigência da Stripe). */
const stripeScript = (mode) => (mode === "inline" ? '<script src="https://js.stripe.com/v3/"></script>' : "");

function fill(html, values) {
  return html.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new Error(`views: campo {{${key}}} sem valor`);
    return values[key];
  });
}

/** mode: "inline" (formulário na página) | "hosted" (página da Stripe) | "off" (sem chave). */
export async function renderCheckout({ slug, title, orgName, mode, publishableKey }) {
  return fill(await view("checkout.html"), {
    title: esc(title),
    org: esc(orgName),
    slug: esc(slug),
    config: jsonForHtml({ slug, mode, publishableKey: mode === "inline" ? publishableKey : "" }),
    stripe_script: stripeScript(mode),
  });
}

export async function renderThanks({ slug, title, orgName, mode, publishableKey }) {
  return fill(await view("thanks.html"), {
    title: esc(title),
    org: esc(orgName),
    slug: esc(slug),
    config: jsonForHtml({ slug, mode, publishableKey: mode === "inline" ? publishableKey : "" }),
    stripe_script: stripeScript(mode),
  });
}
