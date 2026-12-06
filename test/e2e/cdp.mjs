// Mini cliente do Chrome DevTools Protocol (sem dependências): abre um Chrome sem janela e deixa o teste dirigi-lo.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const CHROME = process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

export async function launchChrome() {
  const port = await freePort();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "cats-chrome-"));
  const proc = spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore" });
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
      if (res.ok) target = await res.json();
    } catch { /* ainda subindo */ }
    if (!target) await sleep(100);
  }
  if (!target) { proc.kill(); throw new Error("Chrome não abriu (defina CHROME_BIN se ele estiver em outro lugar)"); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error("falha ao conectar no Chrome")); });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(`${msg.error.message}`)) : resolve(msg.result);
    } else if (msg.method) for (const fn of listeners.get(msg.method) || []) fn(msg.params);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params })); });
  const on = (method, fn) => listeners.set(method, [...(listeners.get(method) || []), fn]);

  return {
    send, on,
    async close() { try { ws.close(); } catch { /* já fechou */ } proc.kill("SIGKILL"); await fs.rm(profile, { recursive: true, force: true }).catch(() => {}); },
  };
}
