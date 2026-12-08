// Aba "Novo gato": passo a passo (vídeo → fotos → história → publicar → pronto).
import { $, el, replace, setBusy, showBanner, hideBanner, toast, words, navigate } from "./dom.js";
import { get, post, streamAnalyze } from "./api.js";

const STEPS = [[1, "Vídeo"], [2, "Fotos"], [3, "História"], [4, "Publicar"]];
const DESC_LABELS = ["História", "Carta", "Direta"]; // ordem em que a IA devolve as 3 descrições
const SLUG_OK = /^[a-z0-9][a-z0-9-]{1,39}$/;

const state = {
  step: 1, reached: 1, busy: false, job: null, f1: 1, f2: 3,
  descDrafts: [], descIdx: 0, existing: new Set(), published: null,
};
let crawl = null;
let pct = 0;

const fail = (message) => {
  const box = $("wz-error");
  showBanner(box, message);
  box.scrollIntoView({ block: "nearest", behavior: "smooth" });
};

/* ---------- navegação ---------- */
function renderStepper() {
  const box = $("stepper");
  if (!box.children.length) { // cria uma vez; depois só atualiza (assim as transições de CSS animam o avanço)
    for (const [n, label] of STEPS) {
      box.append(el("li", {}, el("button", { type: "button", class: "step-btn", onclick: () => go(n) },
        el("span", { class: "step-btn__dot", "aria-hidden": "true" }, el("span", { class: "step-btn__num" }, String(n)), el("span", { class: "step-btn__check" }, "✓")),
        el("span", { class: "step-btn__label" }, label))));
    }
  }
  box.dataset.step = String(state.step);
  STEPS.forEach(([n, label], i) => {
    const li = box.children[i];
    const btn = li.firstElementChild;
    const done = state.step === 5 || n < state.step;
    li.className = done ? "is-done" : n === state.step ? "is-current" : "is-pending";
    btn.disabled = state.busy || state.step === 5 || n > state.reached;
    btn.setAttribute("aria-label", done ? `${label}, concluída` : label);
    if (n === state.step) btn.setAttribute("aria-current", "step"); else btn.removeAttribute("aria-current");
  });
}

function go(n) {
  state.step = n;
  document.querySelectorAll("#panel-new .step").forEach((s) => { s.hidden = Number(s.dataset.step) !== n; });
  hideBanner($("wz-error"));
  renderStepper();
  if (n === 4) enterPublish();
  $(`wz-${n}-title`).focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function next() {
  if (state.step === 3) {
    if (!$("wz-title").value.trim()) return fail("Escreva um título para a página.");
    if (!$("wz-desc").value.trim()) return fail("A história não pode ficar vazia.");
  }
  state.reached = Math.max(state.reached, state.step + 1);
  go(state.step + 1);
}

/* ---------- etapa 1: análise ---------- */
function setProgress(value, label) {
  pct = Math.max(pct, value);
  $("wz-fill").style.width = `${pct}%`;
  $("wz-ppct").textContent = `${Math.round(pct)}%`;
  $("wz-progress").setAttribute("aria-valuenow", String(Math.round(pct)));
  if (label) $("wz-plabel").textContent = label;
}

function onProgress(event) {
  setProgress(event.pct, event.label);
  clearInterval(crawl);
  // a etapa da IA não tem progresso real: avança devagar até 95% enquanto espera
  if (event.writing) crawl = setInterval(() => { if (pct < 95) setProgress(pct + (95 - pct) * 0.04); }, 600);
}

async function analyze() {
  const url = $("wz-url").value.trim();
  if (!url) return fail("Cole o link do vídeo do TikTok.");
  hideBanner($("wz-error"));
  state.busy = true;
  setBusy($("wz-analyze"), true, "Analisando…");
  renderStepper();
  pct = 0;
  $("wz-progress").hidden = false;
  setProgress(0, "Iniciando…");
  try {
    const job = await streamAnalyze({ url, caption: $("wz-caption").value, context: $("wz-context").value }, onProgress);
    clearInterval(crawl);
    setProgress(100, "Pronto!");
    loadJob(job);
    await new Promise((resolve) => setTimeout(resolve, 450)); // deixa ver o 100%
    state.reached = 2;
    state.busy = false;
    go(2);
  } catch (e) {
    clearInterval(crawl);
    $("wz-progress").hidden = true;
    fail(e.message);
  } finally {
    state.busy = false;
    setBusy($("wz-analyze"), false);
    renderStepper();
  }
}

/* ---------- etapas 2 e 3: preencher com o resultado da análise ---------- */
function loadJob(job) {
  state.job = job;
  state.f1 = 1;
  state.f2 = Math.min(3, job.frames.length);
  state.descDrafts = [...job.descriptions];
  state.descIdx = 0;
  state.published = null;
  renderFrames();
  renderTitles(job.titles);
  renderDescTabs();
  $("wz-desc").value = state.descDrafts[0] || "";
  updateCount();
  $("wz-donation").value = job.defaultDonationUrl || "";
  $("wz-goal").value = "$50,000";
  if (job.caption && !$("wz-caption").value) $("wz-caption").value = job.caption;
}

function frameRow(container, name, selected, onPick) {
  replace(container, state.job.frames.map((src, i) => el("label", { class: "thumb" },
    el("input", { type: "radio", name, value: String(i + 1), checked: i + 1 === selected, "aria-label": `Foto ${i + 1}`, onchange: () => { onPick(i + 1); updateSame(); } }),
    el("img", { src, alt: `Momento ${i + 1} do vídeo`, loading: "lazy" }),
    el("span", { class: "thumb__n" }, String(i + 1)))));
}
function renderFrames() {
  frameRow($("wz-frames1"), "wz-f1", state.f1, (n) => { state.f1 = n; });
  frameRow($("wz-frames2"), "wz-f2", state.f2, (n) => { state.f2 = n; });
  updateSame();
}
const updateSame = () => { $("wz-same").hidden = state.f1 !== state.f2; };

function renderTitles(titles) {
  replace($("wz-titles"), titles.map((t, i) => el("label", { class: "choice" },
    el("input", { type: "radio", name: "wz-title-opt", checked: i === 0, onchange: () => { $("wz-title").value = t; } }),
    el("span", {}, t))));
  $("wz-title").value = titles[0] || "";
}

function renderDescTabs() {
  replace($("wz-desc-tabs"), state.descDrafts.map((_, i) => el("button", {
    type: "button", "aria-pressed": String(i === state.descIdx), onclick: () => pickDesc(i),
  }, `${DESC_LABELS[i] || "Opção " + (i + 1)}`)));
}
function pickDesc(i) {
  state.descDrafts[state.descIdx] = $("wz-desc").value; // guarda o que você editou antes de trocar
  state.descIdx = i;
  $("wz-desc").value = state.descDrafts[i];
  renderDescTabs();
  updateCount();
}
const updateCount = () => { $("wz-desc-count").textContent = `${words($("wz-desc").value)} palavras`; };

/* ---------- etapa 4: publicar ---------- */
function slugStatus() {
  const slug = $("wz-slug").value;
  if (!slug) return { ok: false, msg: "Use letras minúsculas, números e hífen." };
  if (!SLUG_OK.test(slug)) return { ok: false, msg: "Use pelo menos 2 caracteres." };
  if (state.existing.has(slug)) return { ok: false, msg: `"${slug}" já existe. Escolha outro nome.` };
  return { ok: true, msg: `Endereço: ${location.origin}/${slug}` };
}
function checkSlug() {
  const s = slugStatus();
  $("wz-slug-hint").textContent = s.msg;
  $("wz-slug-hint").classList.toggle("is-bad", !s.ok && $("wz-slug").value !== "");
  $("wz-publish").disabled = !s.ok;
}

function renderReview() {
  const imgs = [state.f1, ...(state.f2 !== state.f1 ? [state.f2] : [])];
  const goal = $("wz-goal").value.trim();
  replace($("wz-review"),
    el("div", { class: "review__imgs" }, imgs.map((n) => el("img", { src: state.job.frames[n - 1], alt: `Foto ${n}` }))),
    el("div", {},
      el("div", { class: "review__title" }, $("wz-title").value.trim()),
      el("div", { class: "review__meta" }, `${goal ? "Meta " + goal + " · " : "Sem meta · "}${words($("wz-desc").value)} palavras · ${imgs.length === 2 ? "2 fotos" : "1 foto"}`)));
}

async function enterPublish() {
  renderReview();
  checkSlug();
  const [pages, settings] = await Promise.allSettled([get("/api/pages"), get("/api/settings")]);
  if (state.step !== 4) return;
  if (pages.status === "fulfilled") state.existing = new Set(pages.value.pages.map((p) => p.slug));
  const pill = $("wz-stripe-pill");
  const stripe = settings.status === "fulfilled" ? settings.value.stripe : null;
  if (stripe?.configured) {
    pill.className = "pill pill--ok";
    const where = stripe.checkout === "inline" ? "formulário na página" : "página da Stripe";
    pill.textContent = `Stripe ativa (${stripe.mode === "live" ? "ao vivo" : "modo teste"}) · ${where}`;
    $("wz-go-pay").hidden = stripe.checkout === "inline";
    if (stripe.checkout !== "inline") $("wz-go-pay").textContent = "Adicionar chave publicável";
  } else {
    pill.className = "pill pill--warn";
    pill.textContent = "Stripe ainda não configurada";
    $("wz-go-pay").hidden = false;
  }
  checkSlug();
}

async function publish() {
  const s = slugStatus();
  if (!s.ok) return fail(s.msg);
  hideBanner($("wz-error"));
  state.busy = true;
  setBusy($("wz-publish"), true, "Publicando…");
  renderStepper();
  try {
    const result = await post("/api/publish", {
      jobId: state.job.jobId, frame: state.f1, frame2: state.f2, title: $("wz-title").value, goal: $("wz-goal").value,
      description: $("wz-desc").value, donationUrl: $("wz-donation").value, slug: $("wz-slug").value,
    });
    state.published = result;
    state.existing.add(result.slug);
    $("wz-done-url").textContent = `${location.origin}${result.url}`;
    $("wz-open").setAttribute("href", `${result.url}/`);
    $("wz-done-stripe").hidden = Boolean(result.stripeReady);
    state.busy = false;
    go(5);
  } catch (e) {
    fail(e.message);
  } finally {
    state.busy = false;
    setBusy($("wz-publish"), false);
    checkSlug();
    renderStepper();
  }
}

async function copyLink() {
  const text = $("wz-done-url").textContent;
  try {
    await navigator.clipboard.writeText(text);
    toast("Link copiado!");
  } catch {
    window.getSelection().selectAllChildren($("wz-done-url"));
    toast("Selecione o link e copie (Cmd/Ctrl + C).", "error");
  }
}

function reset() {
  for (const id of ["wz-url", "wz-caption", "wz-context", "wz-slug", "wz-goal", "wz-title", "wz-desc", "wz-donation"]) $(id).value = "";
  Object.assign(state, { step: 1, reached: 1, busy: false, job: null, f1: 1, f2: 3, descDrafts: [], descIdx: 0, published: null });
  $("wz-progress").hidden = true;
  go(1);
}

/* ---------- inicialização ---------- */
export function initWizard() {
  $("wz-analyze").addEventListener("click", analyze);
  $("wz-url").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); analyze(); } });
  document.querySelectorAll("#panel-new [data-wz-back]").forEach((b) => b.addEventListener("click", () => go(state.step - 1)));
  document.querySelectorAll("#panel-new [data-wz-next]").forEach((b) => b.addEventListener("click", next));
  $("wz-desc").addEventListener("input", () => { state.descDrafts[state.descIdx] = $("wz-desc").value; updateCount(); });
  $("wz-slug").addEventListener("input", () => {
    const raw = $("wz-slug").value;
    const clean = raw.toLowerCase().replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-{2,}/g, "-").replace(/^-+/, "").slice(0, 40);
    if (clean !== raw) $("wz-slug").value = clean;
    checkSlug();
  });
  $("wz-slug").addEventListener("keydown", (e) => { if (e.key === "Enter" && !$("wz-publish").disabled) { e.preventDefault(); publish(); } });
  $("wz-publish").addEventListener("click", publish);
  $("wz-copy").addEventListener("click", copyLink);
  $("wz-again").addEventListener("click", reset);
  $("wz-go-pay").addEventListener("click", () => navigate("pay"));
  // não perde uma análise (que leva ~1 min) por fechar a aba sem querer
  window.addEventListener("beforeunload", (e) => { if (state.job && !state.published) { e.preventDefault(); e.returnValue = ""; } });
  renderStepper();
}
