import fs from "node:fs/promises";
import path from "node:path";
import { parseDollarGoal, formatDollarGoal, formatDollarAmount, raisedAtNinePercent, progressAtNinePercent } from "./finance.mjs";
import { config } from "./config.mjs";

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const replaceInner = (html, selector, value) => {
  const re = new RegExp(`(<([a-z][a-z0-9-]*)\\b[^>]*class="[^"]*\\b${selector}\\b[^"]*"[^>]*>)[\\s\\S]*?(<\\/\\2>)`, "i");
  return html.replace(re, (_match, open, _tag, close) => `${open}${value}${close}`);
};

function renderStory(description) {
  const paragraphs = String(description || "").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const toHtml = (p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`;
  const visible = paragraphs.slice(0, 3).map(toHtml).join("\n    ");
  const rest = paragraphs.slice(3).map(toHtml).join("\n      ");
  return `<div class="story__body">\n    ${visible}${rest ? `\n    <div class="story__rest" id="story-rest" hidden="">\n      ${rest}\n    </div>` : ""}\n  </div>${rest ? `\n  <button type="button" class="story__toggle" id="story-toggle" aria-expanded="false" aria-controls="story-rest">Read story</button>` : ""}`;
}

/** Renderiza o visual clone com os dados próprios de cada página publicada. */
export async function renderPage({ title, description, alt, goal, donationUrl, videoUrl, orgName, profileUrl, cover2 }) {
  const templatePath = path.join(config.templateAssets, "index.html");
  let html = await fs.readFile(templatePath, "utf8");

  const campaignTitle = String(title || "Cats Rescue").trim();
  const campaignOrg = String(orgName || "Cats Rescue").trim();
  const campaignDescription = String(description || "").trim();
  const campaignAlt = String(alt || "Cat from our rescue").trim();
  const firstParagraph = campaignDescription.split(/\n{2,}/).map((p) => p.trim()).find(Boolean) || campaignTitle;
  const teaser = firstParagraph.length > 320 ? `${firstParagraph.slice(0, 317).trimEnd()}…` : firstParagraph;
  const descriptionText = esc(campaignDescription.replace(/\s+/g, " ").slice(0, 155));

  let goalCents;
  try {
    goalCents = parseDollarGoal(goal);
  } catch {
    goalCents = 50_000 * 100;
  }
  const goalText = formatDollarGoal(goalCents);
  const raisedText = formatDollarAmount(raisedAtNinePercent(goalCents));
  const progressText = progressAtNinePercent(goalCents);
  const donationHref = String(donationUrl || "");
  const shareConfig = JSON.stringify({
    title: campaignTitle,
    description: campaignDescription,
    orgName: campaignOrg,
    goal: goalCents,
  }).replace(/</g, "\\u003c");

  html = html
    .replace(/Help Fund Urgent Brain Cancer Treatment &amp; Medical Expenses/g, () => esc(campaignTitle))
    .replace(/Help Fund Urgent Brain Cancer Treatment/g, () => esc(campaignTitle))
    .replace(/Help BYvonne the cat afford urgent eye surgery\. Donate securely to BYvonne's fundraiser in Tucson, AZ — every gift helps save BYvonne\./g, () => descriptionText)
    .replace(/BYvonne/g, () => esc(campaignOrg))
    .replace(/Lavenders/g, () => esc(campaignOrg))
    .replace(/Lavender/g, () => esc(campaignOrg))
    .replace(/somaya/g, () => esc(campaignOrg))
    .replace(/\$217/g, () => raisedText)
    .replace(/\$3,985/g, () => raisedText)
    .replace(/\$50k/gi, () => goalText)
    .replace(/\b(?:8|11)%/g, `${progressText}%`)
    .replace(/22\.12 254\.34/g, "24.88 251.58")
    .replace(/193\.52 82\.94/g, "24.88 251.58")
    .replace(/images\/lXG7Hw0\.png/g, "cover.jpg")
    .replace(/images\/BotYdsg\.png/g, cover2 || "cover.jpg")
    .replace(/images\/lavender-1-blur\.jpg/g, "cover.jpg")
    .replace(/images\/lavender-2-blur\.jpg/g, cover2 || "cover.jpg")
    .replace(/\.\/checkout\/index\.html/g, donationHref)
    .replace(/href="css\//g, 'href="/template/css/')
    .replace(/src="js\//g, 'src="/template/js/')
    .replace(/href="js\//g, 'href="/template/js/')
    .replace(/src="fonts\//g, 'src="/template/fonts/')
    .replace(/src="images\//g, 'src="/template/images/')
    .replace(/href="images\//g, 'href="/template/images/')
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(campaignTitle)} | ${esc(campaignOrg)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${descriptionText}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, () => `<meta property="og:title" content="${esc(campaignTitle)}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, () => `<meta property="og:description" content="${descriptionText}">`)
    .replace(/<meta property="og:image" content="[^"]*">/, () => '<meta property="og:image" content="cover.jpg">')
    .replace(/Every donation helps cover the urgent brain cancer treatment and medical expenses needed right now\. Your support could save a life\./g,
      () => `Every donation helps ${esc(campaignOrg)} care for this cat. ${descriptionText}`)
    .replace(/href="https:\/\/google\.com\/"/g, () => `href="${esc(donationHref)}"`)
    .replace(/"https:\/\/google\.com\/"/g, () => JSON.stringify(donationHref));

  html = replaceInner(html, "hero-story__title", esc(campaignTitle));
  html = replaceInner(html, "hero-story__text", esc(teaser));
  html = replaceInner(html, "hero__title", esc(campaignTitle));
  html = replaceInner(html, "share-story__campaign-title", esc(campaignTitle));
  html = replaceInner(html, "share-story__organizer", `Organized by ${esc(campaignOrg)}`);
  html = replaceInner(html, "share-qr__scan", `Scan to donate to ${esc(campaignOrg)}`);
  html = replaceInner(html, "share-qr__quote", `“${esc(campaignTitle)}”`);
  html = replaceInner(html, "backredirect-sheet__title", `${esc(campaignTitle)}`);
  html = replaceInner(html, "backredirect-sheet__text", `Your support helps ${esc(campaignOrg)} care for this cat. ${descriptionText}`);
  const storyStart = html.indexOf('<div class="story__body">');
  const storyEnd = html.indexOf("</article>", storyStart);
  if (storyStart >= 0 && storyEnd > storyStart) {
    const storyMarkup = renderStory(campaignDescription);
    html = `${html.slice(0, storyStart)}${storyMarkup}\n${html.slice(storyEnd)}`;
  }
  html = html.replace(/(<img class="hero__slide-img"[^>]*\balt=")[^"]*(")/g, (_match, before, after) => `${before}${esc(campaignAlt)}${after}`);
  html = html.replace(/(<img class="share-impact__photo"[^>]*\balt=")[^"]*(")/g, (_match, before, after) => `${before}${esc(campaignAlt)}${after}`);
  html = html.replace(/window\.GFM_CAMPAIGN_CONFIG\s*=\s*\{[^;]*\};?/, "");
  html = html.replace("</body>", `<script>window.GFM_CAMPAIGN_CONFIG=${shareConfig};</script>\n</body>`);
  html = html.replace(/https:\/\/cdn\.utmify\.com\.br[^"']*/g, "https://cdn.utmify.com.br/scripts/pixel/pixel.js");

  return html;
}
