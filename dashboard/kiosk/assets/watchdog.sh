#!/system/bin/sh
# HQ frame watchdog - half-hourly-ish, runs as ROOT under the setsid scheduler.
# Escalation ladder (challenger-reviewed design, revised after on-device findings):
#   check   : app process (ps), loopback AssetServer HTTP probe, gateway ping
#             (3/3 loss), deploy sentinel
#   act     : am start / force-stop+am start / wifi toggle
#   reboot  : only after 3 consecutive failing checks AND >6h since the last
#             watchdog reboot (hard cap against reboot loops)
# Isolated 4th check: the adbd TCP listener (maintenance channel). A wedged
#   adbd leaves the frame adb-unreachable while the dashboard itself stays
#   fully functional (seen live on two ~6-day-uptime frames, 2026-10-25;
#   a user toggling a light proved the radio fine while adb SYNs went
#   unaccepted). This branch NEVER feeds the reboot ladder - a maintenance
#   channel must not reboot an otherwise-healthy screen. It bounces adbd via
#   setprop ctl.restart (init guarantees the restart; no stop-then-start
#   window) and exits; the next pass's silence is the recovery evidence.
# Isolated 5th check (2026-11-01): a SECOND wedge mode keeps the LISTEN
#   socket up while the ADB protocol loop is dead - TCP connects, the
#   handshake hangs forever (two frames stranded this way 2026-10-31;
#   recovery required a power cycle). No passive probe can distinguish
#   this from healthy: a healthy adbd answers nothing until a valid client
#   CNXN, so LISTEN-up-protocol-dead is invisible to this shell. This
#   check therefore does a SCHEDULED daily ctl.restart adbd, bounding every
#   adbd failure mode to <= 24h. adbd owns no dashboard state, so the bounce
#   is invisible on screen. Still never feeds the reboot ladder.
# Layer 2 (MainActivity webWatchdog) owns JS-level health: reload the WebView
# on a stale in-app beat, then escalate its own process restart. Root cron
# CANNOT read app data on this vendor build (kernel hook - verified), so this
# layer probes the AssetServer over loopback HTTP instead: that uniquely
# catches a dead server thread, which a WebView reload cannot fix.
# 2026-11-08: Layer 2 also watches a separate HA-alive stamp (the JS layer
# proves external HA reachability); fresh beat + stale HA stamp = the helen_ian
# WebView hang (loopback fine, external dead, root shell fine). Recovery for
# that mode is Layer 2's reload/restart, NOT this script.
# Log-only HA probe: reachability of HA from root (http://HA_LOCAL/manifest.json
# - the unauthenticated 200 path; /api/ would 401, which busybox wget 1.20
# treats as a fatal error). Root CAN reach HA during a WebView-only hang, so
# this probe can neither detect that mode nor fix it, and per the adbd-check
# precedent (a maintenance signal must never reboot an otherwise-healthy
# screen) it never feeds $problem or the ladder - diagnosis value only: it
# separates device-wide HA unreachability from WebView-only in the log.
# Everything is logged; log caps at 100KB with one .1 backup.
WD=/data/local/tmp/hq-watchdog
LOG=$WD/watchdog.log
ST=$WD/state
PKG=com.wesbos.homehq
ACT=com.wesbos.homehq/.MainActivity
GW=192.168.86.1
HA_LOCAL=192.168.86.109:8123

log() { echo "$(date '+%m-%d %H:%M:%S') $*" >> $LOG; }

# --- log rotation: cap 100KB, keep one backup ---
LOGSZ=0
[ -f "$LOG" ] && LOGSZ=$(wc -c < "$LOG" 2>/dev/null || echo 0)
if [ "$LOGSZ" -gt 102400 ]; then mv -f "$LOG" "$LOG.1"; : > "$LOG"; fi

# --- deploy in progress: log and stand down (update-frame.sh sets this) ---
if [ -f $WD/deploy ]; then log "deploy sentinel present - skipping check"; exit 0; fi

# --- ISOLATED check: adbd maintenance listener (never feeds the reboot ladder).
#     0x15B3 = 5555, 0A = LISTEN, in /proc/net/tcp{,6}. No netstat dependency. ---
if ! grep -q ':15B3 [0-9A-F:]* 0A ' /proc/net/tcp 2>/dev/null \
   && ! grep -q ':15B3 [0-9A-F:]* 0A ' /proc/net/tcp6 2>/dev/null; then
  log "action: ctl.restart adbd (listener wedged - maintenance channel only; dashboard unaffected)"
  setprop ctl.restart adbd
  exit 0
fi

# --- ISOLATED check: scheduled daily adbd bounce (never feeds the reboot
#     ladder; see the header note for why detection is impossible here). ---
BB=$WD/adbd-bounce
LAST_B=0
[ -f "$BB" ] && LAST_B=$(cat "$BB" 2>/dev/null)
case "$LAST_B" in ''|*[!0-9]*) LAST_B=0 ;; esac
NOW_B=$(date +%s)
if [ "$LAST_B" -eq 0 ] || [ $((NOW_B - LAST_B)) -ge 86400 ]; then
  echo "$NOW_B" > "$BB"
  log "action: ctl.restart adbd (scheduled daily bounce - maintenance channel only; dashboard unaffected)"
  setprop ctl.restart adbd
  exit 0
fi

# --- state: consecutive failures + last reboot time ---
fail=0; last_reboot=0
[ -f $ST ] && . $ST

# --- checks ---
alive=$(ps | grep $PKG | grep -v grep | head -1)
srv_ok=0
busybox-smp wget -q -T 5 -O /dev/null http://127.0.0.1:8123/index.html 2>/dev/null && srv_ok=1
gw_ok=1
ping -c 3 -W 2 $GW >/dev/null 2>&1 || gw_ok=0
# Log-only HA probe (see header): never appended to $problem.
ha_ok=0
busybox-smp wget -q -T 5 -O /dev/null "http://$HA_LOCAL/manifest.json" 2>/dev/null && ha_ok=1
[ "$ha_ok" = "0" ] && log "note: ha-unreachable from root (probe to $HA_LOCAL/manifest.json failed; not escalated)"

log "check: app=${alive:+alive} srv=$srv_ok gw=$gw_ok ha=$ha_ok fail=$fail"

problem=""
[ -z "$alive" ] && problem="app-dead"
[ -n "$alive" ] && [ "$srv_ok" = "0" ] && problem="$problem server-dead"
[ "$gw_ok" = "0" ] && problem="$problem gw-unreachable"

if [ -z "$problem" ]; then
  echo "fail=0 last_reboot=$last_reboot" > $ST
  exit 0
fi

log "PROBLEM:$problem (check $((fail + 1)))"
fail=$((fail + 1))
now=$(date +%s)
echo "fail=$fail last_reboot=$last_reboot" > $ST

# --- actions ---
if [ -z "$alive" ]; then
  log "action: am start (app process missing)"
  am start -n $ACT
  exit 0
fi
if [ "$srv_ok" = "0" ]; then
  log "action: force-stop + am start (AssetServer dead - reload cannot fix)"
  am force-stop $PKG
  sleep 5
  am start -n $ACT
fi
if [ "$gw_ok" = "0" ] && [ "$fail" -ge 2 ]; then
  log "action: wifi toggle (gateway unreachable 3/3 on consecutive checks)"
  svc wifi disable
  sleep 3
  svc wifi enable
fi

# --- reboot: 3 consecutive failing checks, capped at one per 6 hours ---
if [ "$fail" -ge 3 ]; then
  if [ $((now - last_reboot)) -gt 21600 ]; then
    log "action: REBOOT (3 consecutive failures, ${last_reboot}s was last)"
    echo "fail=0 last_reboot=$now" > $ST
    sync
    reboot
  else
    log "reboot suppressed - within 6h of last watchdog reboot"
  fi
fi
