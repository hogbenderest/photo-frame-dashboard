#!/bin/zsh
#
# deploy-all-frames.sh
#
# Rebuild the dashboard for each active frame (bundling that frame's
# ~/.config/frame-ha/<frame>.json token), install it over adb, then verify the
# profile and the new /media photo loader. Run this from Terminal: macOS Local
# Network privacy blocks adb from the OpenCode shell, but Terminal has
# permission.
#
# Usage:
#   zsh ~/photo-frame-dashboard/scripts/deploy-all-frames.sh
#
# Exit: 0 if every frame deployed and verified, 1 otherwise.

set -uo pipefail

REPO="$HOME/photo-frame-dashboard"
KIOSK="$REPO/dashboard/kiosk"
FRAMES=(living helen_ian alexa study)
PORT=9222
FAIL=0

cd "$KIOSK" || { echo "missing $KIOSK"; exit 1; }

# The adb server inherits the Local Network permission of the process that
# started it. If OpenCode started it, Terminal's client talks to a blocked
# server and every connect fails with "No route to host". Restart it here so it
# is owned by Terminal.
echo "Restarting adb server so it inherits Terminal's Local Network permission..."
adb kill-server >/dev/null 2>&1 || true
adb start-server >/dev/null 2>&1 || true

for f in $FRAMES; do
  echo ""
  echo "================ $f ================"
  ip=$(node -e "const f=require('$REPO/frames.json'); const e=f['$f']; console.log(e && e.ip && e.ip !== 'TBD' ? e.ip : 'MISSING')" 2>/dev/null)
  if [[ "$ip" == "MISSING" || -z "$ip" ]]; then
    echo "SKIP: no IP in frames.json"
    FAIL=1
    continue
  fi
  if [[ ! -f "$HOME/.config/frame-ha/$f.json" ]]; then
    echo "SKIP: missing ~/.config/frame-ha/$f.json"
    FAIL=1
    continue
  fi

  adb connect "$ip" >/dev/null 2>&1 || true
  state=$(adb -s "$ip" get-state 2>/dev/null)
  if [[ "$state" != "device" ]]; then
    echo "ADB NOT READY: $ip (state: ${state:-none})"
    echo "Try: adb kill-server; adb start-server; adb connect $ip; adb devices -l"
    FAIL=1
    continue
  fi

  if ! ./update-frame.sh "$f"; then
    echo "DEPLOY FAILED: $f"
    FAIL=1
    continue
  fi

  sleep 2
  adb -s "$ip" shell am force-stop com.wesbos.homehq >/dev/null 2>&1
  adb -s "$ip" shell am start -n com.wesbos.homehq/.MainActivity --ez debug true >/dev/null 2>&1
  sleep 10

  sock=$(adb -s "$ip" shell "cat /proc/net/unix | grep -o 'webview_devtools_remote_[0-9]*'" 2>/dev/null | tr -d '\r' | head -1)
  if [[ -z "$sock" ]]; then
    echo "VERIFY FAILED: no WebView devtools socket (is the frame awake?)"
    FAIL=1
  else
    adb -s "$ip" forward "tcp:$PORT" "localabstract:$sock" >/dev/null 2>&1
    sleep 1
    node --input-type=module - "$f" "$PORT" <<'NODE'
const frame = process.argv[2];
const port = process.argv[3];
const pages = await (await fetch(`http://localhost:${port}/json`)).json();
const page = pages.find((p) => p.type === 'page');
if (!page) { console.log('VERIFY FAILED: no page target'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve) => {
  const mid = ++id;
  pending.set(mid, resolve);
  ws.send(JSON.stringify({ id: mid, method, params }));
});
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
await new Promise((resolve) => { ws.onopen = resolve; });
const expression = `JSON.stringify({
  frame: HACONFIG.frameId,
  ha: HA.status,
  view: App.current,
  photos: (HA.photos && HA.photos.photos) ? HA.photos.photos.length : 0,
  first: (HA.photos && HA.photos.photos && HA.photos.photos[0]) ? HA.photos.photos[0].url.slice(0, 36) : null
})`;
let state = null;
for (let i = 0; i < 15; i++) {
  const out = await send('Runtime.evaluate', { expression, returnByValue: true });
  state = JSON.parse(out.result.result.value);
  if (state.ha === 'live' && state.photos > 0) break;
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
ws.close();
console.log(JSON.stringify(state));
process.exit(state.frame === frame && state.ha === 'live' && state.photos > 0 ? 0 : 1);
NODE
    rc=$?
    [[ $rc -ne 0 ]] && FAIL=1
    adb -s "$ip" forward --remove "tcp:$PORT" >/dev/null 2>&1
  fi

  # Normal launch turns WebView debugging back off.
  adb -s "$ip" shell am force-stop com.wesbos.homehq >/dev/null 2>&1
  adb -s "$ip" shell am start -n com.wesbos.homehq/.MainActivity >/dev/null 2>&1
done

echo ""
if [[ $FAIL -eq 0 ]]; then
  echo "ALL FRAMES OK"
else
  echo "SOME FRAMES FAILED (see above)"
fi
exit $FAIL
