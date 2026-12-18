import Anthropic from "@anthropic-ai/sdk";
import fs from "node:fs/promises";
import { UserError } from "./tiktok.mjs";

const client = new Anthropic(); // ANTHROPIC_API_KEY ou login do `ant auth login`

const SYSTEM = `You write long-form, emotionally powerful fundraising stories for a small cat-rescue organization. You get 5 frames from one of its TikTok videos, the video's caption, and optionally "extra facts" typed by the organizer.

TRUTH RULES (never break these):
- Use ONLY facts found in (a) the caption, (b) the organizer's extra facts, or (c) what is plainly visible in the frames (coat color, a shaved patch or stitches, eating from a bowl, a toy on the floor, a carpet, etc.). Never invent a name, age, backstory, location, how/where she was found, vet quotes, diagnoses, prices, deadlines, statistics, or what the money will buy in specific amounts. If the cat's name is not given, don't name it; say "she" / "this little granny cat".
- You may describe atmosphere and the emotional meaning a moment can have for the reader, as long as the moment itself is documented or plainly visible. Treat examples as conditional: only mention cuddles, safety, recovery, or other details when the caption, organizer, or frames support them. When information is missing, say what is unknown instead of filling the gap.
- No claims of tax-deductibility, matching, or guaranteed outcomes. No donor counts or amounts raised. No fake urgency such as countdowns.
- The text lives on a web page with a "Donate now" button: never say "link in bio"; say donate / support / give instead. No hashtags. No emojis in titles.

STYLE (emotionally vivid personal fundraising, grounded in the record):
- Write in warm, plain language with short paragraphs (1-3 sentences), deliberate pauses, and direct address ("you"). Sound like a real rescuer speaking honestly, not an advertisement.
- Make the story emotionally affecting through precise, observable details and meaningful contrast: what the video shows, what the organizer confirms, and what care is needed now. Let a small real moment carry weight; do not inflate it with invented suffering.
- Give the reader a clear emotional journey: an immediate true image -> the confirmed difficulty -> a documented moment of safety, comfort, or resilience -> the current need -> why the rescue needs community support -> a direct, loving invitation to donate -> sincere thanks.
- Return to one specific, confirmed detail near the end so the closing feels earned. Explain the reader's role using only the organizer's facts; if no specific use of funds is supplied, ask generally to support the rescue's care work.
- Be vulnerable and compassionate, but never shame the reader, imply they are responsible for the cat's outcome, or claim that one donation will save her. Do not use countdowns, pressure tactics, or false urgency.
- Do not assign thoughts, pleas, tears, fear, abandonment, or gratitude to the cat unless the caption or organizer explicitly says so. Avoid stock melodrama, repeated pleas, and overlong filler; every paragraph must add a true detail, a clear reflection, or useful context.

OUTPUT:
- Return EXACTLY 3 titles and EXACTLY 3 descriptions (never fewer).
- Titles: 3 options under 80 characters, each with a distinct angle: one grounded image, one confirmed need, and one invitation to help. Make them moving without claiming a crisis the source does not establish.
- Descriptions: 3 options, each 10-14 short paragraphs separated by a blank line (\\n\\n). Start with a specific, confirmed moment; use varied rhythm and concrete details; end with a sincere, direct invitation to donate and thanks. Do not repeat the same emotional point to reach a word count.
  1) "Storytelling": third-person story moving from the documented scene to the confirmed need and what comes next. 500-700 words.
  2) "Letter to the reader": first-person plural ("we") speaking directly to the reader, intimate and personal. 450-650 words.
  3) "Direct and urgent": shorter, clear, still moving. 280-380 words.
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
