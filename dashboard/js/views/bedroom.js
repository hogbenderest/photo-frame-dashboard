// Bedroom: the finalised bedside composition (the alternative repo's Helen +
// Ian concepts, ported as-is and bound to real HA data). Three structural
// theme variants chosen by html[data-design] - aurora / gallery / studio -
// NOT just palettes. Single-room profiles render the concept exactly;
// multi-room bedroom profiles (study) append compact control sections for
// the extra rooms below the hero composition.
(function () {
  'use strict';
  var C = window.HACONFIG, HA = window.HA, $ = App.$;
  var V = { el: null, design: null };

  // ------------------------------------------------------------ data
  function initials() {
    var words = (C.profile().name || 'Home').split(/\s+/);
    var l = words.map(function (w) { return w.charAt(0); }).filter(function (c) { return /[A-Za-z]/.test(c); });
    return l.join(' + ');
  }
  function greetingWord() {
    var h = App.now().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }
  function dateKicker() {
    var n = App.now();
    return App.fmt.day(n).toUpperCase() + ' / ' + App.fmt.month(n).toUpperCase() + ' ' + n.getDate();
  }
  function clockHTML() {
    var n = App.now();
    return App.fmt.time(n, false) + '<span>' + App.fmt.ampm(n) + '</span>';
  }
  function design() {
    return document.documentElement.dataset.design || 'studio';
  }
  // Climate: the room's AirTouch zone (or standalone climate on Front Lounge).
  function climateData(key) {
    var def = C.rooms[key];
    var z = def.aircon ? C.aircon.zones[def.aircon] : null;
    var cl = z ? z.climate : def.climate;
    if (!cl || HA.unavailable(cl)) return { temp: null, badge: 'Unavailable', ok: false, line: 'Sensor offline', key: key };
    var cur = HA.attr(cl, 'current_temperature');
    var tgt = HA.attr(cl, 'temperature');
    var act = HA.attr(cl, 'hvac_action');
    var on = HA.state(cl) === 'fan_only';
    var badge = act === 'cooling' ? 'Cooling' : act === 'heating' ? 'Heating' : on ? 'Fan only' : 'Idle';
    return {
      temp: cur !== null ? Math.round(cur) : null, tgt: tgt, badge: badge, ok: true, key: key,
      line: 'Room ' + (cur !== null ? Math.round(cur) + '\u00B0' : '--') + ' \u00B7 Target ' + (tgt !== null ? tgt + '\u00B0' : '--')
    };
  }
  function lightsData(key) {
    var ls = C.rooms[key].lights || [];
    var on = ls.filter(function (l) { return HA.on(l.id); });
    var strip = ls.filter(function (l) { return l.brightness && HA.on(l.id); })[0];
    var pct = strip ? Math.round((HA.attr(strip.id, 'brightness') || 255) / 2.55) : null;
    return {
      on: on.length, total: ls.length, anyOn: on.length > 0, pct: pct,
      line: on.length ? (on.length + ' of ' + ls.length + ' on' + (pct ? ' \u00B7 ' + pct + '%' : '')) : 'Tap to set the mood'
    };
  }
  function nextEvent() {
    return (App.calendarLoad ? App.calendarLoad() : Promise.resolve([])).then(function (ev) {
      return ev && ev.length ? ev[0] : null;
    });
  }

  // ------------------------------------------------------------ tiles
  function esc(s) { return App.esc(String(s == null ? '' : s)); }
  function weatherTile() {
    var w = App.weatherNow();
    var set = HA.state(C.today.sunset);
    var h = w.hi !== null ? w.hi : '--', lo = w.lo !== null ? w.lo : '--';
    return '<section class="tile weather">' +
      '<div class="weather-art" aria-hidden="true"><i class="sun-disc"></i><i class="cloud"></i></div>' +
      '<div class="weather-value num">' + w.temp + '<span>\u00B0</span></div>' +
      '<div class="weather-copy"><strong>' + esc(w.summary) + '.</strong><span>North Perth \u00B7 ' + esc(w.label) + '</span></div>' +
      '<div class="weather-bottom"><span>H ' + h + '\u00B0 &nbsp; L ' + lo + '\u00B0</span><span>Sunset ' + (set ? App.fmt.hour(new Date(set)) : '--') + ' ' + App.icon('sunset', 18) + '</span></div>' +
      '</section>';
  }
  function tempTile(key) {
    var d = climateData(key);
    // Multi-room profiles name each tile by its room; single rooms keep the
    // concept's "ROOM CLIMATE".
    var multi = (C.profile().rooms || []).length > 1;
    var head = multi ? (C.rooms[key].name + ' CLIMATE').toUpperCase() : 'ROOM CLIMATE';
    return '<button class="tile climate" data-key="' + key + '" data-dialog="climate">' +
      '<div class="tile-top"><span>' + App.icon('thermo', 18) + ' ' + head + '</span>' + badge(d.badge) + '</div>' +
      '<div class="temperature num">' + (d.temp !== null ? d.temp : '--') + '<span>\u00B0</span></div>' +
      '<div class="tile-bottom"><div><strong>' + (d.ok ? 'Just right.' : 'Check the unit') + '</strong><span>' + esc(d.line) + '</span></div>' + arrow() + '</div>' +
      '</button>';
  }
  function lightTile(key) {
    var d = lightsData(key);
    return '<button class="tile lighting" data-key="' + key + '" data-dialog="lights">' +
      '<div class="tile-top"><span>' + App.icon('bulb', 18) + ' ' + (C.rooms[key].name || 'BEDSIDE').toUpperCase() + ' LIGHTS</span><span class="switch' + (d.anyOn ? ' on' : '') + '" aria-hidden="true"></span></div>' +
      '<div class="lamp-art" aria-hidden="true"><i></i><b></b></div>' +
      '<div class="tile-bottom"><div><strong>' + (d.anyOn ? 'A softer start.' : 'Lights are off.') + '</strong><span>' + esc(d.line) + '</span></div>' + arrow() + '</div>' +
      '</button>';
  }
  function eventTile(ev) {
    var ini = initials().split(' + ');
    return '<button class="tile event" data-dialog="event">' +
      '<div class="tile-top"><span>' + App.icon('calendar', 18) + ' COMING UP</span>' + (ev && ev.start ? '<span class="event-time num">' + App.fmt.hour(ev.start) + '</span>' : '') + '</div>' +
      '<h2 class="serif">' + (ev ? esc(ev.title).replace(/\s+/g, '<br>') : 'A clear day<br>ahead.') + '</h2>' +
      '<div class="tile-bottom"><span>' + (ev ? esc(ev.loc || ' ') : 'Nothing scheduled') + '</span>' +
      (ev ? '<span class="avatar-pair">' + ini.map(function (i) { return '<b>' + esc(i) + '</b>'; }).join('') + '</span>' : '') + '</div>' +
      '</button>';
  }
  function musicTile() {
    var sp = C.music.defaultSpeaker;
    var st = HA.state(sp);
    var playing = st === 'playing';
    var title = playing ? (HA.attr(sp, 'media_title') || 'Now playing') : 'Slow mornings';
    return '<button class="tile mini-music" data-dialog="music">' +
      '<span class="album-art" aria-hidden="true"></span>' +
      '<span><small>A LITTLE BACKGROUND MUSIC</small><strong>' + esc(title) + '</strong>' +
      '<em>' + (playing ? 'Playing' : st === 'paused' ? 'Paused' : 'Ready when you are') + ' \u00B7 ' + esc(HA.name(sp)) + '</em></span>' +
      '<span class="play-circle">' + App.icon(playing ? 'pause' : 'play', 16) + '</span>' +
      '</button>';
  }
  function photoTile() {
    var url = App.framePhoto ? App.framePhoto() : null;
    return '<button class="tile photo-card" data-dialog="photos">' +
      (url ? '<img src="' + esc(url) + '" alt="From your frame album">' : '<span class="photo-empty">' + App.icon('photo', 40) + '</span>') +
      '<span class="photo-caption">A moment of quiet.<small>FROM YOUR FRAME ALBUM ' + App.icon('right', 18) + '</small></span>' +
      '</button>';
  }
  function badge(t) { return '<span class="badge small">' + esc(t) + '</span>'; }
  function arrow() { return '<span class="round-arrow">' + App.icon('right', 16) + '</span>'; }

  // ------------------------------------------------------------ compositions
  function auroraHTML(key, ev) {
    return '<div class="bed-aurora">' +
      '<section class="greeting"><div><p class="eyebrow">' + App.fmt.day(App.now()).toUpperCase() + ' FEELS GOOD</p>' +
      '<h1>' + greetingWord() + ', <em class="serif">you two.</em></h1></div>' +
      '<div class="small-clock num">' + clockHTML() + '</div></section>' +
      '<div class="aurora-grid">' + weatherTile() + tempTile(key) + lightTile(key) + photoTile() + eventTile(ev) + musicTile() + '</div></div>';
  }
  function galleryHTML(key, ev) {
    var url = App.framePhoto ? App.framePhoto() : null;
    return '<div class="bed-gallery">' +
      '<section class="gallery-hero">' +
      (url ? '<img src="' + esc(url) + '" alt="From your frame album">' : '') +
      '<div class="gallery-location">' + App.icon('pin', 15) + ' YOUR FRAME ALBUM</div>' +
      '<div class="gallery-greeting"><p class="eyebrow">MAKE ROOM FOR A SLOW MORNING</p>' +
      '<h1 class="num">' + clockHTML() + '</h1><p>' + App.fmt.day(App.now()) + ', ' + App.fmt.month(App.now()) + ' ' + App.now().getDate() + '</p>' +
      '<span class="hero-rule"></span><h2 class="serif">Home is a feeling.</h2></div>' +
      '</section>' +
      '<aside class="gallery-sidebar">' +
      '<div class="gallery-title"><p class="eyebrow">YOUR ROOM, AT A GLANCE</p><h2 class="serif">Settle in.</h2></div>' +
      '<button class="gallery-weather">' + App.icon('sun', 22) + '<strong class="num">' + App.weatherNow().temp + '\u00B0</strong>' +
      '<span>' + App.weatherNow().label + ' in North Perth<small>' + App.weatherNow().summary + '</small></span>' + arrow() + '</button>' +
      '<div class="gallery-controls">' + tempTile(key) + lightTile(key) + '</div>' +
      eventTile(ev) + musicTile() +
      '</aside></div>';
  }
  function studioHTML(key, ev) {
    var time = ev && ev.start ? App.fmt.hour(ev.start).replace(/ (AM|PM)/, '<br>$1') : 'Take it<br>easy';
    return '<div class="bed-studio">' +
      clockPanel(ev) +
      '<div class="studio-right">' + weatherTile() + tempTile(key) + lightTile(key) + eventTile(ev) + '</div>' +
      '<div class="studio-bottom">' + musicTile() +
      '<button class="studio-note" data-dialog="event"><span class="note-star" aria-hidden="true">\u2733</span>' +
      '<span>Less rush.<br><strong>More coffee.</strong></span>' +
      '<span class="num">' + time + '</span></button>' +
      '</div></div>';
  }
  function clockPanel(ev) {
    return '<section class="studio-clock"><div class="studio-kicker">' + dateKicker() + ' <span>' + esc(initials()) + '</span></div>' +
      '<h1>Make yourself<br><em class="serif">at home.</em></h1>' +
      '<div class="giant-clock num">' + clockHTML() + '</div>' +
      '<div class="studio-sun" aria-hidden="true">' + App.icon('sun', 160) + '</div>' +
      '<button class="studio-sleep" data-dialog="sleep">' + App.icon('moon', 18) + ' <span>Wind down</span> ' + App.icon('right', 18) + '</button>' +
      '</section>';
  }
  // Multi-room bedroom profiles (the study frame: study + upstairs landing):
  // one integrated compact composition - every room's controls visible at
  // once, no scrolling. The concepts do not govern this case; the studio
  // structure is used for all three designs here (the clock panel and note
  // are token-themed, so each design still reads correctly).
  function studioMultiHTML(ids, ev) {
    return '<div class="bed-studio bed-multi">' +
      clockPanel(ev) +
      '<div class="studio-right">' + weatherTile() + tempTile(ids[0]) + lightTile(ids[0]) + tempTile(ids[1]) + '</div>' +
      '<div class="studio-bottom studio-bottom--multi">' + lightTile(ids[1]) + musicTile() +
      '<button class="studio-note studio-note--multi" data-dialog="event"><span class="note-star" aria-hidden="true">\u2733</span>' +
      '<span><strong>' + (ev ? esc(ev.title) : 'A clear day ahead.') + '</strong><br>' + (ev && ev.start ? App.fmt.hour(ev.start) : 'nothing scheduled') + '</span>' +
      '</button>' +
      '</div></div>';
  }

  // extra rooms (study frame): compact control rows, same dialogs

  // ------------------------------------------------------------ dialogs
  function eventDialog(ev) {
    if (!ev) return;
    App.dialog(
      '<button class="icon-btn dlg-x" data-close aria-label="Close">' + App.icon('x', 26) + '</button>' +
      '<header class="dlg-head"><h2 id="dlgTitle">' + esc(ev.title) + '</h2><p>' + App.fmt.day(ev.start) + ', ' + App.fmt.hour(ev.start) + (ev.loc ? '' : '') + '</p></header>' +
      '<div class="dlg-body atn-list">' + (ev.loc ? '<div class="atn-row">' + App.icon('pin', 26) + '<span>' + esc(ev.loc) + '</span></div>' : '') + '</div>' +
      '<footer class="dlg-foot"><span class="dlg-footnote"></span><button class="btn btn--solid" data-close><span>Done</span></button></footer>',
      { cls: 'dlg--attention' });
  }
  function forecastDialog() {
    var w = App.weatherNow();
    App.dialog(
      '<button class="icon-btn dlg-x" data-close aria-label="Close">' + App.icon('x', 26) + '</button>' +
      '<header class="dlg-head"><h2 id="dlgTitle">' + esc(w.summary) + '.</h2><p>North Perth \u00B7 forecast</p></header>' +
      '<div class="dlg-body atn-list">' + App.hourly(6).map(function (h) {
        return '<div class="atn-row">' + App.icon(h.c, 26) + '<span>' + h.label + ' \u00B7 <b class="num">' + h.t + '\u00B0</b>' + (h.p >= 50 ? ' \u00B7 rain likely' : '') + '</span></div>';
      }).join('') + '</div>' +
      '<footer class="dlg-foot"><span class="dlg-footnote"></span><button class="btn btn--solid" data-close><span>Done</span></button></footer>',
      { cls: 'dlg--attention' });
  }

  // ------------------------------------------------------------ paint
  function paint(el) {
    var ids = (C.profile().rooms || []);
    var id0 = ids[0];
    var d = design();
    nextEvent().then(function (ev) {
      if (App.current !== 'bedroom') return;
      // Multi-room profiles get the integrated compact composition; single
      // rooms get the theme's structural concept layout.
      var html = ids.length > 1 ? studioMultiHTML(ids, ev)
        : d === 'aurora' ? auroraHTML(id0, ev) : d === 'gallery' ? galleryHTML(id0, ev) : studioHTML(id0, ev);
      el.innerHTML = html;
      bind(el, id0, ev);
    });
  }
  function bind(el, key, ev) {
    App.$$('[data-dialog]', el).forEach(function (b) {
      b.addEventListener('click', function () {
        var act = b.dataset.dialog;
        // Per-tile room context: each climate/lights tile opens its own
        // room's popup (data-key), not just the hero room's.
        if (act === 'climate' || act === 'lights') App.roomDialog(b.dataset.key || key);
        else if (act === 'event') eventDialog(ev);
        else if (act === 'music') App.go('music');
        else if (act === 'photos') App.go('photos');
        else if (act === 'sleep') { App.nightOverride('sleep'); App.setMode('night'); }
      });
    });
    var gal = el.querySelector('.gallery-weather');
    if (gal) gal.addEventListener('click', function () { forecastDialog(); });
    // Photo tiles + the gallery hero replay the day-stable frame photo; a
    // failed signed URL means the manifest went stale (HA restarted) - heal it.
    App.$$('img', el).forEach(function (im) {
      im.addEventListener('error', function () { if (HA.photoUrlFailed) HA.photoUrlFailed(); });
    });
  }

  App.register('bedroom', {
    minutely: true,
    show: function (el) { V.el = el; paint(el); },
    resume: function (el) { V.el = el; paint(el); },
    hide: function () { }
  });
  // Repaint on data while current + when the theme changes (structural
  // compositions, not just palettes).
  App.on('data', function () { if (App.current === 'bedroom' && V.el) paint(V.el); });
  App.on('design', function () { if (App.current === 'bedroom' && V.el) paint(V.el); });
  // The bedroom hero relies on the photos manifest; retry lazily like Overview.
  function ensurePhotos() {
    if (!HA.photos && HA.url && HA.loadPhotos) {
      HA.loadPhotos().then(function () { if (App.current === 'bedroom' && V.el) paint(V.el); });
    }
  }
  App.on('ready', ensurePhotos);
  App.on('ha-status', function (s) { if (s === 'live' && !HA.photos) ensurePhotos(); });
})();
