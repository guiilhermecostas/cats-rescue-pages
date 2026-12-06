// Botões "Share": compartilham sempre  <endereço do site> + <rota da página>  (ex: https://meusite.org/cat001),
// sem barra no final e sem ?parâmetros ou #âncoras.
(function () {
  function shareUrl() {
    return location.origin + location.pathname.replace(/\/+$/, "");
  }
  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (ok, fail) {
      var t = document.createElement("textarea");
      t.value = text; t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select();
      try { document.execCommand("copy") ? ok() : fail(); } catch (e) { fail(e); } finally { document.body.removeChild(t); }
    });
  }
  document.querySelectorAll("[data-share]").forEach(function (b) {
    b.addEventListener("click", function () {
      var url = shareUrl();
      if (navigator.share) { navigator.share({ title: document.title, url: url }).catch(function () {}); return; }
      var old = b.textContent;
      copy(url).then(function () { b.textContent = "Link copied"; }, function () { window.prompt("Copy this link:", url); })
        .then(function () { setTimeout(function () { b.textContent = old; }, 1800); });
    });
  });
})();
