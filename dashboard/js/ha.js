// Live Home Assistant data layer for the frame dashboard.
//
// Connection model (docs/frame-dashboard.md has the full rationale):
// - The kiosk AssetServer serves /ha.json -> { url, token } on loopback ONLY.
//   The token never ships in the dashboard dist (the dist deploys to a public
//   Cloudflare Worker; ha.json is an APK asset that is not part of dist/).
// - WebSocket to ws://<ha>:8123/api/websocket with subscribe_entities over the
//   exact entity list from HACONFIG.allEntities(). REST for services, camera
//   stills, the wine inventory and calendar ranges (HA's /api sends CORS *).
// - No /ha.json (or ?demo=1) -> demo mode from js/ha-demo.js canned states.
(function () {
  'use strict';
  var C = window.HACONFIG;

  var HA = window.HA = {
    states: {}, status: 'boot', url: null, token: null, ws: null, msgId: 0,
    pending: {}, wine: null, wineAt: 0, photos: null, offlineSince: null
  };

  // ------------------------------------------------------------ store helpers
  function numToDate(x) {
    if (typeof x === 'number' && x > 0 && x < 1e11) return new Date(x * 1000).toISOString(); // epoch seconds -> ISO
    return x;
  }
  // Full state payload from get_states (entity_id, state, attributes, last_changed).
  function norm(id, o) {
    if (o && o.entity_id) return { state: o.state, attributes: o.attributes || {}, last_changed: numToDate(o.last_changed) };
    return null;
  }
  function put(id, full) {
    var n = norm(id, full);
    if (n) HA.states[id] = n; else delete HA.states[id];
  }
  // HA-alive signal for the kiosk watchdog (MainActivity webWatchdog Layer 1b):
  // every successful HA round-trip stamps Frame.haAlive(), proving the WebView
  // can still reach HA over the network - heartbeat() only proves the JS loop
  // runs, and the 2026-11-08 helen_ian hang kept the beat fresh while every
  // external fetch failed. Primary sources are the 5-min sun poll and the
  // 15-min sweep below (data events alone go quiet overnight when no
  // subscribed entity changes). Throttled to 10 s; no-op in dev browsers.
  var lastHaAliveAt = 0;
  function signalHaAlive() {
    if (!window.Frame || !window.Frame.haAlive) return;
    var n = Date.now();
    if (n - lastHaAliveAt < 10000) return;
    lastHaAliveAt = n;
    try { window.Frame.haAlive(); } catch (e) { }
  }
  // Compact subscribe_entities payload - PARTIAL by design: a change that only
  // moves an attribute arrives as {"lu":..., "c":..., "a": {"temperature": 21}}
  // with no "s" key, so it must MERGE into the stored entity, never replace it.
  function applyCompact(id, v) {
    var cur = HA.states[id];
    if (!cur) cur = HA.states[id] = { state: null, attributes: {}, last_changed: null };
    if (v.s !== undefined) cur.state = v.s;
    if (v.lc !== undefined) cur.last_changed = numToDate(v.lc);
    else if (v.lu !== undefined && cur.last_changed === null) cur.last_changed = numToDate(v.lu);
    if (v.a !== undefined) {
      var a = v.a;
      if (a['+'] !== undefined || a['-'] !== undefined) {
        // defensive: nested add/remove attribute form
        if (a['+']) { for (var k in a['+']) cur.attributes[k] = a['+'][k]; }
        if (a['-']) { (Array.isArray(a['-']) ? a['-'] : Object.keys(a['-'])).forEach(function (kk) { delete cur.attributes[kk]; }); }
      } else {
        for (var k2 in a) cur.attributes[k2] = a[k2]; // observed form: partial attr dict
      }
    }
  }

  HA.get = function (id) { return HA.states[id] || null; };
  HA.state = function (id) { var s = HA.states[id]; return s ? s.state : null; };
  HA.attr = function (id, k) { var s = HA.states[id]; return s ? (s.attributes[k] !== undefined ? s.attributes[k] : null) : null; };
  HA.name = function (id) { return HA.attr(id, 'friendly_name') || id; };
  HA.num = function (id) { var v = parseFloat(HA.state(id)); return isNaN(v) ? null : v; };
  HA.on = function (id) { return HA.state(id) === 'on'; };
  HA.off = function (id) { return HA.state(id) === 'off'; };
  HA.unavailable = function (id) { var s = HA.state(id); return s === null || s === 'unavailable' || s === 'unknown'; };
  HA.minsSince = function (id) {
    var s = HA.states[id]; if (!s || !s.last_changed) return null;
    var t = new Date(s.last_changed).getTime();
    return isNaN(t) ? null : Math.round((Date.now() - t) / 60000);
  };

  // Batch state changes, then let views repaint once (the shell's 'data' event
  // also re-builds hidden views in the background).
  var dirty = {}, dirtyTimer = null;
  function flush() {
    dirtyTimer = null;
    if (!Object.keys(dirty).length) return;
    dirty = {};
    App.emit('data');
  }
  function touch(id) {
    dirty[id] = true;
    if (id.indexOf('todo.') === 0 && HA.invalidateTodo) HA.invalidateTodo(id);
    if (!dirtyTimer) dirtyTimer = setTimeout(flush, 600);
  }

  // ------------------------------------------------------------ REST helpers
  function rest(path, opts) {
    opts = opts || {};
    var headers = { 'Authorization': 'Bearer ' + HA.token };
    if (opts.body) headers['Content-Type'] = 'application/json';
    return fetch(HA.url + path, {
      method: opts.body ? 'POST' : 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + path);
      return r.json();
    });
  }

  // Call a service. Returns the parsed response (HA returns a JSON body,
  // services with return_response include their data).
  HA.callService = function (service, data) {
    var parts = service.split('.');
    return rest('/api/services/' + parts[0] + '/' + parts[1], { body: data || {} });
  };
  HA.callScript = function (entityId, variables) {
    return HA.callService('script.turn_on', { entity_id: entityId, variables: variables || {} });
  };

  HA.cameraStill = function (entityId) {
    return fetch(HA.url + '/api/camera_proxy/' + entityId, {
      headers: { 'Authorization': 'Bearer ' + HA.token }
    }).then(function (r) {
      if (!r.ok) throw new Error('camera HTTP ' + r.status);
      return r.blob();
    });
  };

  HA.wineInventory = function (force) {
    if (!force && HA.wine && Date.now() - HA.wineAt < 3600e3) return Promise.resolve(HA.wine);
    if (HA.status === 'demo') { HA.wine = window.DEMO_PAYLOADS.wine; HA.wineAt = Date.now(); return Promise.resolve(HA.wine); }
    // Bare ?limit=500: include_* booleans are omitted (their defaults are what
    // we want) and cabinet_id must stay absent until the Cork Dork schema fix
    // is live (verified: cabinet_id=None used to 400 every bare call).
    return rest('/api/wine_cellar/wines?limit=500').then(function (j) {
      HA.wine = j; HA.wineAt = Date.now(); return j;
    });
  };

  // To-do items are NOT exposed in entity attributes on HA 2026.10; fetch them
  // through the response-returning service. Cached per entity and invalidated
  // whenever that entity's state changes (the item-count state is the dirty
  // signal; the WS delta triggers 'data' which clears the cache).
  // HA 2026.10 todo services are summary-based: update/remove take `item` (the
  // text, required) - there is no item_uid in this version's service schema.
  var todoCache = {};
  HA.todoItems = function (entityId) {
    if (HA.status === 'demo') {
      var st = HA.get(entityId);
      return Promise.resolve((st && st.attributes && st.attributes.items) || []);
    }
    if (todoCache[entityId]) return Promise.resolve(todoCache[entityId]);
    return fetch(HA.url + '/api/services/todo/get_items?return_response', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + HA.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ entity_id: entityId, status: ['needs_action', 'completed'] })
    }).then(function (r) {
      if (!r.ok) throw new Error('todo.get_items HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      var items = (j.service_response && j.service_response[entityId] && j.service_response[entityId].items) || [];
      todoCache[entityId] = items;
      return items;
    });
  };
  HA.invalidateTodo = function (entityId) { delete todoCache[entityId]; };

  HA.calendarEvents = function (entityId, startISO, endISO) {
    // Demo payloads are REST-shaped, same as /api/calendars/<id> responses.
    if (HA.status === 'demo') return Promise.resolve(window.DEMO_PAYLOADS.calendarEvents || []);
    return rest('/api/calendars/' + entityId + '?start=' + encodeURIComponent(startISO) + '&end=' + encodeURIComponent(endISO));
  };

  // ------------------------------------------------------------ hourly forecast
  // HA removed the `forecast` attribute from weather entity states (it moved
  // to the weather.get_forecasts action), so the hourly strip, hi/lo and the
  // forecast dialog read this cache instead. The attribute stays as the
  // demo-mode fallback. 30-minute cadence, same as the old attribute refresh.
  HA.forecast = null;
  var forecastAt = 0;
  HA.loadForecast = function () {
    if (HA.status === 'demo') { HA.forecast = null; return Promise.resolve(null); }
    if (!HA.url || HA.status !== 'live') return Promise.resolve(null);
    if (HA.forecast && Date.now() - forecastAt < 30 * 60000) return Promise.resolve(HA.forecast);
    function grab(j) {
      var body = (j && (j.service_response || j)) || {};
      var r = body[C.today.weatherHourly] || (body[Object.keys(body)[0]]);
      HA.forecast = (r && r.forecast && r.forecast.length) ? r.forecast : null;
      forecastAt = Date.now();
      if (HA.forecast) App.emit('data');
      return HA.forecast;
    }
    // HA renamed the service field from `type` to `forecast_type` across
    // versions; try the older name first, fall back to the newer one.
    return rest('/api/services/weather/get_forecasts?return_response', { body: { entity_id: C.today.weatherHourly, type: 'hourly' } })
      .then(grab)
      .catch(function () {
        return rest('/api/services/weather/get_forecasts?return_response', { body: { entity_id: C.today.weatherHourly, forecast_type: 'hourly' } })
          .then(grab).catch(function () { return null; });
      });
  };

  // Photos: HA's media_source is authenticated, so the frame browses the
  // /media/frame-photos/<room> directory over its existing WebSocket and plays
  // signed per-file URLs. Nothing personal is served from /local/.
  // ---------------------------------------------------------------- photos
  // 2026-12-30: HA signs media URLs with a per-boot secret, so every HA
  // restart or update invalidates every URL this manifest holds - while the
  // frame's own token keeps working. A stale manifest then turns each
  // slideshow tick into a "Login attempt or request with invalid
  // authentication" WARNING in HA's log (the 2026-12-30 alert storm: 400+
  // failures/hour across the frames after the 2026.12.4 update). The
  // manifest self-heals from two directions:
  //  - WS reconnect: setStatus('live') below re-resolves a manifest older
  //    than 2 minutes immediately.
  //  - HA.photoUrlFailed(): any <img> whose signed URL fails calls it; the
  //    first attempt runs immediately, repeats are classified in healDone.
  var photosInflight = null;

  function photosAgeMinutes() {
    if (!HA.photos || !HA.photos.updated_at) return Infinity;
    var t = new Date(HA.photos.updated_at).getTime();
    return isNaN(t) ? Infinity : (Date.now() - t) / 60000;
  }
  HA.photosAge = photosAgeMinutes; // read by the slideshow's 20 h staleness guard

  function resolvePhotos() {
    if (HA.status === 'demo') { HA.photos = window.DEMO_PAYLOADS.photos; return Promise.resolve({ ok: true }); }
    if (!HA.url || HA.status !== 'live' || !HA.ws || HA.ws.readyState !== 1) return Promise.resolve({ wsDown: true });
    // Shared in-flight guard: wraps the resolve work only (never the WS-down
    // no-op above - that path must stay cheaply retryable), cleared when the
    // work settles, bypassed in demo mode. Racing callers (boot fires several
    // loadPhotos at once; photoUrlFailed can land mid-load) share ONE resolve
    // instead of ~200 resolve_media round-trips each.
    if (photosInflight) return photosInflight;
    var base = (C.photos && C.photos.source) || 'media-source://media_source/media/frame-photos';
    var suffix = (!C.frameId || C.frameId === 'living') ? '' : '/' + C.frameId;
    var source = base + suffix;
    photosInflight = HA.callWS('media_source/browse_media', { media_content_id: source }).then(function (res) {
      var kids = (res && res.children) || [];
      var imgs = kids.filter(function (c) {
        return c && (c.media_class === 'image' || /\.(jpe?g|png)$/i.test(c.title || ''));
      });
      return Promise.all(imgs.slice(0, 200).map(function (c) {
        return HA.callWS('media_source/resolve_media', { media_content_id: c.media_content_id, expires: 604800 })
          .then(function (r) {
            var url = r && r.url;
            if (url && url.charAt(0) === '/') url = HA.url + url;
            var name = c.title || '';
            var date = /^\d{4}-\d{2}-\d{2}/.test(name) ? name.slice(0, 10) : new Date().toISOString().slice(0, 10);
            var prof = C.profile && C.profile();
            return { url: url, date: date, place: (prof && prof.name) || '' };
          })
          .catch(function () { return null; });
      }));
    }).then(function (list) {
      var photos = list.filter(Boolean);
      // A fresh updated_at is the pool stamp slideshow.js checks on every
      // tick: it drops queues snapshotted against an older pool (otherwise a
      // healed manifest would never reach the screen - queues refill only
      // when they drain, up to ~47 min of dead URLs).
      HA.photos = photos.length ? { photos: photos, updated_at: new Date().toISOString() } : null;
      return { ok: !!HA.photos };
    }).catch(function () {
      // The browse command itself failed: HA answers the WS but media_source
      // is not loaded yet (the restart race), or it errored.
      return { cmdError: true };
    }).then(function (r) { photosInflight = null; return r; });
    return photosInflight;
  }

  // Public wrapper - resolve semantics unchanged for the existing callers
  // (success: the manifest; WS-down / browse-fail / empty pool: null).
  HA.loadPhotos = function () {
    return resolvePhotos().then(function (r) { return (r && r.ok) ? HA.photos : null; });
  };

  var heal = { timer: null, busy: false, lastOk: 0, cmdTries: 0, genTries: 0 };
  function healClear() { if (heal.timer) { clearTimeout(heal.timer); heal.timer = null; } }
  function healDone(r) {
    heal.busy = false;
    if (!r) { healClear(); return; }
    if (r.ok) { heal.lastOk = Date.now(); heal.cmdTries = 0; heal.genTries = 0; healClear(); return; }
    healClear();
    if (r.wsDown) {
      // (i) HA unreachable (restarting): retry fast. A slow cadence here is
      // what let the frames pile up failed logins during the 2026-12-30
      // restart - WS-down no-ops never consume the backoff below.
      heal.timer = setTimeout(healRun, 30000);
    } else if (r.cmdError) {
      // (ii) WS live but media_source not ready yet: fast retries, bounded.
      heal.cmdTries++;
      heal.timer = setTimeout(healRun, heal.cmdTries >= 5 ? 300000 : 30000);
    } else {
      // (iii) Genuine failure: pool empty or every per-item resolve failed.
      heal.genTries++;
      heal.timer = setTimeout(healRun, (heal.genTries === 1 ? 5 : 15) * 60000);
    }
  }
  function healRun() {
    healClear();
    if (heal.busy) return;
    heal.busy = true;
    resolvePhotos().then(healDone, healDone);
  }
  HA.photoUrlFailed = function () {
    if (HA.status === 'demo') return;
    if (heal.busy || heal.timer) return; // an attempt is in flight or scheduled
    // Fresh heal: the slideshow drops its stale queue on its next tick; give
    // that swap a minute before treating further errors as a new problem.
    if (heal.lastOk && Date.now() - heal.lastOk < 60000) return;
    healRun();
  };

  // ------------------------------------------------------------ websocket
  function send(msg) {
    msg.id = ++HA.msgId;
    HA.ws.send(JSON.stringify(msg));
    return msg.id;
  }

  // One-shot WS command (e.g. wine_cellar/get_cabinets). Resolves with the
  // command result; the pendingWS map is drained in ws.onmessage.
  HA.pendingWS = {};
  HA.callWS = function (type, data) {
    return new Promise(function (resolve, reject) {
      if (!HA.ws || HA.ws.readyState !== 1) { reject(new Error('websocket not open')); return; }
      var payload = Object.assign({}, data || {}, { id: ++HA.msgId, type: type });
      HA.pendingWS[payload.id] = { resolve: resolve, reject: reject };
      try { HA.ws.send(JSON.stringify(payload)); }
      catch (e) { delete HA.pendingWS[payload.id]; reject(e); }
    });
  };

  function setStatus(s) {
    if (HA.status === s) return;
    HA.status = s;
    if (s === 'live' || s === 'demo') { HA.offlineSince = null; if (s === 'live') signalHaAlive(); }
    else if (!HA.offlineSince) HA.offlineSince = Date.now();
    App.emit('ha-status', s);
    // Photo-manifest self-heal: an HA restart invalidates every signed media
    // URL, and the WS reconnect is the moment fresh ones exist again.
    // Re-resolve right away, before the slideshow's dead-URL queue can pile
    // up "invalid authentication" warnings on HA's side.
    if (s === 'live' && photosAgeMinutes() > 2) healRun();
  }

  var retryTimer = null, retryDelay = 5000;
  function connect() {
    setStatus('connecting');
    var wsUrl = HA.url.replace(/^http/, 'ws') + '/api/websocket';
    var ws;
    try { ws = new WebSocket(wsUrl); } catch (e) { scheduleRetry(); return; }
    HA.ws = ws;
    var opened = false;

    ws.onmessage = function (ev) {
      var m;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.type === 'auth_required') { ws.send(JSON.stringify({ type: 'auth', access_token: HA.token })); return; }
      if (m.type === 'auth_invalid') { setStatus('badtoken'); ws.close(); return; }
      if (m.type === 'auth_ok') {
        opened = true;
        retryDelay = 5000;
        send({ type: 'get_states' });
        return;
      }
      // One-shot WS commands (HA.callWS): resolve/reject by message id.
      if (m.type === 'result' && HA.pendingWS && HA.pendingWS[m.id]) {
        var p = HA.pendingWS[m.id];
        delete HA.pendingWS[m.id];
        if (m.success) p.resolve(m.result);
        else p.reject(new Error((m.error && m.error.message) || 'ws command failed'));
        return;
      }
      if (m.type === 'result' && m.success && m.result && Array.isArray(m.result)) {
        // get_states: keep only the entities we subscribe to
        var want = {};
        C.allEntities().forEach(function (id) { want[id] = true; });
        HA.states = {};
        m.result.forEach(function (o) { if (want[o.entity_id]) put(o.entity_id, o); });
        setStatus('live');
        App.emit('data');
        send({ type: 'subscribe_entities', entity_ids: Object.keys(want) });
        watchTakeovers();
        HA.loadForecast();
        return;
      }
      if (m.type === 'event' && m.event && (m.event.a || m.event.c)) {
        var changes = m.event.a || m.event.c; // "a": initial snapshot; "c": diffs
        for (var id in changes) {
          var d = changes[id];
          if (m.event.a) { if (d) applyCompact(id, d); touch(id); continue; }
          // Raw-diff ring buffer for sun.sun (devtools: HA.sunDiffLog) so the
          // next stale-state incident is diagnosable from the frame itself -
          // the 2026-10-26 sunset updated last_changed but never flipped s.
          if (id === 'sun.sun' && d && d !== '-') {
            (HA.sunDiffLog = HA.sunDiffLog || []).push({ t: Date.now(), d: d });
            if (HA.sunDiffLog.length > 10) HA.sunDiffLog.shift();
          }
          // Change diff, HA 2026.10 compact format (captured live on-frame
          // 2026-10-18): d["+"] = {s, lu, lc, a:{...}} carries the new state
          // and added/changed attributes; d["-"] = {a: [name, ...]} lists
          // REMOVED ATTRIBUTES. A "-" key is NOT whole-entity removal: the
          // previous handler deleted the entity whenever "-" appeared, which
          // also dropped the paired "+" (the new state) - any transition that
          // removes attributes (e.g. playing -> idle) left the entity as a
          // state-null stub and the view showed a live speaker as Unreachable.
          if (d === '-') { delete HA.states[id]; touch(id); continue; } // entity removal form
          var add = d['+'];
          var rem = d['-'];
          if (add) applyCompact(id, add);
          if (rem && rem.a && HA.states[id]) rem.a.forEach(function (k) { delete HA.states[id].attributes[k]; });
          if (add || rem) touch(id);
        }
      }
    };
    ws.onopen = function () { /* auth handshake drives progress */ };
    ws.onclose = function () {
      HA.ws = null;
      // Drain one-shot commands so nothing waits on a dead socket forever
      // (2026-12-30): pendingWS was previously drained only in onmessage, so
      // a socket dying mid-command left its promise unsettled for good - a
      // latent orphan the photo heal's in-flight latch would have turned into
      // a permanent heal lockup. Reject instead; every callWS consumer
      // catches (loadPhotos wrapper, resolvePhotos, the cellar cabinet load).
      var pend = HA.pendingWS; HA.pendingWS = {};
      for (var k in pend) { try { pend[k].reject(new Error('websocket closed')); } catch (e) {} }
      if (HA.status === 'badtoken') return; // no point retrying a bad token
      setStatus('offline');
      scheduleRetry();
    };
    ws.onerror = function () { if (!opened) { setStatus('offline'); } };

    function scheduleRetry() {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 60000);
    }
  }

  // Full-screen takeovers and household dialogs for the two events that
  // matter on a wall display. RISING-EDGE only (challenger P1): the old
  // handler re-fired on every data flush while the sensor stayed on, and the
  // day-mode gate silently swallowed night visitors on the household frame.
  // Household frames route to the spec'd night-safe dialogs (any mode);
  // bedroom frames keep the full-screen takeover, day-gated as before.
  function watchTakeovers() {
    var seen = { visitor: false, leak: false };
    App.on('data', function () {
      var prof = C.profile && C.profile();
      var household = !!(prof && prof.kind === 'household');
      var visitor = HA.on('binary_sensor.front_door_cam_visitor') || HA.on('binary_sensor.front_door_cam_person');
      if (visitor && !seen.visitor) {
        seen.visitor = true;
        if (household) { if (App.showHouseholdDoorbell) App.showHouseholdDoorbell(); }
        else if (App.mode === 'day' && App.current !== 'cameras' && App.doorbell) App.doorbell('binary_sensor.front_door_cam_visitor');
      }
      if (!visitor) seen.visitor = false; // re-arm after the sensor clears
      var leak = HA.on('binary_sensor.water_leak_detected');
      if (leak && !seen.leak) {
        seen.leak = true;
        if (App.alert) App.alert('water');
      }
      if (!leak) seen.leak = false;
    });
  }

  // ------------------------------------------------------------ keep-alive
  // The XR819 radio deep-sleeps 15 s after the last packet on wlan0 (the
  // system's IDLETIMER netlink rule), which strands adb and starves push
  // updates. A WS ping every 10 s keeps the interface under that threshold
  // on wall power. Authenticated on the existing connection - no extra
  // HTTP path, no preflight, one tiny frame each way. The pong arrives as
  // an unclaimed result id and is ignored by the handler above.
  setInterval(function () {
    if (HA.status === 'live' && HA.ws && HA.ws.readyState === 1) {
      try { send({ type: 'ping' }); } catch (e) { }
    }
  }, 10000);

  // Refresh the hourly forecast cache every 30 minutes while live.
  setInterval(function () { if (HA.status === 'live') HA.loadForecast(); }, 30 * 60000);

  // ------------------------------------------------------------ drift heal (REST safety net)
  // 2026-10-26 incident: a compact diff updated sun.sun's last_changed but
  // the state never flipped on-frame - the frame kept day colours at 22:10
  // until an app restart. The subscribe_entities parser looks correct on
  // read, so these polls are belt-and-suspenders: if any subscribed state
  // drifts from reality, REST heals it. Guarded merge, never a wholesale
  // reset (challenger): a poll response in flight while a WS diff lands
  // must not clobber the newer diff, and views only repaint on a real
  // state change (no 15-minutely GUI storms).
  function healEntity(o) {
    if (!o || !o.entity_id) return false;
    var id = o.entity_id;
    var cur = HA.states[id];
    if (!cur) { put(id, o); touch(id); return true; }
    var tNew = new Date(o.last_changed || 0).getTime();
    var tCur = new Date(cur.last_changed || 0).getTime();
    if (isNaN(tNew)) tNew = 0;
    if (isNaN(tCur)) tCur = 0;
    // Newer on the server, OR the incident shape: same last_changed with a
    // different cached state (the diff carried lc but never applied s).
    if (tNew > tCur || (tNew === tCur && o.state !== cur.state)) { put(id, o); touch(id); return true; }
    return false;
  }
  // Fast lane every 5 min: sun.sun drives the theme + idle overlay.
  function pollSun() {
    if (HA.status !== 'live' || !HA.url) return;
    rest('/api/states/sun.sun').then(function (d) { healEntity(d); signalHaAlive(); }).catch(function () { });
  }
  HA.pollSun = pollSun; // exposed for on-frame verification via devtools
  setInterval(pollSun, 300000);
  // Full sweep every 15 min: every subscribed entity whose cached STATE
  // drifted from HA is healed. Attribute-only refreshes skip the repaint
  // (put still corrects the cache) - state flips are what broke before.
  setInterval(function () {
    if (HA.status !== 'live' || !HA.url) return;
    var want = {};
    C.allEntities().forEach(function (id) { want[id] = true; });
    rest('/api/states').then(function (list) {
      (list || []).forEach(function (o) { if (want[o.entity_id]) healEntity(o); });
      signalHaAlive();
    }).catch(function () { });
  }, 900000);

  // ------------------------------------------------------------ boot
  HA.init = function () {
    var q = new URLSearchParams(location.search);
    var demo = q.has('demo');
    if (demo) return bootDemo();
    // The loopback AssetServer is single-threaded with a small accept backlog,
    // and first boot fires many parallel resource requests; the /ha.json
    // fetch can get refused in that crowd, which silently dropped the frame
    // into demo mode. Retry a few times before giving up.
    function fetchHaJson(tries) {
      return fetch('/ha.json').then(function (r) {
        if (!r.ok) throw new Error('ha.json HTTP ' + r.status);
        return r.json();
      }).catch(function (e) {
        if (tries > 0) return new Promise(function (res) { setTimeout(function () { res(fetchHaJson(tries - 1)); }, 1000); });
        throw e;
      });
    }
    fetchHaJson(3).then(function (cfg) {
      if (!cfg || !cfg.url || !cfg.token) return bootDemo();
      HA.url = cfg.url.replace(/\/$/, '');
      HA.token = cfg.token;
      if (cfg.frame && typeof cfg.frame === 'string') {
        C.frameId = cfg.frame; // profile identity
        App.applyProfileNav(); // build the profile-driven bottom nav as early as possible
        App.applyDesign(); // re-resolve theme now that the profile default is known
      }
      // Landing correction: App.start may have navigated before ha.json
      // resolved (defaulting to the LIVING profile's landing). If this
      // frame's profile says the landing view differs and the user hasn't
      // navigated yet, honor it. The hash check accepts '' and '#home' (the
      // historic default) - and the current check accepts the two possible
      // pre-resolution landings ('overview' living, legacy 'home').
      var prof = C.profile();
      if (prof.landing !== 'overview' && prof.landing !== 'home' &&
          (location.hash === '' || location.hash === '#home' || location.hash === '#overview') &&
          (App.current === 'home' || App.current === 'overview' || App.current === null)) {
        App.go(prof.landing);
      }
      connect();
    }).catch(function (e) {
      // Never silent: a boot failure here used to look like "frame runs demo
      // for no reason" (a handler crash inside connect() landed here).
      console.error('ha.json boot failed:', e);
      bootDemo();
    });

    function bootDemo() {
      var D = window.DEMO_STATES;
      HA.states = D ? D.states : {};
      setStatus('demo');
      if (window.DEMO_PAYLOADS) {
        // Demo default: a busy weekday afternoon - DESKTOP DEV ONLY. On a
        // real frame the fake clock is wrong on a wall display, and its
        // fixed offset bakes against the pre-NTP boot clock then inherits
        // the whole NTP step when sync lands (the "9:56pm" incident). The
        // frame shows the true system time; only dev browsers get 15:18.
        if (!/Android/.test(navigator.userAgent)) App.setTime(15, 18);
        setTimeout(function () { App.toast('Demo data \u00B7 no Home Assistant connection', { ms: 5000, icon: 'bolt' }); }, 900);
      }
      App.emit('data');
    }
  };

  // Run before the shell's first App.go so the landing view renders with
  // states already populated (demo loads synchronously, live starts async).
  HA.init();
})();
