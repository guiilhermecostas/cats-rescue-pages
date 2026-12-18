import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { config, SLUG_RE, RESERVED } from "./config.mjs";
import { parseTikTokUrl, fetchCaption, downloadVideo, UserError } from "./tiktok.mjs";
import { extractFrames } from "./frames.mjs";
import { renderPage as renderClone } from "./render.mjs";
import { renderPage as renderSimple } from "./render-simple.mjs";
import { createPages } from "./pages.mjs";
import { resolveStripe, stripeStatus, saveStripeKeys, pageKeyStatus, savePageKeys, clearPageKeys, registerPaymentDomain } from "./stripe.mjs";
import { json, notFound, readJson, sendFile, describeError, guardRequest } from "./http.mjs";
import { parseDollarGoal, formatDollarGoal } from "./finance.mjs";
import { persist } from "./persist.mjs";

const RENDERERS = { simple: renderSimple, clone: renderClone };
export const pages = createPages({
  sites: config.sites, trash: config.trash, renderers: RENDERERS, org: config.org, profileUrl: config.profileUrl,
});

const exists = (p) => fs.access(p).then(() => true, () => false);
const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Vídeo -> legenda -> 5 quadros -> texto da IA. `emit` recebe o progresso. */
async function analyze(body, emit = () => {}) {
  emit({ pct: 3, label: "Verificando o link…" });
  const info = parseTikTokUrl(body.url, config.allowedAccounts);
  emit({ pct: 8, label: "Lendo a legenda do vídeo…" });
  const caption = typeof body.caption === "string" && body.caption.trim() ? body.caption.trim().slice(0, 3000) : await fetchCaption(info.url);

  const context = typeof body.context === "string" ? body.context.trim().slice(0, 3000) : "";
  const jobId = crypto.randomUUID();
  const dir = path.join(config.jobs, jobId);
  await fs.mkdir(dir, { recursive: true });
  emit({ pct: 15, label: "Baixando o vídeo…" });
  const video = await downloadVideo(info.url, dir, (n) => n > 1 && emit({ pct: 15 + n * 3, label: `Baixando o vídeo (tentativa ${n} de 4)…` }));
  emit({ pct: 50, label: "Escolhendo 5 momentos do vídeo…" });
  const frames = await extractFrames(video, dir, (i, total) => emit({ pct: 50 + Math.round((i / total) * 18), label: `Foto ${i} de ${total} pronta…` }));
  emit({ pct: 70, label: "A IA está assistindo e escrevendo a história… (cerca de 30 s)", writing: true });
  await fs.rm(video, { force: true });

  const { generateCopy } = await import("./generate.mjs");
  const copy = await generateCopy({ caption, framePaths: frames, context });
  await fs.writeFile(path.join(dir, "job.json"), JSON.stringify({ videoUrl: info.url, alt: copy.alt }));
  emit({ pct: 100, label: "Pronto!" });
  return {
    jobId, caption, videoUrl: info.url,
    frames: frames.map((_, i) => `/api/jobs/${jobId}/frame${i + 1}.jpg`),
    titles: copy.titles, descriptions: copy.descriptions, defaultDonationUrl: config.defaultDonation,
  };
}

/** Cria a página /<nome> a partir de uma análise. */
async function publish(b) {
  const slug = String(b.slug || "").trim().toLowerCase();
  if (!SLUG_RE.test(slug) || RESERVED.has(slug)) throw new UserError("Nome inválido. Use letras minúsculas, números e hífen (ex: cat003).");
  if (await exists(path.join(config.sites, slug))) throw new UserError(`"${slug}" já existe. Escolha outro nome.`);
  if (!JOB_ID_RE.test(String(b.jobId))) throw new UserError("Análise não encontrada.");
  const frameN = Number(b.frame);
  if (!Number.isInteger(frameN) || frameN < 1 || frameN > 5) throw new UserError("Escolha a foto do slide 1.");
  // slide 2: opcional; se vier igual ao slide 1, a página fica com uma foto só
  const frame2N = b.frame2 === undefined || b.frame2 === "" ? frameN : Number(b.frame2);
  if (!Number.isInteger(frame2N) || frame2N < 1 || frame2N > 5) throw new UserError("Escolha a foto do slide 2.");
  const title = String(b.title || "").trim();
  const description = String(b.description || "").trim();
  if (!title || !description) throw new UserError("Título e descrição são obrigatórios.");
  // Vazio = botão Donate abre o checkout da própria página (/<nome>/donate). Preenchido = link externo https.
  let donationUrl = `/${slug}/donate`;
  const custom = String(b.donationUrl || "").trim();
  if (custom) {
    try {
      const u = new URL(custom);
      if (u.protocol !== "https:") throw 0;
      donationUrl = u.href;
    } catch {
      throw new UserError("O link de doação precisa ser https://... (ou deixe vazio para usar o checkout com Stripe).");
    }
  }
  let goalCents;
  try {
    goalCents = parseDollarGoal(b.goal);
  } catch (e) {
    throw new UserError(e.message);
  }
  const goal = formatDollarGoal(goalCents);

  const jobDir = path.join(config.jobs, String(b.jobId));
  const job = JSON.parse(await fs.readFile(path.join(jobDir, "job.json"), "utf8").catch(() => { throw new UserError("Análise expirou. Analise o link de novo."); }));
  const outDir = path.join(config.sites, slug);
  try {
    await fs.mkdir(outDir, { recursive: true });
    await fs.copyFile(path.join(jobDir, `frame${frameN}.jpg`), path.join(outDir, "cover.jpg"));
    const cover2 = frame2N !== frameN ? "cover2.jpg" : null;
    if (cover2) await fs.copyFile(path.join(jobDir, `frame${frame2N}.jpg`), path.join(outDir, cover2));
    await fs.writeFile(
      path.join(outDir, "index.html"),
      await RENDERERS[config.template]({
        title, description, alt: job.alt, goal, donationUrl, videoUrl: job.videoUrl, orgName: config.org, profileUrl: config.profileUrl, cover2,
      }),
    );
    await pages.writeMeta(slug, { title, description, goal, alt: job.alt, donationUrl: custom, videoUrl: job.videoUrl, template: config.template });
  } catch (e) {
    await fs.rm(outDir, { recursive: true, force: true }); // não deixa página pela metade
    throw e;
  }
  await persist.saveSite(slug); // copia para o banco: o disco do Render some a cada deploy
  await fs.rm(jobDir, { recursive: true, force: true });
  const { checkout } = await resolveStripe(slug);
  return { slug, url: `/${slug}`, stripeReady: checkout !== "off", checkout };
}

/** Todas as rotas /api/* (já liberadas pelo filtro de IP). */
export async function handleApi(req, res, p) {
  const read = req.method === "GET" || req.method === "HEAD";
  guardRequest(req, { requireJson: !read });

  if (req.method === "POST" && p === "/api/analyze") {
    const body = await readJson(req);
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
    const emit = (o) => res.write(JSON.stringify(o) + "\n");
    try {
      emit({ done: true, result: await analyze(body, emit) });
    } catch (e) {
      emit({ error: describeError(e).msg });
    }
    return res.end();
  }
  if (req.method === "POST" && p === "/api/publish") return json(res, 200, await publish(await readJson(req)));

  const pm = p.match(/^\/api\/pages(?:\/([a-z0-9-]+)(?:\/(delete))?)?$/);
  if (pm) {
    const slug = pm[1];
    if (slug && (!SLUG_RE.test(slug) || RESERVED.has(slug))) return notFound(res);
    if (!slug && read) return json(res, 200, { pages: await pages.list() });
    if (slug && read) return json(res, 200, { page: await pages.get(slug), stripe: await pageKeyStatus(slug), general: await stripeStatus() });
    if (slug && req.method === "POST" && pm[2] === "delete") {
      await pages.remove(slug);
      await clearPageKeys(slug);
      return json(res, 200, { ok: true });
    }
    if (slug && req.method === "POST") {
      const b = await readJson(req, 25_000_000);
      const onlyKey = b.clearStripeKey && Object.keys(b).length === 1; // só mexeu na chave: não regrava a página
      const page = onlyKey ? await pages.get(slug) : await pages.save(slug, b);
      let stripe = await pageKeyStatus(slug);
      const typed = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined); // campo em branco = não mexe
      if (b.clearStripeKey) stripe = await clearPageKeys(slug);
      else if (typed(b.stripeSecretKey) || typed(b.stripePublishableKey)) {
        stripe = await savePageKeys(slug, { secret: typed(b.stripeSecretKey), publishable: typed(b.stripePublishableKey) });
      }
      return json(res, 200, { page, stripe });
    }
    return notFound(res);
  }

  if (read && p === "/api/settings") return json(res, 200, { stripe: await stripeStatus() });
  if (req.method === "POST" && p === "/api/settings") {
    // cada campo: ausente = não mexe · "" = remove · valor = valida na Stripe e salva
    const body = await readJson(req);
    const field = (v) => (typeof v === "string" ? v.trim() : undefined);
    return json(res, 200, { stripe: await saveStripeKeys({ secret: field(body.stripeSecretKey), publishable: field(body.stripePublishableKey) }) });
  }
  if (req.method === "POST" && p === "/api/settings/payment-domain") {
    return json(res, 200, { domain: await registerPaymentDomain((await readJson(req)).domain) }); // Apple Pay: registra o site na Stripe
  }

  const jm = p.match(/^\/api\/jobs\/([0-9a-f-]{36})\/(frame[1-5]\.jpg)$/);
  if (jm && read && JOB_ID_RE.test(jm[1])) return sendFile(res, path.join(config.jobs, jm[1], jm[2]), "no-store");
  return notFound(res);
}
