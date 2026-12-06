// Testes do backend. Rodam o servidor de verdade (pastas temporárias, Stripe de mentira): npm test
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { startServer, makeJob, pngDataUrl } from "./helpers/server.mjs";

let s;
before(async () => { s = await startServer({ CHECKOUT_RATE_MAX: "1000" }); }); // o limite de 15/min é testado à parte
after(async () => { await s.stop(); });

const publishBody = (jobId, over = {}) => ({
  jobId, frame: 1, frame2: 2, title: "Test Cat Needs You", goal: "$1,000",
  description: "First paragraph.\n\nSecond paragraph.\n\nThird.\n\nFourth, hidden behind Read story.", slug: "cat900", ...over,
});

describe("acesso: só o seu IP vê o painel", () => {
  it("admin vê o painel em /", async () => {
    const r = await s.request("/");
    assert.equal(r.status, 200);
    assert.match(await r.text(), /Painel · Cats Rescue/);
  });
  for (const p of ["/", "/api/pages", "/api/settings", "/admin-assets/js/main.js", "/admin-assets/css/admin.css", "/api/jobs/11111111-2222-3333-4444-555555555555/frame1.jpg"]) {
    it(`visitante recebe "Not Found" em ${p}`, async () => {
      const r = await s.request(p, { as: "visitor" });
      assert.equal(r.status, 404);
      assert.equal(await r.text(), "Not Found");
    });
  }
  it("visitante não consegue chamar a API de escrita", async () => {
    for (const p of ["/api/publish", "/api/analyze", "/api/settings", "/api/pages/cat900", "/api/pages/cat900/delete"]) {
      const r = await s.api(p, {}, { as: "visitor" });
      assert.equal(r.status, 404, p);
    }
  });
});

describe("cabeçalhos de segurança", () => {
  it("painel: CSP restritiva e proteções básicas", async () => {
    const r = await s.request("/");
    const csp = r.headers.get("content-security-policy");
    for (const part of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "connect-src 'self'"]) assert.ok(csp.includes(part), part);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.ok(r.headers.get("permissions-policy").includes("camera=()"));
  });
  it("painel não tem script, estilo nem evento inline (compatível com a CSP)", async () => {
    const html = await (await s.request("/")).text();
    assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 0);
    assert.equal(/<style/.test(html), false);
    assert.equal(/\sstyle=/.test(html), false);
    assert.equal(/\son[a-z]+=/i.test(html), false);
    const external = [...html.matchAll(/\b(?:src|href|action)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(external, ["https://dashboard.stripe.com/apikeys"], "único link externo: o atalho da Stripe (nenhum recurso carregado de fora)");
  });
  it("nenhum arquivo do painel usa innerHTML/eval/document.write", async () => {
    for (const f of ["main", "dom", "api", "wizard", "pages", "payment"]) {
      const code = (await fs.readFile(path.join(import.meta.dirname, "..", "admin", "js", `${f}.js`), "utf8")).replace(/^\s*\/\/.*$/gm, ""); // sem comentários
      assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(code), false, `${f}.js`);
    }
  });
  it("respostas de erro também levam nosniff", async () => {
    assert.equal((await s.request("/nao-existe")).headers.get("x-content-type-options"), "nosniff");
  });
  it("HSTS só quando o proxy diz que é https", async () => {
    assert.equal((await s.request("/")).headers.get("strict-transport-security"), null);
    assert.ok((await s.request("/", { headers: { "x-forwarded-proto": "https" } })).headers.get("strict-transport-security"));
  });
});

describe("CSRF e validação de requisições", () => {
  it("POST sem application/json é recusado (415)", async () => {
    const r = await s.request("/api/settings", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    assert.equal(r.status, 415);
  });
  it("origem de outro site é recusada (403)", async () => {
    const r = await s.api("/api/settings", { stripeSecretKey: "" }, { headers: { origin: "https://evil.example" } });
    assert.equal(r.status, 403);
  });
  it("Sec-Fetch-Site cross-site é recusado, same-origin passa", async () => {
    assert.equal((await s.api("/api/settings", undefined, { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
    assert.equal((await s.api("/api/settings", undefined, { headers: { "sec-fetch-site": "same-origin" } })).status, 200);
  });
  it("mesma origem (Origin == Host) passa", async () => {
    const r = await s.api("/api/pages", undefined, { headers: { origin: s.base } });
    assert.equal(r.status, 200);
  });
  it("checkout público também exige JSON", async () => {
    const r = await s.request("/checkout/session", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    assert.equal(r.status, 415);
  });
  it("JSON inválido, array e corpo gigante", async () => {
    const bad = await s.request("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" });
    assert.equal(bad.status, 400);
    const arr = await s.request("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: "[1]" });
    assert.equal(arr.status, 400);
    const big = await s.request("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ x: "a".repeat(1_100_000) }) });
    assert.equal(big.status, 413);
  });
  it("métodos errados nas rotas públicas e no painel", async () => {
    assert.equal((await s.request("/", { method: "POST" })).status, 405);
    assert.equal((await s.request("/checkout/session")).status, 405);
  });
});

describe("arquivos estáticos e travessia de pastas", () => {
  it("serve css/js do painel com o tipo certo", async () => {
    const js = await s.request("/admin-assets/js/main.js");
    assert.equal(js.status, 200);
    assert.match(js.headers.get("content-type"), /javascript/);
    assert.match((await s.request("/admin-assets/css/admin.css")).headers.get("content-type"), /text\/css/);
  });
  for (const p of [
    "/admin-assets/js/%2e%2e/%2e%2e/server.mjs", "/admin-assets/js/nope.js", "/admin-assets/index.html", "/admin-assets/js/main.js/x",
    "/assets/..%2Fserver.mjs", "/assets/%2e%2e/%2e%2e/.env", "/template/index.html", "/template/checkout/index.html",
    "/template/css/%2e%2e/index.html", "/template/js/../../.env", "/%E0%A4%A", "/.env", "/server.mjs", "/data/settings.json", "/lib/stripe.mjs",
  ]) {
    it(`bloqueia ${p}`, async () => {
      const r = await s.request(p);
      assert.equal(r.status, 404);
      assert.equal(await r.text(), "Not Found");
    });
  }
  it("serve os scripts públicos (utm.js, share.js)", async () => {
    for (const f of ["utm.js", "share.js", "page.css", "checkout.css"]) assert.equal((await s.request(`/assets/${f}`)).status, 200, f);
  });
});

describe("Stripe: chave geral", () => {
  it("começa sem chave", async () => {
    assert.deepEqual((await s.api("/api/settings")).data, { stripe: { configured: false } });
  });
  it("recusa chave publicável, formato inválido e chave que a Stripe rejeita", async () => {
    const pk = await s.api("/api/settings", { stripeSecretKey: "pk_test_" + "a".repeat(30), stripePublishableKey: "pk_test_" + "a".repeat(30) });
    assert.equal(pk.status, 400); assert.match(pk.data.error, /PUBLICÁVEL/);
    const bad = await s.api("/api/settings", { stripeSecretKey: "banana", stripePublishableKey: "pk_test_valid" });
    assert.equal(bad.status, 400); assert.match(bad.data.error, /Formato inválido/);
    const rejected = await s.api("/api/settings", { stripeSecretKey: "sk_test_BADKEY" + "x".repeat(20), stripePublishableKey: "pk_test_valid" });
    assert.equal(rejected.status, 400); assert.match(rejected.data.error, /recusou/);
    assert.equal((await s.api("/api/settings")).data.stripe.configured, false);
  });
  it("salva chave válida, mascara na resposta e guarda com permissão 600", async () => {
    const key = "sk_test_" + "A1b2C3d4".repeat(4);
    const r = await s.api("/api/settings", { stripeSecretKey: key, stripePublishableKey: "pk_test_" + "P".repeat(30) });
    assert.equal(r.status, 200);
    assert.equal(r.data.stripe.mode, "test"); assert.equal(r.data.stripe.last4, key.slice(-4)); assert.equal(r.data.stripe.account, "Conta de Teste");
    assert.equal(JSON.stringify((await s.api("/api/settings")).data).includes(key), false, "a chave inteira nunca volta para o navegador");
    const file = path.join(s.env.DATA_DIR, "settings.json");
    assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  });
  it("remover a chave", async () => {
    const r = await s.api("/api/settings", { stripeSecretKey: "", stripePublishableKey: "" });
    assert.equal(r.data.stripe.configured, false);
  });
});

describe("páginas: publicar, ler, editar, excluir", () => {
  let jobId;
  before(async () => { jobId = await makeJob(s); });

  it("recusa dados inválidos ao publicar", async () => {
    const cases = [
      [{ slug: "api" }, /Nome inválido/], [{ slug: "admin-assets" }, /Nome inválido/], [{ slug: "bad slug!" }, /Nome inválido/], [{ slug: "a" }, /Nome inválido/],
      [{ title: "" }, /obrigatórios/], [{ description: " " }, /obrigatórios/], [{ jobId: "nao-e-uuid" }, /não encontrada/],
      [{ frame: 9 }, /slide 1/], [{ frame2: 0 }, /slide 2/], [{ donationUrl: "http://inseguro.example" }, /https/],
      [{ jobId: "00000000-0000-0000-0000-000000000000" }, /expirou/],
    ];
    for (const [over, re] of cases) {
      const r = await s.api("/api/publish", publishBody(jobId, over));
      assert.equal(r.status, 400, JSON.stringify(over));
      assert.match(r.data.error, re, JSON.stringify(over));
    }
    assert.deepEqual((await fs.readdir(s.env.SITES_DIR)), [], "nenhuma pasta criada por tentativas inválidas");
  });

  it("publica com 2 fotos, página no ar com utm.js e modelo simples", async () => {
    const r = await s.api("/api/publish", publishBody(jobId));
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual({ slug: r.data.slug, url: r.data.url }, { slug: "cat900", url: "/cat900" });
    const page = await s.request("/cat900/");
    const html = await page.text();
    assert.equal(page.status, 200);
    for (const part of ["Test Cat Needs You", "/assets/page.css", 'href="/cat900/donate"', "cover2.jpg", "/assets/utm.js", "/assets/share.js", "$1K"]) assert.ok(html.includes(part), part);
    assert.equal(/gofundme|raised|donors/i.test(html), false, "sem números inventados");
    assert.equal((await s.request("/cat900/cover.jpg")).headers.get("content-type"), "image/jpeg");
    assert.equal((await s.request("/cat900/cover2.jpg")).status, 200);
    assert.equal((await s.request("/cat900")).status, 301);
    await assert.rejects(fs.access(path.join(s.env.DATA_DIR, "jobs", jobId)), "a análise é apagada depois de publicar");
  });

  it("não deixa publicar o mesmo nome duas vezes", async () => {
    const again = await makeJob(s);
    const r = await s.api("/api/publish", publishBody(again));
    assert.equal(r.status, 400); assert.match(r.data.error, /já existe/);
  });

  it("escapa HTML no título e no texto (sem XSS)", async () => {
    const id = await makeJob(s);
    const evil = `<img src=x onerror=alert(1)> & "aspas"`;
    const r = await s.api("/api/publish", publishBody(id, { slug: "xss1", title: evil, description: `<script>alert(1)</script>\n\n${evil}`, goal: "$5,000" }));
    assert.equal(r.status, 200);
    const html = await (await s.request("/xss1/")).text();
    assert.equal(html.includes("<img src=x"), false);
    assert.equal(html.includes("<script>alert(1)"), false);
    assert.equal(html.includes("<b>1</b>"), false);
    assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
    const donate = await (await s.request("/xss1/donate")).text();
    assert.equal(donate.includes("<img src=x"), false);
  });

  it("lista e abre páginas", async () => {
    const list = await s.api("/api/pages");
    assert.deepEqual(list.data.pages.map((p) => p.slug).sort(), ["cat900", "xss1"]);
    const one = await s.api("/api/pages/cat900");
    assert.equal(one.data.page.title, "Test Cat Needs You");
    assert.equal(one.data.page.template, "simple");
    assert.equal(one.data.page.hasCover2, true);
    assert.equal(one.data.page.description.split("\n\n").length, 4);
    assert.equal((await s.api("/api/pages/nao-existe")).status, 400);
    assert.equal((await s.api("/api/pages/api")).status, 404);
    assert.equal((await s.api("/api/pages/..%2Fx")).status, 404);
  });

  it("edita texto e fotos, regrava a página e guarda backup", async () => {
    const photo = await pngDataUrl(s, "green");
    const r = await s.api("/api/pages/cat900", { title: "Edited & Co", goal: "$9,999", description: "New one.\n\nNew two.", photo1: photo });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.page.title, "Edited & Co");
    const html = await (await s.request("/cat900/")).text();
    assert.ok(html.includes("Edited &amp; Co")); assert.ok(html.includes("$9,999") || html.includes("$10K")); assert.equal(html.includes("Fourth, hidden"), false);
    const cover = await s.request("/cat900/cover.jpg");
    assert.equal(cover.headers.get("content-type"), "image/jpeg");
    assert.deepEqual([...Buffer.from(await cover.arrayBuffer()).subarray(0, 3)], [0xff, 0xd8, 0xff], "o PNG enviado virou JPEG de verdade");
    const files = await fs.readdir(path.join(s.env.SITES_DIR, "cat900"));
    for (const f of ["index.html", "index.backup.html", "index.before-panel.html", "meta.json", "cover.jpg", "cover2.jpg"]) assert.ok(files.includes(f), f);
    assert.equal(files.some((f) => f.endsWith(".upload") || f.endsWith(".new.jpg") || f.endsWith(".swap")), false, "sem arquivos temporários");
    assert.match(await (await s.request("/cat900/donate")).text(), /Edited &amp; Co/, "o checkout usa o título novo");
  });

  it("troca a ordem dos slides e remove o slide 2", async () => {
    const dir = path.join(s.env.SITES_DIR, "cat900");
    const [a, b] = [await fs.readFile(path.join(dir, "cover.jpg")), await fs.readFile(path.join(dir, "cover2.jpg"))];
    assert.equal((await s.api("/api/pages/cat900", { swapPhotos: true })).status, 200);
    assert.ok((await fs.readFile(path.join(dir, "cover.jpg"))).equals(b)); assert.ok((await fs.readFile(path.join(dir, "cover2.jpg"))).equals(a));
    assert.equal((await s.api("/api/pages/cat900", { removePhoto2: true })).data.page.hasCover2, false);
    assert.equal((await s.request("/cat900/cover2.jpg")).status, 404);
    assert.equal((await (await s.request("/cat900/")).text()).includes("hero__dots"), false);
  });

  it("recusa edições inválidas sem mexer na página", async () => {
    const before = await fs.readFile(path.join(s.env.SITES_DIR, "cat900", "index.html"), "utf8");
    const cases = [
      [{ title: "" }, /obrigatórios/], [{ donationUrl: "http://x.example" }, /https/], [{ template: "zzz" }, /Template inválido/],
      [{ videoUrl: "javascript:alert(1)" }, /https/], [{ photo1: "data:image/png;base64,AAAA" }, /ler essa imagem/], [{ photo1: "nao-e-imagem" }, /Foto inválida/],
    ];
    for (const [over, re] of cases) {
      const r = await s.api("/api/pages/cat900", over);
      assert.equal(r.status, 400, JSON.stringify(over)); assert.match(r.data.error, re);
    }
    assert.equal(await fs.readFile(path.join(s.env.SITES_DIR, "cat900", "index.html"), "utf8"), before);
  });

  it("excluir move para a lixeira e tira do ar", async () => {
    assert.equal((await s.api("/api/pages/cat900/delete", {})).status, 200);
    assert.equal((await s.request("/cat900/")).status, 404);
    assert.equal((await fs.readdir(s.env.SITES_DIR)).includes("cat900"), false);
    assert.ok((await fs.readdir(path.join(s.env.DATA_DIR, "trash"))).some((n) => n.startsWith("cat900-")));
    assert.equal((await s.api("/api/pages/cat900/delete", {})).status, 400);
  });
});

describe("checkout com Stripe e parâmetros de anúncio", () => {
  const session = (body, init) => s.api("/checkout/session", body, init);
  before(async () => {
    await s.api("/api/publish", publishBody(await makeJob(s), { slug: "cat901", title: "Checkout Cat" }));
    await s.api("/api/publish", publishBody(await makeJob(s), { slug: "cat902", title: "FAILME please" }));
  });

  it("sem chave: página avisa e a API recusa", async () => {
    assert.match(await (await s.request("/cat901/donate")).text(), /Donations are not open yet/);
    const r = await session({ slug: "cat901", amount: 25 });
    assert.equal(r.status, 400); assert.match(r.data.error, /not available yet/);
  });

  it("com chave: página liberada e sessão criada com valor, título e retorno corretos", async () => {
    await s.api("/api/settings", { stripeSecretKey: "sk_test_" + "G".repeat(30), stripePublishableKey: "pk_test_" + "P".repeat(30) });
    assert.match(await (await s.request("/cat901/donate")).text(), /var ready = true;/, "o botão Donate fica liberado");
    const r = await session({ slug: "cat901", amount: 25 });
    assert.equal(r.status, 200); assert.equal(r.data.url, "https://checkout.stripe.test/session");
    const call = (await s.stripeCalls()).filter((c) => c.url.endsWith("/v1/checkout/sessions")).at(-1);
    assert.equal(call.body["line_items[0][price_data][unit_amount]"], "2500");
    assert.equal(call.body["line_items[0][price_data][product_data][name]"], "online payment 004");
    assert.equal(call.body["line_items[0][price_data][currency]"], "usd");
    assert.equal(call.body.mode, "payment");
    assert.equal(call.body.success_url, `${s.base}/cat901/thanks`);
    assert.equal(call.body.cancel_url, `${s.base}/cat901/donate`);
    assert.equal(call.body["metadata[page]"], "cat901");
  });

  it("leva TODOS os parâmetros (utm_*, ttclid, fbclid, personalizados) para metadados e URLs de retorno", async () => {
    const params = {
      utm_source: "tiktok", utm_medium: "paid", utm_campaign: "__CAMPAIGN_NAME__", utm_content: "{{ad.name}}|123", utm_term: "gatos resgate",
      ttclid: "E.C.P.abc", fbclid: "IwAR0xyz", gclid: "g1", campaign_id: "__CAMPAIGN_ID__", adgroup_id: "9", ad_id: "7", src: "", sck: "abc",
    };
    assert.equal((await session({ slug: "cat901", amount: 10, params })).status, 200);
    const call = (await s.stripeCalls()).filter((c) => c.url.endsWith("/v1/checkout/sessions")).at(-1);
    for (const [k, v] of Object.entries(params)) {
      assert.equal(call.body[`metadata[${k}]`], v, `metadata[${k}]`);
      assert.equal(call.body[`payment_intent_data[metadata][${k}]`], v, `payment_intent[${k}]`);
    }
    const back = new URL(call.body.success_url).searchParams;
    for (const [k, v] of Object.entries(params)) assert.equal(back.get(k), v, `success_url ${k}`);
    assert.equal(new URL(call.body.cancel_url).searchParams.get("ttclid"), "E.C.P.abc");
  });

  it("descarta parâmetros que a Stripe não aceita e limita a quantidade", async () => {
    const params = { "bad key!": "x", "a[b]": "x", nested: { a: 1 }, list: ["a"], num: 5, ok_one: "yes", long: "z".repeat(900) };
    for (let i = 0; i < 60; i++) params[`k${i}`] = String(i);
    assert.equal((await session({ slug: "cat901", amount: 10, params })).status, 200);
    const body = (await s.stripeCalls()).filter((c) => c.url.endsWith("/v1/checkout/sessions")).at(-1).body;
    assert.equal(body["metadata[ok_one]"], "yes");
    assert.equal(body["metadata[long]"].length, 500);
    for (const k of ["bad key!", "a[b]", "nested", "list", "num"]) assert.equal(body[`metadata[${k}]`], undefined, k);
    const metaKeys = Object.keys(body).filter((k) => /^metadata\[/.test(k));
    assert.ok(metaKeys.length <= 41, `${metaKeys.length} chaves (limite da Stripe é 50)`);
  });

  it("valida o valor e a página", async () => {
    for (const amount of [0, -5, 1.5, "abc", 10001, null, undefined]) {
      const r = await session({ slug: "cat901", amount });
      assert.equal(r.status, 400, String(amount)); assert.match(r.data.error, /between \$1 and \$10,000/);
    }
    for (const slug of ["nao-existe", "../etc", "", "API", 5]) {
      const r = await session({ slug, amount: 10 });
      assert.equal(r.status, 400, String(slug)); assert.match(r.data.error, /Page not found/);
    }
  });

  it("o doador nunca vê detalhes internos de erro da Stripe", async () => {
    const r = await session({ slug: "cat902", amount: 10 });
    assert.equal(r.status, 502);
    assert.equal(JSON.stringify(r.data).includes("segredo interno"), false);
    assert.match(r.data.error, /couldn't open the payment/i);
  });

  it("chave própria da página vale só para ela", async () => {
    const own = "sk_test_" + "P".repeat(30);
    const saved = await s.api("/api/pages/cat901", { stripeSecretKey: own });
    assert.equal(saved.status, 200); assert.equal(saved.data.stripe.last4, own.slice(-4));
    await session({ slug: "cat901", amount: 5 }); await session({ slug: "cat902", amount: 5 });
    const calls = (await s.stripeCalls()).filter((c) => c.url.endsWith("/v1/checkout/sessions")).slice(-2);
    assert.equal(calls[0].auth, `Bearer ${own}`, "cat901 usou a chave própria");
    assert.equal(calls[1].auth, `Bearer sk_test_${"G".repeat(30)}`, "cat902 usou a chave geral");
    const cleared = await s.api("/api/pages/cat901", { clearStripeKey: true });
    assert.equal(cleared.data.stripe.configured, false);
    assert.equal(JSON.stringify((await s.api("/api/pages/cat901")).data).includes(own), false, "chave própria nunca volta inteira");
  });

  it("a página de agradecimento e o checkout renderizam", async () => {
    assert.equal((await s.request("/cat901/thanks")).status, 200);
    assert.equal((await s.request("/cat901/donate/")).status, 200);
    assert.equal((await s.request("/nao-existe/donate")).status, 404);
  });

  it("cria PaymentIntent inline com o produto online payment 004", async () => {
    const r = await session({ intent: true, slug: "cat902", amount: 10 });
    assert.equal(r.status, 200);
    assert.equal(r.data.publishableKey.startsWith("pk_test_"), true);
    assert.equal(r.data.clientSecret, "pi_test_secret");
    const call = (await s.stripeCalls()).filter((c) => c.url.endsWith("/v1/payment_intents")).at(-1);
    assert.equal(call.body.amount, "5000");
    assert.equal(call.body.currency, "usd");
    assert.equal(call.body.description, "online payment 004");
    assert.equal(call.body["metadata[product]"], "online payment 004");
  });
});

describe("IP do painel atrás de proxy (TRUST_PROXY)", () => {
  const panel = (srv, xff) => srv.request("/", { headers: xff ? { "x-forwarded-for": xff } : {} }).then((r) => r.status);

  it("1 proxy: IP forjado à esquerda não vale, só o último acrescentado pelo proxy", async () => {
    const srv = await startServer({ TRUST_PROXY: "1" });
    try {
      assert.equal(await panel(srv, "203.0.113.9"), 404, "visitante comum");
      assert.equal(await panel(srv, "127.0.0.1, 203.0.113.9"), 404, "tentou se passar por admin escrevendo o IP antes");
      assert.equal(await panel(srv, "203.0.113.9, 127.0.0.1"), 200, "o proxy anexou o IP admin no fim");
    } finally { await srv.stop(); }
  });
  it("2 proxies: vale a penúltima entrada", async () => {
    const srv = await startServer({ TRUST_PROXY: "2" });
    try {
      assert.equal(await panel(srv, "127.0.0.1, 203.0.113.9, 10.0.0.1"), 404);
      assert.equal(await panel(srv, "203.0.113.9, 127.0.0.1, 10.0.0.1"), 200);
      assert.equal(await panel(srv, "127.0.0.1"), 200, "cadeia curta demais: usa a conexão (que aqui é 127.0.0.1)");
    } finally { await srv.stop(); }
  });
  it("sem TRUST_PROXY o cabeçalho é ignorado por completo", async () => {
    const srv = await startServer({ TRUST_PROXY: "0" });
    try {
      assert.equal(await panel(srv, "203.0.113.9"), 200, "continua sendo a conexão local (admin), o cabeçalho não muda nada");
      const ext = await srv.request("/", { headers: { "x-forwarded-for": "127.0.0.1" } });
      assert.equal(ext.status, 200);
    } finally { await srv.stop(); }
  });
  it("valor inválido vira 0 (nunca confia sem querer)", async () => {
    const srv = await startServer({ TRUST_PROXY: "talvez" });
    try { assert.equal(await panel(srv, "203.0.113.9"), 200, "cabeçalho ignorado"); } finally { await srv.stop(); }
  });
});

describe("verificação de saúde", () => {
  it("/healthz responde 200 para qualquer IP, sem expor nada", async () => {
    for (const as of ["admin", "visitor"]) {
      const r = await s.request("/healthz", { as });
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { ok: true });
    }
    assert.equal((await s.request("/healthz", { method: "POST" })).status, 405);
  });
});

describe("limite de tentativas no checkout", () => {
  it("responde 429 depois de muitas tentativas do mesmo IP", async () => {
    const srv = await startServer();
    try {
      const codes = [];
      for (let i = 0; i < 18; i++) codes.push((await srv.api("/checkout/session", { slug: "nada", amount: 5 })).status);
      assert.equal(codes.slice(0, 15).every((c) => c === 400), true);
      assert.equal(codes.slice(15).every((c) => c === 429), true, codes.join(","));
      assert.equal((await srv.api("/checkout/session", { slug: "nada", amount: 5 }, { as: "visitor" })).status, 400, "outro IP não é afetado");
    } finally { await srv.stop(); }
  });
});

describe("modelo simples não depende da pasta do clone", () => {
  it("o servidor funciona sem a pasta do site antigo", async () => {
    const srv = await startServer({ TEMPLATE_ASSETS_DIR: "/pasta/que/nao/existe" });
    try { assert.equal((await srv.request("/")).status, 200); assert.equal((await srv.request("/template/css/styles.css")).status, 404); } finally { await srv.stop(); }
  });
});

describe("Cloudflare", () => {
  it("reconhece CF-Connecting-IP apenas para o IP administrativo", async () => {
    const allowed = await s.request("/", { headers: { "cf-connecting-ip": "189.46.138.61" } });
    assert.equal(allowed.status, 200);
    const visitor = await s.request("/", { headers: { "cf-connecting-ip": "203.0.113.9" } });
    assert.equal(visitor.status, 404);
  });
});
