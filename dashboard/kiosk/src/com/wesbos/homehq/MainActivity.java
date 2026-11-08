package com.wesbos.homehq;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslError;
import android.webkit.SslErrorHandler;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Full-screen kiosk WebView for the Home HQ wall tablet.
 * - Immersive mode hides the status + navigation bars (true 1280x800).
 * - Exit: hold two fingers still on the screen for 1.5s to go to the regular launcher.
 * - Remote debugging is OFF unless launched with the debug extra (every app on this device
 *   gets root, so the devtools socket should only exist while actively debugging):
 *     adb shell am start -n com.wesbos.homehq/.MainActivity --ez debug true
 * - Launch with a URL: adb shell am start -a android.intent.action.VIEW -d <url> -n com.wesbos.homehq/.MainActivity
 */
public class MainActivity extends Activity {
  static final String TAG = "HomeHQ";
  static final String DEFAULT_URL = "http://127.0.0.1:8123/index.html";
  static final long EXIT_HOLD_MS = 1500;
  static final float EXIT_SLOP_PX = 60;

  private WebView web;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private final int[] exitIds = new int[2];
  private final float[] exitX = new float[2];
  private final float[] exitY = new float[2];
  private boolean exitArmed;

  private final Runnable exitToLauncher = new Runnable() {
    @Override
    public void run() {
      exitArmed = false;
      Log.i(TAG, "Two-finger hold: exiting to launcher");
      Intent home = new Intent(Intent.ACTION_MAIN);
      home.addCategory(Intent.CATEGORY_HOME);
      home.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      startActivity(home);
      finish();
    }
  };

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    applyDebugFlag(getIntent());
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        | WindowManager.LayoutParams.FLAG_FULLSCREEN);

    web = new WebView(this);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setUseWideViewPort(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    // WebView 74+ blocks the file:// scheme by default; the local mode
    // (file:///sdcard/dashboard/index.html) needs this explicit opt-in.
    s.setAllowFileAccess(true);
    web.setWebViewClient(new WebViewClient() { // keep navigation inside the kiosk
      // Android 6.0's 2016-era trust store predates the roots most modern sites chain to
      // (Let's Encrypt, GTS), and this device's su has no CAP_SYS_ADMIN/DAC_OVERRIDE so the
      // system CA store cannot be extended and the vendor's CertInstaller is hollow. For a
      // single-purpose kiosk on an untrusted-device budget (see docs/fangor-114k.md), accept
      // SSL_UNTRUSTED chains for any host; expired / mismatched / otherwise-invalid
      // certificates still hard-fail.
      // No @Override: the SDK stub's WebViewClient cannot declare this method because it
      // references the hidden android.webkit.SslError; the runtime framework class has it
      // and dispatch lands here normally.
      public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
        if (error.getPrimaryError() == SslError.SSL_UNTRUSTED) {
          handler.proceed();
        } else {
          handler.cancel();
        }
      }
    });
    // JS bridge for real backlight control. Safe on API 17+ (this is API 23):
    // the classic addJavascriptInterface reflection exploit requires API < 17.
    // The page guards with window.Frame && Frame.brightness (dev browsers and
    // older APKs no-op).
    web.addJavascriptInterface(new BrightnessBridge(), "Frame");
    setContentView(web);

    try {
      new AssetServer(this, 8123).start();
    } catch (Exception e) {
      Log.w(TAG, "AssetServer failed to start: " + e);
    }

    startWatchdog();
    handler.postDelayed(webWatchdog, 60000);

    if (getIntent().getBooleanExtra("seedca", false)) seedCertsFromAssets();

    String url = getIntent().getDataString();
    web.loadUrl(url != null ? url : DEFAULT_URL);
  }

  /**
   * One-time helper (launch with --ez seedca true): feed the bundled Let's Encrypt roots
   * through the system certificate installer so Android 6's default trust picks them up
   * from the user store. The frame's vendor CertInstaller file picker is non-functional,
   * so this is the supported path to getting the roots installed.
   */
  private void seedCertsFromAssets() {
    String[] names = {"isrg-root-x1.pem", "isrg-root-x2.pem"};
    for (String name : names) {
      try {
        InputStream in = getAssets().open(name);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        in.close();
        X509Certificate cert = (X509Certificate) CertificateFactory.getInstance("X.509")
            .generateCertificate(new ByteArrayInputStream(out.toByteArray()));
        Intent install = new Intent("android.credentials.INSTALL");
        install.putExtra("CERTIFICATE", cert.getEncoded()); // KeyChain.EXTRA_CERTIFICATE
        install.putExtra("name", "ISRG " + (name.contains("x2") ? "X2" : "X1"));
        startActivity(install);
        Log.i(TAG, "seeded install intent for " + name);
        Thread.sleep(500); // let the two dialogs stack in order
      } catch (Exception e) {
        Log.w(TAG, "seed " + name + " failed: " + e);
      }
    }
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    applyDebugFlag(intent);
    String url = intent.getDataString();
    if (url != null) web.loadUrl(url);
  }

  /** Remote debugging only when explicitly requested; any normal launch turns it back off. */
  private void applyDebugFlag(Intent intent) {
    boolean debug = intent != null && intent.getBooleanExtra("debug", false);
    WebView.setWebContentsDebuggingEnabled(debug);
    Log.i(TAG, "WebView remote debugging " + (debug ? "ON" : "off"));
  }

  /** Watches for the two-finger exit hold; all touches still go to the page. */
  @Override
  public boolean dispatchTouchEvent(MotionEvent e) {
    switch (e.getActionMasked()) {
      case MotionEvent.ACTION_POINTER_DOWN:
        if (e.getPointerCount() == 2) {
          for (int i = 0; i < 2; i++) {
            exitIds[i] = e.getPointerId(i);
            exitX[i] = e.getX(i);
            exitY[i] = e.getY(i);
          }
          exitArmed = true;
          handler.removeCallbacks(exitToLauncher);
          handler.postDelayed(exitToLauncher, EXIT_HOLD_MS);
        } else {
          cancelExit(); // 3+ fingers
        }
        break;
      case MotionEvent.ACTION_MOVE:
        if (exitArmed) {
          for (int i = 0; i < 2; i++) {
            int idx = e.findPointerIndex(exitIds[i]);
            if (idx < 0 || Math.hypot(e.getX(idx) - exitX[i], e.getY(idx) - exitY[i]) > EXIT_SLOP_PX) {
              cancelExit();
              break;
            }
          }
        }
        break;
      case MotionEvent.ACTION_POINTER_UP:
      case MotionEvent.ACTION_UP:
      case MotionEvent.ACTION_CANCEL:
        cancelExit();
        break;
      default:
        break;
    }
    return super.dispatchTouchEvent(e);
  }

  private void cancelExit() {
    if (!exitArmed) return;
    exitArmed = false;
    handler.removeCallbacks(exitToLauncher);
  }

  @Override
  public void onWindowFocusChanged(boolean hasFocus) {
    super.onWindowFocusChanged(hasFocus);
    if (hasFocus) hideSystemUi();
  }

  private void hideSystemUi() {
    getWindow().getDecorView().setSystemUiVisibility(
        View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
  }

  @Override
  public void onBackPressed() {
    if (web.canGoBack()) web.goBack();
  }

  // ------------------------------------------------------------ watchdog (3 layers)
  // Layer 1: the page's 30 s tick calls Frame.heartbeat(), which stamps
  // elapsedRealtime into MEMORY below. Fresh beat = the whole JS -> WebView ->
  // bridge chain is alive, independent of HA status. In-memory on purpose:
  // root cannot read app data on this vendor build (kernel hook, same family
  // as /data/misc/dhcp - verified live), so Layer 3 never touches the beat; it
  // probes the loopback AssetServer over HTTP instead.
  // Layer 1b (HA-alive, 2026-11-08): heartbeat() proves the JS loop runs but
  // NOT that the WebView can still reach HA. helen_ian hung that exact way:
  // loopback fetch 200, every external fetch dead, shell reaching HA fine, JS
  // beat fresh - undetectable by the beat alone. ha.js stamps Frame.haAlive()
  // on every successful HA round-trip (live transition + the 5-min sun poll +
  // the 15-min sweep), so a fresh stamp proves the full external path.
  // Layer 2 (below): beat stale >5 min, OR (beat fresh AND HA-alive stale
  // >HA_STALE_MS) -> reload the WebView; still stale on a later tick within
  // the shared reload window -> escalate: a root child (which survives our
  // death) force-stops the app and am-starts it; Android brings HOME back
  // fresh. The HA_STALE_MS guard (lastHaAliveMs > 0) means a process that
  // never reached HA escalates at most once per app lifecycle - no restart
  // loop during a genuine HA outage.
  // Layer 3 (busybox crond, root, half-hourly): app process, AssetServer HTTP
  // probe, gateway ping; escalates am start -> force-stop+start -> wifi toggle
  // -> reboot (3 consecutive failures, 1 reboot/6h cap). See assets/watchdog.sh.
  private volatile long lastBeatMs = 0;
  private volatile long lastHaAliveMs = 0;
  private static final long HA_STALE_MS = 600000; // 10 min = 2 missed 5-min sun polls

  private final Runnable webWatchdog = new Runnable() {
    @Override
    public void run() {
      handler.postDelayed(this, 60000);
      try {
        long now = SystemClock.elapsedRealtime();
        long staleMs = now - lastBeatMs;
        if (lastBeatMs > 0 && staleMs > 300000) {
          if (now - lastReloadAt > 300000) {
            Log.w(TAG, "JS beat stale " + (staleMs / 1000) + "s - reloading WebView");
            lastReloadAt = now;
            web.reload();
          } else {
            // Reload was tried within the window and the beat is STILL stale:
            // the page is not recovering. Kill ourselves via a root child
            // (it survives our death), then am start; HOME comes back fresh.
            Log.w(TAG, "beat stale after reload - escalating process restart");
            try {
              root("am force-stop com.wesbos.homehq; sleep 5; am start -n com.wesbos.homehq/.MainActivity");
            } catch (Exception e) {
              Log.w(TAG, "escalation failed: " + e);
            }
            return; // process is about to die; stop rescheduling
          }
        } else if (lastBeatMs > 0 && staleMs <= 300000
            && lastHaAliveMs > 0 && (now - lastHaAliveMs) > HA_STALE_MS) {
          // The 2026-11-08 helen_ian signature: JS loop alive, external HA
          // unreachable (WebView renderer/network hang). Same ladder as a
          // stale beat: reload first; the stamp survives a reload, so if the
          // next tick is still stale inside the reload window the reload did
          // not fix it -> process restart. lastHaAliveMs > 0 bounds each app
          // lifecycle to one reload + one restart during a real HA outage.
          long haStaleMs = now - lastHaAliveMs;
          if (now - lastReloadAt > 300000) {
            Log.w(TAG, "HA unreachable " + (haStaleMs / 1000) + "s (JS beat alive) - reloading WebView");
            lastReloadAt = now;
            web.reload();
          } else {
            Log.w(TAG, "HA unreachable after reload - escalating process restart");
            try {
              root("am force-stop com.wesbos.homehq; sleep 5; am start -n com.wesbos.homehq/.MainActivity");
            } catch (Exception e) {
              Log.w(TAG, "escalation failed: " + e);
            }
            return; // process is about to die; stop rescheduling
          }
        }
      } catch (Exception e) {
        // ignore - the watchdog must never throw out of the handler
      }
    }
  };
  private long lastReloadAt = 0;

  /** Copies an APK asset to the app cache dir (app-writable staging). */
  private File copyAsset(String name) throws Exception {
    File out = new File(getCacheDir(), name);
    InputStream in = getAssets().open(name);
    FileOutputStream fos = new FileOutputStream(out);
    byte[] buf = new byte[8192];
    int n;
    while ((n = in.read(buf)) > 0) fos.write(buf, 0, n);
    fos.close();
    in.close();
    return out;
  }

  private int root(String cmd) throws Exception {
    Process p = Runtime.getRuntime().exec(new String[]{"su", "0", "sh", "-c", cmd});
    return p.waitFor();
  }

  /**
   * Installs + starts Layer 3. The script ships as an APK asset and is
   * re-copied on every boot. busybox crond is unusable on this build (it
   * getpwnam()s the crontab filename and Android 6 has no /etc/passwd -
   * "ignoring file 'root' (no such user)"), so the scheduler is a plain
   * setsid-detached while-loop: busybox multi-call keeps the ps NAME
   * "busybox-smp", so the census greps /proc/<pid>/cmdline (first token must
   * be busybox - that also stops the installing shell self-matching).
   * setsid + detached stdio reparents the loop to init: it survives the app,
   * su sessions and process-group kills; onCreate re-runs this idempotently.
   * The loop fires the watchdog immediately once (the boot-time check), then
   * every ~28 minutes.
   */
  private void startWatchdog() {
    try {
      File sh = copyAsset("watchdog.sh");
      final String wd = "/data/local/tmp/hq-watchdog";
      String c = "mkdir -p " + wd +
          " && cp " + sh.getAbsolutePath() + " " + wd + "/watchdog.sh" +
          " && chmod 755 " + wd + "/watchdog.sh" +
          // one-time migration: kill any busybox crond from earlier attempts
          " && for d in /proc/[0-9]*; do" +
          " if grep -qa '^busybox' $d/cmdline 2>/dev/null && grep -qa crond $d/cmdline 2>/dev/null; then kill ${d#/proc/} 2>/dev/null; fi;" +
          " done; n=0; for d in /proc/[0-9]*; do" +
          " if grep -qa '^busybox' $d/cmdline 2>/dev/null && grep -qa watchdog.sh $d/cmdline 2>/dev/null; then n=$((n+1)); fi;" +
          " done; [ $n -gt 0 ] || (busybox-smp setsid busybox-smp sh -c" +
          " '/system/bin/sh " + wd + "/watchdog.sh; while true; do sleep 1700; /system/bin/sh " + wd + "/watchdog.sh; done'" +
          " </dev/null >/dev/null 2>&1 &)";
      int rc = root(c);
      Log.i(TAG, "watchdog install rc=" + rc);
    } catch (Exception e) {
      Log.w(TAG, "watchdog setup failed: " + e);
    }
  }

  /**
   * Backlight dimming for the dashboard: window-level screenBrightness.
   * Value is clamped to [0.01, 1.0] - note 0.0 is the DIMMEST value, not the
   * system default; only -1.0f would restore the system brightness, which the
   * dashboard never sends. Per-window: a fresh Activity starts at system
   * brightness until the page re-applies its stored preference (it does so at
   * boot), so there is a brief full-brightness moment on night boots.
   */
  private class BrightnessBridge {
    @JavascriptInterface
    public void brightness(final float v) {
      handler.post(new Runnable() {
        @Override
        public void run() {
          WindowManager.LayoutParams lp = getWindow().getAttributes();
          lp.screenBrightness = Math.max(0.01f, Math.min(1f, v));
          getWindow().setAttributes(lp);
          Log.i(TAG, "screenBrightness -> " + lp.screenBrightness);
        }
      });
    }

    /** Layer 1 beat (monotonic ms since boot, see webWatchdog). Memory only. */
    @JavascriptInterface
    public void heartbeat() {
      lastBeatMs = SystemClock.elapsedRealtime();
    }

    /** Layer 1b HA-alive stamp (see webWatchdog): proves the WebView can
     *  still reach HA over the network, which heartbeat() does NOT. Memory only. */
    @JavascriptInterface
    public void haAlive() {
      lastHaAliveMs = SystemClock.elapsedRealtime();
    }
  }
}
