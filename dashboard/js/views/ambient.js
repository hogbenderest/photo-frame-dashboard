// Ambient (idle photo frame) and Night (dim red clock) overlays, live HA edition.
(function () {
  'use strict';
  var HA = window.HA, C = window.HACONFIG, $ = App.$;
  var amb = { show: null }, shiftTimer = null;

  function ambientInfo() {
    var n = App.now(), w = App.weatherNow();
    var mode = HA.state(C.security.modeEntity) || 'Home';
    var homeCount = App.state.people.filter(function (p) { return p.person && HA.state(p.person) === 'home'; }).length;
    return '<div class="amb-clock"><div class="amb-time num">' + App.fmt.time(n, false) + '</div>' +
      '<div class="amb-date">' + App.fmt.day(n) + ', ' + App.fmt.month(n) + ' ' + n.getDate() + '</div></div>' +
      '<div class="amb-right">' +
      '<div class="amb-wx">' + App.icon(w.cond, 44) + '<span class="num">' + w.temp + '\u00B0</span><small>' + w.label + '</small></div>' +
      '<div class="amb-mode">' + App.icon(mode === 'Night' ? 'moon' : mode === 'Away' ? 'away' : 'home', 20) + ' ' + mode + ' \u00B7 ' + homeCount + ' home</div>' +
      '</div>';
  }
  function nightInfo() {
    // Bottom-left/right layout mirroring the ambient (day) overlay geometry -
    // the user asked for the day layout's clock position at night. No photo
    // stage at night by design: the night overlay is the sleep screen.
    var n = App.now(), w = App.weatherNow();
    var line = App.icon(w.cond, 26) + ' ' + w.temp + '\u00B0';
    var next = HA.state(C.watering.nextRun);
    if (next && new Date(next) > n) line += ' \u00B7 Watering ' + App.fmt.hour(new Date(next)) + ' ' + App.fmt.rel(new Date(next));
    var g = HA.state(C.security.garage.cover);
    if (g && g !== 'closed') line += ' \u00B7 Garage ' + g;
    var leak = HA.on(C.security.leakAggregate);
    // Manual-sleep visibility (2026-11-15): an override that outlived its
    // purpose held a frame in night mode silently for a day. The chip shows
    // exactly when it self-clears. Repainted every minute with the clock.
    var chip = '';
    if (App.nightOverride() === 'sleep') {
      var exp = App.sleepOverrideExpiresAt();
      chip = '<div class="nt-chip">' + App.icon('moon', 16) + ' Manual \u00B7 till ' +
        (exp ? App.fmt.time(new Date(exp), false) + ' ' + App.fmt.ampm(new Date(exp)) : 'next wake') + '</div>';
    }
    return '<div class="nt-left">' +
      '<div class="nt-time num">' + App.fmt.time(n, false) + '</div>' +
      '<div class="nt-date">' + App.fmt.day(n) + ', ' + App.fmt.month(n) + ' ' + n.getDate() + '</div>' +
      '</div>' +
      '<div class="nt-right">' +
      chip +
      '<div class="nt-line">' + line + '</div>' +
      '<div class="nt-lock">' + App.icon('door', 20) + ' ' + (leak ? 'LEAK DETECTED' : 'Sensors quiet') + '</div>' +
      '</div>';
  }

  function paint() {
    if (App.mode === 'ambient') $('#ambient .amb-info').innerHTML = ambientInfo();
    if (App.mode === 'night') {
      $('#night .nt-inner').innerHTML = nightInfo();
      var lvl = $('#ntDimLvl');
      if (lvl) lvl.textContent = App.brightnessLevel('night') + '%';
    }
  }

  function pixelShift() {
    var x = Math.round(Math.random() * 8 - 4), y = Math.round(Math.random() * 8 - 4);
    App.$$('.amb-info, .nt-inner').forEach(function (el) { el.style.transform = 'translate(' + x + 'px,' + y + 'px)'; });
  }

  App.on('ready', function () {
    $('#ambient').innerHTML = '<div class="amb-stage"></div><div class="amb-scrim"></div><div class="amb-info"></div>';
    $('#night').innerHTML = '<div class="nt-inner"></div>';
    // Brightness quick-controls: a STATIC sibling of .nt-inner (which paint()
    // rewrites every minute - listeners inside it would need rebinding).
    // stopPropagation keeps the tap from bubbling to the overlay's
    // click-to-exit: adjusting brightness never leaves the night screen.
    $('#night').insertAdjacentHTML('beforeend',
      '<div class="nt-dim" id="ntDim">' +
      '<button class="nt-dimbtn" data-dim="-" aria-label="Dimmer">' + App.icon('minus', 22) + '</button>' +
      '<span class="nt-dimlvl num" id="ntDimLvl"></span>' +
      '<button class="nt-dimbtn" data-dim="+" aria-label="Brighter">' + App.icon('plus', 22) + '</button>' +
      '</div>');
    // Quick-controls mount (nightcontrols.js renders into it): another
    // STATIC sibling per the ntDim comment above, appended LAST so it
    // stacks above both .nt-inner and #ntDim while open. Its own click
    // handler stops propagation, so panel taps never reach the
    // click-to-wake listener below.
    $('#night').insertAdjacentHTML('beforeend', '<div class="nt-panel" id="ntPanel"></div>');
    $('#ntDim').addEventListener('click', function (e) {
      var b = e.target.closest('[data-dim]');
      if (!b) return;
      e.stopPropagation();
      var cur = App.brightnessLevel('night');
      var stored = App.brightnessSet('night', cur + (b.dataset.dim === '+' ? 10 : -10));
      $('#ntDimLvl').textContent = stored + '%';
    });
    amb.show = new App.Slideshow($('#ambient .amb-stage'), { layout: 'cover', captions: false, interval: 14000 });
    $('#ambient').addEventListener('click', function () { App.setMode('day'); App.go('home'); });
    $('#night').addEventListener('click', function () {
      // Bedroom night profiles (helen_ian, alexa, study) open the
      // quick-controls light panel on the first tap instead of the full
      // day UI: wake, one tap per toggle, big buttons, minimal reading.
      // openNightControls returns false under a critical alert, so the
      // historic paths still run (a takeover at z-70 covers this overlay
      // anyway).
      // On night-theme profiles, nightdash inverts an already-dark UI into a
      // bright sepia mess; the base.css suppresses the filter but returning
      // to day directly is cleaner.
      var prof = C.profiles[C.frameId] || {};
      if (prof.kind === 'bedroom' && prof.nightMode && App.openNightControls && App.openNightControls()) return;
      if (prof.nightMode) App.setMode('day');
      else App.setMode('nightdash');
    });
    shiftTimer = setInterval(pixelShift, 60000);
    HA.loadPhotos();
  });

  App.on('mode', function (m) {
    var photos = HA.photos && HA.photos.photos && HA.photos.photos.length;
    if (m === 'ambient' && !photos) {
      // No photos in the pool yet: retry the manifest (a fresh sync may have
      // created it since the last attempt); if it lands, the next ambient
      // entry starts the slideshow.
      HA.loadPhotos().then(function () {
        if (App.mode === 'ambient' && HA.photos && HA.photos.photos && HA.photos.photos.length) amb.show.start();
      });
      $('#ambient .amb-stage').innerHTML = ''; // plain dark clock until photos exist
    }
    if (m === 'ambient' && photos) amb.show.start();
    if (m !== 'ambient') amb.show.stop();
    paint();
  });
  App.on('minute', paint);
  App.on('data', paint);
})();
