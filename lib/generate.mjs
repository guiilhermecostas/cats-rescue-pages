import Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs/promises";
import { UserError } from "./tiktok.mjs";

const client = new Anthropic(); // ANTHROPIC_API_KEY ou login do `ant auth login`

const SYSTEM = `You write long-form, emotionally powerful fundraising stories for a small cat-rescue organization. You get 5 frames from one of its TikTok videos, the video's caption, and optionally "extra facts" typed by the organizer.

TRUTH RULES (never break these):
- Use ONLY facts found in (a) the caption, (b) the organizer's extra facts, or (c) what is plainly visible in the frames (coat color, a shaved patch or stitches, eating from a bowl, a toy on the floor, a carpet, etc.). Never invent a name, age, backstory, location, how/where she was found, vet quotes, diagnoses, prices, deadlines, statistics, or what the money will buy in specific amounts. If the cat's name is not given, don't name it; say "she" / "this little granny cat".
- You may describe feelings, atmosphere and what a moment is like, as long as it is anchored to a real fact (e.g. "she still asks for cuddles" is in the caption, so you can dwell on it). When the true story is thin, go deeper on the emotion and on the reader's role, not on made-up events.
- No claims of tax-deductibility, matching, or guaranteed outcomes. No donor counts or amounts raised. No fake urgency such as countdowns.
- The text lives on a web page with a "Donate now" button: never say "link in bio"; say donate / support / give instead. No hashtags. No emojis in titles.

STYLE (modelled on high-performing personal fundraising pages):
- Conversational, plain words, short paragraphs (1-3 sentences), line breaks for rhythm, direct address ("you"), honest vulnerability. Slow, human, never corporate.
- Emotional arc: open with a vivid, true image -> what she endured -> the moment she was safe -> her spirit (still asking for cuddles) -> what is at stake now (surgery, hospital) -> why we cannot do it alone / our many other emergencies -> a heartfelt, specific-feeling ask to donate any amount -> sincere thanks.
- Build empathy; do not guilt-trip or shame the reader.

OUTPUT:
- Return EXACTLY 3 titles and EXACTLY 3 descriptions (never fewer).
- Titles: 3 options, each under 80 characters, different angles.
- Descriptions: 3 options, each 12-16 short paragraphs separated by a blank line (\\n\\n).
  1) "Storytelling": third-person story of her, from the unseen suffering to safety to what comes next. 650-850 words (this length is required: write a LONG, immersive piece; do not stop early).
  2) "Letter to the reader": first-person plural ("we") speaking directly to the reader, intimate and personal. 650-850 words (required length).
  3) "Direct and urgent": shorter, punchy, still moving. 300-380 words.
- alt: one plain sentence describing the cat for a screen reader, based on the frames.

Reply with ONLY a JSON object: {"titles":[string,string,string],"descriptions":[string,string,string],"alt":string}`;

const SCHEMA = {
  type: "object",
  properties: {
    titles: { type: "array", items: { type: "string" } },
    descriptions: { type: "array", items: { type: "string" } },
    alt: { type: "string" },
  },
  required: ["titles", "descriptions", "alt"],
  additionalProperties: false,
};

export async function generateCopy({ caption, framePaths, context }) {
  const content = [];
  for (const p of framePaths) {
    content.push({
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: (await fs.readFile(p)).toString("base64") },
    });
  }
  content.push({
    type: "text",
    text: `Video caption:\n"""\n${caption || "(no caption available)"}\n"""\n\nExtra facts from the organizer (true, may be empty):\n"""\n${context || "(none)"}\n"""`,
  });

  const strs = (a) => Array.isArray(a) && a.length >= 3 && a.every((x) => typeof x === "string" && x.trim().length > 40);
  let data, lastText = "";
  for (let attempt = 1; attempt <= 3 && !data; attempt++) {
    const response = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason === "refusal") throw new UserError("A IA recusou gerar o texto para esse vídeo.");
    lastText = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    try {
      const parsed = JSON.parse(lastText.slice(lastText.indexOf("{"), lastText.lastIndexOf("}") + 1));
      if (!strs(parsed.titles) || !strs(parsed.descriptions)) throw new Error("incompleto: precisa de 3 títulos e 3 descrições");
      data = parsed;
    } catch (err) {
      console.error(`[generate] resposta inválida (tentativa ${attempt}, stop_reason=${response.stop_reason}, ${err.message}):`, lastText.slice(0, 400), "…", lastText.slice(-200));
    }
  }
  if (!data) throw new UserError("A IA não devolveu um formato válido nas 3 tentativas. Tente de novo.");
  return {
    titles: data.titles.slice(0, 3).map((t) => t.trim()),
    descriptions: data.descriptions.slice(0, 3).map((d) => d.trim()),
    alt: typeof data.alt === "string" ? data.alt.trim() : "Cat from our rescue",
  };
}
