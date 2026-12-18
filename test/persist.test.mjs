import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Pastas temporárias ANTES de importar o módulo (a configuração é lida na importação). Nunca usa DATABASE_URL.
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cats-persist-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.SITES_DIR = path.join(tmp, "sites");
delete process.env.DATABASE_URL;
const { createPersist, PersistError } = await import("../lib/persist.mjs");
const { config } = await import("../lib/config.mjs");

/** Banco de mentira com a mesma interface do pgStore. */
function memoryStore() {
  const db = { sites: new Map(), deleted: new Set(), kv: new Map(), fail: false };
  const guard = () => { if (db.fail) throw new Error("banco fora do ar"); };
  return {
    db,
    async loadAll() { guard(); return { sites: new Map([...db.sites].map(([s, f]) => [s, new Map(f)])), deleted: new Set(db.deleted), kv: new Map(db.kv) }; },
    async replaceSite(slug, files) { guard(); db.sites.set(slug, new Map(files)); db.deleted.delete(slug); },
    async trashSite(slug) { guard(); db.sites.delete(slug); db.deleted.add(slug); },
    async putKv(key, value) { guard(); db.kv.set(key, value); },
  };
}

const site = (slug) => path.join(config.sites, slug);
const put = async (slug, name, text) => { await fs.mkdir(site(slug), { recursive: true }); await fs.writeFile(path.join(site(slug), name), text); };
const read = (slug, name) => fs.readFile(path.join(site(slug), name), "utf8").catch(() => null);
const exists = (p) => fs.stat(p).then(() => true, () => false);

describe("persistência no banco", () => {
  beforeEach(async () => {
    await fs.rm(config.sites, { recursive: true, force: true });
    await fs.rm(config.data, { recursive: true, force: true });
    await fs.mkdir(config.sites, { recursive: true });
  });

  it("sem banco (store nulo) não faz nada e não quebra", async () => {
    const p = createPersist(null);
    assert.equal(p.enabled, false);
    await p.saveSite("cat001"); await p.trashSite("cat001"); await p.saveDataFile("settings.json");
    assert.equal(await p.restore(), null);
  });

  it("saveSite copia os arquivos da página e ignora temporários e nomes estranhos", async () => {
    const store = memoryStore(); const p = createPersist(store);
    await put("cat001", "index.html", "<html>oi</html>"); await put("cat001", "meta.json", "{}"); await put("cat001", "cover.jpg.swap", "x"); await put("cat001", "a b.txt", "x");
    await p.saveSite("cat001");
    assert.deepEqual([...store.db.sites.get("cat001").keys()].sort(), ["index.html", "meta.json"]);
    await p.saveSite("../fora"); // slug inválido: ignora
    assert.equal(store.db.sites.has("../fora"), false);
  });

  it("subida num disco vazio (como no Render): páginas, configurações e deduplicação voltam do banco", async () => {
    const store = memoryStore(); const p = createPersist(store);
    store.db.sites.set("cat004", new Map([["index.html", Buffer.from("<p>do banco</p>")], ["meta.json", Buffer.from('{"title":"T"}')], ["cover.jpg", Buffer.from([1, 2, 3])]]));
    store.db.kv.set("file:settings.json", '{"stripeSecretKey":"sk_test_x"}');
    const r = await p.restore();
    assert.deepEqual(r.restored, ["cat004"]);
    assert.equal(await read("cat004", "index.html"), "<p>do banco</p>");
    assert.deepEqual([...(await fs.readFile(path.join(site("cat004"), "cover.jpg")))], [1, 2, 3]);
    const settings = path.join(config.data, "settings.json");
    assert.equal(await fs.readFile(settings, "utf8"), '{"stripeSecretKey":"sk_test_x"}');
    assert.equal((await fs.stat(settings)).mode & 0o777, 0o600, "configurações com permissão 600");
  });

  it("o banco manda: a versão do banco vence a do disco (git); o que só existe no disco vai para o banco", async () => {
    const store = memoryStore(); const p = createPersist(store);
    await put("cat004", "index.html", "VERSÃO DO GIT"); await put("novo-gato", "index.html", "SÓ NO DISCO");
    store.db.sites.set("cat004", new Map([["index.html", Buffer.from("EDITADA NO PAINEL")]]));
    const r = await p.restore();
    assert.equal(await read("cat004", "index.html"), "EDITADA NO PAINEL");
    assert.deepEqual(r.seeded, ["novo-gato"]);
    assert.equal(store.db.sites.get("novo-gato").get("index.html").toString(), "SÓ NO DISCO");
  });

  it("página excluída não ressuscita quando o git a traz de volta", async () => {
    const store = memoryStore(); const p = createPersist(store);
    await put("cat001", "index.html", "x");
    await p.saveSite("cat001");
    await p.trashSite("cat001");
    assert.equal(store.db.sites.has("cat001"), false); assert.ok(store.db.deleted.has("cat001"));
    // novo deploy: o git devolve a pasta
    await put("cat001", "index.html", "x");
    const r = await p.restore();
    assert.deepEqual(r.removed, ["cat001"]);
    assert.equal(await exists(site("cat001")), false);
    // publicar de novo com o mesmo nome apaga a marca de exclusão
    await put("cat001", "index.html", "novo"); await p.saveSite("cat001");
    assert.equal(store.db.deleted.has("cat001"), false);
  });

  it("configurações: sobe ao banco quando o banco não tem; arquivos de fora da lista são ignorados", async () => {
    const store = memoryStore(); const p = createPersist(store);
    await fs.mkdir(config.data, { recursive: true });
    await fs.writeFile(path.join(config.data, "settings.json"), '{"a":1}'); await fs.writeFile(path.join(config.data, "job.json"), "{}");
    await p.restore();
    assert.equal(store.db.kv.get("file:settings.json"), '{"a":1}');
    await p.saveDataFile("job.json");
    assert.equal(store.db.kv.has("file:job.json"), false);
  });

  it("nomes perigosos vindos do banco não escapam da pasta (../, slug inválido)", async () => {
    const store = memoryStore(); const p = createPersist(store);
    store.db.sites.set("cat001", new Map([["../../escapou.txt", Buffer.from("x")], ["index.html", Buffer.from("ok")]]));
    store.db.sites.set("Slug_Ruim", new Map([["index.html", Buffer.from("x")]]));
    store.db.sites.set("cat001~trash~123", new Map([["index.html", Buffer.from("lixeira")]]));
    await p.restore();
    assert.equal(await read("cat001", "index.html"), "ok");
    assert.equal(await exists(path.join(tmp, "escapou.txt")), false);
    assert.equal(await exists(site("Slug_Ruim")), false);
    assert.equal(await exists(site("cat001~trash~123")), false);
  });

  it("se o banco falha ao salvar, quem salvou recebe um erro claro (e a página continua no disco)", async () => {
    const store = memoryStore(); const p = createPersist(store);
    await put("cat001", "index.html", "x");
    store.db.fail = true;
    await assert.rejects(() => p.saveSite("cat001"), (e) => e instanceof PersistError && e.status === 502 && /não consegui gravar no banco/.test(e.message));
    await assert.rejects(() => p.saveDataFile("settings.json", { critical: true }), PersistError);
    await p.saveDataFile("meta-purchases.json"); // não crítico: só registra no log
    assert.equal(await read("cat001", "index.html"), "x");
  });

  it("se o banco falha ao ligar, restore lança (o servidor tenta de novo e não sobe vazio em produção)", async () => {
    const store = memoryStore(); store.db.fail = true;
    await assert.rejects(() => createPersist(store).restore(), /fora do ar/);
  });
});
