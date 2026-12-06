import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const venvBin = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".venv", "bin", "yt-dlp");
const YTDLP = process.env.YTDLP_BIN || (await fs.access(venvBin).then(() => venvBin, () => "yt-dlp"));

/** Erro com mensagem segura para mostrar ao usuário. `status` é o código HTTP (padrão 400). */
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Aceita só links de vídeo das contas permitidas (seus perfis). */
export function parseTikTokUrl(input, allowedAccounts) {
  let u;
  try {
    u = new URL(String(input).trim());
  } catch {
    throw new UserError("Link inválido.");
  }
  if (u.hostname.replace(/^www\./, "") !== "tiktok.com") {
    throw new UserError("Use o link completo do vídeo (tiktok.com/@conta/video/...). Links curtos (vm.tiktok.com) não são aceitos.");
  }
  const m = u.pathname.match(/^\/@([A-Za-z0-9._]+)\/video\/(\d{10,25})\/?$/);
  if (!m) throw new UserError("Esse link não parece ser de um vídeo do TikTok.");
  if (!allowedAccounts.includes(m[1].toLowerCase())) {
    throw new UserError(`Só aceito vídeos das contas da ONG: ${allowedAccounts.map((a) => "@" + a).join(", ")}.`);
  }
  return { account: m[1], id: m[2], url: `https://www.tiktok.com/@${m[1]}/video/${m[2]}` };
}

/** Lê a legenda pública do vídeo (HTML da página). */
export async function fetchCaption(url) {
  const res = await fetch(url, { headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9" } });
  if (!res.ok) throw new UserError(`TikTok respondeu ${res.status}.`);
  const html = await res.text();
  const re = /"desc":"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(html))) {
    try {
      const text = JSON.parse(`"${m[1]}"`).trim();
      if (text) return text;
    } catch {
      /* próxima ocorrência */
    }
  }
  return "";
}

/** Baixa o vídeo com yt-dlp (precisa estar instalado: python3 -m venv .venv && .venv/bin/pip install yt-dlp curl_cffi). */
export async function downloadVideo(url, dir, onAttempt = () => {}) {
  const args = ["--no-playlist", "--impersonate", "chrome", "-f", "mp4/best", "-o", path.join(dir, "video.%(ext)s"), url];
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      onAttempt(attempt);
      await run(YTDLP, args, { timeout: 180_000 });
      lastErr = null;
      break;
    } catch (e) {
      if (e.code === "ENOENT") {
        throw new UserError("yt-dlp não está instalado. Rode: python3 -m venv .venv && .venv/bin/pip install yt-dlp curl_cffi");
      }
      lastErr = e; // o TikTok às vezes bloqueia a leitura da página; tenta de novo
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  if (lastErr) {
    const line = String(lastErr.stderr || lastErr.message).split("\n").find((l) => l.startsWith("ERROR")) || lastErr.message;
    throw new UserError("Não consegui baixar o vídeo (tentei 4 vezes): " + line.slice(0, 200));
  }
  const files = (await fs.readdir(dir)).filter((f) => f.startsWith("video."));
  if (!files.length) throw new UserError("O download não gerou nenhum arquivo.");
  return path.join(dir, files[0]);
}
