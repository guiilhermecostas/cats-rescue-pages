// Teste de ponta a ponta do painel num Chrome de verdade: npm run test:e2e
// Percorre o passo a passo, edita/exclui páginas, configura a Stripe, usa o teclado, confere acessibilidade
// e falha se houver erro de console, exceção ou violação da CSP. Só /api/analyze é simulado (TikTok e IA).
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer, makeJob, pngDataUrl } from "../helpers/server.mjs";
import { launchChrome } from "./cdp.mjs";

const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "cats-e2e");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await fs.mkdir(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? "✔" : "✖"} ${name}${ok ? "" : "  → " + detail}`); };
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name, false, e.message); }
}

const server = await startServer({ CHECKOUT_RATE_MAX: "1000" });
const chrome = await launchChrome();
const { send, on } = chrome;
let exitCode = 0;

try {
  // ---------- ligações com o navegador ----------
  const problems = [];
  const networkErrors = [];
  on("Runtime.exceptionThrown", (e) => problems.push("exceção: " + (e.exceptionDetails.exception?.description || e.exceptionDetails.text)));
  on("Runtime.consoleAPICalled", (e) => { if (["error", "warning", "assert"].includes(e.type)) problems.push(`console.${e.type}: ` + e.args.map((a) => a.value ?? a.description).join(" ")); });
  on("Log.entryAdded", ({ entry }) => {
    if (!["error", "warning"].includes(entry.level)) return;
    // 4xx de testes negativos (chave inválida etc.) são esperados; qualquer outra coisa, inclusive CSP, é problema
    if (/Failed to load resource: the server responded with a status of 4\d\d/.test(entry.text)) networkErrors.push(entry.text);
    else problems.push(`log ${entry.level}: ${entry.text} ${entry.url || ""}`);
  });
  on("Page.javascriptDialogOpening", () => send("Page.handleJavaScriptDialog", { accept: true })); // confirm() = OK

  for (const m of ["Page.enable", "Runtime.enable", "Log.enable", "DOM.enable"]) await send(m);

  // simulação do /api/analyze (a 1ª chamada falha de propósito para testar o aviso de erro)
  const jobId = await makeJob(server, "An orange cat");
  const framesDir = path.join(server.env.DATA_DIR, "jobs", jobId);
  const [frame4, frame5] = [await fs.readFile(path.join(framesDir, "frame4.jpg")), await fs.readFile(path.join(framesDir, "frame5.jpg"))];
  const analyzeBodies = [];
  const result = {
    jobId, caption: "Legenda do vídeo", videoUrl: "https://www.tiktok.com/@cats.rescue68/video/1234567890123",
    frames: [1, 2, 3, 4, 5].map((n) => `/api/jobs/${jobId}/frame${n}.jpg`),
    titles: ["Title option one", "Title option two", "Title option three"],
    descriptions: [
      "Story one first paragraph.\n\nStory one second paragraph.\n\nStory one third paragraph.\n\nStory one fourth.",
      "Letter two first paragraph.\n\nLetter two second.",
      "Direct three first paragraph.",
    ],
    defaultDonationUrl: "",
  };
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/analyze", requestStage: "Request" }] });
  on("Fetch.requestPaused", async (p) => {
    if (!p.request.url.endsWith("/api/analyze")) return send("Fetch.continueRequest", { requestId: p.requestId });
    analyzeBodies.push(p.request.postData || "");
    const lines = analyzeBodies.length === 1
      ? [{ pct: 3, label: "Verificando o link…" }, { error: "Não consegui baixar o vídeo (teste)" }]
      : [{ pct: 8, label: "Lendo a legenda…" }, { pct: 70, label: "A IA está escrevendo…", writing: true }, { done: true, result }];
    await send("Fetch.fulfillRequest", {
      requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/x-ndjson; charset=utf-8" }],
      body: Buffer.from(lines.map((l) => JSON.stringify(l)).join("\n") + "\n").toString("base64"),
    });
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
      while (Date.now() - t0 < ms) { if (await ui.eval(`Boolean(${expr})`)) return; await sleep(50); }
      throw new Error(`tempo esgotado esperando: ${label}`);
    },
    q: (sel) => `document.querySelector(${JSON.stringify(sel)})`,
    visible: (sel) => ui.eval(`(() => { const e = ${ui.q(sel)}; return !!e && !e.hidden && e.getClientRects().length > 0; })()`),
    text: (sel) => ui.eval(`${ui.q(sel)}.textContent.trim()`),
    value: (sel) => ui.eval(`${ui.q(sel)}.value`),
    click: (sel) => ui.eval(`${ui.q(sel)}.click()`),
    async type(sel, text) { // digitação de verdade (gera eventos de input como no teclado)
      await ui.eval(`(() => { const e = ${ui.q(sel)}; e.focus(); e.select(); })()`);
      if (text === "") await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 }), await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
      else await send("Input.insertText", { text });
    },
    async key(key, code, vk) { for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk }); },
    async shot(name) {
      const { contentSize } = await send("Page.getLayoutMetrics");
      const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: contentSize.width, height: Math.min(contentSize.height, 4000), scale: 1 } });
      await fs.writeFile(path.join(OUT, `${name}.png`), Buffer.from(data, "base64"));
    },
    async viewport(width, height, mobile = false) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    },
    async scheme(value) { await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] }); },
    stepVisible: async () => ui.eval(`[...document.querySelectorAll('#panel-new .step')].filter(s => !s.hidden).map(s => s.dataset.step)`),
  };
  const BASE = server.base;
  const goto = async (url) => { await send("Page.navigate", { url }); await ui.waitFor(`document.readyState === "complete" && window.__ready !== false && document.getElementById("stepper") && document.querySelectorAll("#stepper button").length === 4`, "painel carregado"); };

  // página já existente, para testar "nome duplicado" e exclusão
  const dupJob = await makeJob(server);
  await server.api("/api/publish", { jobId: dupJob, frame: 1, frame2: 2, title: "Existing Cat", goal: "$100", description: "Hello.\n\nWorld.", slug: "dup1" });

  await ui.viewport(1000, 900);
  await ui.scheme("light");
  await goto(`${BASE}/`);

  // ---------- 1. estrutura inicial ----------
  await step("estrutura inicial", async () => {
    check("painel abre na aba Novo gato, etapa 1", (await ui.stepVisible()).join() === "1" && await ui.visible("#panel-new") && !(await ui.visible("#panel-pages")) && !(await ui.visible("#panel-pay")));
    check("stepper com 4 etapas, só a 1ª liberada", (await ui.eval(`[...document.querySelectorAll('#stepper button')].map(b => b.disabled).join()`)) === "false,true,true,true");
    check("etapa atual marcada com aria-current", (await ui.eval(`document.querySelector('#stepper [aria-current="step"]').textContent.includes('Vídeo')`)));
    check("tablist com 3 abas e uma selecionada", (await ui.eval(`document.querySelectorAll('[role=tab]').length === 3 && document.querySelectorAll('[role=tab][aria-selected=true]').length === 1`)));
    await ui.shot("01-desktop-claro-etapa1");
  });

  // ---------- 2. etapa 1: validação, erro do servidor e análise ----------
  await step("etapa 1", async () => {
    await ui.click("#wz-analyze");
    check("link vazio mostra aviso e não chama o servidor", (await ui.visible("#wz-error")) && /Cole o link/.test(await ui.text("#wz-error")) && analyzeBodies.length === 0);
    await ui.type("#wz-url", "https://www.tiktok.com/@cats.rescue68/video/1234567890123");
    await ui.eval(`document.querySelector('details.more').open = true`);
    await ui.type("#wz-context", "Foi encontrada debaixo de um carro.");
    await ui.click("#wz-analyze");
    await ui.waitFor(`${ui.q("#wz-error")} && !${ui.q("#wz-error")}.hidden && ${ui.q("#wz-error")}.textContent.includes('Não consegui baixar')`, "erro do servidor aparece");
    check("erro do servidor vira aviso, barra some e botão volta", !(await ui.visible("#wz-progress")) && !(await ui.eval(`${ui.q("#wz-analyze")}.disabled`)) && (await ui.text("#wz-analyze")) === "Analisar vídeo");
    check("o painel enviou link, legenda e contexto", /1234567890123/.test(analyzeBodies[0]) && /debaixo de um carro/.test(analyzeBodies[0]));
    await ui.click("#wz-analyze");
    await ui.waitFor(`${ui.q("#wz-progress")} && !${ui.q("#wz-progress")}.hidden`, "barra de progresso");
    await ui.waitFor(`document.querySelector('#wz-2') && !document.querySelector('#wz-2').hidden`, "chegou na etapa 2");
    check("análise concluída leva à etapa 2", (await ui.stepVisible()).join() === "2");
    check("legenda do vídeo foi preenchida", (await ui.value("#wz-caption")) === "Legenda do vídeo");
    check("erro anterior sumiu", !(await ui.visible("#wz-error")));
  });

  // ---------- 3. etapa 2: fotos ----------
  await step("etapa 2", async () => {
    await ui.waitFor(`document.querySelectorAll('#wz-frames1 img').length === 5 && [...document.querySelectorAll('#wz-frames1 img, #wz-frames2 img')].every(i => i.complete && i.naturalWidth > 0)`, "10 miniaturas carregadas");
    check("2 fileiras com 5 fotos reais cada", true);
    check("padrão: slide 1 = foto 1, slide 2 = foto 3", (await ui.eval(`document.querySelector('input[name=wz-f1]:checked').value + document.querySelector('input[name=wz-f2]:checked').value`)) === "13");
    check("etapa 2 liberada no stepper, etapa 3 ainda não", (await ui.eval(`[...document.querySelectorAll('#stepper button')].map(b => b.disabled).join()`)) === "false,false,true,true");
    await ui.eval(`document.querySelector('input[name=wz-f1][value="4"]').click(); document.querySelector('input[name=wz-f2][value="4"]').click()`);
    check("mesma foto nos dois slides avisa", await ui.visible("#wz-same"));
    await ui.eval(`document.querySelector('input[name=wz-f2][value="5"]').click()`);
    check("fotos diferentes: aviso some", !(await ui.visible("#wz-same")));
    await ui.shot("02-desktop-claro-etapa2");
    await ui.click("#wz-2 [data-wz-next]");
    check("Continuar leva à etapa 3", (await ui.stepVisible()).join() === "3");
  });

  // ---------- 4. etapa 3: texto ----------
  await step("etapa 3", async () => {
    check("título inicia com a 1ª sugestão", (await ui.value("#wz-title")) === "Title option one");
    await ui.eval(`document.querySelectorAll('#wz-titles input')[1].click()`);
    check("escolher outra sugestão troca o título", (await ui.value("#wz-title")) === "Title option two");
    await ui.type("#wz-goal", "$2,500");
    check("3 abas de história", (await ui.eval(`document.querySelectorAll('#wz-desc-tabs button').length`)) === 3);
    check("história 1 carregada e contagem de palavras", (await ui.value("#wz-desc")).startsWith("Story one") && /^\d+ palavras$/.test(await ui.text("#wz-desc-count")));
    await ui.eval(`document.querySelector('#wz-desc').focus()`);
    await ui.eval(`(() => { const t = document.querySelector('#wz-desc'); t.setSelectionRange(t.value.length, t.value.length); })()`);
    await send("Input.insertText", { text: "\n\nEDITADO PELA ANA." });
    await ui.eval(`document.querySelectorAll('#wz-desc-tabs button')[1].click()`);
    check("trocar de aba mostra a outra história", (await ui.value("#wz-desc")).startsWith("Letter two") && (await ui.eval(`document.querySelectorAll('#wz-desc-tabs button')[1].getAttribute('aria-pressed')`)) === "true");
    await ui.eval(`document.querySelectorAll('#wz-desc-tabs button')[0].click()`);
    check("o que você editou numa história não se perde ao trocar de aba", (await ui.value("#wz-desc")).includes("EDITADO PELA ANA."));
    await ui.type("#wz-title", "");
    await ui.click("#wz-3 [data-wz-next]");
    check("título vazio impede continuar", (await ui.visible("#wz-error")) && (await ui.stepVisible()).join() === "3");
    await ui.type("#wz-title", "My Custom Title");
    await ui.shot("03-desktop-claro-etapa3");
    await ui.click("#wz-3 [data-wz-next]");
    check("com título preenchido, vai para a etapa 4", (await ui.stepVisible()).join() === "4");
  });

  // ---------- 5. etapa 4: nome, resumo e publicação ----------
  await step("etapa 4", async () => {
    await ui.waitFor(`document.querySelector('#wz-stripe-pill').textContent.includes('Stripe')`, "status da Stripe");
    await ui.waitFor(`/ainda não configurada/.test(document.getElementById("wz-stripe-pill").textContent)`, "status da Stripe carregado");
    check("sem chave: avisa e oferece configurar", /ainda não configurada/.test(await ui.text("#wz-stripe-pill")) && await ui.visible("#wz-go-pay"));
    check("resumo mostra título, meta e 2 fotos", (await ui.text("#wz-review")).includes("My Custom Title") && (await ui.text("#wz-review")).includes("$2,500") && (await ui.eval(`document.querySelectorAll('#wz-review img').length`)) === 2);
    check("publicar começa desligado (sem nome)", await ui.eval(`${ui.q("#wz-publish")}.disabled`));
    await ui.type("#wz-slug", "Cat 777_Éx!");
    check("o nome é normalizado enquanto você digita", (await ui.value("#wz-slug")) === "cat-777-x");
    check("endereço mostrado", (await ui.text("#wz-slug-hint")).endsWith("/cat-777-x"));
    await ui.type("#wz-slug", "dup1");
    check("nome que já existe é recusado na hora", /já existe/.test(await ui.text("#wz-slug-hint")) && await ui.eval(`${ui.q("#wz-publish")}.disabled`));
    await ui.type("#wz-slug", "x");
    check("nome curto demais é recusado", await ui.eval(`${ui.q("#wz-publish")}.disabled`));
    await ui.type("#wz-slug", "e2e-cat");
    check("nome livre libera o botão", !(await ui.eval(`${ui.q("#wz-publish")}.disabled`)));
    await ui.shot("04-desktop-claro-etapa4");
    await ui.click("#stepper li:nth-child(2) button");
    check("dá para voltar pelo stepper sem perder as escolhas", (await ui.stepVisible()).join() === "2" && (await ui.eval(`document.querySelector('input[name=wz-f1]:checked').value + document.querySelector('input[name=wz-f2]:checked').value`)) === "45");
    await ui.click("#stepper li:nth-child(4) button");
    check("e avançar de novo", (await ui.stepVisible()).join() === "4" && (await ui.value("#wz-slug")) === "e2e-cat");
    await ui.click("#wz-publish");
    await ui.waitFor(`document.querySelector('#wz-5') && !document.querySelector('#wz-5').hidden`, "tela final");
    check("publicou e mostra o endereço", (await ui.text("#wz-done-url")) === `${BASE}/e2e-cat`);
    check("aviso de Stripe sem chave na tela final", await ui.visible("#wz-done-stripe"));
    check("stepper todo concluído e travado", (await ui.eval(`[...document.querySelectorAll('#stepper li')].every(l => l.classList.contains('is-done')) && [...document.querySelectorAll('#stepper button')].every(b => b.disabled)`)));
    await ui.shot("05-desktop-claro-pronto");
  });

  await step("a página publicada confere com o que foi escolhido", async () => {
    const html = await (await fetch(`${BASE}/e2e-cat/`)).text();
    check("título, meta e texto editado estão na página", html.includes("My Custom Title") && html.includes("$2.5K") && html.includes("EDITADO PELA ANA."));
    check("a página usa o título escolhido no checkout", (await (await fetch(`${BASE}/e2e-cat/donate`)).text()).includes("My Custom Title"));
    const c1 = Buffer.from(await (await fetch(`${BASE}/e2e-cat/cover.jpg`)).arrayBuffer());
    const c2 = Buffer.from(await (await fetch(`${BASE}/e2e-cat/cover2.jpg`)).arrayBuffer());
    check("slide 1 = foto 4 e slide 2 = foto 5 (as que você escolheu)", c1.equals(frame4) && c2.equals(frame5));
    check("o link Abrir página aponta para a página", (await ui.eval(`${ui.q("#wz-open")}.getAttribute('href')`)) === "/e2e-cat/");
  });

  // ---------- 6. aba Páginas: lista e editor ----------
  await step("aba Páginas", async () => {
    await ui.click("#tab-pages");
    await ui.waitFor(`document.querySelectorAll('#pg-list .page-card').length === 2`, "2 páginas na lista");
    check("lista mostra as duas páginas com título", (await ui.text("#pg-list")).includes("My Custom Title") && (await ui.text("#pg-list")).includes("Existing Cat"));
    await ui.waitFor(`document.querySelectorAll("#pg-list img").length > 0 && [...document.querySelectorAll("#pg-list img")].every(i => i.complete)`, "miniaturas terminaram de carregar");
    check("miniaturas carregam", await ui.eval(`[...document.querySelectorAll('#pg-list img')].every(i => i.complete && i.naturalWidth > 0)`));
    check("a URL ganhou #pages", (await ui.eval(`location.hash`)) === "#pages");
    await ui.shot("06-desktop-claro-lista");
    await ui.eval(`[...document.querySelectorAll('#pg-list .page-card')].find(c => c.textContent.includes('/e2e-cat')).querySelector('button').click()`);
    await ui.waitFor(`document.querySelector('#pg-edit-view') && !document.querySelector('#pg-edit-view').hidden && document.querySelector('#ed-title').value`, "editor aberto");
    check("editor carrega os dados da página", (await ui.value("#ed-title")) === "My Custom Title" && (await ui.value("#ed-goal")) === "$2.5K" && (await ui.value("#ed-desc")).includes("EDITADO PELA ANA."));
    check("mostra as 2 fotos atuais", (await ui.eval(`document.querySelectorAll('#ed-ph1 img, #ed-ph2 img').length`)) === 2);
    await ui.shot("07-desktop-claro-editor");

    await ui.type("#ed-title", "Edited From Panel");
    await ui.type("#ed-goal", "$7,000");
    await ui.eval(`document.querySelector('#ed-swap').click()`);
    const { root } = await send("DOM.getDocument");
    const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: "#ed-file2" });
    await pngDataUrl(server, "green");
    await send("DOM.setFileInputFiles", { nodeId, files: [path.join(server.dir, "img-green.png")] });
    await ui.waitFor(`document.querySelector('#ed-ph2 img') && document.querySelector('#ed-ph2 img').src.startsWith('data:image')`, "prévia da foto nova");
    check("escolher arquivo mostra a prévia antes de salvar", true);
    await ui.click("#ed-save");
    await ui.waitFor(`document.querySelector('#toasts .toast')`, "aviso de salvo");
    check("salvar mostra aviso de sucesso", /salvas/.test(await ui.text("#toasts .toast")));
    const html = await (await fetch(`${BASE}/e2e-cat/`)).text();
    check("página pública atualizada (título e meta)", html.includes("Edited From Panel") && html.includes("$7K"));
    const n1 = Buffer.from(await (await fetch(`${BASE}/e2e-cat/cover.jpg`)).arrayBuffer());
    check("foto do slide 2 foi trocada pelo arquivo enviado (slide 1 não mudou)", !Buffer.from(await (await fetch(`${BASE}/e2e-cat/cover2.jpg`)).arrayBuffer()).equals(frame5) && (n1.equals(frame4) || n1.equals(frame5)));

    await ui.click("#ed-rm2");
    await ui.click("#ed-save");
    await ui.waitFor(`!document.querySelector('#ed-ph2 img')`, "slide 2 removido na tela");
    await ui.waitFor(`!document.getElementById("ed-save").disabled`, "salvamento terminou");
    check("remover slide 2 apaga o arquivo", (await fetch(`${BASE}/e2e-cat/cover2.jpg`)).status === 404);

    await ui.type("#ed-title", "");
    await ui.click("#ed-save");
    await ui.waitFor(`!document.querySelector('#ed-error').hidden`, "erro de validação");
    check("título vazio no editor mostra erro e não salva", /obrigatórios/.test(await ui.text("#ed-error")) && (await (await fetch(`${BASE}/e2e-cat/`)).text()).includes("Edited From Panel"));
    await ui.type("#ed-title", "Edited From Panel");

    await ui.eval(`document.querySelector('#ed-template').value = 'clone'; document.querySelector('#ed-template').dispatchEvent(new Event('change'))`);
    check("escolher o modelo antigo avisa que tem valores fictícios", await ui.visible("#ed-tpl-warn"));
    await ui.eval(`document.querySelector('#ed-template').value = 'simple'; document.querySelector('#ed-template').dispatchEvent(new Event('change'))`);
    check("voltar ao simples tira o aviso", !(await ui.visible("#ed-tpl-warn")));

    await ui.type("#ed-key", "banana");
    await ui.click("#ed-save");
    await ui.waitFor(`!document.querySelector('#ed-error').hidden`, "erro de chave");
    check("chave Stripe inválida da página mostra erro claro", /Formato inválido/.test(await ui.text("#ed-error")));
    await ui.type("#ed-key", "sk_test_" + "Z".repeat(30));
    await ui.click("#ed-save");
    await ui.waitFor(`document.querySelector('#ed-key-badge').textContent.includes('chave própria')`, "chave própria salva");
    check("chave própria salva e mascarada", (await ui.text("#ed-key-badge")).includes("…ZZZZ") && (await ui.value("#ed-key")) === "");
    await ui.click("#ed-key-clear");
    await ui.waitFor(`document.querySelector('#ed-key-badge').textContent.includes('chave geral')`, "chave própria removida");
    check("remover chave própria volta para a chave geral", true);

    await ui.click("#ed-back");
    await ui.waitFor(`document.querySelector('#pg-list-view') && !document.querySelector('#pg-list-view').hidden && document.querySelectorAll('#pg-list .page-card').length === 2`, "voltou para a lista");
    check("Voltar mostra a lista", true);

    await ui.eval(`[...document.querySelectorAll('#pg-list .page-card')].find(c => c.textContent.includes('/dup1')).querySelector('button').click()`);
    await ui.waitFor(`document.querySelector('#ed-head').textContent === '/dup1'`, "abriu dup1");
    await ui.click("#ed-delete");
    await ui.waitFor(`document.querySelectorAll('#pg-list .page-card').length === 1`, "lista com 1 página");
    check("excluir (com confirmação) remove da lista e tira do ar", (await fetch(`${BASE}/dup1/`)).status === 404);
  });

  // ---------- 7. aba Pagamento ----------
  await step("aba Pagamento", async () => {
    await ui.click("#tab-pay");
    await ui.waitFor(`document.querySelector('#pay-badge').textContent.includes('não configurado')`, "badge");
    check("começa como não configurado", true);
    await ui.shot("08-desktop-claro-pagamento");
    await ui.click("#pay-save");
    check("salvar sem chave avisa", /Cole a chave/.test(await ui.text("#pay-msg")));
    await ui.type("#pay-key", "banana");
    await ui.click("#pay-save");
    await ui.waitFor(`document.querySelector('#pay-msg').textContent.includes('Formato inválido')`, "erro de formato");
    check("chave com formato errado é recusada", true);
    await ui.type("#pay-key", "sk_test_BADKEY" + "x".repeat(20));
    await ui.click("#pay-save");
    await ui.waitFor(`document.querySelector('#pay-msg').textContent.includes('recusou')`, "Stripe recusou");
    check("chave que a Stripe recusa mostra o motivo", true);
    check("o campo da chave é de senha por padrão", (await ui.eval(`${ui.q("#pay-key")}.type`)) === "password");
    await ui.click("#pay-toggle");
    check("Mostrar revela a chave e Ocultar volta", (await ui.eval(`${ui.q("#pay-key")}.type`)) === "text" && (await ui.text("#pay-toggle")) === "Ocultar");
    await ui.click("#pay-toggle");
    await ui.type("#pay-key", "sk_test_" + "K".repeat(30));
    await ui.click("#pay-save");
    await ui.waitFor(`document.querySelector('#pay-badge').textContent.includes('modo teste')`, "chave aceita");
    check("chave válida: aceita, conta exibida, campo limpo", (await ui.text("#pay-msg")).includes("Conta de Teste") && (await ui.value("#pay-key")) === "" && (await ui.text("#pay-badge")).includes("…KKKK"));
    check("botão de remover aparece", await ui.visible("#pay-clear"));
    check("a chave inteira não aparece em nenhum lugar da tela", !(await ui.eval(`document.body.innerText.includes('K'.repeat(30))`)));
    const checkoutMode = async () => JSON.parse((await (await fetch(`${BASE}/e2e-cat/donate`)).text()).match(/id="checkout-config">(.*?)<\/script>/s)[1]).mode;
    check("só com a chave secreta, a doação vai para a página da Stripe (hosted)", (await checkoutMode()) === "hosted" && /página de pagamento da Stripe/.test(await ui.text("#pay-checkout")));
    await ui.type("#pay-publishable-key", "pk_test_" + "P".repeat(30));
    await ui.click("#pay-save");
    await ui.waitFor(`document.querySelector('#pay-pk-status').textContent.includes('…PPPP')`, "publicável salva");
    check("chave publicável salva: aparece só o final e o campo limpa", (await ui.value("#pay-publishable-key")) === "" && !(await ui.eval(`document.body.innerText.includes('P'.repeat(30))`)));
    check("com as duas chaves, o formulário passa a ficar na página (inline)", (await checkoutMode()) === "inline" && /direto na página/.test(await ui.text("#pay-checkout")));
    await ui.click("#pay-clear");
    await ui.waitFor(`document.querySelector('#pay-badge').textContent.includes('não configurado')`, "removida");
    check("remover chave volta ao estado inicial", true);
  });

  // ---------- 8. teclado, atalhos por URL e acessibilidade ----------
  await step("teclado e atalhos", async () => {
    await ui.eval(`document.querySelector('#tab-new').click(); document.querySelector('#tab-new').focus()`);
    await ui.key("ArrowRight", "ArrowRight", 39);
    check("seta → move para a aba seguinte", (await ui.eval(`document.querySelector('#tab-pages').getAttribute('aria-selected')`)) === "true" && (await ui.eval(`document.activeElement.id`)) === "tab-pages");
    await ui.key("End", "End", 35);
    check("End vai para a última aba", (await ui.eval(`document.activeElement.id`)) === "tab-pay");
    await ui.key("ArrowRight", "ArrowRight", 39);
    check("seta → na última volta para a primeira", (await ui.eval(`document.activeElement.id`)) === "tab-new");
    check("só a aba selecionada fica no Tab (roving tabindex)", (await ui.eval(`[...document.querySelectorAll('[role=tab]')].filter(t => t.tabIndex === 0).length`)) === 1);
    await goto(`${BASE}/#pages/e2e-cat`);
    await ui.waitFor(`document.querySelector('#ed-head').textContent === '/e2e-cat' && !document.querySelector('#pg-edit-view').hidden`, "atalho abre o editor");
    check("/#pages/nome abre direto o editor", true);
    await goto(`${BASE}/#pay`);
    check("/#pay abre a aba Pagamento", await ui.visible("#panel-pay"));
    await goto(`${BASE}/#qualquer-coisa`);
    check("atalho desconhecido cai na aba Novo gato", await ui.visible("#panel-new"));
  });

  await step("acessibilidade básica", async () => {
    const issues = await ui.eval(`(() => {
      const bad = [];
      document.querySelectorAll("button, a[href], [role=tab]").forEach((n) => { if (!((n.getAttribute("aria-label") || n.textContent || "").trim())) bad.push("sem nome: " + n.outerHTML.slice(0, 70)); });
      document.querySelectorAll("input:not([type=hidden]), textarea, select").forEach((n) => { if (!(n.labels && n.labels.length) && !n.getAttribute("aria-label")) bad.push("campo sem rótulo: #" + n.id); });
      const ids = [...document.querySelectorAll("[id]")].map((e) => e.id); ids.filter((id, i) => ids.indexOf(id) !== i).forEach((id) => bad.push("id repetido: " + id));
      document.querySelectorAll("img").forEach((i) => { if (!i.hasAttribute("alt")) bad.push("img sem alt: " + i.src.slice(-30)); });
      document.querySelectorAll('a[target=_blank]').forEach((a) => { if (!/noopener/.test(a.rel)) bad.push("target=_blank sem noopener: " + a.textContent); });
      if (document.documentElement.lang !== "pt-BR") bad.push("lang");
      if (!document.querySelector("h1")) bad.push("sem h1");
      return bad;
    })()`);
    check("botões, campos, imagens, ids e links externos corretos", issues.length === 0, issues.join(" | "));
  });

  // ---------- 9. aparência: celular, escuro, movimento reduzido ----------
  await step("aparência", async () => {
    await goto(`${BASE}/#new`);
    await ui.viewport(390, 844, true);
    check("celular: sem rolagem horizontal", await ui.eval(`document.documentElement.scrollWidth <= window.innerWidth + 1`), String(await ui.eval(`document.documentElement.scrollWidth + ' > ' + window.innerWidth`)));
    await ui.shot("09-celular-claro-etapa1");
    await ui.click("#tab-pages");
    await ui.waitFor(`document.querySelectorAll('#pg-list .page-card').length === 1`, "lista no celular");
    check("celular: lista sem rolagem horizontal", await ui.eval(`document.documentElement.scrollWidth <= window.innerWidth + 1`));
    await ui.shot("10-celular-claro-lista");
    await ui.scheme("dark");
    await ui.click("#tab-new");
    await ui.shot("11-celular-escuro-etapa1");
    await ui.viewport(1000, 900);
    await ui.click("#tab-pages");
    await ui.waitFor(`document.querySelectorAll('#pg-list .page-card').length === 1`, "lista escura");
    await ui.shot("12-desktop-escuro-lista");
    check("modo escuro: texto legível sobre o vidro", await ui.eval(`(() => { const c = getComputedStyle(document.querySelector('.page-card__title')).color; const m = c.match(/\\d+/g).map(Number); return (m[0] + m[1] + m[2]) / 3 > 180; })()`));
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
    check("movimento reduzido: animações desligadas", (await ui.eval(`getComputedStyle(document.querySelector('.orb')).animationName`)) === "none");
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
    check("transparência reduzida: vidro opaco e orbes escondidos", (await ui.eval(`getComputedStyle(document.querySelector('.orb')).display`)) === "none");
  });

  // ---------- 10. resumo de problemas do navegador ----------
  check("nenhum erro/aviso de console, exceção ou violação de CSP", problems.length === 0, problems.join(" | "));
  const csp = [...problems, ...networkErrors].filter((t) => /Content Security Policy|CSP/i.test(t));
  check("nenhuma violação da CSP", csp.length === 0, csp.join(" | "));
} catch (e) {
  check("execução do teste", false, e.stack || e.message);
} finally {
  await chrome.close();
  await server.stop();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} verificações ok · capturas de tela em ${OUT}`);
  if (failed.length) { console.log("FALHARAM:\n" + failed.map((f) => `  - ${f.name}: ${f.detail}`).join("\n")); exitCode = 1; }
  process.exit(exitCode);
}
