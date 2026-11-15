// Post-deploy frame identity check. Confirms the APK on the forwarded
// DevTools port runs the INTENDED profile before any further work - one
// tunnel port = one frame, and the profile mix-up of 2026-11-14 (study
// ha.json briefly on helen_ian) is the failure this guards against.
// Usage: node scripts/verify-frame.mjs <expected-frame-id>
// Prereq: the frame's WebView debug socket is already forwarded to
// tcp:9222 (am start --ez debug true, adb forward tcp:9222
// localabstract:webview_devtools_remote_<pid>). Exits 1 on mismatch.
const want = process.argv[2];
if (!want) { console.error('usage: verify-frame.mjs <expected-frame-id>'); process.exit(2); }

const res = await fetch('http://localhost:9222/json');
const pages = await res.json();
const page = pages.find((p) => p.type === 'page');
if (!page) { console.error('no page target on tcp:9222'); process.exit(2); }

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve) => {
  const mid = ++id;
  pending.set(mid, resolve);
  ws.send(JSON.stringify({ id: mid, method, params }));
});
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
await new Promise((r) => { ws.onopen = r; });
await send('Runtime.enable');
const out = await send('Runtime.evaluate', {
  expression: `JSON.stringify({ frameId: window.HACONFIG.frameId, mode: window.App.mode, override: (window.App.nightOverride ? window.App.nightOverride() : null), ha: window.HA.status })`,
  returnByValue: true,
});
ws.close();
const state = JSON.parse(out.result.result.value);
console.log(JSON.stringify(state));
if (state.frameId !== want) {
  console.error(`FRAME MISMATCH: expected ${want}, frame reports ${state.frameId}`);
  process.exit(1);
}
console.log(`verify-frame: OK (${want})`);
