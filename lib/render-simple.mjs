const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const VISIBLE_PARAGRAPHS = 3; // o resto fica atrás do "Read story"

/**
 * Template honesto de página de arrecadação: foto grande com título, meta declarada, Donate/Share,
 * história com "Read story" e organizador. Só mostra dados reais. Donate vai para o checkout (/<nome>/donate)
 * e Share copia/compartilha <site>/<nome> (assets/share.js).
 * Para usá-lo no painel: em server.mjs troque o import de "./lib/render.mjs" por "./lib/render-simple.mjs".
 */
export function renderPage({ title, description, alt, goal, donationUrl, videoUrl, orgName, profileUrl, cover2 }) {
  const paras0 = description.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const paras = paras0
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`);
  const head = paras.slice(0, VISIBLE_PARAGRAPHS).join("\n      ");
  const rest = paras.slice(VISIBLE_PARAGRAPHS).join("\n        ");
  const teaser = (paras0[0] || "").slice(0, 230) + ((paras0[0] || "").length > 230 ? "…" : "");
  const shortDesc = esc(description.replace(/\s+/g, " ").slice(0, 155));
  const initial = esc([...orgName.trim()][0] || "C").toUpperCase();
  const donate = esc(donationUrl);
  const external = /^https?:/i.test(donationUrl) ? ' target="_blank" rel="noopener"' : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${esc(title)} | ${esc(orgName)}</title>
  <meta name="description" content="${shortDesc}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${shortDesc}">
  <meta property="og:image" content="cover.jpg">
  <link rel="stylesheet" href="/assets/page.css">
</head>
<body>
  <main class="campaign">
    <section class="hero" id="hero">
      <div class="hero__track" id="track">
        <div class="slide">
          <div class="hero__blur" style="background-image:url('cover.jpg')" aria-hidden="true"></div>
          <img class="hero__img" src="cover.jpg" alt="${esc(alt)}">
        </div>
${cover2 ? `        <div class="slide">
          <div class="hero__blur" style="background-image:url('${esc(cover2)}')" aria-hidden="true"></div>
          <img class="hero__img" src="${esc(cover2)}" alt="${esc(alt)}" loading="lazy">
        </div>
        <div class="slide slide--story">
          <div class="slide__story">
            <h2>${esc(title)}</h2>
            <p>${esc(teaser)}</p>
            <a class="slide__more" href="#story">Read story</a>
          </div>
        </div>
` : ""}      </div>
      <div class="hero__overlay" id="overlay">
        <div class="hero__org"><span class="avatar">${initial}</span><span>${esc(orgName)}</span></div>
        <h1 class="hero__title">${esc(title)}</h1>
${cover2 ? `        <div class="hero__dots" id="dots" aria-hidden="true"><i class="on"></i><i></i><i></i></div>\n` : ""}      </div>
    </section>

    <div class="bar">
${goal ? `      <p class="goal"><span>Our goal</span> <strong>${esc(goal)}</strong></p>\n` : ""}      <div class="actions">
        <a class="btn btn--donate" href="${donate}"${external}>Donate</a>
        <button type="button" class="btn btn--outline" data-share>Share</button>
      </div>
    </div>

    <article class="story" id="story">
      ${head}
${rest ? `      <div class="story__rest" id="rest" hidden>
        ${rest}
      </div>
      <button type="button" class="story__toggle" id="toggle" aria-expanded="false" aria-controls="rest">Read story</button>
` : ""}    </article>

    <div class="actions actions--row">
      <a class="btn btn--outline" href="${donate}"${external}>Donate</a>
      <button type="button" class="btn btn--outline" data-share>Share</button>
    </div>

    <section class="block">
      <h2>See her story on video</h2>
      <p>Watch the moments behind this fundraiser on our TikTok.</p>
      <a class="btn btn--outline btn--full" href="${esc(videoUrl)}" target="_blank" rel="noopener">Watch the video</a>
    </section>

    <section class="block">
      <h2>Organizer</h2>
      <div class="org-card">
        <span class="avatar avatar--lg">${initial}</span>
        <div><strong>${esc(orgName)}</strong><br><span class="muted">Cat rescue and care</span></div>
      </div>
      <a class="btn btn--outline btn--full" href="${esc(profileUrl)}" target="_blank" rel="noopener">Follow on TikTok</a>
    </section>

    <footer class="foot">Thank you for being part of this story. &middot; ${esc(orgName)}</footer>
  </main>

  <script>
    var t = document.getElementById("toggle"), r = document.getElementById("rest");
    if (t) t.onclick = function () {
      var open = r.hidden; r.hidden = !open; t.setAttribute("aria-expanded", open);
      t.textContent = open ? "Show less" : "Read story";
    };
    var track = document.getElementById("track"), dots = document.getElementById("dots"), ov = document.getElementById("overlay");
    if (dots) track.addEventListener("scroll", function () {
      var i = Math.round(track.scrollLeft / track.clientWidth);
      [].forEach.call(dots.children, function (d, k) { d.className = k === i ? "on" : ""; });
      ov.classList.toggle("is-hidden", i === dots.children.length - 1);
    }, { passive: true });
  </script>
  <script src="/assets/share.js"></script>
</body>
</html>
`;
}
