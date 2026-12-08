import path from "node:path";
import { fileURLToPath } from "node:url";

/** Toda a configuração (variáveis de ambiente e pastas) num lugar só. */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const list = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean);
const data = path.resolve(process.env.DATA_DIR || path.join(root, "data"));

export const config = Object.freeze({
  root,
  data,
  sites: path.resolve(process.env.SITES_DIR || path.join(root, "sites")),
  jobs: path.join(data, "jobs"),
  trash: path.join(data, "trash"),
  assets: path.join(root, "assets"),
  adminDir: path.join(root, "admin"),
  views: path.join(root, "views"), // modelos HTML do checkout e do agradecimento
  // pasta do site salvo (só usada pelo modelo "clone"; o modelo simples não precisa dela)
  templateAssets: path.resolve(process.env.TEMPLATE_ASSETS_DIR || path.join(root, "template")),

  port: Number(process.env.PORT || 3000),
  org: process.env.ORG_NAME || "Cats Rescue",
  profileUrl: process.env.TIKTOK_PROFILE_URL || "https://www.tiktok.com/@cats.rescue68",
  defaultDonation: process.env.DONATION_URL || "",
  allowedAccounts: list(process.env.ALLOWED_TIKTOK_ACCOUNTS || "cats.rescue68").map((s) => s.toLowerCase()),
  adminIps: new Set(["127.0.0.1", "::1", ...list(process.env.ADMIN_IPS)]),
  // Quantos proxies confiáveis (nginx, Render, Cloudflare...) ficam na frente do servidor. 0 = nenhum (padrão).
  trustProxy: Math.min(Math.max(Number.parseInt(process.env.TRUST_PROXY ?? "0", 10) || 0, 0), 5),
  // tentativas de checkout por IP a cada minuto (proteção contra abuso da Stripe)
  checkoutRateMax: Math.max(1, Number(process.env.CHECKOUT_RATE_MAX) || 15),
  publicUrl: (process.env.PUBLIC_URL || "").replace(/\/+$/, ""),
  // PAGE_TEMPLATE=simple: páginas só com dados reais (recomendado). Vazio: modelo "clone" antigo.
  template: process.env.PAGE_TEMPLATE === "simple" ? "simple" : "clone",
});

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,39}$/;
/** Nomes que não podem ser usados como página (rotas do sistema). */
export const RESERVED = new Set([
  "api", "assets", "admin", "admin-assets", "static", "template", "checkout", "checkout-template", "healthz", "favicon.ico", "robots.txt",
]);
