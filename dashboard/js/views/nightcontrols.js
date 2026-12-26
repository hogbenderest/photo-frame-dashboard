// Night quick-controls: the big-button light panel that opens on the first
// tap of the night clock for bedroom nightMode profiles (helen_ian, alexa,
// study). Goal (Helen, Nov 2026): wake -> one tap -> light toggled, big
// icons, minimal reading.
// Architecture notes (challenger-reviewed):
// - The panel renders into #ntPanel, a STATIC SIBLING of .nt-inner created
//   by ambient.js. paint() rewrites .nt-inner every minute and pixelShift()
//   wobbles it, so anything inside .nt-inner dies mid-interaction; #ntPanel
//   survives both and keeps its delegated listener across repaints.
// - App.mode stays 'night' the whole time (no new mode): night brightness
//   and the applyNightTheme reconcile are untouched, and onIdleTick already
//   early-returns outside day mode, so the idle path cannot move the panel.
// - Auto-dismiss is a self-contained 30 s no-touch timer (the same window
//   as the night idle return), reset by capture-phase pointerdown. Leaving
//   mode 'night' by any path (07:00 wake reconcile, takeover force-day,
//   demo drawer) closes the panel via the mode listener.
// - Toggles use the domain-split pattern from room.js. Never hard-code
//   switch.turn_on: light.bed_strip is a light.* entity (the roomDialog
//   variant of that bug is fixed alongside this change).
(function () {
  'use strict';
  var C = window.HACONFIG, HA = window.HA, $ = App.$;
  var open = false, idleAt = 0;

  function esc(s) { return App.esc(String(s == null ? '' : s)); }
  function fail(id) {
    App.toast('Couldn\u2019t reach <b>' + esc(HA.name(id)) + '</b>', { tone: 'error', icon: 'bolt' });
  }

  // Lights for THIS frame: union of all profile rooms (study = study +
  // upstairs landing), matching room.js.
  function lights() {
    var out = [];
    (C.roomsFor ? C.roomsFor(C.frameId) : []).forEach(function (rm) {
      ((rm.kind === 'patio' && C.patio) ? C.patio.lights : (rm.lights || [])).forEach(function (l) { out.push(l); });
    });
    return out;
  }

  // ------------------------------------------------------------ actions
  // Domain-correct toggle (the room.js pattern): switch.turn_on would be
  // rejected by HA for light.* entities.
  function toggle(id) {
    var domain = id.split('.')[0];
    HA.callService(HA.on(id) ? domain + '.turn_off' : domain + '.turn_on', { entity_id: id })
      .catch(function () { fail(id); });
  }
  // Brightness steps for brightness-capable lights. The dim row only
  // renders while the light is on, so dimming an off light cannot happen
  // structurally; light.turn_on with brightness_pct powers on too, and the
  // 5% floor keeps a nightlight minimum instead of a near-invisible 1%.
  function dim(id, delta) {
    var cur = HA.attr(id, 'brightness');
    var base = (cur !== null && cur !== undefined) ? Math.round(cur / 2.55) : 0;
    var pct = Math.max(5, Math.min(100, base + delta));
    HA.callService('light.turn_on', { entity_id: id, brightness_pct: pct })
      .catch(function () { fail(id); });
  }

  // ------------------------------------------------------------ render
  // The dim row renders ALWAYS for brightness-capable lights (hidden
  // until on read as "no intensity control" in live testing): while off
  // the minus button is disabled, plus powers on and steps up. The level
  // shows the stored brightness even while off.
  function itemHTML(l) {
    var on = HA.on(l.id), un = HA.unavailable(l.id);
    var b = HA.attr(l.id, 'brightness');
    var pct = l.brightness ? Math.round((b != null ? b : 0) / 2.55) : null;
    var state = un ? 'Unreachable' : on ? 'On' : 'Off';
    return '<div class="ntp-item' + (on ? ' is-on' : '') + (un ? ' is-dead' : '') + '">' +
      '<button class="ntp-toggle" data-ntp-toggle="' + esc(l.id) + '"' + (un ? ' disabled' : '') + '>' +
      '<span class="ntp-ic">' + App.icon('bulb', 42) + '</span>' +
      '<span class="ntp-name">' + esc(l.name) + '</span>' +
      '<span class="ntp-state">' + state + '</span>' +
      '</button>' +
      (l.brightness && !un ?
        '<div class="ntp-dim">' +
        '<button class="ntp-dimbtn" data-ntp-dim="-" data-id="' + esc(l.id) + '"' + (on ? '' : ' disabled') + ' aria-label="Dimmer">' + App.icon('minus', 28) + '</button>' +
        '<span class="ntp-dimlvl num">' + (on && pct != null ? pct + '%' : '') + '</span>' +
        '<button class="ntp-dimbtn" data-ntp-dim="+" data-id="' + esc(l.id) + '" aria-label="Brighter">' + App.icon('plus', 28) + '</button>' +
        '</div>' : '') +
      '</div>';
  }
  function render() {
    var ls = lights();
    $('#ntPanel').innerHTML =
      '<div class="ntp-lights">' +
      (ls.length ? ls.map(itemHTML).join('') : '<div class="ntp-empty">No lights on this panel</div>') +
      '</div>' +
      '<div class="ntp-foot">' +
      '<button class="ntp-act ntp-act--more" data-ntp-more>' + App.icon('right', 18) + ' More</button>' +
      '<button class="ntp-act ntp-act--done" data-ntp-done>Done</button>' +
      '</div>';
  }
  function bind() {
    var p = $('#ntPanel');
    if (p._bound) return;
    p._bound = true;
    // stopPropagation on EVERY panel tap: the #night click handler would
    // otherwise run its wake path straight through the panel. No backdrop
    // any more (full-bleed): Done, More, Escape and the 30 s timer close.
    p.addEventListener('click', function (e) {
      e.stopPropagation();
      var t = e.target.closest('[data-ntp-toggle]');
      if (t && !t.disabled) { toggle(t.dataset.ntpToggle); return; }
      var d = e.target.closest('[data-ntp-dim]');
      if (d && !d.disabled) { dim(d.dataset.id, d.dataset.ntpDim === '+' ? 10 : -10); return; }
      if (e.target.closest('[data-ntp-done]')) { close(); return; }
      if (e.target.closest('[data-ntp-more]')) { close(); App.setMode('day'); return; }
    });
  }

  // ------------------------------------------------------------ lifecycle
  function close() {
    if (!open) return;
    open = false;
    var p = $('#ntPanel');
    if (p) { p.classList.remove('is-open'); p.innerHTML = ''; }
  }
  App.closeNightControls = close;
  App.nightControlsOpen = function () { return open; };
  App.openNightControls = function () {
    if (open) return true;
    // Critical alerts keep the screen: a takeover (z-70) already covers
    // the night overlay, but never open under one even if that changes.
    if (App.criticalAlertActive || $('#takeover').classList.contains('is-open')) return false;
    open = true;
    idleAt = Date.now();
    render();
    bind();
    $('#ntPanel').classList.add('is-open');
    return true;
  };

  // Live state: repaint on HA data so a toggle flips the button ~600 ms
  // after the tap (the same freshness contract the views use). The
  // listener is delegated on #ntPanel itself, so it survives repaints.
  App.on('data', function () { if (open) render(); });
  // Auto-dismiss: 30 s without a touch closes the panel (the same window
  // as the night idle return). The frame's idleSec cannot be reused here -
  // mode 'night' makes onIdleTick early-return - so the panel keeps its
  // own clock, reset by every capture-phase pointerdown.
  document.addEventListener('pointerdown', function () { if (open) idleAt = Date.now(); }, true);
  App.on('second', function () { if (open && Date.now() - idleAt >= 30000) close(); });
  // Any path that leaves night mode (07:00 wake reconcile, takeover
  // force-day, demo drawer) hides #night with it: close here so the flag,
  // the class and the DOM never desync across a mode flip.
  App.on('mode', function (m) { if (open && m !== 'night') close(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && open) close(); });
})();
