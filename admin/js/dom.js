// Helpers de DOM. Regra do painel: texto vindo do servidor/usuário NUNCA entra por innerHTML,
// só por textContent / createTextNode (el() abaixo faz isso), então não há XSS.

export const $ = (id) => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Elemento #${id} não existe no HTML`);
  return node;
};

/** Cria um elemento. `attrs`: class, dataset, onEvento (ex: onclick), booleanos e strings. Filhos: nós ou texto. */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  node.append(...children.flat().filter((c) => c !== undefined && c !== null && c !== false));
  return node;
}

/** Troca o conteúdo de um contêiner. */
export function replace(container, ...children) {
  container.replaceChildren(...children.flat().filter(Boolean));
}

export function setBusy(button, busy, busyLabel) {
  if (busy) {
    button.dataset.label = button.textContent;
    if (busyLabel) button.textContent = busyLabel;
  } else if (button.dataset.label) {
    button.textContent = button.dataset.label;
    delete button.dataset.label;
  }
  button.disabled = busy;
  button.setAttribute("aria-busy", String(busy));
}

export function showBanner(node, message, kind = "error") {
  node.textContent = message;
  node.className = `banner banner--${kind}`;
  node.hidden = false;
}
export const hideBanner = (node) => { node.hidden = true; node.textContent = ""; };

/** Aviso rápido no rodapé (leitores de tela anunciam via aria-live). */
export function toast(message, kind = "ok", ms = 4200) {
  const node = el("div", { class: `toast toast--${kind}` }, message);
  $("toasts").append(node);
  setTimeout(() => node.remove(), ms);
}

export const words = (text) => (text.trim() ? text.trim().split(/\s+/).length : 0);

/** Evento entre telas (ex: etapa 4 pede para abrir a aba Pagamento). */
export const navigate = (tab, extra = "") => document.dispatchEvent(new CustomEvent("panel:navigate", { detail: { tab, extra } }));
