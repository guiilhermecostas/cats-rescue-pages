// Leva TODOS os parâmetros da URL de entrada (utm_*, ttclid, fbclid, gclid, campaign_id, ad_id, src, sck...)
// até o checkout, exatamente como chegaram.
// - guarda na sessão (sessionStorage) para não perder se a pessoa navegar entre páginas
// - acrescenta aos links que vão para /<página>/donate (sem sobrescrever o que o link já tiver)
// - expõe window.Utm.get() / window.Utm.withUtm(href) para o checkout usar
(function () {
  var KEY = "tracking_params";
  // Parâmetros que a Stripe acrescenta ao voltar do pagamento: não são rastreio e nunca devem seguir adiante.
  var STRIPE_RETURN = /^(payment_intent|payment_intent_client_secret|setup_intent|setup_intent_client_secret|redirect_status|session_id)$/;
  function fromUrl() {
    var o = {};
    new URLSearchParams(location.search).forEach(function (v, k) {
      if (k && !STRIPE_RETURN.test(k) && !(k in o)) o[k] = v; // 1ª ocorrência de cada nome; valor vazio também vale (ex: ?src=)
    });
    return o;
  }
  function get() {
    var o = fromUrl();
    if (Object.keys(o).length) {
      try { sessionStorage.setItem(KEY, JSON.stringify(o)); } catch (e) {}
      return o;
    }
    try { return JSON.parse(sessionStorage.getItem(KEY) || "{}"); } catch (e) { return {}; }
  }
  function withUtm(href) {
    var u;
    try { u = new URL(href, location.href); } catch (e) { return href; }
    if (u.origin !== location.origin) return href;
    var o = get();
    Object.keys(o).forEach(function (k) { if (!u.searchParams.has(k)) u.searchParams.set(k, o[k]); });
    return u.pathname + u.search + u.hash;
  }
  function decorate() {
    document.querySelectorAll("a[href]").forEach(function (a) {
      var u;
      try { u = new URL(a.getAttribute("href"), location.href); } catch (e) { return; }
      if (u.origin === location.origin && /\/donate\/?$/.test(u.pathname)) a.setAttribute("href", withUtm(a.getAttribute("href")));
    });
  }
  window.Utm = { get: get, withUtm: withUtm, decorate: decorate };
  get(); // salva já na chegada
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", decorate); else decorate();
})();
