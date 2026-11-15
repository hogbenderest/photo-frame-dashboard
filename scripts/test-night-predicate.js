// Matrix test for the frame night schedule: sunset entry, fixed 07:00 wake
// (all year), hour fallback, manual Sleep override. Evaluates the REAL
// predicates from dashboard/js/app.js in a vm with stubbed HA/DOM globals -
// no logic is duplicated here. Run: node scripts/test-night-predicate.js
'use strict';
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var src = fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'js', 'app.js'), 'utf8');

// --- stubs -------------------------------------------------------------
var sunState = null;
var store = {};
function cls() { return { add: function () {}, remove: function () {}, toggle: function () {}, contains: function () { return false; } }; }
var sandbox = {
  console: console,
  window: {},
  document: {
    addEventListener: function () {},
    documentElement: { dataset: {}, classList: cls() },
    getElementById: function () { return { classList: cls() }; },
    querySelector: function () { return null; },
    querySelectorAll: function () { return []; }
  },
  localStorage: {
    getItem: function (k) { return (k in store) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; }
  },
  navigator: { userAgent: 'node-harness' },
  location: { search: '' },
  URLSearchParams: URLSearchParams,
  setTimeout: function (fn, ms) { return 0; },
  clearTimeout: function () {},
  requestAnimationFrame: function () { return 0; }
};
sandbox.window.HAPEOPLE = { people: [], family: [] };
sandbox.HA = { state: function (id) { return id === 'sun.sun' ? sunState : null; } };
sandbox.HACONFIG = sandbox.window.HACONFIG = { profile: function () { return { nightMode: true }; } };
sandbox.window.localStorage = sandbox.localStorage;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'app.js' });

var App = sandbox.window.App;
App.rerender = function () {}; // no views loaded in the harness; the clock move is what matters

// --- matrix ------------------------------------------------------------
// Perth, AWST, no DST: sunrise 05:04 (summer) - 07:15 (winter),
// sunset 17:20 (winter) - 20:16 (summer).
// [label, hour, minute, sun.sun state, override before, expected night]
var CASES = [
  ['summer pre-dawn, below horizon', 4, 30, 'below_horizon', null, true],
  ['SUMMER FIX: 05:30 above horizon must stay night', 5, 30, 'above_horizon', null, true],
  ['06:55 above horizon must stay night', 6, 55, 'above_horizon', null, true],
  ['07:05 above horizon wakes', 7, 5, 'above_horizon', null, false],
  ['winter 06:50 below horizon stays night', 6, 50, 'below_horizon', null, true],
  ['winter 07:05 below horizon still wakes (fixed 7am)', 7, 5, 'below_horizon', null, false],
  ['winter 07:20 above horizon is day', 7, 20, 'above_horizon', null, false],
  ['winter 16:00 above horizon is day', 16, 0, 'above_horizon', null, false],
  ['winter 17:30 below horizon (sunset entry)', 17, 30, 'below_horizon', null, true],
  ['summer 19:00 above horizon is day', 19, 0, 'above_horizon', null, false],
  ['summer 20:30 below horizon (sunset entry)', 20, 30, 'below_horizon', null, true],
  ['23:30 below horizon', 23, 30, 'below_horizon', null, true],
  ['00:30 below horizon', 0, 30, 'below_horizon', null, true],
  ['sun entity missing 06:00 (boot race)', 6, 0, null, null, true],
  ['sun entity missing 06:30, hour fallback < 7', 6, 30, null, null, true],
  ['sun entity missing 08:00, hour fallback day', 8, 0, null, null, false],
  ['sun entity missing 21:30, fallback entry is 22:00 (pre-existing)', 21, 30, null, null, false],
  ['sun entity missing 23:00, hour fallback night', 23, 0, null, null, true],
  ['manual Sleep at 08:00 wins over schedule', 8, 0, 'above_horizon', 'sleep', true],
  ['Auto (override cleared) at 08:00 returns to schedule', 8, 0, 'above_horizon', null, false]
];

var fail = 0;
console.log('night schedule matrix (WAKE_HOUR fixed 07:00, sunset entry)');
CASES.forEach(function (c) {
  sunState = c[3];
  App.setTime(c[1], c[2]);
  if (c[4] !== null) App.nightOverride(c[4]); else App.nightOverride(null);
  var got = App.isNightThemeActive();
  var ok = got === c[5];
  if (!ok) fail++;
  console.log((ok ? '  PASS ' : '  FAIL ') + (c[1] < 10 ? '0' + c[1] : c[1]) + ':' + (c[2] < 10 ? '0' + c[2] : c[2]) +
    ' sun=' + (c[3] || 'missing') + (c[4] ? ' override=' + c[4] : '') +
    ' -> ' + (got ? 'night' : 'day') + (ok ? '' : ' (expected ' + (c[5] ? 'night' : 'day') + ')') +
    '  ' + (ok ? '' : '!! ' + c[0]));
});

// boundary: the fallback hour edge itself
sunState = null;
App.setTime(6, 59); App.nightOverride(null);
if (App.isNightThemeActive() !== true) { fail++; console.log('  FAIL 06:59 fallback boundary (expected night)'); }
else console.log('  PASS 06:59 fallback boundary -> night');
App.setTime(7, 0);
if (App.isNightThemeActive() !== false) { fail++; console.log('  FAIL 07:00 fallback boundary (expected day)'); }
else console.log('  PASS 07:00 fallback boundary -> day');

// ---- manual Sleep expiry (2026-11-15) -------------------------------------
// Rule: min(next 07:00 strictly after set-time, set-time + 4h). The
// assertions read App.nightOverride() (the authoritative getter), not the
// theme, because expiry can land inside automatic night and stay invisible.
function expCase(label, setH, setM, checkH, checkM, sun, expectCleared) {
  sunState = sun;
  App.setTime(setH, setM);
  App.nightOverride('sleep');
  App.setTime(checkH, checkM);
  var cleared = App.nightOverride() === null;
  var ok = cleared === expectCleared;
  if (!ok) fail++;
  console.log((ok ? '  PASS ' : '  FAIL ') + 'sleep@' + (setH < 10 ? '0' + setH : setH) + ':' + (setM < 10 ? '0' + setM : setM) +
    ' check@' + (checkH < 10 ? '0' + checkH : checkH) + ':' + (checkM < 10 ? '0' + checkM : checkM) +
    ' sun=' + (sun || 'missing') + ' -> override ' + (cleared ? 'CLEARED' : 'held') + (ok ? '' : ' (expected ' + (expectCleared ? 'cleared' : 'held') + ')  ' + (ok ? '' : '!! ' + label)));
}
expCase('3am sleep holds to the 07:00 wake', 3, 0, 6, 55, 'below_horizon', false);
expCase('3am sleep expires at 07:00 wake', 3, 0, 7, 5, 'above_horizon', true);
expCase('set at 06:00: next-07:00 beats the 4h cap', 6, 0, 7, 10, 'above_horizon', true);
expCase('set at exactly 07:00: next wake is TOMORROW (no instant expiry)', 7, 0, 7, 10, 'above_horizon', false);
expCase('afternoon test tap expires after 4h', 16, 31, 20, 35, 'above_horizon', true);
expCase('afternoon test tap held within 4h', 16, 31, 19, 0, 'above_horizon', false);

// 4h cap across midnight cannot be expressed with setTime (it shifts hours
// within the real day, so "23:30 then 03:30" would travel BACKWARD): stamp
// the timestamp directly at the check time instead.
function stampCase(label, ageMs, expectCleared) {
  sunState = 'below_horizon'; // 03:30, inside automatic night
  App.setTime(3, 30);
  App.nightOverride('sleep');
  store['hq-night-sleep-at'] = String(App.now().getTime() - ageMs);
  var cleared = App.nightOverride() === null;
  var stillNight = App.isNightThemeActive(); // auto night must hold seamlessly
  var ok = cleared === expectCleared && stillNight === true;
  if (!ok) fail++;
  console.log((ok ? '  PASS ' : '  FAIL ') + label + ' -> override ' + (cleared ? 'CLEARED' : 'held') +
    ', theme ' + (stillNight ? 'night (seamless)' : 'DAY (!! interrupted auto night)') +
    (ok ? '' : ' (expected ' + (expectCleared ? 'cleared' : 'held') + ' + night)'));
}
stampCase('4h cap: sleep set 23:30, checked 03:30 (exactly at limit)', 4 * 60 * 60 * 1000, true);
stampCase('4h cap boundary: 1 minute inside the window', 4 * 60 * 60 * 1000 - 60000, false);

// legacy migration: an override written before the timestamp existed must
// be treated as expired immediately (never persist silently)
sunState = 'above_horizon';
App.setTime(9, 44);
store['hq-night-override'] = 'sleep';
delete store['hq-night-sleep-at'];
if (App.nightOverride() !== null) { fail++; console.log('  FAIL legacy sleep without timestamp (expected immediate expiry)'); }
else console.log('  PASS legacy sleep without timestamp -> cleared immediately');

// expiry must be reachable for non-nightMode profiles too (Wind down still
// writes the override on those frames; the applyNightTheme kick does it)
sandbox.HACONFIG.profile = function () { return { nightMode: false }; };
App.setTime(16, 31);
App.nightOverride('sleep');
App.setTime(21, 0);
App.applyNightTheme(); // the periodic kick, not the theme-gated path
var goneForNonNight = App.nightOverride() === null;
if (!goneForNonNight) { fail++; console.log('  FAIL non-nightMode profile override expiry via applyNightTheme kick'); }
else console.log('  PASS non-nightMode profile override expires via the applyNightTheme kick');
sandbox.HACONFIG.profile = function () { return { nightMode: true }; };

console.log(fail === 0 ? 'ALL PASS' : fail + ' FAILURE(S)');
process.exit(fail === 0 ? 0 : 1);
