// Ponto de entrada do painel: abas, atalhos pela URL (#new, #pages, #pages/cat001, #pay) e inicialização das telas.
import { $ } from "./dom.js";
import { initWizard } from "./wizard.js";
import { initPages, loadList, openEditor } from "./pages.js";
import { initPayment, loadPayment } from "./payment.js";

const TABS = ["new", "pages", "pay"];
const tabButton = (name) => $(`tab-${name}`);

function showTab(name, { focus = false } = {}) {
  for (const t of TABS) {
    const selected = t === name;
    $(`panel-${t}`).hidden = !selected;
    tabButton(t).setAttribute("aria-selected", String(selected));
    tabButton(t).tabIndex = selected ? 0 : -1;
  }
  if (focus) tabButton(name).focus();
  if (name === "pages") { $("pg-edit-view").hidden = true; $("pg-list-view").hidden = false; loadList(); }
  if (name === "pay") loadPayment();
}

function route() {
  const [tab, extra] = location.hash.replace(/^#/, "").split("/");
  const name = TABS.includes(tab) ? tab : "new";
  showTab(name);
  if (name === "pages" && extra && /^[a-z0-9-]{1,40}$/.test(extra)) openEditor(extra);
}

function select(name, opts) {
  showTab(name, opts);
  history.replaceState(null, "", `#${name}`);
}

// teclado nas abas: ← → Home End (padrão WAI-ARIA)
document.querySelector('[role="tablist"]').addEventListener("keydown", (e) => {
  const i = TABS.findIndex((t) => tabButton(t) === document.activeElement);
  if (i < 0) return;
  const target = { ArrowRight: (i + 1) % TABS.length, ArrowLeft: (i + TABS.length - 1) % TABS.length, Home: 0, End: TABS.length - 1 }[e.key];
  if (target === undefined) return;
  e.preventDefault();
  select(TABS[target], { focus: true });
});
for (const t of TABS) tabButton(t).addEventListener("click", () => select(t));
document.addEventListener("panel:navigate", (e) => select(e.detail.tab));
window.addEventListener("hashchange", route);

initWizard();
initPages();
initPayment();
route();
