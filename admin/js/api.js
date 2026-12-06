// Comunicação com o servidor (/api/*). Sempre JSON, sempre mesma origem.

export class ApiError extends Error {}

async function request(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Sem conexão com o servidor. Confira se ele está rodando e tente de novo.");
  }
  let data = {};
  try { data = await response.json(); } catch { /* corpo vazio */ }
  if (!response.ok) throw new ApiError(data.error || `Erro ${response.status}`);
  return data;
}

export const get = (path) => request(path);
export const post = (path, body = {}) => request(path, { method: "POST", body });

/**
 * POST /api/analyze: o servidor responde em NDJSON (uma linha por evento).
 * `onProgress({pct, label, writing})` é chamado a cada etapa; devolve o resultado final.
 */
export async function streamAnalyze(payload, onProgress) {
  let response;
  try {
    response = await fetch("/api/analyze", {
      method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    });
  } catch {
    throw new ApiError("Sem conexão com o servidor. Confira se ele está rodando e tente de novo.");
  }
  if (!response.ok || !response.body) {
    let data = {};
    try { data = await response.json(); } catch { /* sem corpo */ }
    throw new ApiError(data.error || `Erro ${response.status}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result = null;
  let failure = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (event.error) failure = event.error;
      else if (event.done) result = event.result;
      else onProgress(event);
    }
  }
  if (failure) throw new ApiError(failure);
  if (!result) throw new ApiError("A análise terminou sem resultado. Tente de novo.");
  return result;
}
