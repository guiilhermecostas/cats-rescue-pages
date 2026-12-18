import fs from "node:fs/promises";
import path from "node:path";
import { UserError } from "./tiktok.mjs";
import { persist } from "./persist.mjs";
import { imageToJpeg } from "./frames.mjs";
import { parseDollarGoal, formatDollarGoal } from "./finance.mjs";

const un = (s) =>
  s.replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const exists = (p) => fs.access(p).then(() => true, () => false);
const MAX_PHOTO = 10 * 1024 * 1024;

/** Descobre o template de uma página já publicada. */
function detectTemplate(html) {
  if (html.includes("/assets/page.css")) return { template: "simple", legacy: false };
  if (html.includes("hero__slider") || html.includes("/template/css")) return { template: "clone", legacy: false };
  return { template: "simple", legacy: true }; // modelo antigo (ex: granny-cat): ao salvar passa para o Simples
}

/** Lê os dados de uma página que não tem meta.json completo (páginas criadas antes do editor). */
function extract(html, slug) {
  const title = un(((html.match(/<title>([^<]*)<\/title>/) || [])[1] || slug).replace(/\s\|\s[^|]*$/, ""));
  const scopes = [
    /<div class="story__body">([\s\S]*?)<\/article>/,
    /<article class="story[^"]*"[^>]*>([\s\S]*?)<\/article>/,
    /<main>([\s\S]*?)<\/main>/,
  ];
  let paras = [];
  for (const re of scopes) {
    const m = html.match(re);
    if (!m) continue;
    paras = [...m[1].matchAll(/<p>([\s\S]*?)<\/p>/g)].map((x) => un(x[1]).trim())
      .filter((t) => t && !/^Thank you for being part/.test(t));
    if (paras.length) break;
  }
  const goal = un((html.match(/<p class="goal"><span>Our goal<\/span> <strong>([^<]*)<\/strong>/) || html.match(/class="goal">Our goal: ([^<]*)</) || [])[1] || "");
  const donateTag = (html.match(/<a[^>]*btn--donate[^>]*>/) || html.match(/<a[^>]*class="btn"[^>]*>/) || [""])[0];
  const href = un((donateTag.match(/href="([^"]*)"/) || [])[1] || "");
  const donationUrl = /^https?:\/\//.test(href) ? href : "";
  const videoUrl = un((html.match(/href="(https:\/\/www\.tiktok\.com\/@[^"/]+\/video\/[^"]*)"/) || [])[1] || "");
  const alt = un((html.match(/<img class="(?:hero__img|photo)"[^>]*\balt="([^"]*)"/) || [])[1] || "Cat from our rescue");
  return { title, description: paras.join("\n\n"), goal, donationUrl, videoUrl, alt };
}

/**
 * Páginas criadas: listar, abrir para edição, salvar (regrava o HTML com o MESMO template da página) e excluir
 * (move para a lixeira, não apaga). Cada página guarda seus dados em sites/<nome>/meta.json.
 */
export function createPages({ sites, trash, renderers, org, profileUrl }) {
  const dir = (slug) => path.join(sites, slug);

  async function readMetaFile(slug) {
    try {
      return JSON.parse(await fs.readFile(path.join(dir(slug), "meta.json"), "utf8"));
    } catch {
      return null;
    }
  }

  async function list() {
    const out = [];
    for (const e of await fs.readdir(sites, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const file = path.join(dir(e.name), "index.html");
      const st = await fs.stat(file).catch(() => null);
      if (!st) continue;
      const html = await fs.readFile(file, "utf8");
      const meta = await readMetaFile(e.name);
      const { template, legacy } = meta?.template ? { template: meta.template, legacy: false } : detectTemplate(html);
      out.push({
        slug: e.name, title: meta?.title || extract(html, e.name).title, template, legacy,
        hasCover2: await exists(path.join(dir(e.name), "cover2.jpg")), updatedAt: st.mtimeMs,
      });
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function get(slug) {
    const html = await fs.readFile(path.join(dir(slug), "index.html"), "utf8").catch(() => null);
    if (html === null) throw new UserError("Página não encontrada.");
    const meta = await readMetaFile(slug);
    const det = detectTemplate(html);
    let base = meta && typeof meta.description === "string" ? meta : { ...extract(html, slug), ...(meta || {}) };
    // páginas no modelo "clone" perderam parágrafos na conversão antiga: o texto completo está no backup, se existir
    if (!(meta && typeof meta.description === "string") && det.template === "clone") {
      const oldHtml = await fs.readFile(path.join(dir(slug), "index.old-template.html"), "utf8").catch(() => null);
      if (oldHtml) {
        const x = extract(oldHtml, slug);
        base = { ...base, description: x.description || base.description, goal: x.goal || base.goal, videoUrl: x.videoUrl || base.videoUrl, alt: x.alt || base.alt };
      }
    }
    return {
      slug, title: base.title || "", description: base.description || "", goal: base.goal || "", alt: base.alt || "Cat from our rescue",
      donationUrl: base.donationUrl || "", videoUrl: base.videoUrl || "",
      template: meta?.template || det.template, legacy: !meta?.template && det.legacy,
      hasCover2: await exists(path.join(dir(slug), "cover2.jpg")),
    };
  }

  async function writePhoto(slug, dataUrl, file) {
    const m = String(dataUrl || "").match(/^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)$/i);
    if (!m) throw new UserError("Foto inválida. Envie uma imagem JPG, PNG ou WEBP.");
    const buf = Buffer.from(m[1], "base64");
    if (buf.length > MAX_PHOTO) throw new UserError("Foto grande demais (máximo 10 MB).");
    await imageToJpeg(buf, path.join(dir(slug), file));
  }

  /** Aplica as mudanças e regrava a página. */
  async function save(slug, b) {
    const cur = await get(slug);
    const title = String(b.title ?? cur.title).trim();
    const description = String(b.description ?? cur.description).trim();
    if (!title || !description) throw new UserError("Título e descrição são obrigatórios.");
    let goalCents;
    try {
      goalCents = parseDollarGoal(String(b.goal ?? cur.goal));
    } catch (e) {
      throw new UserError(e.message);
    }
    const goal = formatDollarGoal(goalCents);
    const template = String(b.template || cur.template);
    if (!renderers[template]) throw new UserError("Template inválido.");

    let donationUrl = String(b.donationUrl ?? cur.donationUrl).trim();
    if (donationUrl) {
      try {
        const u = new URL(donationUrl);
        if (u.protocol !== "https:") throw 0;
        donationUrl = u.href;
      } catch {
        throw new UserError("O link de doação precisa ser https://... (ou deixe vazio para usar o checkout com Stripe).");
      }
    }
    let videoUrl = String(b.videoUrl ?? cur.videoUrl).trim() || profileUrl;
    try {
      if (new URL(videoUrl).protocol !== "https:") throw 0;
    } catch {
      throw new UserError("O link do vídeo precisa ser https://...");
    }

    // fotos: trocar ordem -> enviar novas -> remover slide 2
    const c1 = path.join(dir(slug), "cover.jpg"), c2 = path.join(dir(slug), "cover2.jpg");
    if (b.swapPhotos && (await exists(c2))) {
      const tmp = c1 + ".swap";
      await fs.rename(c1, tmp); await fs.rename(c2, c1); await fs.rename(tmp, c2);
    }
    if (b.photo1) await writePhoto(slug, b.photo1, "cover.jpg");
    if (b.photo2) await writePhoto(slug, b.photo2, "cover2.jpg");
    if (b.removePhoto2) await fs.rm(c2, { force: true });
    const cover2 = (await exists(c2)) ? "cover2.jpg" : null;

    // backup do HTML anterior (o original, de antes do painel, fica em index.before-panel.html)
    const idx = path.join(dir(slug), "index.html");
    if (!(await exists(path.join(dir(slug), "index.before-panel.html")))) await fs.copyFile(idx, path.join(dir(slug), "index.before-panel.html"));
    await fs.copyFile(idx, path.join(dir(slug), "index.backup.html"));

    const html = await renderers[template]({
      title, description, alt: cur.alt, goal, donationUrl: donationUrl || `/${slug}/donate`, videoUrl, orgName: org, profileUrl, cover2,
    });
    await fs.writeFile(idx, html);
    await writeMeta(slug, { title, description, goal, alt: cur.alt, donationUrl, videoUrl, template });
    await persist.saveSite(slug);
    return get(slug);
  }

  async function writeMeta(slug, data) {
    await fs.writeFile(path.join(dir(slug), "meta.json"), JSON.stringify({ ...data, updatedAt: new Date().toISOString() }, null, 2));
  }

  /** "Excluir": move a pasta para data/trash (dá para desfazer movendo de volta). */
  async function remove(slug) {
    if (!(await exists(dir(slug)))) throw new UserError("Página não encontrada.");
    await fs.mkdir(trash, { recursive: true });
    await fs.rename(dir(slug), path.join(trash, `${slug}-${Date.now()}`));
    await persist.trashSite(slug);
  }

  return { list, get, save, remove, writeMeta };
}
