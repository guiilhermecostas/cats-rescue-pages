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

describe("Stripe: chaves gerais", () => {
  const ACCOUNT = "51TESTACCOUNT0"; // trecho que identifica a conta nas chaves reais
  const SK = `sk_test_${ACCOUNT}${"s".repeat(24)}`;
  const PK = `pk_test_${ACCOUNT}${"p".repeat(24)}`;
  const status = async () => (await s.api("/api/settings")).data.stripe;

  it("começa sem chave", async () => {
    assert.deepEqual((await s.api("/api/settings")).data, { stripe: { configured: false, publishable: { configured: false }, checkout: "off" } });
  });
  it("recusa chave no campo errado, formato inválido e chave que a Stripe rejeita", async () => {
    const swapped = await s.api("/api/settings", { stripeSecretKey: PK });
    assert.equal(swapped.status, 400); assert.match(swapped.data.error, /PUBLICÁVEL/);
    const swapped2 = await s.api("/api/settings", { stripePublishableKey: SK });
    assert.equal(swapped2.status, 400); assert.match(swapped2.data.error, /SECRETA/);
    const bad = await s.api("/api/settings", { stripeSecretKey: "banana" });
    assert.equal(bad.status, 400); assert.match(bad.data.error, /Formato inválido/);
    const badPk = await s.api("/api/settings", { stripePublishableKey: "pk_test_curta" });
    assert.equal(badPk.status, 400); assert.match(badPk.data.error, /Formato inválido/);
    const rejected = await s.api("/api/settings", { stripeSecretKey: "sk_test_BADKEY" + "x".repeat(20) });
    assert.equal(rejected.status, 400); assert.match(rejected.data.error, /recusou/);
    assert.equal((await status()).configured, false, "nada foi gravado");
  });
  it("salva as duas chaves, mascara na resposta e guarda com permissão 600", async () => {
    const r = await s.api("/api/settings", { stripeSecretKey: SK, stripePublishableKey: PK });
    assert.equal(r.status, 200);
    const st = r.data.stripe;
    assert.equal(st.mode, "test"); assert.equal(st.last4, SK.slice(-4)); assert.equal(st.account, "Conta de Teste");
    assert.equal(st.publishable.last4, PK.slice(-4)); assert.equal(st.checkout, "inline"); assert.equal(st.warning, "");
    const shown = JSON.stringify((await s.api("/api/settings")).data);
    assert.equal(shown.includes(SK) || shown.includes(PK), false, "as chaves inteiras nunca voltam para o navegador");
    assert.equal((await fs.stat(path.join(s.env.DATA_DIR, "settings.json"))).mode & 0o777, 0o600);
  });
  it("campo ausente não mexe; \"\" remove só aquele campo", async () => {
    const only = await s.api("/api/settings", { stripePublishableKey: "" });
    assert.equal(only.data.stripe.publishable.configured, false);
    assert.equal(only.data.stripe.last4, SK.slice(-4), "a secreta continua salva");
    assert.equal(only.data.stripe.checkout, "hosted", "sem a publicável: página de pagamento da Stripe");
    assert.equal((await s.api("/api/settings", { stripePublishableKey: PK })).data.stripe.checkout, "inline");
  });
  it("secreta e publicável de modos diferentes (teste x ao vivo) são recusadas e nada é gravado", async () => {
    const r = await s.api("/api/settings", { stripePublishableKey: `pk_live_${ACCOUNT}${"p".repeat(24)}` });
    assert.equal(r.status, 400); assert.match(r.data.error, /não combinam/);
    assert.equal((await status()).publishable.mode, "test");
  });
  it("avisa (sem bloquear) quando as chaves parecem ser de contas diferentes", async () => {
    const r = await s.api("/api/settings", { stripePublishableKey: "pk_test_" + "Z".repeat(30) });
    assert.equal(r.status, 200); assert.match(r.data.stripe.warning, /contas Stripe diferentes/);
    await s.api("/api/settings", { stripePublishableKey: PK });
  });
  it("chave restrita (rk_) sem permissão de ler a conta é aceita, com aviso", async () => {
    const r = await s.api("/api/settings", { stripeSecretKey: "rk_test_LIMITED" + "x".repeat(20) });
    assert.equal(r.status, 200); assert.equal(r.data.stripe.limited, true);
    await s.api("/api/settings", { stripeSecretKey: SK });
  });
  it("Apple Pay: registra o domínio na Stripe (só o administrador)", async () => {
    for (const domain of ["localhost", "https://x", "sem ponto", ""]) {
      assert.equal((await s.api("/api/settings/payment-domain", { domain })).status, 400, domain);
    }
    const r = await s.api("/api/settings/payment-domain", { domain: "Meusite.ORG" });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.domain, { domain: "meusite.org", applePay: "active", googlePay: "active" });
    assert.equal((await s.api("/api/settings/payment-domain", { domain: "meusite.org" }, { as: "visitor" })).status, 404);
  });
  it("remover as chaves", async () => {
    const r = await s.api("/api/settings", { stripeSecretKey: "", stripePublishableKey: "" });
    const { configured, publishable, checkout } = r.data.stripe;
    assert.deepEqual({ configured, publishable, checkout }, { configured: false, publishable: { configured: false }, checkout: "off" });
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

describe("checkout: só Stripe (cartão, Apple Pay, Google Pay)", () => {
  const ACCOUNT = "51TESTACCOUNT0";
  const SK = `sk_test_${ACCOUNT}${"s".repeat(24)}`;
  const PK = `pk_test_${ACCOUNT}${"p".repeat(24)}`;
  const TITLE_WITH_HTML = `Cat "Quote" <b>bold</b> & more`;
  const session = (body, init) => s.api("/checkout/session", body, init);
  const intent = (body, init) => s.api("/checkout/intent", body, init);
  const calls = async (suffix) => (await s.stripeCalls()).filter((c) => c.url.endsWith(suffix));
  const page = async (slug, sub = "donate") => {
    const res = await s.request(`/${slug}/${sub}`);
    const html = await res.text();
    const cfg = JSON.parse(html.match(/<script type="application\/json" id="checkout-config">(.*?)<\/script>/s)[1]);
    return { res, html, cfg };
  };
  const stripeScript = '<script src="https://js.stripe.com/v3/"></script>';

  before(async () => {
    await s.api("/api/publish", publishBody(await makeJob(s), { slug: "cat901", title: "Checkout Cat" }));
    await s.api("/api/publish", publishBody(await makeJob(s), { slug: "cat902", title: "FAILME please" }));
    await s.api("/api/publish", publishBody(await makeJob(s), { slug: "cat903", title: TITLE_WITH_HTML }));
  });

  it("sem chave (modo off): a página avisa e as duas rotas recusam", async () => {
    const { html, cfg } = await page("cat901");
    assert.deepEqual(cfg, { slug: "cat901", mode: "off", publishableKey: "" });
    assert.equal(html.includes(stripeScript), false, "sem formulário, sem Stripe.js");
    for (const call of [session, intent]) {
      const r = await call({ slug: "cat901", amount: 25 });
      assert.equal(r.status, 400); assert.match(r.data.error, /not available yet/);
    }
  });

  it("só com a chave secreta (modo hosted): leva para a página da Stripe, com o título real", async () => {
    await s.api("/api/settings", { stripeSecretKey: SK });
    const { html, cfg } = await page("cat901");
    assert.deepEqual(cfg, { slug: "cat901", mode: "hosted", publishableKey: "" });
    assert.equal(html.includes(stripeScript), false);
    const r = await session({ slug: "cat901", amount: 25 });
    assert.equal(r.status, 200); assert.equal(r.data.url, "https://checkout.stripe.com/c/pay/test_session");
    const call = (await calls("/v1/checkout/sessions")).at(-1);
    assert.equal(call.body["line_items[0][price_data][unit_amount]"], "2500");
    assert.equal(call.body["line_items[0][price_data][product_data][name]"], "Checkout Cat", "o que a pessoa paga aparece com o nome real da campanha");
    assert.equal(call.body["payment_intent_data[description]"], "Donation to Cats Rescue: Checkout Cat");
    assert.equal(call.body["line_items[0][price_data][currency]"], "usd");
    assert.equal(call.body.mode, "payment");
    assert.equal(call.body.success_url, `${s.base}/cat901/thanks`);
    assert.equal(call.body.cancel_url, `${s.base}/cat901/donate`);
    assert.equal(call.body["metadata[page]"], "cat901");
    const noForm = await intent({ slug: "cat901", amount: 25 });
    assert.equal(noForm.status, 400, "sem a publicável não há pagamento na página");
  });

  it("com as duas chaves (modo inline): formulário na página e pagamento criado com os dados reais", async () => {
    await s.api("/api/settings", { stripePublishableKey: PK });
    const { html, cfg } = await page("cat901");
    assert.deepEqual(cfg, { slug: "cat901", mode: "inline", publishableKey: PK });
    assert.ok(html.includes(stripeScript), "Stripe.js vem direto de js.stripe.com");
    const r = await intent({ slug: "cat901", amount: 25, email: "doador@example.com", attempt: "abc12345-xyz", params: { utm_source: "tiktok" } });
    assert.equal(r.status, 200);
    assert.equal(r.data.clientSecret, "pi_test_secret");
    assert.equal(r.data.returnUrl, `${s.base}/cat901/thanks?utm_source=tiktok`);
    const call = (await calls("/v1/payment_intents")).at(-1);
    assert.equal(call.auth, `Bearer ${SK}`);
    assert.equal(call.body.amount, "2500");
    assert.equal(call.body.currency, "usd");
    assert.equal(call.body["automatic_payment_methods[enabled]"], "true");
    assert.equal(call.body["automatic_payment_methods[allow_redirects]"], "never", "só cartão e carteiras, sem redirecionar para outro site");
    assert.equal(Object.keys(call.body).some((k) => k.startsWith("payment_method_types")), false, "a Stripe atual recusa payment_method_types");
    assert.equal(call.body.description, "Donation to Cats Rescue: Checkout Cat");
    assert.equal(call.body["metadata[page]"], "cat901");
    assert.equal(call.body["metadata[campaign]"], "Checkout Cat");
    assert.equal(call.body["metadata[utm_source]"], "tiktok");
    assert.equal(call.body.receipt_email, "doador@example.com");
    assert.match(call.idempotencyKey, /^donate-cat901-abc12345-xyz-2500-[0-9a-f]{10}$/, "repetir o clique não cobra duas vezes");
    assert.equal(JSON.stringify(call.body).includes("online payment 004"), false, "nada de nome genérico no que se cobra");
  });

  it("parâmetros de retorno da Stripe (inclui o client_secret) nunca viram metadado nem voltam na URL", async () => {
    const params = { utm_source: "tiktok", payment_intent: "pi_x", payment_intent_client_secret: "pi_x_secret_y", redirect_status: "failed" };
    const r = await intent({ slug: "cat901", amount: 10, params });
    assert.equal(r.status, 200);
    const call = (await calls("/v1/payment_intents")).at(-1);
    assert.equal(call.body["metadata[utm_source]"], "tiktok");
    assert.equal(JSON.stringify(call.body).includes("pi_x_secret_y"), false);
    assert.equal(r.data.returnUrl, `${s.base}/cat901/thanks?utm_source=tiktok`);
    const utm = await s.request("/assets/utm.js");
    assert.match(await utm.text(), /payment_intent_client_secret/, "o front também descarta esses parâmetros");
  });

  it("leva TODOS os parâmetros (utm_*, ttclid, fbclid, personalizados) para os metadados e a volta, nos dois modos", async () => {
    const params = {
      utm_source: "tiktok", utm_medium: "paid", utm_campaign: "__CAMPAIGN_NAME__", utm_content: "{{ad.name}}|123", utm_term: "gatos resgate",
      ttclid: "E.C.P.abc", fbclid: "IwAR0xyz", gclid: "g1", campaign_id: "__CAMPAIGN_ID__", adgroup_id: "9", ad_id: "7", src: "", sck: "abc",
    };
    const viaIntent = await intent({ slug: "cat901", amount: 10, params });
    assert.equal(viaIntent.status, 200);
    const pi = (await calls("/v1/payment_intents")).at(-1);
    const back = new URL(viaIntent.data.returnUrl).searchParams;
    for (const [k, v] of Object.entries(params)) {
      assert.equal(pi.body[`metadata[${k}]`], v, `intent metadata[${k}]`);
      assert.equal(back.get(k), v, `returnUrl ${k}`);
    }
    assert.equal((await session({ slug: "cat901", amount: 10, params })).status, 200);
    const cs = (await calls("/v1/checkout/sessions")).at(-1);
    for (const [k, v] of Object.entries(params)) {
      assert.equal(cs.body[`metadata[${k}]`], v, `session metadata[${k}]`);
      assert.equal(cs.body[`payment_intent_data[metadata][${k}]`], v, `session payment_intent[${k}]`);
      assert.equal(new URL(cs.body.success_url).searchParams.get(k), v, `success_url ${k}`);
    }
  });

  it("parâmetros que a Stripe não aceita são descartados e a quantidade é limitada", async () => {
    const params = { "bad key!": "x", "a[b]": "x", nested: { a: 1 }, list: ["a"], num: 5, ok_one: "yes", long: "z".repeat(900), page: "forjado", campaign: "forjado" };
    for (let i = 0; i < 60; i++) params[`k${i}`] = String(i);
    assert.equal((await intent({ slug: "cat901", amount: 10, params })).status, 200);
    const { body } = (await calls("/v1/payment_intents")).at(-1);
    assert.equal(body["metadata[ok_one]"], "yes");
    assert.equal(body["metadata[long]"].length, 500);
    for (const k of ["bad key!", "a[b]", "nested", "list", "num"]) assert.equal(body[`metadata[${k}]`], undefined, k);
    assert.equal(body["metadata[page]"], "cat901", "o visitante não consegue trocar a página registrada");
    assert.equal(body["metadata[campaign]"], "Checkout Cat");
    const metaKeys = Object.keys(body).filter((k) => /^metadata\[/.test(k));
    assert.ok(metaKeys.length <= 42, `${metaKeys.length} chaves (limite da Stripe é 50)`);
  });

  it("valida valor, página, e-mail e código da tentativa", async () => {
    for (const amount of [0, -5, 1.5, "abc", 10001, null, undefined]) {
      const r = await intent({ slug: "cat901", amount });
      assert.equal(r.status, 400, String(amount)); assert.match(r.data.error, /between \$1 and \$10,000/);
    }
    for (const slug of ["nao-existe", "../etc", "", "API", 5]) {
      const r = await intent({ slug, amount: 10 });
      assert.equal(r.status, 400, String(slug)); assert.match(r.data.error, /Page not found/);
    }
    for (const email of ["sem-arroba", "a@b", "x".repeat(260) + "@example.com", "a b@example.com"]) {
      const r = await intent({ slug: "cat901", amount: 10, email });
      assert.equal(r.status, 400, email.slice(0, 20)); assert.match(r.data.error, /valid email/);
    }
    assert.equal((await intent({ slug: "cat901", amount: 10, attempt: "x" })).status, 200);
    assert.equal((await calls("/v1/payment_intents")).at(-1).idempotencyKey, "", "código de tentativa malformado é ignorado");
  });

  it("as rotas públicas exigem JSON da mesma origem e só aceitam POST", async () => {
    for (const route of ["/checkout/intent", "/checkout/session", "/checkout/confirm"]) {
      assert.equal((await s.request(route)).status, 405, `${route} GET`);
      assert.equal((await s.request(route, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" })).status, 415, `${route} texto`);
      const cross = await s.request(route, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" });
      assert.equal(cross.status, 403, `${route} outra origem`);
    }
  });

  it("o doador nunca vê detalhes internos de erro da Stripe", async () => {
    for (const call of [session, intent]) {
      const r = await call({ slug: "cat902", amount: 10 });
      assert.equal(r.status, 502);
      assert.equal(JSON.stringify(r.data).includes("segredo interno"), false);
      assert.match(r.data.error, /couldn't open the payment/i);
    }
  });

  it("chave própria da página vale só para ela (e a publicável própria acompanha a secreta própria)", async () => {
    const own = `sk_test_${ACCOUNT}${"o".repeat(24)}`;
    const ownPk = `pk_test_${ACCOUNT}${"q".repeat(24)}`;
    const noSecret = await s.api("/api/pages/cat902", { stripePublishableKey: ownPk });
    assert.equal(noSecret.status, 400); assert.match(noSecret.data.error, /junto com a chave secreta/);

    const onlySecret = await s.api("/api/pages/cat901", { stripeSecretKey: own });
    assert.equal(onlySecret.status, 200); assert.equal(onlySecret.data.stripe.last4, own.slice(-4)); assert.equal(onlySecret.data.stripe.checkout, "hosted");
    assert.equal((await page("cat901")).cfg.mode, "hosted", "a publicável geral não serve para a chave secreta própria");
    assert.equal((await page("cat902")).cfg.mode, "inline", "as outras páginas seguem com as chaves gerais");

    const both = await s.api("/api/pages/cat901", { stripePublishableKey: ownPk });
    assert.equal(both.data.stripe.checkout, "inline");
    assert.equal((await page("cat901")).cfg.publishableKey, ownPk);
    await intent({ slug: "cat901", amount: 5 }); await intent({ slug: "cat903", amount: 5 });
    const [first, second] = (await calls("/v1/payment_intents")).slice(-2);
    assert.equal(first.auth, `Bearer ${own}`, "cat901 usou a chave própria");
    assert.equal(second.auth, `Bearer ${SK}`, "cat903 usou a chave geral");

    const cleared = await s.api("/api/pages/cat901", { clearStripeKey: true });
    assert.equal(cleared.data.stripe.configured, false);
    const shown = JSON.stringify((await s.api("/api/pages/cat901")).data);
    assert.equal(shown.includes(own), false, "a chave própria nunca volta inteira");
    assert.equal((await page("cat901")).cfg.publishableKey, PK, "voltou às chaves gerais");
  });

  it("a página não mostra marca de terceiros, valores inventados nem rastreadores herdados do modelo", async () => {
    for (const sub of ["donate", "thanks"]) {
      const { html } = await page("cat901", sub);
      for (const [name, re] of Object.entries({
        gofundme: /gofundme/i, garantia: /giving guarantee|donation guarantee|full refund/i, "arrecadado/doadores": /\braised\b|\bdonors\b|others donated|still \$[\d,]+ to go/i,
        "nome genérico": /online payment 004/i, "restos do modelo": /\bgfm\b/i,
        "pixel do Google Ads": /AW-18194102947/, "pixel do Meta de terceiros": /2908082959564831/, "pixel do TikTok": /D98NNE3C77U5KEVKLE1G/, utmify: /utmify/i,
      })) assert.doesNotMatch(html, re, `${sub}: ${name}`);
      const hosts = new Set([...html.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]));
      for (const host of hosts) assert.ok(["js.stripe.com", "fonts.googleapis.com", "fonts.gstatic.com", "www.w3.org"].includes(host), `${sub}: fala com ${host}`);
    }
    const { html } = await page("cat901");
    assert.equal(html.includes("favicon.ico"), false, "o ícone do modelo original (de outra marca) não é usado");
    assert.match(html, /<title>Donate — Checkout Cat \| Cats Rescue<\/title>/);
    assert.match(html, /<h1 class="hero__title">Checkout Cat<\/h1>/);
    assert.match(html, /Secure payment/);
  });

  it("título com aspas e HTML é escapado nas duas páginas e não quebra a configuração", async () => {
    for (const sub of ["donate", "thanks"]) {
      const { html, cfg } = await page("cat903", sub);
      assert.equal(html.includes("<b>bold</b>"), false, sub);
      assert.ok(html.includes("Cat &quot;Quote&quot; &lt;b&gt;bold&lt;/b&gt; &amp; more"), sub);
      assert.equal(cfg.slug, "cat903");
    }
  });

  it("páginas de pagamento liberam o Apple Pay/Google Pay (payment) e não podem ser embutidas em outro site", async () => {
    for (const sub of ["donate", "thanks"]) {
      const { res } = await page("cat901", sub);
      assert.match(res.headers.get("permissions-policy"), /payment=\*/, sub);
      assert.equal(res.headers.get("x-frame-options"), "DENY");
      assert.match(res.headers.get("content-security-policy"), /frame-ancestors 'none'/);
      assert.equal(res.headers.get("cache-control"), "no-store");
    }
    for (const other of ["/cat901/", "/"]) {
      assert.match((await s.request(other)).headers.get("permissions-policy"), /payment=\(\)/, `${other} continua sem payment`);
    }
  });

  it("o checkout carrega seus arquivos (e só os permitidos)", async () => {
    const ok = {
      "/assets/checkout.js": "text/javascript", "/assets/thanks.js": "text/javascript", "/assets/checkout.css": "text/css",
      "/checkout-template/css/styles.css": "text/css", "/checkout-template/images/security.png": "image/png",
    };
    for (const [url, type] of Object.entries(ok)) {
      const r = await s.request(url);
      assert.equal(r.status, 200, url); assert.match(r.headers.get("content-type"), new RegExp(type), url);
    }
    for (const url of ["/checkout-template/index.html", "/checkout-template/../index.html", "/checkout-template/js/app.js", "/views/checkout.html", "/assets/../server.mjs"]) {
      assert.equal((await s.request(url)).status, 404, url);
    }
  });

  it("agradecimento: não afirma que a doação foi recebida antes de a Stripe confirmar", async () => {
    const { html } = await page("cat901", "thanks");
    assert.match(html, /id="thanks-loading"/);
    assert.match(html, /id="thanks-success" hidden/);
    assert.match(html, /id="thanks-failed" hidden/);
    assert.match(html, /src="\/assets\/thanks\.js"/);
  });

  it("o script do checkout monta o formulário ao abrir a página e valida antes de cobrar", async () => {
    const code = await (await s.request("/assets/checkout.js")).text();
    assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(code), false);
    for (const needle of ['mode: "payment"', "expressCheckout", 'create("payment"', "elements.submit()", "confirmPayment", "/checkout/intent", "/checkout/session", "elements.update"]) {
      assert.ok(code.includes(needle), `falta ${needle}`);
    }
    assert.ok(code.indexOf("initStripe()") < code.indexOf("elements.submit()") || code.includes("try { initStripe(); }"), "o formulário nasce ao abrir a página");
  });

  after(async () => { await s.api("/api/settings", { stripeSecretKey: "", stripePublishableKey: "" }); });
});

describe("compra contada no Meta só depois de paga (/checkout/confirm)", () => {
  const ACCOUNT = "51TESTACCOUNT0";
  let srv;
  const metaCalls = async () => (await srv.stripeCalls()).filter((c) => c.meta);
  const confirm = (body, init) => srv.api("/checkout/confirm", body, init);

  before(async () => {
    srv = await startServer({
      CHECKOUT_RATE_MAX: "1000", META_ACCESS_TOKEN: "token-de-teste",
      STRIPE_SECRET_KEY: `sk_test_${ACCOUNT}${"e".repeat(24)}`, STRIPE_PUBLISHABLE_KEY: `pk_test_${ACCOUNT}${"e".repeat(24)}`,
    });
    await srv.api("/api/publish", publishBody(await makeJob(srv), { slug: "cat901", title: "Checkout Cat" }));
  });
  after(async () => { await srv.stop(); });

  it("pagamento confirmado pela Stripe vira UMA compra no Meta, com os valores reais", async () => {
    const r = await confirm({ slug: "cat901", paymentIntentId: "pi_paidcat901", params: { utm_source: "tiktok", value: "999", currency: "BRL", content_name: "forjado" } });
    assert.equal(r.status, 200); assert.equal(r.data.ok, true); assert.equal(r.data.deduplicated, false);
    const [call] = await metaCalls();
    const event = call.meta.data[0];
    assert.equal(event.event_name, "Purchase");
    assert.equal(event.event_id, "purchase_pipaidcat901");
    assert.equal(event.custom_data.value, 25, "o valor vem da Stripe, não da URL");
    assert.equal(event.custom_data.currency, "USD");
    assert.equal(event.custom_data.content_name, "Checkout Cat", "nome real da campanha");
    assert.equal(event.custom_data.utm_source, "tiktok");
    assert.equal(event.user_data.client_ip_address, "127.0.0.1");
    assert.equal(call.url.includes("token-de-teste"), false, "o log de teste não guarda o token");
  });

  it("repetir a confirmação não conta a compra duas vezes", async () => {
    const again = await confirm({ slug: "cat901", paymentIntentId: "pi_paidcat901" });
    assert.equal(again.data.deduplicated, true);
    assert.equal((await metaCalls()).length, 1);
  });

  it("pagamento não pago, de outra página, id inválido ou página inexistente: nada é enviado", async () => {
    assert.equal((await confirm({ slug: "cat901", paymentIntentId: "pi_unpaid" })).status, 409);
    assert.equal((await confirm({ slug: "cat901", paymentIntentId: "pi_otherpage" })).status, 409);
    assert.equal((await confirm({ slug: "cat901", paymentIntentId: "../x" })).status, 400);
    assert.equal((await confirm({ slug: "nao-existe", paymentIntentId: "pi_paidcat901" })).status, 400);
    assert.equal((await metaCalls()).length, 1);
  });

  it("sem token do Meta configurado: não envia nada e não dá erro", async () => {
    const r = await s.api("/checkout/confirm", { slug: "cat901", paymentIntentId: "pi_paidcat901" });
    assert.equal(r.status, 200); assert.equal(r.data.skipped, true);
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
