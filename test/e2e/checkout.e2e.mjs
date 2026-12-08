// Teste de ponta a ponta do CHECKOUT público num Chrome de verdade: npm run test:e2e
// O servidor é o de verdade (Stripe de mentira por trás). No navegador, só o Stripe.js é trocado por um que registra
// cada chamada (o que é criado, quando é montado, submit, confirmPayment). Cobre cartão, Apple Pay / Google Pay (botão
// de carteira), erros, os 3 modos (formulário na página, página da Stripe, sem chave), agradecimento e celular.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer, makeJob } from "../helpers/server.mjs";
import { launchChrome } from "./cdp.mjs";

const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "cats-e2e");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await fs.mkdir(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? "✔" : "✖"} ${name}${ok ? "" : "  → " + detail}`); };
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name, false, e.message); }
}

const ACCOUNT = "51TESTACCOUNT0";
const SK = `sk_test_${ACCOUNT}${"s".repeat(24)}`;
const PK = `pk_test_${ACCOUNT}${"p".repeat(24)}`;

// Stripe.js de mentira: guarda tudo em sessionStorage (sobrevive às navegações) e imita os eventos da Stripe.
const FAKE_STRIPE_JS = `
(() => {
  const read = (k, d) => { try { return JSON.parse(sessionStorage.getItem(k)) ?? d; } catch { return d; } };
  const log = read("stripeLog", []);
  const push = (entry) => { log.push(entry); sessionStorage.setItem("stripeLog", JSON.stringify(log)); };
  const fake = () => read("fake", {});
  const clone = (v) => JSON.parse(JSON.stringify(v ?? {}));
  window.__els = {};
  window.Stripe = function (pk) {
    push({ call: "Stripe", pk });
    return {
      elements(opts) {
        push({ call: "elements", opts: clone(opts) });
        return {
          create(type, o) {
            push({ call: "create", type, opts: clone(o) });
            const el = { handlers: {}, on(ev, fn) { el.handlers[ev] = fn; return el; },
              mount(sel) {
                push({ call: "mount", type, sel });
                const box = document.querySelector(sel);
                const stub = document.createElement("div");
                stub.className = "fake-stripe"; stub.dataset.type = type;
                stub.style.cssText = "padding:14px;border:1px dashed #999;border-radius:8px;font:13px sans-serif;color:#555";
                stub.textContent = type === "expressCheckout" ? "[ Apple Pay / Google Pay buttons ]" : "[ Stripe card form ]";
                box.appendChild(stub);
                setTimeout(() => {
                  if (type === "expressCheckout") el.handlers.ready?.({ availablePaymentMethods: fake().wallets });
                  else if (fake().loadError) el.handlers.loaderror?.({ error: { message: "load failed" } });
                  else el.handlers.ready?.({});
                }, 30);
              } };
            window.__els[type] = el;
            return el;
          },
          async submit() { push({ call: "submit" }); return fake().submitError ? { error: { message: fake().submitError } } : {}; },
          update(o) { push({ call: "update", o: clone(o) }); },
        };
      },
      async confirmPayment(args) {
        push({ call: "confirmPayment", clientSecret: args.clientSecret, confirmParams: clone(args.confirmParams), hasElements: Boolean(args.elements) });
        if (fake().confirmError) return { error: fake().confirmError };
        const back = args.confirmParams.return_url;
        location.assign(back + (back.includes("?") ? "&" : "?") + "payment_intent=pi_paidcat901&payment_intent_client_secret=pi_paidcat901_secret_x&redirect_status=succeeded");
        return new Promise(() => {}); // a página sai daqui
      },
      async retrievePaymentIntent(secret) {
        push({ call: "retrievePaymentIntent", secret });
        return { paymentIntent: { id: "pi_paidcat901", status: fake().piStatus || "succeeded", amount: 5000 } };
      },
    };
  };
})();`;

const server = await startServer({ CHECKOUT_RATE_MAX: "1000" });
const chrome = await launchChrome();
const { send, on } = chrome;
let exitCode = 0;

try {
  // ---------- ligações com o navegador ----------
  const problems = [];
  const expected = []; // problemas esperados em cenários de erro de propósito
  const requests = []; // chamadas do navegador às rotas de pagamento
  const stripeJsRequests = [];
  on("Runtime.exceptionThrown", (e) => problems.push("exceção: " + (e.exceptionDetails.exception?.description || e.exceptionDetails.text)));
  on("Runtime.consoleAPICalled", (e) => { if (["error", "warning", "assert"].includes(e.type)) problems.push(`console.${e.type}: ` + e.args.map((a) => a.value ?? a.description).join(" ")); });
  on("Log.entryAdded", ({ entry }) => { if (["error", "warning"].includes(entry.level)) problems.push(`log ${entry.level}: ${entry.text} ${entry.url || ""}`); });
  on("Network.requestWillBeSent", ({ request }) => {
    const m = request.url.match(/\/checkout\/(intent|session|confirm)$/);
    if (m) requests.push({ route: m[1], body: request.postData ? JSON.parse(request.postData) : null });
  });
  for (const m of ["Page.enable", "Runtime.enable", "Log.enable", "DOM.enable", "Network.enable"]) await send(m);

  let blockStripe = false;
  await send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
  on("Fetch.requestPaused", async (p) => {
    const url = p.request.url;
    const fulfill = (type, body) => send("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: type }], body: Buffer.from(body).toString("base64") });
    if (url.startsWith("https://js.stripe.com/v3")) {
      stripeJsRequests.push(url);
      return blockStripe ? send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }) : fulfill("text/javascript", FAKE_STRIPE_JS);
    }
    if (/^https:\/\/fonts\.(googleapis|gstatic)\.com/.test(url)) return fulfill("text/css", "");
    if (url.startsWith("https://connect.facebook.net/")) return fulfill("text/javascript", "");
    if (url.startsWith("https://checkout.stripe.com/")) return fulfill("text/html", "<!doctype html><title>Stripe hosted checkout (fake)</title><p>hosted</p>");
    return send("Fetch.continueRequest", { requestId: p.requestId });
  });

  // ---------- utilitários de UI ----------
  const ui = {
    async eval(expression) {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async waitFor(expr, label = expr, ms = 15000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        try { if (await ui.eval(`Boolean(${expr})`)) return; } catch { /* a página está recarregando */ }
        await sleep(50);
      }
      throw new Error(`tempo esgotado esperando: ${label}`);
    },
    q: (sel) => `document.querySelector(${JSON.stringify(sel)})`,
    visible: (sel) => ui.eval(`(() => { const e = ${ui.q(sel)}; return !!e && !e.hidden && e.getClientRects().length > 0; })()`),
    text: (sel) => ui.eval(`${ui.q(sel)}.textContent.trim()`),
    click: (sel) => ui.eval(`${ui.q(sel)}.click()`),
    async type(sel, text) {
      await ui.eval(`(() => { const e = ${ui.q(sel)}; e.focus(); e.select(); })()`);
      if (text === "") { for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 }); }
      else await send("Input.insertText", { text });
    },
    stripeLog: () => ui.eval(`JSON.parse(sessionStorage.getItem("stripeLog") || "[]")`),
    fake: (obj) => ui.eval(`sessionStorage.setItem("fake", ${JSON.stringify(JSON.stringify(obj))})`),
    async shot(name) {
      const { contentSize } = await send("Page.getLayoutMetrics");
      const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: contentSize.width, height: Math.min(contentSize.height, 3000), scale: 1 } });
      await fs.writeFile(path.join(OUT, `${name}.png`), Buffer.from(data, "base64"));
    },
    viewport: (width, height, mobile = false) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile }),
  };
  const BASE = server.base;
  const resetBrowserState = () => ui.eval(`sessionStorage.clear(); localStorage.clear()`);
  const open = async (url, { waitFor = `document.readyState === "complete"` } = {}) => {
    await send("Page.navigate", { url });
    await ui.waitFor(waitFor, `abrir ${url}`);
  };
  const intents = () => requests.filter((r) => r.route === "intent");
  const donateReady = `document.readyState === "complete" && document.getElementById("btn-donate") && JSON.parse(sessionStorage.getItem("stripeLog") || "[]").filter((e) => e.call === "mount").length >= 2`;

  // ---------- preparo: página + chaves ----------
  await server.api("/api/publish", { jobId: await makeJob(server), frame: 1, frame2: 2, title: "Orange Cat Surgery", goal: "$1,000", description: "Hello.\n\nWorld.", slug: "cat901" });
  const saved = await server.api("/api/settings", { stripeSecretKey: SK, stripePublishableKey: PK });
  check("preparo: chaves salvas, formulário na página liberado", saved.data.stripe.checkout === "inline", JSON.stringify(saved.data));
  await open(`${BASE}/cat901/`);
  await resetBrowserState();

  // ================= A · formulário na página (sem carteiras no aparelho) =================
  await step("A. abrir", async () => {
    await ui.viewport(900, 1000);
    await open(`${BASE}/cat901/donate?utm_source=tiktok&ttclid=abc123&fbclid=fb9`, { waitFor: donateReady });
    const log = await ui.stripeLog();
    const by = (call, type) => log.filter((e) => e.call === call && (!type || e.type === type));

    check("Stripe.js foi carregado de js.stripe.com", stripeJsRequests.length >= 1 && stripeJsRequests.every((u) => u.startsWith("https://js.stripe.com/v3")));
    check("Stripe iniciado com a chave publicável (nunca a secreta)", by("Stripe")[0]?.pk === PK && !JSON.stringify(log).includes(SK));
    const opts = by("elements")[0]?.opts;
    check("formulário pede o pagamento ADIADO: modo payment, US$ 10, usd, e SEM paymentMethodTypes (combina com os métodos automáticos do servidor)",
      opts?.mode === "payment" && opts.amount === 1000 && opts.currency === "usd" && !("paymentMethodTypes" in opts), JSON.stringify(opts));
    const express = by("create", "expressCheckout")[0]?.opts;
    check("botões de carteira: só Apple Pay e Google Pay (sem Link/PayPal/Amazon Pay), texto Donate",
      express?.paymentMethods?.applePay === "auto" && express.paymentMethods.googlePay === "auto" && express.paymentMethods.link === "never" && express.paymentMethods.paypal === "never" && express.paymentMethods.amazonPay === "never" && express.buttonType?.applePay === "donate", JSON.stringify(express));
    const card = by("create", "payment")[0]?.opts;
    check("cartão: carteiras ficam só nos botões de cima e o e-mail vem do campo da página",
      card?.wallets?.applePay === "never" && card.wallets.googlePay === "never" && card.fields?.billingDetails?.email === "never", JSON.stringify(card));
    check("os dois são montados AO ABRIR a página, sem clicar em nada", by("mount").length === 2 && by("mount").some((m) => m.sel === "#express-checkout-element") && by("mount").some((m) => m.sel === "#stripe-payment-element"));
    check("o pagamento ainda NÃO foi criado no servidor (só no clique)", intents().length === 0 && (await server.stripeCalls()).filter((c) => c.url.endsWith("/v1/payment_intents")).length === 0);
    check("sem carteira no aparelho: os botões de Apple/Google Pay ficam escondidos", !(await ui.visible("#express-checkout-wrap")));
    check("o aviso 'Loading…' some quando o cartão fica pronto", (await ui.eval(`!document.querySelector("#stripe-payment-element .pay-loading")`)));
    check("a Permissions-Policy da página libera `payment` (Apple Pay / Google Pay)", (await ui.eval(`document.featurePolicy ? document.featurePolicy.allowsFeature("payment") : null`)) === true);
    check("título real da campanha e botão inicial", (await ui.text(".hero__title")) === "Orange Cat Surgery" && (await ui.text("#btn-donate")) === "Donate $10");
    check("nada de GoFundMe, doadores ou valores inventados na tela", !/gofundme|giving guarantee|donors|raised|others donated/i.test(await ui.eval(`document.body.innerText`)));
    await ui.shot("c1-desktop-formulario");
  });

  await step("A. valor", async () => {
    await ui.click('.amount-chip[data-amount="50"]');
    check("botão e resumo acompanham o valor escolhido", (await ui.text("#btn-donate")) === "Donate $50" && (await ui.text("#summary-total")) === "$50.00" && (await ui.eval(`${ui.q('.amount-chip[data-amount="50"]')}.getAttribute("aria-pressed")`)) === "true");
    check("o formulário da Stripe é atualizado com o novo valor", (await ui.stripeLog()).some((e) => e.call === "update" && e.o.amount === 5000));
    await ui.type("#custom-amount", "abc7x2");
    check("campo livre só aceita números", (await ui.eval(`${ui.q("#custom-amount")}.value`)) === "72" && (await ui.text("#btn-donate")) === "Donate $72");
    for (const bad of ["", "0", "10001"]) {
      await ui.type("#custom-amount", bad);
      check(`valor "${bad}" é recusado: aviso na tela e botão desligado`, (await ui.visible("#custom-amount-error")) && (await ui.eval(`${ui.q("#btn-donate")}.disabled`)));
    }
    await ui.click('.amount-chip[data-amount="50"]');
    check("escolher um valor válido limpa o aviso", !(await ui.visible("#custom-amount-error")) && !(await ui.eval(`${ui.q("#btn-donate")}.disabled`)));
  });

  await step("A. validações antes de cobrar", async () => {
    await ui.click("#btn-donate");
    check("sem e-mail: avisa, foca o campo e NÃO chama o servidor", /valid email/i.test(await ui.text("#stripe-status")) && (await ui.eval(`document.activeElement.id`)) === "donor-email" && intents().length === 0);
    await ui.type("#donor-email", "doador@example.com");
    await ui.type("#donor-first-name", "Ana");
    await ui.type("#donor-last-name", "Silva");
    await ui.fake({ submitError: "Your card number is incomplete." });
    await ui.click("#btn-donate");
    await ui.waitFor(`/incomplete/.test(document.getElementById("stripe-status").textContent)`, "erro do formulário da Stripe");
    check("formulário incompleto: mostra o erro da Stripe, NÃO cria pagamento e libera o botão", intents().length === 0 && !(await ui.eval(`${ui.q("#btn-donate")}.disabled`)) && (await ui.text("#btn-donate")) === "Donate $50");
  });

  await step("A. cartão recusado e nova tentativa", async () => {
    await ui.fake({ confirmError: { message: "Your card was declined.", code: "card_declined" } });
    await ui.click("#btn-donate");
    await ui.waitFor(`/declined/.test(document.getElementById("stripe-status").textContent)`, "mensagem de cartão recusado");
    const sent = intents().at(-1)?.body;
    check("o pagamento foi criado com valor, e-mail, tentativa e TODOS os parâmetros de anúncio",
      sent?.slug === "cat901" && sent.amount === 50 && sent.email === "doador@example.com" && /^[A-Za-z0-9-]{8,64}$/.test(sent.attempt)
      && sent.params?.utm_source === "tiktok" && sent.params.ttclid === "abc123" && sent.params.fbclid === "fb9", JSON.stringify(sent));
    const confirm = (await ui.stripeLog()).filter((e) => e.call === "confirmPayment").at(-1);
    check("confirmPayment recebeu o clientSecret do servidor, a volta (com os parâmetros) e os dados do doador",
      confirm?.clientSecret === "pi_test_secret" && confirm.hasElements && /\/cat901\/thanks\?.*utm_source=tiktok/.test(confirm.confirmParams.return_url)
      && confirm.confirmParams.payment_method_data?.billing_details?.email === "doador@example.com" && confirm.confirmParams.payment_method_data.billing_details.name === "Ana Silva", JSON.stringify(confirm));
    check("cartão recusado: mensagem na tela, sem sair da página, botão liberado", (await ui.text("#btn-donate")) === "Donate $50" && !(await ui.eval(`${ui.q("#btn-donate")}.disabled`)) && new URL(await ui.eval(`location.href`)).pathname === "/cat901/donate");
    const firstAttempt = sent.attempt;
    await ui.fake({});
    await ui.click("#btn-donate");
    await ui.waitFor(`location.pathname === "/cat901/thanks"`, "ir para o agradecimento");
    check("repetir mantém o mesmo código de tentativa (a Stripe não cria cobrança duplicada)", intents().at(-1).body.attempt === firstAttempt);
  });

  await step("A. agradecimento", async () => {
    await ui.waitFor(`!document.getElementById("thanks-success").hidden`, "agradecimento aparecer");
    check("a Stripe confirmou: mostra o agradecimento", (await ui.visible("#thanks-success")) && !(await ui.visible("#thanks-failed")) && !(await ui.visible("#thanks-loading")));
    check("o título da campanha aparece no agradecimento", /Orange Cat Surgery/.test(await ui.text("#thanks-success")));
    const confirms = () => requests.filter((r) => r.route === "confirm");
    await sleep(150);
    check("a compra é registrada UMA vez (com o id do pagamento)", confirms().length === 1 && confirms()[0].body.paymentIntentId === "pi_paidcat901" && confirms()[0].body.slug === "cat901", JSON.stringify(confirms()));
    await send("Page.reload");
    await ui.waitFor(`!document.getElementById("thanks-success").hidden`, "recarregar o agradecimento");
    await sleep(150);
    check("recarregar a página NÃO conta a compra de novo", confirms().length === 1);
    await ui.shot("c2-agradecimento");

    for (const [status, shown] of [["requires_payment_method", "thanks-failed"], ["processing", "thanks-processing"]]) {
      await ui.fake({ piStatus: status });
      await send("Page.reload");
      await ui.waitFor(`!document.getElementById("${shown}").hidden`, shown);
      check(`pagamento "${status}": mostra a mensagem certa e não diz que foi recebido`, (await ui.visible(`#${shown}`)) && !(await ui.visible("#thanks-success")));
    }
    const retryHref = await ui.eval(`${ui.q("#thanks-failed a")}.getAttribute("href")`);
    check("pagamento que não deu certo oferece tentar de novo", /^\/cat901\/donate(\?|$)/.test(retryHref) && !/payment_intent|redirect_status|client_secret/.test(retryHref), `href=${retryHref}`);
    await open(`${BASE}/cat901/thanks`, { waitFor: `!document.getElementById("thanks-neutral").hidden` });
    check("abrir o agradecimento direto (sem pagamento) não afirma nada falso", (await ui.visible("#thanks-neutral")) && !(await ui.visible("#thanks-success")) && !/was received/.test(await ui.eval(`document.getElementById("thanks").innerText`)));
  });

  // ================= B · aparelho com Apple Pay / Google Pay =================
  await step("B. carteiras (Apple Pay / Google Pay)", async () => {
    await resetBrowserState();
    await ui.fake({ wallets: { applePay: true, googlePay: true, link: false } });
    await open(`${BASE}/cat901/donate?utm_source=tiktok`, { waitFor: donateReady });
    await ui.waitFor(`!document.getElementById("express-checkout-wrap").hidden`, "botões de carteira aparecerem");
    check("com carteira disponível, os botões Apple Pay / Google Pay aparecem acima do cartão", (await ui.visible("#express-checkout-wrap")) && /Or pay with card/.test(await ui.text("#express-checkout-wrap")));
    await ui.shot("c3-desktop-carteiras");
    const before = intents().length;
    await ui.eval(`(() => { window.__failed = null; window.__els.expressCheckout.handlers.confirm({ billingDetails: { email: "wallet@example.com", name: "Wally" }, paymentFailed: (r) => { window.__failed = r; } }); return 1; })()`);
    await ui.waitFor(`location.pathname === "/cat901/thanks"`, "pagamento por carteira concluir");
    const sent = intents().at(-1).body;
    const confirm = (await ui.stripeLog()).filter((e) => e.call === "confirmPayment").at(-1);
    check("carteira: não exige digitar e-mail — usa o da carteira — e cria o pagamento", intents().length === before + 1 && sent.email === "wallet@example.com" && sent.amount === 10);
    check("carteira: confirmPayment não sobrescreve os dados que a carteira já forneceu", confirm.confirmParams.payment_method_data === undefined && confirm.clientSecret === "pi_test_secret");

    // erro do formulário na hora do toque na carteira: a carteira é avisada
    await resetBrowserState();
    await ui.fake({ wallets: { applePay: true }, submitError: "Wallet sheet failed." });
    await open(`${BASE}/cat901/donate`, { waitFor: donateReady });
    const count = intents().length;
    await ui.eval(`(() => { window.__failed = null; window.__els.expressCheckout.handlers.confirm({ billingDetails: { email: "w@example.com" }, paymentFailed: (r) => { window.__failed = r; } }); return 1; })()`);
    await ui.waitFor(`window.__failed`, "carteira ser avisada da falha");
    check("falha na carteira: a carteira é avisada (paymentFailed), a mensagem aparece e nada é cobrado", intents().length === count && /Wallet sheet failed/.test(await ui.text("#stripe-status")));
  });

  // ================= C · Stripe.js bloqueado (extensão/anúncio): cai na página da Stripe =================
  await step("C. Stripe.js bloqueado", async () => {
    await resetBrowserState();
    blockStripe = true;
    await open(`${BASE}/cat901/donate`, { waitFor: `document.readyState === "complete" && document.getElementById("pay-section").hidden` });
    check("sem conseguir carregar o Stripe.js, o formulário some e o botão segue funcionando", (await ui.text("#btn-donate")) === "Donate $10" && !(await ui.eval(`${ui.q("#btn-donate")}.disabled`)));
    const sessions = requests.filter((r) => r.route === "session").length;
    await ui.click("#btn-donate");
    await ui.waitFor(`location.hostname === "checkout.stripe.com"`, "ir para a página da Stripe");
    check("o botão leva para a página de pagamento da Stripe (domínio stripe.com)", requests.filter((r) => r.route === "session").length === sessions + 1);
    blockStripe = false;
    expected.push(/ERR_BLOCKED_BY_CLIENT|Stripe\.js did not load|\[checkout\]/);
  });

  // ================= D · só chave secreta (modo página da Stripe) / E · sem chave =================
  await step("D. só com a chave secreta", async () => {
    await server.api("/api/settings", { stripePublishableKey: "" });
    await resetBrowserState();
    const stripeBefore = stripeJsRequests.length;
    await open(`${BASE}/cat901/donate`, { waitFor: `document.readyState === "complete" && document.getElementById("pay-section").hidden` });
    check("sem chave publicável: não carrega o Stripe.js e esconde o formulário", stripeJsRequests.length === stripeBefore && !(await ui.visible("#pay-section")));
    await ui.click("#btn-donate");
    await ui.waitFor(`location.hostname === "checkout.stripe.com"`, "ir para a página da Stripe");
    check("o botão abre a página de pagamento da Stripe", true);
  });

  await step("E. sem chave nenhuma", async () => {
    await server.api("/api/settings", { stripeSecretKey: "" });
    await resetBrowserState();
    const stripeBefore = stripeJsRequests.length;
    const sessions = requests.length;
    await open(`${BASE}/cat901/donate`, { waitFor: `document.readyState === "complete" && document.getElementById("btn-donate").textContent.includes("not open")` });
    check("doações fechadas: botão desligado, aviso claro, sem formulário e sem Stripe.js",
      (await ui.eval(`${ui.q("#btn-donate")}.disabled`)) && /not open yet/.test(await ui.text("#btn-donate")) && !(await ui.visible("#pay-section")) && stripeJsRequests.length === stripeBefore);
    check("e a tela explica que ainda não está aberta", /not available yet/.test(await ui.text("#stripe-status")));
    check("nenhuma chamada de pagamento foi feita", requests.length === sessions);
    await ui.shot("c4-desktop-fechado");
  });

  // ================= F · celular, teclado e acessibilidade =================
  await step("F. celular e acessibilidade", async () => {
    await server.api("/api/settings", { stripeSecretKey: SK, stripePublishableKey: PK });
    await resetBrowserState();
    await ui.fake({ wallets: { applePay: true } });
    await ui.viewport(390, 844, true);
    await open(`${BASE}/cat901/donate`, { waitFor: donateReady });
    await ui.waitFor(`!document.getElementById("express-checkout-wrap").hidden`);
    check("celular: sem rolagem horizontal", (await ui.eval(`document.documentElement.scrollWidth <= window.innerWidth + 1`)));
    check("celular: botão de doar ocupa a largura toda e dá para tocar", (await ui.eval(`(() => { const r = ${ui.q("#btn-donate")}.getBoundingClientRect(); return r.width > 300 && r.height >= 44; })()`)));
    check("campos com nome acessível, ids únicos e sem imagens sem alt", await ui.eval(`(() => {
      const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
      const unnamed = [...document.querySelectorAll("input, button")].filter((e) => !(e.getAttribute("aria-label") || e.labels?.[0]?.textContent.trim() || e.textContent.trim()));
      const noAlt = [...document.querySelectorAll("img")].filter((e) => !e.hasAttribute("alt"));
      return ids.length === new Set(ids).size && unnamed.length === 0 && noAlt.length === 0 && document.documentElement.lang === "en" && document.querySelectorAll("h1").length === 1;
    })()`));
    check("erros são anunciados (role=alert / aria-live)", (await ui.eval(`${ui.q("#stripe-status")}.getAttribute("role")`)) === "alert" && (await ui.eval(`${ui.q("#custom-amount-error")}.getAttribute("role")`)) === "alert");
    await ui.shot("c5-celular-formulario");
  });

  // ================= nada de erro escondido =================
  const unexpected = problems.filter((p) => !expected.some((re) => re.test(p)));
  check("nenhum erro de console, exceção ou violação nas páginas de pagamento (fora os de propósito)", unexpected.length === 0, unexpected.slice(0, 5).join(" | "));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} verificações ok · capturas de tela em ${OUT}`);
  if (failed.length) { console.log("FALHARAM:"); for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`); exitCode = 1; }
} catch (e) {
  console.error("erro inesperado no teste:", e);
  exitCode = 1;
} finally {
  await chrome.close();
  await server.stop();
}
process.exit(exitCode);
