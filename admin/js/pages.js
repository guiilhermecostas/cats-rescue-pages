// Aba "Páginas": lista das páginas criadas + editor (texto, fotos, doação, chave Stripe, modelo).
import { $, el, replace, setBusy, showBanner, hideBanner, toast } from "./dom.js";
import { get, post } from "./api.js";

const MAX_PHOTO = 10 * 1024 * 1024;
let current = null; // página aberta no editor
const edits = { photo1: null, photo2: null, swap: false, rm2: false };

const pillFor = (template) => (template === "clone"
  ? el("span", { class: "pill pill--bad" }, "valores fictícios")
  : el("span", { class: "pill pill--ok" }, "modelo simples"));

/* ---------- lista ---------- */
export async function loadList() {
  const box = $("pg-list");
  replace(box, el("p", { class: "empty" }, "Carregando…"));
  try {
    const { pages } = await get("/api/pages");
    if (!pages.length) return replace(box, el("p", { class: "empty" }, "Nenhuma página ainda. Crie a primeira na aba “Novo gato”."));
    replace(box, pages.map((p) => el("article", { class: "page-card glass" },
      el("img", { class: "page-card__img", src: `/${p.slug}/cover.jpg?t=${Math.round(p.updatedAt)}`, alt: "", loading: "lazy" }),
      el("div", { class: "page-card__info" },
        el("div", { class: "page-card__title" }, p.title),
        el("div", { class: "page-card__meta" },
          el("span", {}, `/${p.slug}`), el("span", {}, new Date(p.updatedAt).toLocaleString("pt-BR")),
          pillFor(p.template), p.hasCover2 ? null : el("span", { class: "pill" }, "1 foto"))),
      el("div", { class: "page-card__actions" },
        el("a", { class: "link", href: `/${p.slug}/`, target: "_blank", rel: "noopener noreferrer" }, "abrir ↗"),
        el("button", { type: "button", class: "btn btn--primary btn--sm", dataset: { edit: p.slug }, onclick: () => openEditor(p.slug) }, "Editar")))));
  } catch (e) {
    replace(box, el("div", { class: "banner banner--error" }, e.message));
  }
}

/* ---------- editor ---------- */
function readFile(file) {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_PHOTO) return reject(new Error("Foto grande demais (máximo 10 MB)."));
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Não consegui ler o arquivo."));
    reader.readAsDataURL(file);
  });
}

function drawPhotos() {
  const bust = `?t=${Date.now()}`;
  const has2 = (current.hasCover2 && !edits.rm2) || Boolean(edits.photo2);
  let url1 = edits.photo1 || `/${current.slug}/cover.jpg${bust}`;
  let url2 = edits.photo2 || `/${current.slug}/cover2.jpg${bust}`;
  if (edits.swap && !edits.photo1 && !edits.photo2 && current.hasCover2) [url1, url2] = [url2, url1];
  const show = (id, url, present, label) => replace($(id), present
    ? el("img", { src: url, alt: label })
    : el("div", { class: "photo-box__empty" }, "sem foto"));
  show("ed-ph1", url1, true, "Slide 1");
  show("ed-ph2", url2, has2, "Slide 2");
  $("ed-swap").disabled = !(current.hasCover2 || edits.photo2) || edits.rm2;
  $("ed-rm2").disabled = !has2;
}

function drawTemplateInfo(template) {
  const pill = $("ed-tpl");
  pill.className = `pill ${template === "clone" ? "pill--bad" : "pill--ok"}`;
  pill.textContent = template === "clone" ? "modelo atual (valores fictícios)" : "modelo simples";
  $("ed-tpl-warn").hidden = $("ed-template").value !== "clone";
}

function drawKey(status) {
  const badge = $("ed-key-badge");
  badge.className = `pill ${status.configured ? "pill--ok" : ""}`;
  badge.textContent = status.configured
    ? `chave própria (${status.mode === "live" ? "ao vivo" : "teste"}) · …${status.last4} · ${status.checkout === "inline" ? "formulário na página" : "página da Stripe"}`
    : "usa a chave geral";
  $("ed-key-clear").hidden = !status.configured;
}

export async function openEditor(slug) {
  hideBanner($("ed-error"));
  try {
    const { page, stripe } = await get(`/api/pages/${encodeURIComponent(slug)}`);
    current = page;
    Object.assign(edits, { photo1: null, photo2: null, swap: false, rm2: false });
    $("ed-head").textContent = `/${page.slug}`;
    $("ed-open").setAttribute("href", `/${page.slug}/`);
    $("ed-title").value = page.title;
    $("ed-goal").value = page.goal;
    $("ed-desc").value = page.description;
    $("ed-donation").value = page.donationUrl;
    $("ed-video").value = page.videoUrl;
    $("ed-template").value = page.template;
    for (const id of ["ed-key", "ed-pk", "ed-file1", "ed-file2"]) $(id).value = "";
    $("ed-legacy").hidden = !page.legacy;
    drawTemplateInfo(page.template);
    drawKey(stripe);
    drawPhotos();
    $("pg-list-view").hidden = true;
    $("pg-edit-view").hidden = false;
    $("ed-head").focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (e) {
    toast(e.message, "error");
  }
}

export function closeEditor() {
  current = null;
  $("pg-edit-view").hidden = true;
  $("pg-list-view").hidden = false;
  loadList();
}

async function save() {
  hideBanner($("ed-error"));
  setBusy($("ed-save"), true, "Salvando…");
  try {
    const body = {
      title: $("ed-title").value, goal: $("ed-goal").value, description: $("ed-desc").value, donationUrl: $("ed-donation").value,
      videoUrl: $("ed-video").value, template: $("ed-template").value, photo1: edits.photo1, photo2: edits.photo2,
      swapPhotos: edits.swap && !edits.photo1 && !edits.photo2, removePhoto2: edits.rm2,
    };
    if ($("ed-key").value.trim()) body.stripeSecretKey = $("ed-key").value;
    if ($("ed-pk").value.trim()) body.stripePublishableKey = $("ed-pk").value;
    const result = await post(`/api/pages/${encodeURIComponent(current.slug)}`, body);
    current = result.page;
    Object.assign(edits, { photo1: null, photo2: null, swap: false, rm2: false });
    for (const id of ["ed-key", "ed-pk", "ed-file1", "ed-file2"]) $(id).value = "";
    $("ed-legacy").hidden = true;
    $("ed-template").value = current.template;
    drawTemplateInfo(current.template);
    drawKey(result.stripe);
    drawPhotos();
    toast("Alterações salvas!");
  } catch (e) {
    showBanner($("ed-error"), e.message);
    $("ed-error").scrollIntoView({ block: "center", behavior: "smooth" });
  } finally {
    setBusy($("ed-save"), false);
  }
}

async function removeKey() {
  if (!confirm("Remover a chave própria desta página? Ela voltará a usar a chave geral.")) return;
  try {
    const result = await post(`/api/pages/${encodeURIComponent(current.slug)}`, { clearStripeKey: true });
    drawKey(result.stripe);
    toast("Chave própria removida.");
  } catch (e) {
    showBanner($("ed-error"), e.message);
  }
}

async function remove() {
  if (!confirm(`Excluir /${current.slug}? A página sai do ar. A pasta vai para data/trash e dá para recuperar.`)) return;
  setBusy($("ed-delete"), true, "Excluindo…");
  try {
    await post(`/api/pages/${encodeURIComponent(current.slug)}/delete`);
    toast("Página excluída.");
    closeEditor();
  } catch (e) {
    showBanner($("ed-error"), e.message);
  } finally {
    setBusy($("ed-delete"), false);
  }
}

async function pickFile(input, key) {
  const file = input.files[0];
  try {
    edits[key] = file ? await readFile(file) : null;
    if (key === "photo1") edits.swap = false;
    if (key === "photo2") edits.rm2 = false;
    drawPhotos();
  } catch (e) {
    toast(e.message, "error");
    input.value = "";
  }
}

export function initPages() {
  $("ed-back").addEventListener("click", closeEditor);
  $("ed-save").addEventListener("click", save);
  $("ed-delete").addEventListener("click", remove);
  $("ed-key-clear").addEventListener("click", removeKey);
  $("ed-template").addEventListener("change", () => drawTemplateInfo($("ed-template").value));
  $("ed-file1").addEventListener("change", (e) => pickFile(e.target, "photo1"));
  $("ed-file2").addEventListener("change", (e) => pickFile(e.target, "photo2"));
  $("ed-swap").addEventListener("click", () => { edits.swap = !edits.swap; drawPhotos(); });
  $("ed-rm2").addEventListener("click", () => { edits.rm2 = true; edits.photo2 = null; $("ed-file2").value = ""; drawPhotos(); });
}
