import fs from "node:fs/promises";
import path from "node:path";

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Renderiza páginas públicas usando o mesmo template visual do projeto principal. */
export async function renderPage({ title, description, alt, goal, donationUrl, videoUrl, orgName, profileUrl, cover2 }) {
  const templateRoot = "/Users/beatricemorellirodrigues/Downloads/saveweb2zip-com-aid-mission-com";
  const templatePath = path.join(templateRoot, "index.html");
  let html = await fs.readFile(templatePath, "utf8");

  const titleText = esc(title);
  const orgText = esc(orgName);
  const descriptionText = esc(description.replace(/\s+/g, " ").slice(0, 155));
  const safeDescription = esc(description);
  const goalText = goal ? esc(goal) : "$50k";

  html = html
    .replace(/Help Fund Urgent Brain Cancer Treatment &amp; Medical Expenses/g, titleText)
    .replace(/Help Fund Urgent Brain Cancer Treatment/g, titleText)
    .replace(/Help BYvonne the cat afford urgent eye surgery\. Donate securely to BYvonne's fundraiser in Tucson, AZ — every gift helps save BYvonne\./g, descriptionText)
    .replace(/BYvonne/g, orgText)
    .replace(/Lavenders/g, orgText)
    .replace(/Lavender/g, orgText)
    .replace(/somaya/g, "the cat")
    .replace(/\$217/g, "$3,985")
    .replace(/\$50k/gi, goalText)
    .replace(/11%/g, "8%")
    .replace(/193\.52 82\.94/g, "22.12 254.34")
    .replace(/images\/lXG7Hw0\.png/g, "cover.jpg")
    .replace(/images\/BotYdsg\.png/g, cover2 || "cover.jpg")
    .replace(/images\/lavender-1-blur\.jpg/g, "cover.jpg")
    .replace(/images\/lavender-2-blur\.jpg/g, cover2 || "cover.jpg")
    .replace(/\.\/checkout\/index\.html/g, donationUrl)
    .replace(/href="css\//g, 'href="/template/css/')
    .replace(/src="js\//g, 'src="/template/js/')
    .replace(/href="js\//g, 'href="/template/js/')
    .replace(/src="fonts\//g, 'src="/template/fonts/')
    .replace(/src="images\//g, 'src="/template/images/')
    .replace(/href="images\//g, 'href="/template/images/')
    .replace(/<title>[^<]*<\/title>/, `<title>${titleText} | ${orgText}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${descriptionText}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${titleText}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${descriptionText}">`)
    .replace(/<meta property="og:image" content="[^"]*">/, `<meta property="og:image" content="cover.jpg">`)
    .replace(/I'm reaching out as I need your help more than ever\. My recent brain MRI showed 10 new brain mets and growth in existing tumors\. I urgently need funds for specialized cancer treatment and expenses\./g, safeDescription)
    .replace(/Hello everyone\.\.\s*<\/p>\s*<p>[^]*?<\/p>/, `Hello everyone..<\/p>${description ? `<p>${safeDescription}</p>` : ""}`);

  html = html.replace(/https:\/\/cdn\.utmify\.com\.br[^"']*/g, "https://cdn.utmify.com.br/scripts/pixel/pixel.js");

  return html;
}
