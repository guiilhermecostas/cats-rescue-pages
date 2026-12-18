// Persistência no banco (Supabase/Postgres). O Render não tem disco permanente: sem isto, toda página criada
// pelo painel e toda chave salva somem a cada deploy.
//
// Como funciona: o servidor continua lendo e gravando arquivos normalmente (sites/, data/settings.json).
// Cada gravação também é copiada para o banco e, ao ligar, o que está no banco volta para o disco.
// O banco é a fonte da verdade: se existir lá, vale o do banco; o que só existe no disco (ex.: páginas que vieram
// no git) é enviado ao banco na primeira subida. Páginas excluídas ficam marcadas e não "ressuscitam" com o git.
//
// Sem DATABASE_URL tudo isto fica desligado e o app funciona só com disco (testes e uso local).
import fs from "node:fs/promises";
import path from "node:path";
import { config, SLUG_RE } from "./config.mjs";
import { UserError } from "./tiktok.mjs";

const MAX_FILE = 12 * 1024 * 1024;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;
const TRACKED_DATA_FILES = ["settings.json", "meta-purchases.json"]; // dentro de DATA_DIR

const siteDir = (slug) => path.join(config.sites, slug);
const validSlug = (slug) => SLUG_RE.test(slug);

export class PersistError extends UserError {
  constructor(what) {
    super(`${what} foi salvo neste servidor, mas não consegui gravar no banco de dados. Tente salvar de novo.`, 502);
  }
}

async function readFlatFiles(dir) {
  const out = new Map();
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!e.isFile() || !FILE_NAME.test(e.name) || /\.(swap|tmp)$/.test(e.name)) continue;
    const buf = await fs.readFile(path.join(dir, e.name));
    if (buf.length <= MAX_FILE) out.set(e.name, buf);
  }
  return out;
}

async function writeAtomic(file, buf, mode) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, buf, mode ? { mode } : undefined);
  await fs.rename(tmp, file);
}

/** `store` é qualquer objeto com loadAll / replaceSite / trashSite / putKv (veja pgStore). Sem store: desligado. */
export function createPersist(store) {
  const enabled = Boolean(store);

  async function saveSite(slug) {
    if (!enabled || !validSlug(slug)) return;
    try {
      await store.replaceSite(slug, await readFlatFiles(siteDir(slug)));
    } catch (e) {
      console.error("[persist] saveSite", slug, e.message);
      throw new PersistError("A página");
    }
  }

  async function trashSite(slug) {
    if (!enabled || !validSlug(slug)) return;
    try {
      await store.trashSite(slug);
    } catch (e) {
      console.error("[persist] trashSite", slug, e.message);
      throw new PersistError("A exclusão");
    }
  }

  /** Copia um arquivo de DATA_DIR (settings.json...) para o banco. `critical`: falha vira erro para quem salvou. */
  async function saveDataFile(name, { critical = false } = {}) {
    if (!enabled || !TRACKED_DATA_FILES.includes(name)) return;
    try {
      await store.putKv(`file:${name}`, await fs.readFile(path.join(config.data, name), "utf8"));
    } catch (e) {
      console.error("[persist] saveDataFile", name, e.message);
      if (critical) throw new PersistError("A configuração");
    }
  }

  /** Ao ligar: traz do banco para o disco e envia ao banco o que só existe no disco. */
  async function restore() {
    if (!enabled) return null;
    const remote = await store.loadAll();
    const summary = { restored: [], seeded: [], removed: [], files: [] };

    for (const slug of remote.deleted) {
      if (!validSlug(slug) || remote.sites.has(slug)) continue;
      const dir = siteDir(slug);
      if (await fs.stat(dir).then(() => true, () => false)) {
        await fs.rm(dir, { recursive: true, force: true });
        summary.removed.push(slug);
      }
    }

    for (const [slug, files] of remote.sites) {
      if (!validSlug(slug)) continue; // ignora lixeira e nomes estranhos
      for (const [name, buf] of files) {
        if (FILE_NAME.test(name)) await writeAtomic(path.join(siteDir(slug), name), buf);
      }
      summary.restored.push(slug);
    }

    for (const e of await fs.readdir(config.sites, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory() || !validSlug(e.name) || remote.sites.has(e.name) || remote.deleted.has(e.name)) continue;
      await store.replaceSite(e.name, await readFlatFiles(siteDir(e.name)));
      summary.seeded.push(e.name);
    }

    for (const name of TRACKED_DATA_FILES) {
      const file = path.join(config.data, name);
      const remoteText = remote.kv.get(`file:${name}`);
      if (remoteText != null) {
        await writeAtomic(file, Buffer.from(remoteText), 0o600);
        summary.files.push(name);
      } else {
        const local = await fs.readFile(file, "utf8").catch(() => null);
        if (local != null) await store.putKv(`file:${name}`, local);
      }
    }
    return summary;
  }

  return { enabled, saveSite, trashSite, saveDataFile, restore };
}

/** Armazenamento em Postgres. Usa um usuário do banco que só enxerga o schema cats_rescue. */
export async function pgStore(connectionString) {
  const { default: pg } = await import("pg");
  // O pooler do Supabase exige conexão criptografada; o certificado dele não está na lista padrão do Node.
  const pool = new pg.Pool({ connectionString, max: 3, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000 });
  pool.on("error", (e) => console.error("[persist] conexão:", e.message));

  return {
    async loadAll() {
      const [files, deleted, kv] = await Promise.all([
        pool.query("select slug, path, content from site_files"),
        pool.query("select slug from deleted_sites"),
        pool.query("select key, value from kv"),
      ]);
      const sites = new Map();
      for (const r of files.rows) {
        if (!sites.has(r.slug)) sites.set(r.slug, new Map());
        sites.get(r.slug).set(r.path, r.content);
      }
      return { sites, deleted: new Set(deleted.rows.map((r) => r.slug)), kv: new Map(kv.rows.map((r) => [r.key, r.value])) };
    },

    async replaceSite(slug, files) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("delete from site_files where slug = $1 and path <> all($2::text[])", [slug, [...files.keys()]]);
        for (const [name, buf] of files) {
          await client.query(
            "insert into site_files (slug, path, content) values ($1, $2, $3) on conflict (slug, path) do update set content = excluded.content, updated_at = now()",
            [slug, name, buf],
          );
        }
        await client.query("delete from deleted_sites where slug = $1", [slug]);
        await client.query("commit");
      } catch (e) {
        await client.query("rollback").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },

    /** "Excluir": guarda os arquivos na lixeira do banco (slug~trash~data) e marca a página como excluída. */
    async trashSite(slug) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("update site_files set slug = slug || '~trash~' || $2 where slug = $1", [slug, String(Date.now())]);
        await client.query("insert into deleted_sites (slug) values ($1) on conflict (slug) do update set deleted_at = now()", [slug]);
        await client.query("commit");
      } catch (e) {
        await client.query("rollback").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },

    async putKv(key, value) {
      await pool.query("insert into kv (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()", [key, value]);
    },

    close: () => pool.end(),
  };
}

const url = String(process.env.DATABASE_URL || "").trim();
export const persist = createPersist(url ? await pgStore(url) : null);
