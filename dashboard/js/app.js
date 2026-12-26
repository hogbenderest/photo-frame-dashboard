// Core shell: router, demo clock, idle/ambient, toasts, sheets, helpers.
// Data comes from js/ha.js (live HA or demo fixture); people from js/ha-config.js.
(function () {
  'use strict';
  var P = window.HAPEOPLE;
  var App = window.App = { state: { people: P.people, family: P.family }, views: {}, current: null, mode: 'day', calMode: 'normal' };
  var $ = App.$ = function (s, r) { return (r || document).querySelector(s); };
  App.$$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // ------------------------------------------------------------ events
  var handlers = {};
  App.on = function (e, fn) { (handlers[e] = handlers[e] || []).push(fn); };
  // One throwing handler must never kill the rest (a weatherNow crash inside
  // paintShellHead once cascaded through 'ha-status' into connect() and
  // silently booted a frame into demo mode). Log and keep going.
  App.emit = function (e, a) {
    (handlers[e] || []).forEach(function (fn) {
      try { fn(a); } catch (err) { try { console.error('handler error on ' + e + ':', err); } catch (e2) {} }
    });
  };

  // ------------------------------------------------------------ time
  var offset = 0;
  var WAKE_HOUR = 7; // fixed local wake time, all year, all frames - never sunrise
  App.now = function () { return new Date(Date.now() + offset); };
  App.setTime = function (h, m) {
    if (h == null) offset = 0;
    else { var d = new Date(); d.setHours(h, m, 0, 0); offset = d - Date.now(); }
    lastMin = -1;
    App.emit('time');
    App.rerender();
  };
  App.dayStart = function (d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  App.addDays = function (d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; };
  App.sameDay = function (a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); };
  App.isNight = function () { var h = App.now().getHours(); return h >= 22 || h < WAKE_HOUR; };

  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var MON_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'June', 'July', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
  App.fmt = {
    time: function (d, ampm) {
      var h = d.getHours(), m = d.getMinutes();
      var s = (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m;
      return ampm === false ? s : s + ' ' + (h >= 12 ? 'PM' : 'AM');
    },
    hour: function (d) {
      var h = d.getHours(), m = d.getMinutes();
      return (h % 12 || 12) + (m ? ':' + (m < 10 ? '0' : '') + m : '') + ' ' + (h >= 12 ? 'PM' : 'AM');
    },
    ampm: function (d) { return d.getHours() >= 12 ? 'PM' : 'AM'; },
    range: function (a, b) {
      var same = App.fmt.ampm(a) === App.fmt.ampm(b);
      return (same ? App.fmt.time(a, false) : App.fmt.time(a)) + ' - ' + App.fmt.time(b);
    },
    day: function (d) { return DAYS[d.getDay()]; },
    dayShort: function (d) { return DAYS[d.getDay()].slice(0, 3); },
    month: function (d) { return MONTHS[d.getMonth()]; },
    monthShort: function (d) { return MON_SHORT[d.getMonth()]; },
    mins: function (m) {
      m = Math.max(0, Math.round(m));
      if (m < 60) return m + ' min';
      var h = Math.floor(m / 60), r = m % 60;
      return h + ' hr' + (r ? ' ' + r + ' min' : '');
    },
    rel: function (d) {
      var t = App.dayStart(App.now()), x = App.dayStart(d), diff = Math.round((x - t) / 864e5);
      if (diff === 0) return 'Today';
      if (diff === 1) return 'Tomorrow';
      if (diff === -1) return 'Yesterday';
      return DAYS[d.getDay()];
    }
  };
  App.esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

  // ------------------------------------------------------------ icons + people
  App.icon = function (name, size, cls) {
    size = size || 24;
    return '<svg class="i ' + (cls || '') + '" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (window.ICONS[name] || '') + '</svg>';
  };
  App.person = function (id) {
    if (id === 'himack' || id === 'family' || id === 'any') return P.family;
    return P.byId[id] || P.family;
  };
  App.pstyle = function (p) {
    if (typeof p === 'string') p = App.person(p);
    return '--c:' + p.color + ';--c-rgb:' + p.rgb + ';--c-ink:' + p.ink;
  };
  App.avatar = function (p, size, cls) {
    if (typeof p === 'string') p = App.person(p);
    size = size || 48;
    return '<span class="avatar ' + (cls || '') + '" style="' + App.pstyle(p) + ';width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size * 0.42) + 'px">' + (p.id === 'himack' ? '★' : p.name[0]) + '</span>';
  };
  App.dots = function (ids, size) {
    return '<span class="dots">' + ids.map(function (id) { return '<i style="' + App.pstyle(id) + (size ? ';width:' + size + 'px;height:' + size + 'px' : '') + '"></i>'; }).join('') + '</span>';
  };

  // ------------------------------------------------------------ weather (live HA)
  var COND = { 'clear-night': 'moon', clear: 'sun', sunny: 'sun', 'partlycloudy': 'partly', partlycloudy: 'partly', cloudy: 'cloud', 'cloudy': 'cloud', 'rainy': 'rain', rain: 'rain', 'pouring': 'rain', 'lightning': 'rain', 'snowy': 'cloud', 'fog': 'cloud', 'exceptional': 'sun', 'windy': 'cloud', humid: 'cloud' };
  var LABEL = { sun: 'Sunny', moon: 'Clear', partly: 'Partly cloudy', cloud: 'Overcast', rain: 'Rain' };
  function condIcon(cond) { return COND[cond] || 'cloud'; }
  App.condIcon = condIcon;
  // Calendar dates: HA sends all-day events as date-only strings ("YYYY-MM-DD"),
  // which Date() parses as UTC midnight and renders as 8 AM in Perth. Parse
  // them as local midnight instead; timed events keep their ISO datetime.
  App.parseCalDate = function (sd) {
    if (sd && /^\d{4}-\d{2}-\d{2}$/.test(sd)) {
      var p = sd.split('-');
      return new Date(+p[0], +p[1] - 1, +p[2]);
    }
    return sd ? new Date(sd) : null;
  };
  App.hourly = function (count) {
    var HA = window.HA, C = window.HACONFIG;
    // HA no longer exposes `forecast` on the weather entity state; ha.js
    // fetches it via the weather.get_forecasts service into HA.forecast.
    // The attribute remains as the demo-mode fallback.
    var f = (HA.forecast && HA.forecast.length ? HA.forecast : (HA.attr(C.today.weatherHourly, 'forecast') || []));
    var out = [], now = App.now();
    for (var i = 0; i < count && i < f.length; i++) {
      var dt = new Date(f[i].datetime || f[i].dt_iso || Date.now());
      if (dt < new Date(now - 45 * 60000)) continue; // skip past hours
      var label = i === 0 && App.sameDay(dt, now) ? 'Now' : ((dt.getHours() % 12 || 12) + (dt.getHours() >= 12 ? 'p' : 'a'));
      out.push({ h: dt.getHours(), t: Math.round(f[i].temperature), c: condIcon(f[i].condition), p: f[i].precipitation_probability || 0, label: label });
      if (out.length >= count) break;
    }
    return out;
  };
  App.weatherNow = function () {
    var HA = window.HA, C = window.HACONFIG;
    var cond = HA.state(C.today.weather) || 'unknown';
    var temp = HA.attr(C.today.weather, 'temperature');
    var hours = App.hourly(10);
    var hi = null, lo = null;
    hours.forEach(function (h) { if (hi === null || h.t > hi) hi = h.t; if (lo === null || h.t < lo) lo = h.t; });
    var rainAt = -1;
    for (var i = 0; i < hours.length; i++) if (hours[i].p >= 50) { rainAt = hours[i].h; break; }
    var summary, advice;
    // hours can be EMPTY on a live boot (no forecast attribute until the
    // first get_forecasts lands): never index it unguarded - the crash used
    // to bubble up through paintShellHead -> connect() -> HA.init's catch
    // and silently boot the frame into demo mode.
    if (hours.length && rainAt === hours[0].h) { summary = 'Rain around now'; advice = 'Umbrella weather'; }
    else if (rainAt > -1) { summary = 'Rain from ' + ((rainAt % 12 || 12) + (rainAt >= 12 ? ' PM' : ' AM')); advice = 'Grab a rain jacket'; }
    else { summary = temp < 15 ? 'Cool and clear' : 'Dry all day'; advice = temp < 15 ? 'Jacket weather' : 'Light layers'; }
    return { temp: Math.round(temp), cond: condIcon(cond), label: LABEL[condIcon(cond)] || 'Weather', hi: hi, lo: lo, summary: summary, advice: advice };
  };

  // ------------------------------------------------------------ router
  App.register = function (name, view) { App.views[name] = view; };
  function minuteKey() { return Math.floor(App.now().getTime() / 60000); }
  function build(name, opts) {
    var view = App.views[name];
    view.show($('#view-' + name), opts || {});
    view._built = true; view._dirty = false; view._min = minuteKey();
  }
  App.go = function (name, opts) {
    opts = opts || {};
    if (!App.views[name]) name = (window.HACONFIG && HACONFIG.profile().landing) || 'overview';
    // Profile-gated tabs (e.g. chores hidden on the Helen+Ian frame): refuse
    // the route entirely - hiding the nav button alone would still allow
    // navigation via a stale hash (challenger finding).
    var prof = window.HACONFIG && HACONFIG.profile();
    if (prof && prof.hideTabs && prof.hideTabs.indexOf(name) >= 0) name = prof.landing || 'overview';
    if (App.current && App.current !== name && App.views[App.current].hide) App.views[App.current].hide();
    App.$$('.view').forEach(function (v) { v.classList.toggle('is-active', v.dataset.view === name); });
    App.$$('.nav-item').forEach(function (b) { b.classList.toggle('is-active', b.dataset.go === name); });
    App.current = name;
    var view = App.views[name];
    if (!view._built || view._dirty || opts.rerender || (view.minutely && view._min !== minuteKey())) build(name, opts);
    else if (view.resume) view.resume($('#view-' + name));
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
  };
  function prebuild(name) {
    var el = $('#view-' + name), view = App.views[name];
    build(name);
    if (view.hide) view.hide();
    el.classList.add('is-warming');
    el.offsetHeight;
    el.classList.remove('is-warming');
  }
  var refreshTimer = null;
  function refreshStale(delay) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function next() {
      var name = Object.keys(App.views).filter(function (k) {
        var v = App.views[k];
        return k !== App.current && (!v._built || v._dirty);
      })[0];
      if (!name) return;
      prebuild(name);
      refreshTimer = setTimeout(next, 400);
    }, delay);
  }
  function markStale() {
    Object.keys(App.views).forEach(function (k) { if (k !== App.current) App.views[k]._dirty = true; });
    refreshStale(1500);
  }
  App.on('data', markStale);
  App.on('data', function () { App.applyNightTheme(); });
  App.on('minute', function () { App.applyNightTheme(); }); // hour-fallback + sunset-to-7am schedule when the sun entity is quiet
  App.on('mode', function () { App.applyBrightness(); });
  App.on('time', markStale);
  App.rerender = function () {
    if (App.current) App.views[App.current].show($('#view-' + App.current), { rerender: true });
  };

  // ------------------------------------------------------------ toasts (single, with undo)
  var toastTimer;
  App.toast = function (html, opts) {
    opts = opts || {};
    var box = $('#toasts');
    box.innerHTML = '';
    clearTimeout(toastTimer);
    var ms = opts.ms || 5000;
    var t = document.createElement('div');
    t.className = 'toast' + (opts.tone ? ' toast--' + opts.tone : '');
    t.style.setProperty('--ms', ms + 'ms');
    t.innerHTML = (opts.icon ? App.icon(opts.icon, 26) : '') + '<span class="toast-msg">' + html + '</span>' +
      (opts.undo ? '<button class="toast-undo">' + App.icon('undo', 22) + 'Undo</button>' : '');
    box.appendChild(t);
    t.classList.add('is-in');
    function kill() { t.remove(); }
    toastTimer = setTimeout(kill, ms);
    if (opts.undo) t.querySelector('.toast-undo').addEventListener('click', function () { clearTimeout(toastTimer); opts.undo(); kill(); });
  };

  // ------------------------------------------------------------ sheets (modal cards)
  App.sheet = function (html, opts) {
    opts = opts || {};
    var layer = $('#sheetLayer');
    layer.innerHTML = '<div class="sheet-scrim"></div><div class="sheet ' + (opts.cls || '') + '">' +
      '<button class="sheet-x" data-close aria-label="Close">' + App.icon('x', 28) + '</button>' + html + '</div>';
    layer.classList.add('is-open');
    function close() {
      if (!layer.classList.contains('is-open')) return;
      layer.classList.remove('is-open');
      if (opts.onClose) opts.onClose();
      layer.innerHTML = '';
    }
    App.closeSheet = close;
    layer.querySelector('.sheet-scrim').addEventListener('click', close);
    App.$$('[data-close]', layer).forEach(function (b) { b.addEventListener('click', close); });
    if (opts.onMount) opts.onMount(layer.querySelector('.sheet'), close);
    return close;
  };
  App.closeSheet = function () {};

  // ------------------------------------------------------------ dialogs (spec'd)
  // Centre-modal controller per the Living Room spec section 6: focus the
  // close button on open, trap Tab inside, make the underlying shell inert,
  // Escape closes, restore focus to the trigger on close. App.sheet stays
  // for legacy popups; room popups, the mode picker, household doorbell and
  // critical alerts use this.
  App.criticalAlertActive = false;
  App.closeDialog = function () {};
  App.dialog = function (html, opts) {
    opts = opts || {};
    var layer = $('#dialogLayer');
    var lastFocus = document.activeElement;
    App.closeDialog();
    layer.innerHTML = '<div class="dlg-scrim"></div><section class="dlg ' + (opts.cls || '') + '" role="dialog" aria-modal="true">' + html + '</section>';
    layer.classList.add('is-open');
    // Inert the shell behind the dialog (spec: modal covers nav and makes it inert)
    ['bottomNav', 'shellHead'].forEach(function (id) { var el = document.getElementById(id); if (el) el.setAttribute('inert', ''); });
    var viewsEl = document.querySelector('.views');
    if (viewsEl) viewsEl.setAttribute('inert', '');
    var dlg = layer.querySelector('.dlg');
    function onKey(e) {
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab') return;
      var f = App.$$('button, input, a[href], [tabindex]', dlg).filter(function (el) { return !el.disabled; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    function close() {
      if (!layer.classList.contains('is-open')) return;
      document.removeEventListener('keydown', onKey, true);
      layer.classList.remove('is-open');
      layer.innerHTML = '';
      ['bottomNav', 'shellHead'].forEach(function (id) { var el = document.getElementById(id); if (el) el.removeAttribute('inert'); });
      if (viewsEl) viewsEl.removeAttribute('inert');
      if (opts.onClose) opts.onClose();
      if (lastFocus && document.contains(lastFocus)) { try { lastFocus.focus(); } catch (e) { } }
    }
    App.closeDialog = close;
    layer.querySelector('.dlg-scrim').addEventListener('click', close);
    App.$$('[data-close]', dlg).forEach(function (b) { b.addEventListener('click', close); });
    if (opts.onMount) opts.onMount(dlg, close);
    document.addEventListener('keydown', onKey, true);
    var c = dlg.querySelector('.dlg-x') || App.$$('button, input', dlg)[0];
    if (c) { try { c.focus(); } catch (e) { } }
    return close;
  };

  App.centerOf = function (el) {
    var stage = $('#stage').getBoundingClientRect(), r = el.getBoundingClientRect(), k = stage.width / 1280;
    return { x: (r.left + r.width / 2 - stage.left) / k, y: (r.top + r.height / 2 - stage.top) / k };
  };

  // ------------------------------------------------------------ press-and-hold
  App.hold = function (el, ms, cb) {
    var t = null;
    el.style.setProperty('--hold', ms + 'ms');
    el.addEventListener('pointerdown', function () {
      if (cb.enabled && !cb.enabled()) return;
      el.classList.add('is-holding');
      t = setTimeout(function () { t = null; el.classList.remove('is-holding'); cb.done(); }, ms);
    });
    function cancel(e) {
      if (!t) return;
      clearTimeout(t); t = null;
      el.classList.remove('is-holding');
      if (cb.cancel && e.type === 'pointerup') cb.cancel();
    }
    el.addEventListener('pointerup', cancel);
    el.addEventListener('pointerleave', cancel);
    el.addEventListener('pointercancel', cancel);
  };

  // ------------------------------------------------------------ night theme
  // ONE predicate for "it is night", consulted by the theme classes, the
  // idle-overlay choice (chooseIdleMode), the dimmer (nightDim) and the
  // night clock - no drift. Resolution order per the Living Room spec:
  //   1. manual Sleep (persisted per frame; a schedule change must never
  //      override it - "Night mode won't turn off" class bugs die here)
  //   2. profile quiet-hours schedule, when configured (none do today; if
  //      one ever defines quietHours it wins over the fixed wake below)
  //   3. automatic schedule: night starts at sunset (sun.sun below_horizon)
  //      and ends at a fixed 07:00 local, all year - summer sunrise ~05:00
  //      must never end it early. Hour fallback when the entity is missing
  //      (boot race, HA offline)
  // Manual Sleep is a deliberate, temporary state, never a permanent one:
  // it expires at min(next 07:00 after it was set, set-time + 4h), so an
  // accidental or test tap can never hold a frame out of auto mode
  // silently (2026-11-15: a 16:31 test tap held helen_ian in night mode
  // for 17 hours past the user's restore request). The expiry lives in
  // the nightOverride() GETTER so every consumer sees it -
  // isNightThemeActive short-circuits for non-nightMode profiles, but
  // their Wind down button still writes the override (challenger P0).
  // Legacy overrides written before this change carry no timestamp and
  // are treated as expired immediately (never persist silently).
  // Timestamps use App.now() (frame clock) for consistency with the
  // 07:00 wake, never raw Date.now().
  var MANUAL_SLEEP_MAX_MS = 4 * 60 * 60 * 1000;
  function sleepOverrideExpired(now) {
    try {
      var at = parseInt(localStorage.getItem('hq-night-sleep-at'), 10);
      if (!isFinite(at)) return true; // missing or unparsable stamp = expired
      var next7 = new Date(at);
      next7.setHours(WAKE_HOUR, 0, 0, 0);
      if (next7.getTime() <= at) next7.setDate(next7.getDate() + 1); // strictly after set-time
      var limit = Math.min(next7.getTime(), at + MANUAL_SLEEP_MAX_MS);
      if (now < limit) return false;
      localStorage.removeItem('hq-night-override');
      localStorage.removeItem('hq-night-sleep-at');
      return true;
    } catch (e) { return false; }
  }
  App.sleepOverrideExpiresAt = function () {
    try {
      var at = parseInt(localStorage.getItem('hq-night-sleep-at'), 10);
      if (!isFinite(at)) return null;
      var next7 = new Date(at);
      next7.setHours(WAKE_HOUR, 0, 0, 0);
      if (next7.getTime() <= at) next7.setDate(next7.getDate() + 1);
      return Math.min(next7.getTime(), at + MANUAL_SLEEP_MAX_MS);
    } catch (e) { return null; }
  };
  App.nightOverride = function (v) {
    try {
      if (v === undefined) {
        var ov = localStorage.getItem('hq-night-override') || null;
        if (ov === 'sleep' && sleepOverrideExpired(App.now().getTime())) return null;
        return ov;
      }
      if (v === null) {
        localStorage.removeItem('hq-night-override');
        localStorage.removeItem('hq-night-sleep-at');
      } else {
        localStorage.setItem('hq-night-override', v);
        if (v === 'sleep') localStorage.setItem('hq-night-sleep-at', String(App.now().getTime()));
      }
    } catch (e) { }
    if (v !== undefined) App.applyNightTheme();
    return v;
  };
  App.autoNight = function () {
    var prof = window.HACONFIG && HACONFIG.profile();
    var qh = prof && prof.quietHours;
    if (qh && typeof qh.start === 'number' && typeof qh.end === 'number') {
      var h = App.now().getHours();
      return qh.start <= qh.end ? (h >= qh.start && h < qh.end) : (h >= qh.start || h < qh.end);
    }
    var h = App.now().getHours();
    var sun = HA.state('sun.sun');
    // Fixed wake at WAKE_HOUR, all year: h < WAKE_HOUR holds night through
    // summer pre-dawn above-horizon mornings (Perth sunrise ~05:00 must not
    // end it early). The h >= 12 guard separates evening below_horizon
    // (night) from winter MORNING below_horizon after 07:00 (day) - Perth
    // sunset is never before ~17:15, so noon is a safe split.
    return h < WAKE_HOUR || (sun === 'below_horizon' && h >= 12) ||
      (sun === null || sun === 'unavailable' || sun === 'unknown' ? App.isNight() : false);
  };
  App.isNightThemeActive = function () {
    var HC = window.HACONFIG;
    if (!HC) return false;
    var prof = HC.profile();
    if (!prof.nightMode) return false;
    var ov = App.nightOverride();
    if (ov === 'sleep') return true;
    return App.autoNight();
  };

  // Which idle overlay belongs on screen right now. Single source for BOTH
  // the idle-entry decision (onIdleTick) and re-evaluation while already
  // idle (applyNightTheme): a frame that idled into the night clock at
  // sunset must flip to the ambient overlay at the fixed 07:00 wake - the
  // decision was
  // previously made once at idle-entry and never revisited, so the red
  // clock stuck on all morning ("night mode won't turn off").
  App.chooseIdleMode = function () {
    return (App.isNightThemeActive() || App.isNight()) ? 'night' : 'ambient';
  };

  App.applyNightTheme = function () {
    App.nightOverride(); // expire stale manual sleeps for EVERY profile (isNightThemeActive short-circuits on non-nightMode ones)
    var isNight = App.isNightThemeActive();
    document.documentElement.classList.toggle('night-theme', isNight);
    document.getElementById('stage').classList.toggle('night-theme', isNight);
    // Re-evaluate an ALREADY-IDLE overlay: sunrise retires the red clock,
    // sunset retires the photo screensaver. Only the idle modes reconcile
    // here; day and nightdash stay user-driven (challenger: extending this
    // to nightdash would fight the tap-to-peek interaction).
    if (App.mode === 'night' || App.mode === 'ambient') {
      var wanted = App.chooseIdleMode();
      if (wanted !== App.mode) App.setMode(wanted);
    }
    App.applyBrightness();
  };

  // ------------------------------------------------------------ design concept (theme)
  // Profile and theme are ORTHOGONAL per the Living Room spec: a theme switch
  // changes tokens only - never profile, rooms, night state or control
  // target. Resolution: user pick (localStorage, per device) > ?design= (dev)
  // > profile.design (default on reset) > studio. The inline <head> script
  // applies the same order before first paint.
  App.applyDesign = function (d) {
    if (d === undefined) {
      var q = new URLSearchParams(location.search).get('design');
      var pick = null;
      try { pick = localStorage.getItem('hq-design'); } catch (e) { }
      var prof = window.HACONFIG && HACONFIG.profile();
      d = (q && /^(aurora|gallery|studio)$/.test(q)) ? q
        : (pick && /^(aurora|gallery|studio)$/.test(pick) ? pick
          : ((prof && prof.design) || 'studio'));
    }
    if (!/^(aurora|gallery|studio)$/.test(d)) d = 'studio';
    if (d !== document.documentElement.dataset.design) document.documentElement.dataset.design = d;
    return d;
  };
  App.setDesign = function (d) {
    if (!/^(aurora|gallery|studio)$/.test(d)) return App.applyDesign();
    try { localStorage.setItem('hq-design', d); } catch (e) { }
    var applied = App.applyDesign(d);
    // The bedroom room page is STRUCTURAL per design (aurora/gallery/studio
    // compositions differ, not just palettes), so a theme switch repaints it.
    App.emit('design', applied);
    return applied;
  };

  // ------------------------------------------------------------ frame brightness
  // Real backlight control via the kiosk APK bridge (window.Frame.brightness,
  // float 0.01-1.0; note -1.0 would restore the system default - never sent).
  // No-op in dev browsers and demo mode. Per-frame prefs in localStorage as
  // integer percent 1-100. Night brightness applies whenever the night theme
  // is active OR the night/nightdash idle overlays are up (every frame after
  // 22:00); day brightness otherwise.
  var BRIGHT_DEFAULT = { day: 100, night: 85 };
  function brightPref(kind) {
    var v = parseInt((localStorage.getItem('hq-brightness-' + kind) || ''), 10);
    return (v >= 1 && v <= 100) ? v : BRIGHT_DEFAULT[kind];
  }
  App.brightnessLevel = function (kind) { return brightPref(kind); };
  App.brightnessSet = function (kind, pct) {
    var p = Math.max(1, Math.min(100, Math.round(pct)));
    localStorage.setItem('hq-brightness-' + kind, String(p));
    App.applyBrightness();
    return p;
  };
  App.nightDim = function () {
    return App.isNightThemeActive() || App.mode === 'night' || App.mode === 'nightdash';
  };
  var lastBright = null;
  App.applyBrightness = function () {
    if (!window.Frame || !window.Frame.brightness) return;
    var pct = App.nightDim() ? brightPref('night') : brightPref('day');
    if (pct === lastBright) return; // 'data' fires every ~600 ms; only push real changes to the bridge
    lastBright = pct;
    try { window.Frame.brightness(pct / 100); } catch (e) { }
  };

  // ------------------------------------------------------------ profile nav
  // The bottom navigation is PROFILE-DRIVEN (Living Room spec section 5):
  // household frames get Overview/Rooms/Calendar/Lights/Aircon/Security/More;
  // bedroom frames get the bedside five. hideTabs (e.g. helen_ian hides
  // chores) removes an item from BOTH nav and the More grid.
  var NAV_META = {
    overview: { icon: 'home', label: 'Overview' },
    rooms: { icon: 'door', label: 'Rooms' },
    calendar: { icon: 'calendar', label: 'Calendar' },
    lights: { icon: 'bulb', label: 'Lights' },
    aircon: { icon: 'thermo', label: 'Aircon' },
    security: { icon: 'shield', label: 'Security' },
    more: { icon: 'sliders', label: 'More' },
    bedroom: { icon: 'heart', label: 'My room' },
    home: { icon: 'calendar', label: 'Today' },
    photos: { icon: 'photo', label: 'Photos' },
    music: { icon: 'music', label: 'Music' }
  };
  App.applyProfileNav = function () {
    var prof = window.HACONFIG && HACONFIG.profile();
    var nav = (prof && prof.nav) || ['overview', 'rooms', 'calendar', 'lights', 'aircon', 'security', 'more'];
    var hide = (prof && prof.hideTabs) || [];
    var box = $('#bottomNav');
    if (!box) return;
    box.innerHTML = nav.filter(function (id) { return hide.indexOf(id) < 0 && NAV_META[id] && App.views[id]; }).map(function (id) {
      var m = NAV_META[id];
      return '<button class="nav-item" data-go="' + id + '" aria-label="' + m.label + '">' + App.icon(m.icon, 24) + '<span>' + m.label + '</span></button>';
    }).join('');
    App.$$('.nav-item', box).forEach(function (b) { b.classList.toggle('is-active', b.dataset.go === App.current); });
  };

  // ------------------------------------------------------------ modes: day / ambient / night
  App.setMode = function (m) {
    var stage = $('#stage');
    if (m !== App.mode) {
      // Transition ring buffer for on-frame diagnosis (devtools: App.modeLog)
      (App.modeLog = App.modeLog || []).push({ t: Date.now(), from: App.mode, to: m });
      if (App.modeLog.length > 20) App.modeLog.shift();
    }
    App.mode = m;
    stage.dataset.mode = m;
    App.emit('mode', m);
  };

  // ------------------------------------------------------------ idle
  App.idle = { home: 60, ambient: 120 };
  var idleSec = 0;
  // Idle return target is the PROFILE LANDING, not a hard-coded 'home':
  // bedroom frames (landing: 'room') must fall back to their Room after a
  // stray tap-and-walk-away, not to the household overview. This was the
  // "boots to #home" bug - the landing correction ran, then the idle timer
  // navigated back to home 60 s later.
  function idleTarget() {
    var p = HACONFIG.profile && HACONFIG.profile();
    return (p && p.landing) || 'home';
  }
  // Idle suspends while any modal layer is open or an unacknowledged critical
  // alert is visible (Living Room spec section 9): a half-finished adjustment
  // is never thrown away, and the timer does not accumulate behind the modal.
  App.isIdleSuspended = function () {
    return App.criticalAlertActive ||
      $('#dialogLayer').classList.contains('is-open') ||
      $('#sheetLayer').classList.contains('is-open') ||
      $('#takeover').classList.contains('is-open');
  };
  function onIdleTick() {
    if (App.isIdleSuspended()) return; // freeze: no accumulation behind modals
    idleSec++;
    var blocked = $('#takeover').classList.contains('is-open');
    // nightdash (tap-to-peek on frames without nightMode) returns to the
    // overlay the CURRENT conditions demand - hard-coded 'night' would send
    // a frame to the red clock after sunrise (challenger P2).
    if (App.mode === 'nightdash' && idleSec >= 20) { App.setMode(App.chooseIdleMode()); return; }
    if (App.mode !== 'day' || blocked) return;
    if (idleSec === App.idle.home && App.current !== idleTarget() && App.current !== 'photos') { App.closeSheet(); App.go(idleTarget()); }
    // Night-time idle returns to the sleep clock after 30 s (spec section 9:
    // "after a deliberate night wake, return to the night clock after 30
    // seconds idle"). Daytime keeps the normal 120 s ambient timer.
    var amb = App.isNightThemeActive() ? 30 : App.idle.ambient;
    if (idleSec >= amb) {
      App.go(idleTarget());
      App.setMode(App.chooseIdleMode());
    }
  }
  App.resetIdle = function () { idleSec = 0; };

  // ------------------------------------------------------------ stage scaling (desktop preview only)
  function fit() {
    var s = Math.min(window.innerWidth / 1280, window.innerHeight / 800);
    $('#stage').style.transform = Math.abs(s - 1) < 0.01 ? '' : 'scale(' + s + ')';
  }

  // ------------------------------------------------------------ clock tick
  var lastMin = -1, beatCount = 0;
  function tick() {
    var n = App.now();
    App.emit('second', n);
    if (n.getMinutes() !== lastMin) {
      lastMin = n.getMinutes();
      $('#headClock').textContent = App.fmt.time(n, false) + ' ' + App.fmt.ampm(n);
      $('#headDate').textContent = App.fmt.day(n) + ', ' + App.fmt.month(n) + ' ' + n.getDate();
      App.emit('minute', n);
    }
    // Heartbeat every 30 s, UNCONDITIONAL of HA status: it proves the JS
    // loop itself is alive, so the watchdog can tell a hung WebView from a
    // lost HA connection. The bridge writes elapsedRealtime to a file the
    // root cron watchdog reads.
    if (++beatCount >= 30) {
      beatCount = 0;
      if (window.Frame && window.Frame.heartbeat) { try { window.Frame.heartbeat(); } catch (e) { } }
    }
    onIdleTick();
  }

  // ------------------------------------------------------------ shell header
  // Header is part of the shell (spec section 2): identity, clock/date,
  // outdoor weather, connection, settings. Refreshed on data/status/minute.
  function paintShellHead() {
    var prof = (window.HACONFIG && HACONFIG.profile()) || { name: 'Home' };
    $('#shName').textContent = prof.name || 'Home';
    $('#shSub').textContent = prof.kind === 'bedroom' ? 'YOUR LITTLE CORNER OF HOME' : 'AROUND THE HOUSE';
    var w = App.weatherNow();
    $('#shWx').innerHTML = App.icon(w.cond, 24) + '<b class="num">' + w.temp + '\u00B0</b><span>' + App.esc(w.label) + '</span>';
    var st = window.HA && HA.status;
    $('#shConn').innerHTML = st === 'live' ? '<i class="pulse"></i>Live'
      : st === 'demo' ? 'Demo data'
      : st === 'connecting' ? 'Connecting'
      : '<i class="pulse" style="background: var(--alert)"></i>Offline \u00B7 last data';
  }
  App.on('ready', paintShellHead);
  App.on('data', paintShellHead);
  App.on('ha-status', paintShellHead);
  App.on('minute', paintShellHead);

  // ------------------------------------------------------------ boot
  App.start = function () {
    fit();
    window.addEventListener('resize', fit);
    var nav = $('#bottomNav');
    nav.addEventListener('pointerdown', function (e) {
      var b = e.target.closest('[data-go]');
      if (b && e.button === 0) App.go(b.dataset.go);
    });
    nav.addEventListener('click', function (e) {
      var b = e.target.closest('[data-go]');
      if (b && e.detail === 0) App.go(b.dataset.go);
    });
    document.addEventListener('pointerdown', App.resetIdle, true);
    window.addEventListener('hashchange', function () { App.go(location.hash.slice(1)); });
    App.applyDesign();
    // Landing view is profile-driven: household frames open on Overview,
    // bedroom frames on their Room.
    var landing = (HACONFIG.profile && HACONFIG.profile().landing) || 'overview';
    App.go(location.hash.slice(1) || landing);
    tick();
    setInterval(tick, 1000);
    $('#headSet').innerHTML = App.icon('sliders', 26);
    $('#headSet').addEventListener('click', function () {
      var prof = (window.HACONFIG && HACONFIG.profile()) || {};
      var kindLabel = prof.kind === 'bedroom' ? 'Bedroom' : 'Living Room';
      var designs = [['aurora', 'Aurora'], ['gallery', 'Gallery'], ['studio', 'Studio']];
      var cur = App.applyDesign();
      var sleeping = App.nightOverride() === 'sleep';
      // Show the ACTUAL expiry, not a generic ceiling: at 23:00 the 4-hour
      // cap (03:00) beats the next-07:00 rule, and the copy must match the
      // chip on the night clock.
      var sleepExp = sleeping ? App.sleepOverrideExpiresAt() : null;
      var sleepPolicy = sleeping
        ? 'Sleeping now (manual) \u00B7 clears at ' + (sleepExp ? App.fmt.time(new Date(sleepExp), false) + ' ' + App.fmt.ampm(new Date(sleepExp)) : 'the next wake')
        : 'Automatic \u00B7 ' + (prof.quietHours ? 'quiet hours' : 'sunset to 7:00 AM') + '. Fixed wake, all year.';
      var d = App.brightnessLevel('day'), n = App.brightnessLevel('night');
      var close = App.sheet(
        '<div class="set-sheet">' +
        '<div class="label">Display settings \u00B7 ' + kindLabel + '</div>' +
        '<div class="label">Design concept</div>' +
        '<div class="seg set-designs">' + designs.map(function (x) { return '<button data-setdesign="' + x[0] + '" class="' + (cur === x[0] ? 'is-on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div>' +
        '<div class="label">Night</div>' +
        '<div class="set-row set-nightrow">' +
        '<span class="set-policy">' + sleepPolicy + '</span>' +
        '<button class="btn ' + (sleeping ? '' : 'btn--solid') + '" data-nightauto>Auto</button>' +
        '<button class="btn ' + (sleeping ? 'btn--solid' : '') + '" data-nightsleep>Sleep now</button>' +
        '</div>' +
        '<div class="label">Day brightness</div>' +
        '<div class="set-row"><input type="range" min="1" max="100" value="' + d + '" id="setDay"><span class="num" id="setDayV">' + d + '%</span></div>' +
        '<div class="label">Night brightness</div>' +
        '<div class="set-row"><input type="range" min="1" max="100" value="' + n + '" id="setNight"><span class="num" id="setNightV">' + n + '%</span></div>' +
        '<small class="set-note">Per frame. Night applies while it is night (manual Sleep, quiet hours or sunset to 7:00 AM), on the night screen and the red clock; day otherwise.</small>' +
        '<div class="ac-sheet-actions"><button class="rz-act rz-stop" data-setclose>Close</button></div></div>',
        {
          onMount: function (sheet) {
            function hook(id, kind, out) {
              var r = sheet.querySelector(id);
              r.addEventListener('input', function () {
                var stored = App.brightnessSet(kind, +r.value);
                sheet.querySelector(out).textContent = stored + '%';
                r.value = stored;
              });
            }
            hook('#setDay', 'day', '#setDayV');
            hook('#setNight', 'night', '#setNightV');
            App.$$('[data-setdesign]', sheet).forEach(function (b) {
              b.addEventListener('click', function () {
                App.setDesign(b.dataset.setdesign);
                App.$$('[data-setdesign]', sheet).forEach(function (x) { x.classList.toggle('is-on', x === b); });
              });
            });
            sheet.querySelector('[data-nightauto]').addEventListener('click', function () {
              App.nightOverride(null); sheet.querySelector('[data-nightauto]').classList.add('btn--solid');
              sheet.querySelector('[data-nightsleep]').classList.remove('btn--solid');
            });
            sheet.querySelector('[data-nightsleep]').addEventListener('click', function () {
              App.nightOverride('sleep'); sheet.querySelector('[data-nightsleep]').classList.add('btn--solid');
              sheet.querySelector('[data-nightauto]').classList.remove('btn--solid');
            });
            sheet.querySelector('[data-setclose]').addEventListener('click', close);
          }
        });
    });
    App.applyProfileNav();
    App.emit('ready');
    refreshStale(1500);
  };
  document.addEventListener('DOMContentLoaded', function () { App.start(); });
})();
