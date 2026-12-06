import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { UserError } from "./tiktok.mjs";

const run = promisify(execFile);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const COUNT = 5;

/** ffmpeg: FFMPEG_BIN, o binário embutido no .venv (imageio-ffmpeg) ou o do sistema. */
export async function findFfmpeg() {
  if (process.env.FFMPEG_BIN) return process.env.FFMPEG_BIN;
  const libs = path.join(root, ".venv", "lib");
  try {
    for (const py of await fs.readdir(libs)) {
      const dir = path.join(libs, py, "site-packages", "imageio_ffmpeg", "binaries");
      const f = (await fs.readdir(dir).catch(() => [])).find((n) => n.startsWith("ffmpeg"));
      if (f) return path.join(dir, f);
    }
  } catch { /* sem venv */ }
  return "ffmpeg";
}

async function duration(ffmpeg, video) {
  // `ffmpeg -i` sai com erro (sem saída), mas imprime a duração no stderr
  const { stderr } = await run(ffmpeg, ["-hide_banner", "-i", video]).catch((e) => e);
  const m = String(stderr).match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) throw new UserError("Não consegui ler a duração do vídeo.");
  return +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]);
}

/** Detecta faixas pretas (letterbox) e devolve "crop=W:H:X:Y" ou null. */
async function detectCrop(ffmpeg, video, dur) {
  const { stderr } = await run(ffmpeg, [
    "-hide_banner", "-ss", (dur * 0.5).toFixed(2), "-i", video, "-t", "2", "-vf", "cropdetect=limit=24:round=2", "-f", "null", "-",
  ]).catch((e) => e);
  const all = [...String(stderr).matchAll(/crop=(\d+:\d+:\d+:\d+)/g)];
  return all.length ? `crop=${all[all.length - 1][1]}` : null;
}

/** Extrai 5 quadros em momentos diferentes (10%, 30%, 50%, 70%, 90%) como frame1..5.jpg. */
export async function extractFrames(videoPath, outDir, onFrame = () => {}) {
  const ffmpeg = await findFfmpeg();
  let dur;
  try {
    dur = await duration(ffmpeg, videoPath);
  } catch (e) {
    if (e.code === "ENOENT") throw new UserError("ffmpeg não encontrado. Rode: .venv/bin/pip install imageio-ffmpeg");
    throw e;
  }
  const crop = await detectCrop(ffmpeg, videoPath, dur);
  const vf = `${crop ? crop + "," : ""}scale='min(720,iw)':-2`;
  const out = [];
  for (let i = 0; i < COUNT; i++) {
    const file = path.join(outDir, `frame${i + 1}.jpg`);
    await run(ffmpeg, [
      "-y", "-v", "error", "-ss", (dur * (0.1 + 0.2 * i)).toFixed(2), "-i", videoPath,
      "-frames:v", "1", "-vf", vf, "-q:v", "3", file,
    ]);
    out.push(file);
    onFrame(i + 1, COUNT);
  }
  return out;
}

/** Converte uma imagem enviada (JPG, PNG, WEBP...) em JPEG de até 1080 px de largura. */
export async function imageToJpeg(buf, outFile) {
  const ffmpeg = await findFfmpeg();
  const tmpIn = outFile + ".upload";
  const tmpOut = outFile.replace(/\.jpg$/, "") + ".new.jpg";
  await fs.writeFile(tmpIn, buf);
  try {
    await run(ffmpeg, ["-y", "-v", "error", "-i", tmpIn, "-frames:v", "1", "-vf", "scale='min(1080,iw)':-2", "-q:v", "3", tmpOut]);
    await fs.rename(tmpOut, outFile);
  } catch {
    throw new UserError("Não consegui ler essa imagem. Use JPG, PNG ou WEBP.");
  } finally {
    await fs.rm(tmpIn, { force: true });
    await fs.rm(tmpOut, { force: true });
  }
}
