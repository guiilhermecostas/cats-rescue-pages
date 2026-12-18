import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { config, SLUG_RE, RESERVED } from "./lib/config.mjs";
import {
  ADMIN_CSP, PAYMENT_PAGE_HEADERS, MIME, secureHeaders, isAdmin, notFound, methodNotAllowed, json, sendHtml, sendFile, describeError,
} from "./lib/http.mjs";
import { handleApi } from "./lib/admin-api.mjs";
import { checkoutSession, checkoutIntent, confirmPurchase, checkoutSetup, readMeta } from "./lib/donate.mjs";
import { renderCheckout, renderThanks } from "./lib/checkout.mjs";
import { persist } from "./lib/persist.mjs";

/** Página pública (index.html) com o script que leva os parâmetros de anúncio (utm_*, fbclid...) até o checkout. */
async function sendPage(res, file) {
  let html;
  try {
    html = await fs.readFile(file, "utf8");
  } catch {
    return notFound(res);
  }
  const tags = [];
  if (!html.includes("/assets/utm.js")) tags.push('<script src="/assets/utm.js"></script>');
  if (!html.includes("/assets/meta-pixel.js")) tags.push('<script src="/assets/meta-pixel.js"></script>');
  if (tags.length) {
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${tags.join("\n")}\n</body>`) : html + tags.join("\n");
  }
  res.writeHead(200, { "content-type": MIME[".html"], "cache-control": "no-cache" });
  res.end(html);
}

/** Arquivos do painel (css/js). Só para o IP do administrador; só nomes simples dentro de admin/css e admin/js. */
async function sendAdminAsset(res, p) {
  const rel = p.slice("/admin-assets/".length);
  if (!/^(css|js)\/[A-Za-z0-9_-]+\.(css|js)$/.test(rel)) return notFound(res);
  return sendFile(res, path.join(config.adminDir, rel));
}

/** Arquivos do modelo antigo ("clone"): só css/js/fonts/images da pasta do site salvo, nunca os .html dele. */
async function sendTemplateAsset(res, p) {
  const rel = p.slice("/template/".length);
  if (!/^(css|js|fonts|images)\/[A-Za-z0-9._\/-]+\.(css|js|woff2?|png|jpe?g|webp|svg|ico)$/.test(rel) || rel.includes("..")) return notFound(res);
  const file = path.resolve(config.templateAssets, rel);
  if (!file.startsWith(config.templateAssets + path.sep)) return notFound(res);
  return sendFile(res, file, "public, max-age=300");
}

/** /<nome>/, /<nome>/cover.jpg, /<nome>/donate, /<nome>/thanks */
async function handlePublicPage(req, res, p) {
  const m = p.match(/^\/([a-z0-9-]+)(\/(cover2?\.jpg|donate\/?|thanks\/?)?)?$/);
  if (!m || RESERVED.has(m[1]) || !SLUG_RE.test(m[1])) return notFound(res);
  if (req.method !== "GET" && req.method !== "HEAD") return methodNotAllowed(res);
  const slug = m[1];
  if (!m[2]) { res.writeHead(301, { location: `/${slug}/` }); return res.end(); }
  const sub = m[2].replace(/^\/|\/$/g, "");
  if (sub === "donate" || sub === "thanks") {
    const meta = await readMeta(slug);
    if (!meta) return notFound(res);
    const page = { slug, title: meta.title, orgName: config.org, ...(await checkoutSetup(slug)) };
    return sendHtml(res, sub === "donate" ? await renderCheckout(page) : await renderThanks(page), PAYMENT_PAGE_HEADERS);
  }
  if (sub === "cover.jpg" || sub === "cover2.jpg") return sendFile(res, path.join(config.sites, slug, sub));
  return sendPage(res, path.join(config.sites, slug, "index.html"));
}

const CHECKOUT_ROUTES = new Map([
  ["/checkout/intent", checkoutIntent], // pagamento na própria página (cartão, Apple Pay, Google Pay)
  ["/checkout/session", checkoutSession], // página de pagamento da Stripe (sem chave publicável)
  ["/checkout/confirm", confirmPurchase], // conta a compra no Meta depois de paga
]);

async function handle(req, res) {
  secureHeaders(req, res);
  let p;
  try {
    p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  } catch {
    return notFound(res);
  }
  const admin = isAdmin(req);
  const read = req.method === "GET" || req.method === "HEAD";

  if (p === "/favicon.ico") { res.writeHead(204, { "cache-control": "public, max-age=86400" }); return res.end(); } // o ícone vem de cada página; evita 404 à toa

  // verificação de saúde para a hospedagem (Render): sem dados, só "ok"
  if (p === "/healthz") return read ? json(res, 200, { ok: true }) : methodNotAllowed(res);

  // --- painel e API: só para IPs liberados; todo o resto vê "Not Found"
  if (p === "/") {
    if (!admin) return notFound(res);
    if (!read) return methodNotAllowed(res);
    return sendHtml(res, await fs.readFile(path.join(config.adminDir, "index.html"), "utf8"), { "content-security-policy": ADMIN_CSP });
  }
  if (p.startsWith("/admin-assets/")) return admin && read ? sendAdminAsset(res, p) : notFound(res);
  if (p.startsWith("/api/")) return admin ? handleApi(req, res, p) : notFound(res);

  // --- checkout público: a chave secreta nunca sai do servidor (cada rota valida origem, JSON, limite de tentativas e valor)
  const checkoutRoute = CHECKOUT_ROUTES.get(p);
  if (checkoutRoute) return req.method === "POST" ? json(res, 200, await checkoutRoute(req)) : methodNotAllowed(res, "POST");

  if (!read && !/^\/[a-z0-9-]+\/?$/.test(p)) return notFound(res);
  if (p.startsWith("/assets/")) return sendFile(res, path.join(config.assets, path.basename(p)), "public, max-age=300");
  if (p.startsWith("/template/")) return sendTemplateAsset(res, p);
  if (p.startsWith("/checkout-template/")) {
    const rel = p.slice("/checkout-template/".length);
    if (!/^(css|fonts|images)\/[A-Za-z0-9._\/ -]+\.(css|woff2?|png|jpe?g|webp|svg|ico)$/.test(rel) || rel.includes("..")) return notFound(res); // só visual: nenhum script do modelo original
    const file = path.resolve(path.join(config.templateAssets, "checkout"), rel);
    const checkoutRoot = path.join(config.templateAssets, "checkout") + path.sep;
    if (!file.startsWith(checkoutRoot)) return notFound(res);
    return sendFile(res, file, "public, max-age=300");
  }
  return handlePublicPage(req, res, p);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    const { status, msg } = describeError(e);
    if (res.headersSent) return res.end();
    json(res, status, { error: msg });
  });
});

/** Com DATABASE_URL, traz páginas e configurações do banco antes de atender. Em produção, sem banco não sobe (melhor do que servir um site vazio). */
async function restoreFromDatabase() {
  if (!persist.enabled) return;
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await persist.restore();
      console.log(`[persist] banco ok — páginas do banco: ${r.restored.join(", ") || "nenhuma"}; enviadas ao banco: ${r.seeded.join(", ") || "nenhuma"}; excluídas: ${r.removed.join(", ") || "nenhuma"}`);
      return;
    } catch (e) {
      console.error(`[persist] tentativa ${attempt} falhou: ${e.message}`);
      if (attempt >= 4) {
        if (process.env.NODE_ENV === "production") process.exit(1);
        console.error("[persist] seguindo só com o disco (fora de produção).");
        return;
      }
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
}

await fs.mkdir(config.jobs, { recursive: true });
await fs.mkdir(config.sites, { recursive: true });
await restoreFromDatabase();
server.listen(config.port, () => console.log(`http://localhost:${config.port}  (painel só para: ${[...config.adminIps].join(", ")})`));
