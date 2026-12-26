// Resolve the design concept before first paint to avoid a theme flash.
// Precedence: user pick (localStorage) > ?design= (dev) > profile default
// (applied by JS once ha.json lands) > studio.
// Extracted from an inline <script> so the page can run under a CSP without
// 'unsafe-inline' (which would re-enable inline event-handler XSS).
(function () {
  try {
    var d = localStorage.getItem('hq-design');
    var q = new URLSearchParams(location.search).get('design');
    if (q && /^(aurora|gallery|studio)$/.test(q)) d = q;
    if (d && /^(aurora|gallery|studio)$/.test(d)) document.documentElement.dataset.design = d;
  } catch (e) { }
})();
