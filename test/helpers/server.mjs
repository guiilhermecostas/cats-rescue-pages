// Sobe o servidor de verdade numa porta livre, com pastas temporárias e a Stripe de mentira.
import { spawn } from "node:child_process";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import net from "node:net";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { findFfmpeg } from "../../lib/frames.mjs";

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const OTHER_IP = { "x-forwarded-for": "203.0.113.9" }; // com TRUST_PROXY=1, simula um visitante qualquer

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

export async function startServer(extraEnv = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cats-test-"));
  const port = await freePort();
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), TRUST_PROXY: "1", PAGE_TEMPLATE: "simple",
    DATA_DIR: path.join(dir, "data"), SITES_DIR: path.join(dir, "sites"), STUB_LOG: path.join(dir, "stripe.log"),
    ANTHROPIC_API_KEY: "test", ADMIN_IPS: "189.46.138.61", ...extraEnv,
  };
  await fs.writeFile(env.STUB_LOG, "");
  const child = spawn(process.execPath, ["--import", path.join(root, "test/helpers/fake-stripe.mjs"), path.join(root, "server.mjs")], { env, cwd: root });
  let output = "";
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("servidor não subiu em 10 s:\n" + output)), 10_000);
    const onData = (d) => { output += d; if (output.includes("http://localhost")) { clearTimeout(timer); resolve(); } };
    child.stdout.on("data", onData);
    child.stderr.on("data", (d) => { output += d; });
    child.on("exit", (code) => reject(new Error(`servidor saiu (${code}):\n${output}`)));
  });
  const base = `http://127.0.0.1:${port}`;

  const server = {
    dir, port, base, env,
    /** fetch simples; `as: "visitor"` simula outro IP. */
    request: (p, { as = "admin", headers = {}, ...init } = {}) =>
      fetch(base + p, { redirect: "manual", ...init, headers: { ...(as === "visitor" ? OTHER_IP : {}), ...headers } }),
    /** GET/POST em JSON (como o painel faz). */
    async api(p, body, { as = "admin", headers = {} } = {}) {
      const res = await server.request(p, {
        as, method: body === undefined ? "GET" : "POST",
        headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let data; try { data = JSON.parse(text); } catch { data = text; }
      return { status: res.status, data, headers: res.headers };
    },
    stripeCalls: async () => (await fs.readFile(env.STUB_LOG, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    async stop() { child.kill("SIGTERM"); await new Promise((r) => child.once("exit", r)).catch(() => {}); await fs.rm(dir, { recursive: true, force: true }); },
  };
  return server;
}

/** Cria uma "análise" pronta (5 fotos + job.json), como se o vídeo já tivesse sido processado. */
export async function makeJob(server, alt = "A cat") {
  const jobId = crypto.randomUUID();
  const dir = path.join(server.env.DATA_DIR, "jobs", jobId);
  await fs.mkdir(dir, { recursive: true });
  const ffmpeg = await findFfmpeg();
  const colors = ["orange", "teal", "purple", "crimson", "navy"];
  for (let i = 0; i < 5; i++) {
    await run(ffmpeg, ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${colors[i]}:s=270x480`, "-frames:v", "1", path.join(dir, `frame${i + 1}.jpg`)]);
  }
  await fs.writeFile(path.join(dir, "job.json"), JSON.stringify({ videoUrl: "https://www.tiktok.com/@cats.rescue68/video/1234567890123", alt }));
  return jobId;
}

/** Uma imagem PNG de verdade (data URL) para testar o envio de fotos. */
export async function pngDataUrl(server, color = "green") {
  const file = path.join(server.dir, `img-${color}.png`);
  await run(await findFfmpeg(), ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=${color}:s=120x200`, "-frames:v", "1", file]);
  return `data:image/png;base64,${(await fs.readFile(file)).toString("base64")}`;
}
