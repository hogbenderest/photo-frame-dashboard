// Overview: the Living Room frame's household landing (spec'd household
// Overview shell; see docs/frame-dashboard.md).
// Exact 1280x800 geometry via the household.css grid: reserved attention
// strip, six FIXED-position capability-driven room cards, three house
// actions, solar + watering summaries, agenda, photo/presence card.
// Cards never reorder when devices change state (familiar placement beats
// dynamic sorting at this scale). No fabricated capabilities: absent rows
// are omitted, unavailable ones say Unavailable.
(function () {
  'use strict';
  var C = window.HACONFIG, HA = window.HA, $ = App.$;
  var V = { events: null, at: 0 };

  // ------------------------------------------------------------ shared room cards
  var ROOM_ICON = { patio: 'grass', frontlounge: 'heart', family: 'star', kitchen: 'utensils', dining: 'wine', theatre: 'play', helen_ian: 'heart', alexa: 'heart', kyle: 'heart', marcus: 'heart', connor: 'heart', study: 'bulb', upstairs: 'home' };
  // Card order is FIXED per the spec; never reorder on state changes.
  var OVERVIEW_ROOMS = ['patio', 'frontlounge', 'family', 'kitchen', 'dining', 'theatre'];

  function unitFor(zoneKey) {
    for (var i = 0; i < C.aircon.units.length; i++) {
      if (C.aircon.units[i].zones.indexOf(zoneKey) >= 0) return C.aircon.units[i];
    }
    return null;
  }
  function zoneRoom(key) {
    var z = C.aircon.zones[key];
    if (!z) return { primary: 'Unavailable', secondary: '' };
    var cur = HA.attr(z.climate, 'current_temperature');
    var tgt = HA.attr(z.climate, 'temperature');
    var un = HA.unavailable(z.climate);
    if (un) return { primary: 'Unavailable', secondary: 'Zone sensor offline' };
    var on = HA.state(z.climate) === 'fan_only';
    var unit = unitFor(key);
    var unitOn = unit ? HA.state(unit.id) && HA.state(unit.id) !== 'off' : null;
    var secondary;
    if (on && !unitOn) secondary = 'Zone on \u00B7 Unit off'; // explicit distinction (spec 3)
    else if (on) secondary = 'Target ' + tgt + '\u00B0 \u00B7 Zone on';
    else secondary = tgt !== null ? 'Target ' + tgt + '\u00B0 \u00B7 Zone off' : 'Zone off';
    return { primary: (cur !== null ? Math.round(cur) + '\u00B0' : '--') + ' room', secondary: secondary };
  }
  function fanLabel() {
    var f = C.patio.fan;
    if (HA.unavailable(f.state)) return 'Unavailable';
    if (HA.off(f.state)) return 'Fan off';
    var pre = HA.attr(f.state, 'preset_mode');
    if (pre) return 'Fan ' + pre;
    var pct = HA.attr(f.state, 'percentage');
    if (pct !== null && pct !== undefined) return 'Fan ' + (pct > 66 ? 'High' : pct > 33 ? 'Medium' : 'Low');
    return 'Fan on';
  }
  function lightLabel(id) {
    if (HA.unavailable(id)) return 'Unavailable';
    return HA.on(id) ? 'On' : 'Off';
  }
  function frontLoungeRoom() {
    var cl = C.rooms.frontlounge.climate;
    var un = HA.unavailable(cl);
    var act = HA.attr(cl, 'hvac_action');
    var mode = HA.state(cl);
    var primary;
    if (un) primary = 'Unavailable';
    else {
      var t = HA.attr(cl, 'current_temperature');
      primary = (t !== null ? Math.round(t) + '\u00B0' : '--') + ' \u00B7 ' + (act === 'cooling' ? 'Cooling' : act === 'heating' ? 'Heating' : mode === 'off' ? 'Split off' : 'Idle');
    }
    var lamp = C.rooms.frontlounge.lights[0];
    return { primary: primary, secondary: lamp.name + ' ' + lightLabel(lamp.id) };
  }
  function familyRoom() {
    var l = C.rooms.family.lights[0];
    return { primary: lightLabel(l.id) === 'Unavailable' ? 'Unavailable' : 'Strip ' + lightLabel(l.id), secondary: 'Lighting' };
  }
  function patioRoom() {
    var sl = C.patio.lights[0];
    return { primary: fanLabel(), secondary: sl.name + ' ' + lightLabel(sl.id) };
  }
  function roomStatus(key) {
    var def = C.rooms[key];
    if (!def) return { primary: '', secondary: '' };
    if (key === 'patio') return patioRoom();
    if (key === 'frontlounge') return frontLoungeRoom();
    if (key === 'family') return familyRoom();
    if (def.aircon) return zoneRoom(def.aircon);
    // Bedroom/other rooms on the Rooms view: lights summary
    var ls = def.lights || [];
    if (!ls.length) return { primary: def.name, secondary: 'No mapped controls' };
    var nOn = ls.filter(function (l) { return HA.on(l.id); }).length;
    return { primary: nOn ? nOn + ' light' + (nOn > 1 ? 's' : '') + ' on' : 'Lights off', secondary: ls.map(function (l) { return l.name; }).join(', ') };
  }
  App.roomCardHTML = function (key, cls) {
    var def = C.rooms[key];
    if (!def) return '';
    var s = roomStatus(key);
    // Fault states (unavailable sensor/light) read as failures, not as normal:
    // dashed border + slight dim so a broken room never looks healthy.
    var dead = /unavailable|offline/i.test(s.primary + ' ' + s.secondary);
    return '<button class="rcard ' + (cls || '') + (dead ? ' is-dead' : '') + '" data-roomcard="' + key + '" aria-label="' + App.esc(def.name) + ', ' + App.esc(s.primary) + '">' +
      '<span class="rcard-top"><span class="rcard-ico">' + App.icon(ROOM_ICON[key] || 'home', 24) + '</span><b>' + App.esc(def.name) + '</b></span>' +
      '<span class="rcard-primary">' + App.esc(s.primary) + '</span>' +
      '<span class="rcard-secondary">' + App.esc(s.secondary) + '</span>' +
      '<span class="rcard-go">' + App.icon('right', 20) + '</span>' +
      '</button>';
  };

  // ------------------------------------------------------------ room popup (spec 6)
  // 880x640 centred dialog, two capability columns, command feedback:
  // pending -> accepted/failure on the awaited HA REST response (never fake
  // success on a tap), focus management handled by App.dialog.
  function cmd(foot, btn, p) {
    if (btn) { btn.classList.add('is-busy'); btn.disabled = true; }
    if (foot) foot.textContent = 'Sending\u2026';
    return p.then(function () {
      if (btn) { btn.classList.remove('is-busy'); btn.disabled = false; }
      if (foot) foot.textContent = 'Sent \u00B7 ' + App.fmt.time(App.now());
      if (btn) { btn.classList.add('is-done'); setTimeout(function () { btn.classList.remove('is-done'); }, 900); }
      return true;
    }).catch(function () {
      if (btn) { btn.classList.remove('is-busy'); btn.disabled = false; }
      if (foot) foot.textContent = 'Command failed - check HA and retry';
      return false;
    });
  }
  function lightRows(def, dlg) {
    // Patio keeps its lights in HACONFIG.patio (not rooms.patio.lights),
    // so the "Fan and lights" dialog actually shows the light rows.
    var ls = (def.kind === 'patio' && C.patio) ? C.patio.lights : (def.lights || []);
    return '<div class="rpd-lights">' + ls.map(function (l) {
      var on = HA.on(l.id), un = HA.unavailable(l.id);
      return '<div class="rpd-lrow" data-lrow="' + App.esc(l.id) + '">' +
        '<span class="rpd-lname">' + App.esc(l.name) + '</span>' +
        (l.brightness && on ? '<input type="range" min="1" max="100" value="' + (HA.attr(l.id, 'brightness') !== null ? Math.round(HA.attr(l.id, 'brightness') / 2.55) : 100) + '" data-lbr="' + App.esc(l.id) + '" aria-label="' + App.esc(l.name) + ' brightness">' : '') +
        '<button class="btn ' + (on ? 'btn--solid' : '') + '" data-lit="' + App.esc(l.id) + '"' + (un ? ' disabled' : '') + '><span>' + (un ? 'Unavailable' : on ? 'On' : 'Off') + '</span></button>' +
        '</div>';
    }).join('') + '</div>';
  }
  function climateZoneHTML(key) {
    var z = C.aircon.zones[key], def = C.rooms[key];
    var cur = HA.attr(z.climate, 'current_temperature');
    var tgt = HA.attr(z.climate, 'temperature');
    var on = HA.state(z.climate) === 'fan_only';
    var unit = unitFor(key);
    var unitSt = unit ? (HA.state(unit.id) && HA.state(unit.id) !== 'off' ? unit.name + ' unit on' : unit.name + ' unit off') : '';
    var vent = HA.attr(z.damper, 'current_position');
    return '<div class="rpd-climate">' +
      '<div class="rpd-now"><span>Now</span><b class="num">' + (cur !== null ? Math.round(cur) + '\u00B0' : '--') + '</b><small>' + App.esc(unitSt) + '</small></div>' +
      '<div class="label">Target</div>' +
      '<div class="rpd-target">' +
      '<button class="icon-btn" data-zdec aria-label="Lower target">' + App.icon('minus', 30) + '</button>' +
      '<b class="num rpd-tgt" data-ztgt>' + (tgt !== null ? tgt + '\u00B0' : '--') + '</b>' +
      '<button class="icon-btn" data-zinc aria-label="Raise target">' + App.icon('plus', 30) + '</button>' +
      '</div>' +
      '<button class="btn ' + (on ? 'btn--solid' : '') + '" data-zfan><span>' + (on ? 'Turn zone off' : 'Zone on') + '</span></button>' +
      '<div class="label rpd-adv">Vent (advanced)</div>' +
      '<div class="rpd-vent">' + [0, 25, 50, 75, 100].map(function (p) { return '<button class="chip' + (vent === p ? ' is-on' : '') + '" data-zvent="' + p + '">' + p + '%</button>'; }).join('') + '</div>' +
      '</div>';
  }
  function climateFrontHTML() {
    var cl = C.rooms.frontlounge.climate;
    var cur = HA.attr(cl, 'current_temperature');
    var tgt = HA.attr(cl, 'temperature');
    var modes = HA.attr(cl, 'hvac_modes') || ['off', 'cool', 'heat', 'fan_only'];
    var st = HA.state(cl);
    return '<div class="rpd-climate">' +
      '<div class="rpd-now"><span>Now</span><b class="num">' + (cur !== null ? Math.round(cur) + '\u00B0' : '--') + '</b><small>IR split system</small></div>' +
      '<div class="label">Target</div>' +
      '<div class="rpd-target">' +
      '<button class="icon-btn" data-zdec aria-label="Lower target">' + App.icon('minus', 30) + '</button>' +
      '<b class="num rpd-tgt" data-ztgt>' + (tgt !== null ? tgt + '\u00B0' : '--') + '</b>' +
      '<button class="icon-btn" data-zinc aria-label="Raise target">' + App.icon('plus', 30) + '</button>' +
      '</div>' +
      '<div class="label">Mode</div>' +
      '<div class="rpd-modes">' + modes.map(function (m) {
        var lbl = { off: 'Off', cool: 'Cool', heat: 'Heat', fan_only: 'Fan', dry: 'Dry', auto: 'Auto' }[m] || m;
        return '<button class="chip' + (st === m ? ' is-on' : '') + '" data-hvac="' + App.esc(m) + '">' + lbl + '</button>';
      }).join('') + '</div>' +
      '</div>';
  }
  function patioFanHTML() {
    var f = C.patio.fan;
    var cur = HA.attr(f.state, 'preset_mode') || (function () { var p = HA.attr(f.state, 'percentage'); return p === null || p === undefined ? null : (p > 66 ? 'high' : p > 33 ? 'medium' : 'low'); })();
    var opts = [['off', 'Off'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];
    return '<div class="rpd-climate">' +
      '<div class="rpd-now"><span>Patio fan</span><b>' + (HA.off(f.state) ? 'Off' : (cur || 'On')) + '</b><small>Best-known RF state</small></div>' +
      '<div class="label">Fan speed</div>' +
      '<div class="rpd-vent">' + opts.map(function (o) { return '<button class="chip' + ((HA.off(f.state) ? 'off' : cur) === o[0] ? ' is-on' : '') + '" data-fan="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</div>' +
      '<small class="rpd-note">RF remote: the fan reports best-known state, not confirmed position.</small>' +
      '</div>';
  }
  App.roomDialog = function (key) {
    var def = C.rooms[key];
    if (!def) return;
    var isZone = !!def.aircon;
    var isPatio = key === 'patio';
    var isFL = key === 'frontlounge';
    var climateHTML = isZone ? climateZoneHTML(key) : isFL ? climateFrontHTML() : isPatio ? patioFanHTML() : '';
    var lightsHTML = lightRows(def);
    var twoCol = !!(climateHTML && (lightsHTML || (def.media && !climateHTML)));
    // Subtitle adds the unit/kind info only: the title already names the
    // room, and repeating it read as clutter (and threefold under the shell
    // header behind the dialog).
    var subtitle = isZone ? App.esc(unitFor(def.aircon).name) + ' unit'
      : isFL ? 'IR split' : isPatio ? 'Fan and lights' : '';
    var mediaHTML = def.media ? ('<div class="rpd-media"><span class="rpd-lname">' + App.esc(def.media.name) + '</span>' +
      '<button class="btn" data-mplay="' + App.esc(def.media.id) + '"><span>Play / pause</span></button></div>') : '';
    var body =
      (twoCol ? '<div class="rpd-cols"><div class="rpd-col">' + climateHTML + '</div><div class="rpd-col">' + lightsHTML + mediaHTML + '</div></div>'
        : '<div class="rpd-onecol">' + (climateHTML || lightsHTML || mediaHTML) + '</div>');
    App.dialog(
      '<button class="icon-btn dlg-x" data-close aria-label="Close">' + App.icon('x', 26) + '</button>' +
      '<header class="dlg-head"><h2 id="dlgTitle">' + App.esc(def.name) + '</h2><p>' + subtitle + '</p></header>' +
      '<div class="dlg-body">' + body + '</div>' +
      '<footer class="dlg-foot"><span class="dlg-footnote" data-foot></span><button class="btn btn--solid" data-close><span>Done</span></button></footer>',
      {
        cls: 'dlg--room',
        onMount: function (dlg, close) {
          var foot = dlg.querySelector('[data-foot]');
          // target stepper (aircon zone + front lounge)
          var tgtEl = dlg.querySelector('[data-ztgt]');
          var tgt = tgtEl ? parseFloat(tgtEl.textContent) : null;
          if (isNaN(tgt)) tgt = 21; // unavailable target: step from a sane default
          function setT(delta) {
            tgt = Math.max(16, Math.min(30, tgt + delta));
            tgtEl.textContent = tgt + '\u00B0';
            var p = isZone
              ? HA.callService('climate.set_temperature', { entity_id: C.aircon.zones[def.aircon].climate, temperature: tgt })
              : HA.callService('climate.set_temperature', { entity_id: C.rooms.frontlounge.climate, temperature: tgt });
            cmd(foot, null, p);
          }
          if (dlg.querySelector('[data-zdec]')) {
            dlg.querySelector('[data-zdec]').addEventListener('click', function () { setT(-0.5); });
            dlg.querySelector('[data-zinc]').addEventListener('click', function () { setT(0.5); });
          }
          if (dlg.querySelector('[data-zfan]')) {
            dlg.querySelector('[data-zfan]').addEventListener('click', function (e) {
              var b = e.currentTarget;
              var on = HA.state(C.aircon.zones[def.aircon].climate) === 'fan_only';
              cmd(foot, b, HA.callService('climate.set_hvac_mode', { entity_id: C.aircon.zones[def.aircon].climate, hvac_mode: on ? 'off' : 'fan_only' }));
            });
          }
          App.$$('[data-zvent]', dlg).forEach(function (b) {
            b.addEventListener('click', function () {
              App.$$('[data-zvent]', dlg).forEach(function (x) { x.classList.toggle('is-on', x === b); });
              cmd(foot, b, HA.callService('cover.set_cover_position', { entity_id: C.aircon.zones[def.aircon].damper, position: +b.dataset.zvent }));
            });
          });
          App.$$('[data-hvac]', dlg).forEach(function (b) {
            b.addEventListener('click', function () {
              App.$$('[data-hvac]', dlg).forEach(function (x) { x.classList.toggle('is-on', x === b); });
              cmd(foot, b, HA.callService('climate.set_hvac_mode', { entity_id: C.rooms.frontlounge.climate, hvac_mode: b.dataset.hvac }));
            });
          });
          App.$$('[data-fan]', dlg).forEach(function (b) {
            b.addEventListener('click', function () {
              App.$$('[data-fan]', dlg).forEach(function (x) { x.classList.toggle('is-on', x === b); });
              var script = C.patio.fan.scripts[b.dataset.fan === 'off' ? 'off' : b.dataset.fan];
              cmd(foot, b, HA.callScript(script));
            });
          });
          App.$$('[data-lit]', dlg).forEach(function (b) {
            b.addEventListener('click', function () {
              var id = b.dataset.lit;
              // Domain-correct toggle (room.js pattern): switch.turn_on is
              // rejected by HA for light.* entities, which left the Bed
              // Strip row broken here until now.
              var domain = id.split('.')[0];
              cmd(foot, b, HA.callService(HA.on(id) ? domain + '.turn_off' : domain + '.turn_on', { entity_id: id }));
            });
          });
          App.$$('[data-lbr]', dlg).forEach(function (r) {
            r.addEventListener('change', function () {
              cmd(foot, null, HA.callService('light.turn_on', { entity_id: r.dataset.lbr, brightness_pct: +r.value }));
            });
          });
          App.$$('[data-mplay]', dlg).forEach(function (b) {
            b.addEventListener('click', function () {
              cmd(foot, b, HA.callService('media_player.media_play_pause', { entity_id: b.dataset.mplay }));
            });
          });
        }
      });
  };

  // ------------------------------------------------------------ attention strip (spec 7)
  function attentionItems() {
    var items = [];
    var s = C.security;
    if (HA.on(s.leakAggregate)) items.push({ p: 0, icon: 'drop', text: 'Water leak detected', alert: true });
    var g = HA.state(s.garage.cover);
    if (g && g !== 'closed' && g !== 'unavailable') items.push({ p: 1, icon: 'garage', text: 'Garage ' + g });
    s.doors.forEach(function (d) { if (HA.on(d.id)) items.push({ p: 1, icon: 'door', text: d.name + ' open' }); });
    if (HA.status !== 'live' && HA.status !== 'demo') items.push({ p: 2, icon: 'bolt', text: 'Connection problem \u00B7 showing last data' });
    if (HA.on(C.watering.paused) || HA.on(C.watering.weatherRestriction) || HA.on(C.watering.rainDelayActive)) items.push({ p: 3, icon: 'grass', text: 'Watering paused' });
    items.sort(function (a, b) { return a.p - b.p; });
    return items;
  }
  function attentionDetails(items) {
    App.dialog(
      '<button class="icon-btn dlg-x" data-close aria-label="Close">' + App.icon('x', 26) + '</button>' +
      '<header class="dlg-head"><h2 id="dlgTitle">Attention</h2><p>Household status, highest priority first</p></header>' +
      '<div class="dlg-body atn-list">' + (items.length ? items.map(function (i) {
        return '<div class="atn-row' + (i.alert ? ' atn-row--alert' : '') + '">' + App.icon(i.icon, 26) + '<span>' + App.esc(i.text) + '</span></div>';
      }).join('') : '<div class="atn-row">' + App.icon('check', 26) + '<span>All quiet at home</span></div>') + '</div>' +
      '<footer class="dlg-foot"><span class="dlg-footnote"></span><button class="btn btn--solid" data-close><span>Done</span></button></footer>',
      { cls: 'dlg--attention' });
  }

  // ------------------------------------------------------------ agenda
  function loadEvents() {
    if (V.events && Date.now() - V.at < 10 * 60000) return Promise.resolve(V.events);
    if (!HA.url) { V.events = null; return Promise.resolve([]); }
    var start = new Date(App.now()); start.setHours(0, 0, 0, 0);
    var end = App.addDays(start, C.calendar.days);
    var cals = C.calendar.entities.filter(function (c) { return c.strip; });
    return Promise.all(cals.map(function (cal) {
      return HA.calendarEvents(cal.id, start.toISOString(), end.toISOString()).then(function (events) {
        return (events || []).map(function (e) {
          var sd = e.start && (e.start.dateTime || e.start.date);
          return { title: e.summary || '(untitled)', start: App.parseCalDate(sd), loc: e.location || '', allDay: !!(e.start && e.start.date) };
        });
      }).catch(function () { return []; });
    })).then(function (all) {
      var flat = [];
      all.forEach(function (l) { flat = flat.concat(l); });
      var now = App.now();
      flat = flat.filter(function (e) { return e.start && e.start >= now; });
      flat.sort(function (a, b) { return a.start - b.start; });
      V.events = flat; V.at = Date.now();
      return flat;
    });
  }
  function eventDayLabel(d) {
    if (App.sameDay(d, App.now())) return '';
    if (App.sameDay(d, App.addDays(App.now(), 1))) return 'Tomorrow \u00B7 ';
    return App.fmt.dayShort(d) + ' \u00B7 ';
  }
  // Agenda time label: "All day" for all-day events, otherwise the day label
  // plus the time so a mid-week event never reads as "1AM today".
  function eventWhen(e) {
    if (!e || !e.start) return '--';
    if (e.allDay) return eventDayLabel(e.start) + 'All day';
    return eventDayLabel(e.start) + App.fmt.hour(e.start);
  }

  // ------------------------------------------------------------ summaries + presence
  function solarSummary() {
    var now = HA.num(C.today.solarNow);
    var today = HA.num(C.today.solarToday);
    return {
      value: now !== null ? (now >= 1000 ? (now / 1000).toFixed(1) + ' kW' : Math.round(now) + ' W') : '--',
      sub: today !== null ? today.toFixed(1) + ' kWh today' : 'No solar data'
    };
  }
  function wateringSummary() {
    var running = HA.on(C.watering.programRunning) || HA.on(C.watering.pumpRunning);
    if (running) {
      var zone = (C.watering.zones || []).filter(function (z) { return HA.on(z.run); })[0];
      return { value: 'Running', sub: zone ? 'Zone ' + z.n + ' \u00B7 ' + App.esc(zone.name) : 'Front retic running' };
    }
    if (HA.on(C.watering.paused) || HA.on(C.watering.weatherRestriction)) return { value: 'Held', sub: 'Paused or weather-restricted' };
    var next = HA.state(C.watering.nextRun);
    if (next && new Date(next) > App.now()) return { value: 'Next run', sub: App.fmt.dayShort(new Date(next)) + ' ' + App.fmt.hour(new Date(next)) };
    return { value: 'Idle', sub: 'No run scheduled' };
  }
  function presence() {
    var people = App.state.people.filter(function (p) { return p.person; });
    var home = people.filter(function (p) { return HA.state(p.person) === 'home'; });
    var unknown = people.filter(function (p) { return HA.state(p.person) === 'unknown' || HA.unavailable(p.person); });
    return { count: home.length, names: home.map(function (p) { return p.name; }), unknown: unknown.length > 0 };
  }
  function presenceDialog() {
    var pr = presence();
    var people = App.state.people.filter(function (p) { return p.person; });
    App.dialog(
      '<button class="icon-btn dlg-x" data-close aria-label="Close">' + App.icon('x', 26) + '</button>' +
      '<header class="dlg-head"><h2 id="dlgTitle">Who\u2019s home</h2><p>' + pr.count + ' home \u00B7 presence from device trackers</p></header>' +
      '<div class="dlg-body atn-list">' + people.map(function (p) {
        var st = HA.unavailable(p.person) ? 'Unknown' : HA.state(p.person);
        return '<div class="atn-row">' + App.avatar(p, 40) + '<span><b>' + p.name + '</b> \u00B7 ' + (st === 'home' ? 'Home' : st === 'away' ? 'Away' : 'Unknown') + '</span></div>';
      }).join('') + '</div>' +
      '<footer class="dlg-foot"><span class="dlg-footnote">Unknown presence is never shown as Away</span><button class="btn btn--solid" data-close><span>Done</span></button></footer>',
      { cls: 'dlg--attention' });
  }

  // ------------------------------------------------------------ house mode picker (spec 5)
  function modeDialog() {
    var cur = HA.state(C.security.modeEntity) || 'Home';
    var modes = [['Home', 'home'], ['Away', 'away'], ['Night', 'moon']];
    App.dialog(
      '<button class="icon-btn dlg-x" data-close aria-label="Close">' + App.icon('x', 26) + '</button>' +
      '<header class="dlg-head"><h2 id="dlgTitle">House mode</h2><p>Current: ' + App.esc(cur) + ' \u00B7 changes the existing HA mode scripts</p></header>' +
      '<div class="dlg-body rpd-onecol"><div class="rpd-vent">' + modes.map(function (m) {
        return '<button class="chip' + (cur === m[0] ? ' is-on' : '') + '" data-housemode="' + m[0] + '">' + App.icon(m[1], 22) + ' ' + m[0] + '</button>';
      }).join('') + '</div></div>' +
      '<footer class="dlg-foot"><span class="dlg-footnote" data-foot></span><button class="btn btn--solid" data-close><span>Cancel</span></button></footer>',
      {
        cls: 'dlg--room',
        onMount: function (dlg, close) {
          var foot = dlg.querySelector('[data-foot]');
          App.$$('[data-housemode]', dlg).forEach(function (b) {
            b.addEventListener('click', function () {
              App.$$('[data-housemode]', dlg).forEach(function (x) { x.classList.toggle('is-on', x === b); });
              // Close only on success: a failed mode script must stay visible.
              cmd(foot, b, HA.callScript(C.security.modeScripts[b.dataset.housemode])).then(function (ok) { if (ok) close(); });
            });
          });
        }
      });
  }

  // ------------------------------------------------------------ view
  function photoForCard() {
    if (!HA.photos || !HA.photos.photos || !HA.photos.photos.length) return null;
    // Stable pick for the whole day (minute repaints must not flicker the photo).
    var pool = HA.photos.photos.length < 12 ? HA.photos.photos : HA.photos.photos.slice(0, 12);
    var p = pool[App.now().getDate() % pool.length];
    var url = p.url || '';
    if (url.charAt(0) === '/') url = HA.url + url;
    return url;
  }

  function paint(el) {
    var items = attentionItems();
    var top = items[0];
    var ev = V.events || [];
    var solar = solarSummary();
    var water = wateringSummary();
    var pr = presence();
    var photo = photoForCard();
    var more = ev.length > 3 ? ev.length - 3 : 0;
    el.innerHTML =
      '<div class="ov-atn' + (top && top.alert ? ' ov-atn--alert' : '') + '" data-atn>' +
      (top ? App.icon(top.icon, 26) + '<span>' + App.esc(top.text) + '</span>' : App.icon('check', 26) + '<span>All quiet at home</span>') +
      (items.length > 1 ? '<button class="ov-atn-more" data-atnmore>View ' + items.length + '</button>' : '') +
      '</div>' +
      '<div class="ov-main">' +
      '<div class="ov-left">' +
      '<div class="ov-roomshead"><h2 class="serif">Around the house</h2><span>' + OVERVIEW_ROOMS.length + ' rooms</span></div>' +
      '<div class="ov-grid">' + OVERVIEW_ROOMS.map(function (k) { return App.roomCardHTML(k); }).join('') + '</div>' +
      '<div class="ov-actions">' +
      '<button class="ov-act" data-go-lights>' + App.icon('bulb', 28) + '<span>House lights</span></button>' +
      '<button class="ov-act" data-go-aircon>' + App.icon('thermo', 28) + '<span>House climate</span></button>' +
      '<button class="ov-act" data-housemodebtn>' + App.icon('shield', 28) + '<span>House mode</span></button>' +
      '</div>' +
      '<div class="ov-summaries">' +
      '<button class="ov-sum" data-go-watering><b class="num">' + solar.value + '</b><span>' + App.esc(solar.sub) + '</span><i>Solar</i></button>' +
      '<button class="ov-sum" data-go-watering2><b>' + water.value + '</b><span>' + App.esc(water.sub) + '</span><i>Watering</i></button>' +
      '</div>' +
      '</div>' +
      '<div class="ov-right">' +
      '<div class="ov-agenda card">' +
      '<div class="ov-agenda-head"><span>Coming up</span>' + App.icon('calendar', 22) + '</div>' +
      (ev.length ? ev.slice(0, 3).map(function (e, i) {
        return '<button class="ov-ev" data-evidx="' + (V.events.indexOf(e)) + '">' +
          '<span class="num ov-ev-t">' + App.esc(eventWhen(e)) + '</span>' +
          '<span class="ov-ev-body"><b>' + App.esc(e.title) + '</b>' + (e.loc ? '<small>' + App.esc(e.loc) + '</small>' : '') + '</span>' +
          '</button>';
      }).join('') : '<div class="ov-ev-empty">Nothing scheduled \u00B7 enjoy the quiet</div>') +
      (more ? '<button class="ov-ev-more" data-gocalendar>+' + more + ' more \u00B7 full calendar</button>' : '<button class="ov-ev-more" data-gocalendar>Full calendar</button>') +
      '</div>' +
      '<button class="ov-photo" data-gophotos>' +
      (photo ? '<img src="' + App.esc(photo) + '" alt="From your frame album">' : '<span class="ov-photo-empty">' + App.icon('photo', 40) + '<b>Your frame album</b></span>') +
      '<div class="ov-photo-night">' + App.icon('moon', 30) + '<span>' + (ev[0] && ev[0].start ? 'Next: ' + App.esc(ev[0].title) + ' \u00B7 ' + App.esc(eventWhen(ev[0])) : 'Photos rest at night') + '</span></div>' +
      '<div class="ov-presence"><span>' + (pr.unknown && !pr.count ? 'Presence unknown' : pr.count + ' home' + (pr.names.length ? ' \u00B7 ' + pr.names.slice(0, 3).join(', ') : '')) + '</span>' + App.icon('right', 20) + '</div>' +
      '</button>' +
      '</div>' +
      '</div>';
    // bindings
    var atn = el.querySelector('[data-atn]');
    if (atn) atn.addEventListener('click', function () { attentionDetails(items); });
    var atnMore = el.querySelector('[data-atnmore]');
    if (atnMore) atnMore.addEventListener('click', function (e) { e.stopPropagation(); attentionDetails(items); });
    App.$$('[data-roomcard]', el).forEach(function (b) { b.addEventListener('click', function () { App.roomDialog(b.dataset.roomcard); }); });
    el.querySelector('[data-go-lights]').addEventListener('click', function () { App.go('lights'); });
    el.querySelector('[data-go-aircon]').addEventListener('click', function () { App.go('aircon'); });
    el.querySelector('[data-housemodebtn]').addEventListener('click', modeDialog);
    el.querySelector('[data-go-watering]').addEventListener('click', function () { App.go('watering'); });
    el.querySelector('[data-go-watering2]').addEventListener('click', function () { App.go('watering'); });
    el.querySelector('[data-gocalendar]').addEventListener('click', function () { App.go('calendar'); });
    el.querySelector('[data-gophotos]').addEventListener('click', function (e) {
      if (e.target.closest('.ov-presence')) return presenceDialog();
      App.go('photos');
    });
    // Stale signed URL (HA restarted since the manifest resolved): heal the
    // manifest; the minutely repaint then picks up fresh URLs.
    var phImg = el.querySelector('.ov-photo img');
    if (phImg) phImg.addEventListener('error', function () { if (HA.photoUrlFailed) HA.photoUrlFailed(); });
    App.$$('[data-evidx]', el).forEach(function (b) {
      b.addEventListener('click', function () {
        var e = (V.events || [])[+b.dataset.evidx];
        if (!e) return;
        App.dialog(
          '<button class="icon-btn dlg-x" data-close aria-label="Close">' + App.icon('x', 26) + '</button>' +
          '<header class="dlg-head"><h2 id="dlgTitle">' + App.esc(e.title) + '</h2><p>' + (e.start ? App.fmt.day(e.start) + ', ' + App.fmt.hour(e.start) : '') + '</p></header>' +
          '<div class="dlg-body atn-list">' + (e.loc ? '<div class="atn-row">' + App.icon('pin', 26) + '<span>' + App.esc(e.loc) + '</span></div>' : '') + '</div>' +
          '<footer class="dlg-foot"><span class="dlg-footnote"></span><button class="btn btn--solid" data-close><span>Done</span></button></footer>',
          { cls: 'dlg--attention' });
      });
    });
  }

  App.register('overview', {
    minutely: true,
    show: function (el) { V.el = el; ensurePhotos(); paint(el); },
    resume: function (el) { V.el = el; ensurePhotos(); paint(el); },
    hide: function () { }
  });
  // Shared with the bedroom composition: the agenda loader and the
  // day-stable photo pick.
  App.calendarLoad = loadEvents;
  App.framePhoto = photoForCard;
  // The photos manifest loads lazily (the boot-time call races ha.json).
  // Retry from the Overview; repaint when it lands.
  function ensurePhotos() {
    if (!HA.photos && HA.url) {
      HA.loadPhotos().then(function () { if (App.current === 'overview' && V.el) paint(V.el); });
    }
  }
  App.on('ha-status', function (s) { if (s === 'live' && !HA.photos) ensurePhotos(); });
  // Repaint on data while current (the established view pattern): the boot
  // paint renders before the first get_states, so cards would otherwise
  // show stale Unavailable states until the next navigation.
  App.on('data', function () {
    // Repaint the cards on state changes, but leave the 10-minute agenda
    // cache alone: zeroing it here refetched 3 calendars on every data
    // flush across every frame (the calendar REST storm).
    if (App.current === 'overview' && V.el) { loadEvents(); paint(V.el); }
  });
  loadEvents(); // warm the agenda cache in the background
})();
