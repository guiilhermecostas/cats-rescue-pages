import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.mjs";
import { UserError } from "./tiktok.mjs";

export const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
  ".svg": "image/svg+xml", ".woff": "font/woff", ".woff2": "font/woff2", ".ico": "image/x-icon",
};

/**
 * Páginas de pagamento (/<nome>/donate e /thanks): liberam a Payment Request API para o Apple Pay e o Google Pay
 * (o padrão do site bloqueia `payment`) e impedem que outro site as coloque dentro de um quadro (clickjacking).
 */
export const PAYMENT_PAGE_HEADERS = {
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=*",
  "content-security-policy": "base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
};

/** Cabeçalhos de segurança em TODAS as respostas. */
export function secureHeaders(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  if (config.trustProxy && String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000");
  }
}

/** CSP do painel: nada inline, nada externo. Só arquivos do próprio servidor. */
export const ADMIN_CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "connect-src 'self'",
  "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join("; ");

/**
 * IP de quem fez a requisição. Atrás de proxies confiáveis (TRUST_PROXY = quantos), lê o X-Forwarded-For
 * CONTANDO DO FIM: as entradas à esquerda podem ser forjadas pelo visitante; só as acrescentadas pelos
 * nossos proxies valem. Cadeia curta/ausente => cai no endereço da conexão (que não é admin).
 */
export function clientIp(req) {
  let ip = req.socket.remoteAddress || "";
  if (config.trustProxy > 0) {
    const cfIp = String(req.headers["cf-connecting-ip"] || "").trim();
    if (cfIp) ip = cfIp;
    else {
      const realIp = String(req.headers["x-real-ip"] || "").trim();
      if (realIp) ip = realIp;
      else {
        const chain = String(req.headers["x-forwarded-for"] || "").split(",").map((p) => p.trim()).filter(Boolean);
        if (chain.length >= config.trustProxy) ip = chain[chain.length - config.trustProxy];
      }
    }
  }
  return ip.replace(/^::ffff:/, "");
}
export const isAdmin = (req) => config.adminIps.has(clientIp(req));

export function notFound(res) {
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("Not Found");
}
export function methodNotAllowed(res, allow = "GET, HEAD") {
  res.writeHead(405, { "content-type": "text/plain; charset=utf-8", allow });
  res.end("Method Not Allowed");
}
export function json(res, status, body) {
  res.writeHead(status, { "content-type": MIME[".json"], "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}
export function sendHtml(res, html, headers = {}) {
  res.writeHead(200, { "content-type": MIME[".html"], "cache-control": "no-store", ...headers });
  res.end(html);
}
export async function sendFile(res, file, cache = "no-cache") {
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control": cache });
    res.end(data);
  } catch {
    notFound(res);
  }
}

export async function readJson(req, max = 1_000_000) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > max) throw new UserError("Corpo da requisição grande demais.", 413);
    chunks.push(c);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) throw 0;
    return value;
  } catch {
    throw new UserError("JSON inválido.");
  }
}

/**
 * Proteção contra CSRF: o navegador só envia "application/json" entre sites depois de um preflight (CORS),
 * que o servidor nunca autoriza; e requisições de outro site/origem são recusadas.
 */
export function guardRequest(req, { requireJson }) {
  const origin = req.headers.origin;
  if (origin) {
    let host = "";
    try { host = new URL(origin).host; } catch { /* inválido */ }
    if (host !== req.headers.host) throw new UserError("Origem não permitida.", 403);
  }
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "same-origin" && site !== "none") throw new UserError("Origem não permitida.", 403);
  if (requireJson && !/^application\/json(\s*;|$)/i.test(req.headers["content-type"] || "")) {
    throw new UserError("Content-Type deve ser application/json.", 415);
  }
}

const hits = new Map();
/** Limite simples por IP (em memória). Devolve true se passou do limite. */
export function rateLimited(key, max = 15, windowMs = 60_000) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return list.length > max;
}

/** Converte qualquer erro em { status, msg } sem vazar detalhes internos para o navegador. */
export function describeError(e) {
  if (e instanceof UserError) return { status: e.status || 400, msg: e.message };
  console.error(e);
  if (/authentication method|401|invalid x-api-key/i.test(String(e?.message))) {
    return { status: 500, msg: "Falta a chave da IA. Coloque ANTHROPIC_API_KEY no arquivo .env e reinicie (npm start)." };
  }
  return { status: 500, msg: "Erro interno. Veja o terminal do servidor para os detalhes." };
}
