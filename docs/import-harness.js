// ==========================================
// ROTOSTUDIO IMPORT HARNESS (Stage C)
// Dev page only. Drives RotoVideoImporter + RotoStorage against real IndexedDB,
// then reads the stored frames back so decode cost can be measured on a real
// device. index-home.html links here next to the step 3 and step 4 pages; none
// of the three depend on each other.
//
// Classic scripts on purpose: ES modules are blocked over file:// in a WebView,
// so everything hangs off globals.
//
// The statistics below are pure and are what app/src/test/js/import-harness.test.js
// loads in Node; the page wiring is guarded so requiring this file in Node does
// nothing but hand back RotoBenchStats.
// ==========================================

// ==========================================
// BENCHMARK STATISTICS (pure)
// ==========================================
// timingsMs: per-frame decode times in milliseconds, in the order measured.
// budgetMs:  the per-frame budget; frames slower than this count as over budget.
//
// p95 is nearest-rank on the ascending copy: rank = ceil(0.95 * n), 1-based. So
// for 20 frames it is the 19th slowest, which is the value a caller can act on
// (the fastest 5% are not what makes playback stutter).

function RotoBenchStats(timingsMs, budgetMs) {
  this.budgetMs = (typeof budgetMs === "number") ? budgetMs : 40;
  this.count = 0;
  this.averageMs = 0;
  this.worstMs = 0;
  this.p95Ms = 0;
  this.overBudget = 0;

  if (!timingsMs || timingsMs.length === 0) return;

  var sorted = timingsMs.slice().sort(function (a, b) { return a - b; });
  var sum = 0;
  var over = 0;
  for (var i = 0; i < timingsMs.length; i++) {
    sum += timingsMs[i];
    if (timingsMs[i] > this.budgetMs) over++;
  }

  this.count = sorted.length;
  this.averageMs = sum / sorted.length;
  this.worstMs = sorted[sorted.length - 1];

  var rank = Math.ceil(0.95 * sorted.length);
  if (rank < 1) rank = 1;
  this.p95Ms = sorted[rank - 1];
  this.overBudget = over;
}

// ==========================================
// PLAYBACK PACING (pure)
// ==========================================
// Playback is paced by the clock, not by the number of frames shown: a decode
// that lands late must not slow the video down. Given how long the clock has
// been running, this says which frame is due and how far into its slot the
// clock has travelled, so the caller can tell "not decoded yet" from "on time".
//
// Pure so the pacing maths can be tested in Node with a fake clock.

function RotoPlayIndex(startIndex, frameCount, elapsedMs, intervalMs) {
  this.startIndex = startIndex;
  this.frameCount = frameCount;
  this.intervalMs = (typeof intervalMs === "number" && intervalMs > 0) ? intervalMs : 1000;

  var elapsed = (typeof elapsedMs === "number" && elapsedMs > 0) ? elapsedMs : 0;

  // The frame the clock says should be on screen right now.
  this.due = startIndex + Math.floor(elapsed / this.intervalMs);

  // Past the last frame the clip is over.
  this.finished = this.due > frameCount - 1;
  if (this.finished) this.due = frameCount - 1;

  // How far the clock has travelled into the current frame's slot. 0 means the
  // frame turned due exactly now; a large value means the render is behind.
  this.intoSlotMs = elapsed - (this.due - startIndex) * this.intervalMs;
}

// ==========================================
// PLAYBACK ACCOUNTING (pure)
// ==========================================
// One tick's decision: which frame to show, whether the clock ran ahead of the
// decodes, and whether this frame has already been counted. Pure so the
// accounting can be driven by a fake clock in Node.
//
// frames: the window's entries, [{ index: number, closed: boolean }], ascending.
// want:   the frame index the clock asked for.
// drawn:  a Set of indices already counted as shown.

function RotoPlayStep(frames, want, drawn) {
  var best = -1;
  for (var i = 0; i < frames.length; i++) {
    var f = frames[i];
    if (f.index <= want && f.index > best && f.closed !== true) best = f.index;
  }

  var step = { show: best, late: false, isNew: false, skipped: best < 0 };
  if (best >= 0) {
    if (best < want) step.late = true;
    if (!drawn.has(best)) step.isNew = true;
  }
  return step;
}

// A bitmap is closed by the harness as soon as the frame is on screen. Drawing
// a closed ImageBitmap throws InvalidStateError, so nothing may reach
// drawImage with one: every draw path checks this first, and Node tests the
// check against a bitmap that really does throw when drawn after close().
function isBitmapClosed(bitmap) {
  return !bitmap || bitmap.closed === true;
}

// ==========================================
// RUN LIST (pure)
// ==========================================
// One line per finished import, newest first, at most ROTO_RUN_LIMIT of them,
// kept in localStorage. Pure so the "keeps only 8" rule can be tested without
// a browser.

var ROTO_RUN_LIMIT = 8;

// Returns a NEW array with `line` in front and no more than ROTO_RUN_LIMIT
// entries. The input is never mutated, so a caller can keep its own copy and
// decide when to write it back.
function RotoRunList(list, line) {
  var out = [];
  if (Object.prototype.toString.call(list) === "[object Array]") {
    for (var i = 0; i < list.length; i++) out.push(list[i]);
  }
  out.unshift(String(line));
  while (out.length > ROTO_RUN_LIMIT) out.pop();
  return out;
}

// The summary line itself: mode, whether the pipeline ran, settings, frames,
// total, ms per frame, the encode split, then the pre-existing seek / write /
// audio totals, then Build 10's two counters. This is the FIRST line of the
// stats box once an import has finished, which is where the phone looks for
// what actually ran -- and it is also the shape each run-list entry has, so
// the counters travel with every line in that list.
function RotoRunLine(o) {
  o = o || {};
  var sec = function (ms) { return (Math.round((ms || 0) / 100) / 10) + "s"; };
  var frames = o.frames || 0;
  var totalMs = o.totalMs || 0;
  var perFrame = frames > 0 ? Math.round(totalMs / frames) : 0;
  var retries = (typeof o.seekRetries === "number") ? o.seekRetries : 0;
  var touched = (typeof o.touchResumed === "number") ? o.touchResumed : 0;
  return [
    "mode " + (o.captureMode || o.importMode || "seek"),
    "pipeline " + (o.pipeline === true ? "on" : "off"),
    "q" + o.quality,
    "long" + o.longSide,
    "fps" + o.fps,
    frames + "f",
    (Math.round(totalMs / 100) / 10) + "s",
    perFrame + "ms/f",
    "rafWait " + sec(o.rafWaitMs),
    "draw " + sec(o.drawMs),
    "blob " + sec(o.blobMs),
    "seek " + sec(o.seekMs),
    "write " + sec(o.writeMs),
    "audio " + sec(o.audioMs),
    "seek retries " + retries,
    "touch resumed " + touched
  ].join(" ");
}

// Build 10: the two counters on a line of their own for the stats box, so
// "how often did a retry or a touch save this import" is readable without
// digging through the run list. Pure for the same reason the timing line is.
function RotoCounterLine(t) {
  t = t || {};
  var retries = (typeof t.seekRetries === "number") ? t.seekRetries : 0;
  var touched = (typeof t.touchResumed === "number") ? t.touchResumed : 0;
  return "seek retries " + retries + "  touch resumed " + touched;
}

// Build 9: the two numbers beside the breakdown -- how long the import took
// wall-clock, and how much of it was the three phases that do the work. Pure
// so the wording can be asserted without a browser, and so the sum cannot
// drift away from the buckets it adds up.
function RotoTimingLine(t, wallMs) {
  t = t || {};
  var sec = function (ms) { return (Math.round((ms || 0) / 100) / 10) + "s"; };
  var phases = (t.seekMs || 0) + (t.encodeMs || 0) + (t.writeMs || 0);
  return "wall " + sec(wallMs) + "  seek+encode+write " + sec(phases);
}

// ==========================================
// BUILD 6: PAUSE AND FAILURE TEXT (pure)
// ==========================================
// What the page says when the import is interrupted, and what it says when the
// import dies. Both are pure so the exact wording can be asserted in Node.

// event is "hide" or "show". paused says whether an import is actually halted,
// and canResume whether the importer still has a loop to continue. Nothing to
// say returns an empty string rather than a placeholder, so the caller shows
// only lines that mean something.
function RotoPauseText(event, paused, frame, canResume) {
  if (!paused) return "";
  if (event === "hide") return "Paused: come back to continue";
  if (event === "show") {
    if (canResume) return "";
    var n = (typeof frame === "number" && frame === frame) ? frame : 0;
    return "Cannot resume: import reached frame " + n;
  }
  return "";
}

var ROTO_MEDIA_ERROR_NAMES = {
  1: "MEDIA_ERR_ABORTED",
  2: "MEDIA_ERR_NETWORK",
  3: "MEDIA_ERR_DECODE",
  4: "MEDIA_ERR_SRC_NOT_SUPPORTED"
};

// The video element's own reason, or "none" when it never set one -- which is
// itself worth printing, because a video that fails before metadata loads has
// no code to report and the stage line above it is the only clue left.
function RotoMediaErrorText(e) {
  if (!e || typeof e !== "object") return "video error: none";
  var code = (typeof e.code === "number") ? e.code : 0;
  var name = ROTO_MEDIA_ERROR_NAMES[code] || "unknown";
  var msg = e.message ? " - " + e.message : "";
  return "video error: code " + code + " (" + name + ")" + msg;
}

function RotoDurationText(seconds) {
  var s = (typeof seconds === "number" && seconds > 0 && seconds === seconds &&
    seconds !== Infinity) ? seconds : 0;
  return (Math.round(s * 10) / 10) + "s";
}

// The whole report, one line per fact: what failed, what was handed to the
// importer, what the element said, and where it stopped. The same array is
// shown on the page and joined into one line for the run list, so the two can
// never drift apart.
function RotoFailureReport(info) {
  info = info || {};
  return [
    "import failed: " + (info.message || "unknown error"),
    "file: " + (info.name || "unknown") + "  " + (info.size || 0) + " bytes",
    "duration: " + RotoDurationText(info.duration) + "  size " +
      (info.width || 0) + "x" + (info.height || 0),
    RotoMediaErrorText(info.videoError),
    "failed stage: " + (info.stage || "unknown") +
      (typeof info.frame === "number" ? "  at frame " + info.frame : "")
  ];
}

// The page and the element at the instant a stall was reported. These three
// are what separate a decoder that stopped from a WebView that went quiet:
// hidden says the page is not on screen, readyState says whether the element
// has anything loaded at all, and paused says whether something already
// stopped it. Shown with every stall, so a pattern is visible across them.
function RotoStallLine(stall) {
  stall = stall || {};
  return "hidden " + (stall.hidden === true ? "true" : "false") +
    "  readyState " + (typeof stall.readyState === "number" ? stall.readyState : -1) +
    "  paused " + (stall.paused === true ? "true" : "false");
}

// The one line that replaces a silent hang: three stalls on the same frame
// stopped the import, and it says which frame, which stage, and what the
// element's own error code was at that point (0 when it never set one, which
// is itself the useful answer -- the decoder never reported a problem).
function RotoStallStopLine(info) {
  info = info || {};
  var frame = (typeof info.frame === "number" && info.frame === info.frame) ? info.frame : 0;
  return "stopped: " + (typeof info.streak === "number" ? info.streak : 3) +
    " stalls at frame " + frame +
    " (stage: " + (info.stage || "unknown") + "), video error code " +
    (typeof info.videoErrorCode === "number" ? info.videoErrorCode : 0);
}

// ==========================================
// PAGE WIRING (browser only)
// ==========================================

// Decoded frames held ahead of the playhead during "Play frames". Twelve covers
// most of a frame interval at 25fps with room for a decode to land late; the
// count never exceeds this, whatever the clip length.
var ROTO_PLAY_WINDOW = 12;

function rotoFmtMs(ms) {
  return (Math.round(ms * 10) / 10) + "ms";
}

function rotoFmtMB(bytes) {
  if (typeof bytes !== "number") return "?";
  return (Math.round(bytes / 104857.6) / 10) + "MB";
}

function rotoNow() {
  return (window.performance && window.performance.now) ? window.performance.now() : Date.now();
}

// Build 15: what this WebView can actually do, read from the page's own two
// probes and nothing else. "requestVideoFrameCallback" is what makes the play
// capture loop work; createImageBitmap is what makes drawing a decoded frame
// cheap. Both are answered from the JS engine, so nothing has to ask Android
// for a permission, a package name or a device id.
function RotoWebCaps() {
  var rvfc = typeof HTMLVideoElement !== "undefined" && HTMLVideoElement.prototype &&
    "requestVideoFrameCallback" in HTMLVideoElement.prototype;
  return {
    rvfc: rvfc === true,
    createImageBitmap: typeof createImageBitmap === "function"
  };
}

// Build 15: auto mode's whole decision, as a pure function of the capability
// probe. Play needs both the rVFC callback and createImageBitmap; anything
// less runs seek, which only needs currentTime, seeked and a canvas. No
// capability, no video, no DOM -- so the rule can be tested without a phone
// and without a video file.
function RotoChooseMode(caps) {
  if (!caps) return "seek";
  return (caps.rvfc === true && caps.createImageBitmap === true) ? "play" : "seek";
}

// Build 16: the overlay's shade list, as a plain table. Adding a shade is one
// more row here: the selector is built from this table and the CSS reads the
// variable the chosen colour is applied to, so no logic below knows any
// colour by name. Build 17: the colours are RGB only -- the alpha lives in
// OVERLAY_SHADE_ALPHA, applied as the veil's opacity so the strength is one
// named constant instead of a number baked into every row.
var OVERLAY_SHADES = [
  { id: "purple", label: "purple", color: "rgb(124, 92, 214)" }
];

// Build 17: the overlay's tuning, as named constants. The stylesheet reads
// them through custom properties set on :root when the harness loads, so a
// new number here changes the fade's start, its end and the shade strength
// everywhere at once.
var OVERLAY_BLUR_PX = 12;
var OVERLAY_VIDEO_OPACITY = 0.7;
var OVERLAY_SHADE_ALPHA = 0.45;
var OVERLAY_FADE_MS = 600;

function RotoOverlayTuning() {
  return {
    blurPx: OVERLAY_BLUR_PX,
    videoOpacity: OVERLAY_VIDEO_OPACITY,
    shadeAlpha: OVERLAY_SHADE_ALPHA,
    fadeMs: OVERLAY_FADE_MS
  };
}

function RotoOverlayShades() {
  return OVERLAY_SHADES;
}

// The colour for a shade id, falling back to the first row so a stale saved
// id still paints something rather than nothing.
function RotoShadeColor(id) {
  for (var i = 0; i < OVERLAY_SHADES.length; i++) {
    if (OVERLAY_SHADES[i].id === id) return OVERLAY_SHADES[i].color;
  }
  return OVERLAY_SHADES.length > 0 ? OVERLAY_SHADES[0].color : "";
}

// The overlay's percentage: frames done out of frames total, as a whole
// number clamped to 0-100. No total means no percentage, never a division by
// zero and never a wild number from a NaN that wandered in.
function RotoOverlayPercent(done, total) {
  var d = (typeof done === "number" && done === done && done > 0) ? Math.floor(done) : 0;
  var t = (typeof total === "number" && total === total && total > 0) ? Math.floor(total) : 0;
  if (t <= 0) return 0;
  var p = Math.round((d / t) * 100);
  if (p > 100) return 100;
  return p;
}

// The same percentage as the line under the message: "37% (37/100)", or just
// "0%" while the total is unknown.
function RotoOverlayPercentText(done, total) {
  var d = (typeof done === "number" && done === done && done > 0) ? Math.floor(done) : 0;
  var t = (typeof total === "number" && total === total && total > 0) ? Math.floor(total) : 0;
  var p = RotoOverlayPercent(d, t);
  if (t <= 0) return p + "%";
  return p + "% (" + d + "/" + t + ")";
}

function startImportHarness() {
  var $ = function (id) { return document.getElementById(id); };

  // Build 15: auto, seek and play are the modes. A select still holding
  // anything else (a saved "native" from build 14 or earlier) is read as play,
  // so a removed mode can never be asked for here.
  var modeSelect = $("captureMode");
  if (modeSelect && modeSelect.value !== "seek" && modeSelect.value !== "play" &&
      modeSelect.value !== "auto") {
    modeSelect.value = "play";
  }

  if (typeof RotoStorage !== "function" || typeof RotoVideoImporter !== "function") {
    $("stats").textContent = "RotoStorage.js or RotoVideoImporter.js did not load.";
    return;
  }

  var storage = new RotoStorage();
  var importer = null;
  var meta = null;          // the imported project's metadata
  var frameCount = 0;
  var ctx = null;
  var audioUrl = null;
  // startIndex is where this run began, shown counts distinct frames actually put
  // on screen (drawn is the set that proves it, so a re-shown frame is not
  // counted twice), late/skipped count ticks the clock ran ahead of the decodes,
  // and worstDecodeWaitMs is the longest any frame spent between being requested
  // and being decoded.
  var play = {
    running: false, timer: null, waitTimer: null, startIndex: 0,
    frames: [], inflight: 0, startedAt: 0, shown: 0, late: 0, skipped: 0,
    failed: 0, worstDecodeWaitMs: 0, fps: 25, drawn: null
  };

  // --- GUARD ---
  // Android WebView reports an uncaught error in a file:// script as
  // "Script error." with no message, line or stack, so a crash here is invisible.
  // rotoGuard wraps every handler so a failure is named and written to the stats
  // box with its stack instead of reaching window.onerror as an anonymous string.

  // name:  where it came from ("repaint", "playTick", "error", ...).
  // err:   the thrown value; a plain { message, name, stack } object works when
  //        the platform will not hand over a real Error.
  // where: a location line used only when err carries no stack of its own.
  function reportGuardError(name, err, where) {
    var msg = (err && err.message) ? err.message : String(err);
    var nm = (err && err.name) ? err.name + ": " : "";
    var lines = [name + ": " + nm + msg];
    if (err && err.stack) {
      var st = String(err.stack).split("\n").slice(1, 4);
      for (var i = 0; i < st.length; i++) lines.push(st[i]);
    } else if (where) {
      lines.push(where);
    }
    showStats(lines);
  }

  function rotoGuard(name, fn) {
    return function () {
      try {
        return fn.apply(this, arguments);
      } catch (err) {
        reportGuardError(name, err);
        return undefined;
      }
    };
  }

  // --- CANVAS ---
  // harness.css stretches #view to fill the stage, so the backing store has to
  // carry the stage's aspect ratio and the frame is fitted inside it here. That
  // keeps the preview undistorted without adding any CSS.

  function fitCanvasToStage() {
    var c = $("view");
    var dpr = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.round((c.clientWidth || 1) * dpr));
    c.height = Math.max(1, Math.round((c.clientHeight || 1) * dpr));
    ctx = c.getContext("2d");
    return ctx;
  }

  // The backing store has to match the stage's laid-out size or the draw lands
  // on a 1x1 canvas and nothing appears. Refit whenever the two disagree.
  function ensureFitted() {
    var c = $("view");
    var dpr = window.devicePixelRatio || 1;
    var w = Math.max(1, Math.round((c.clientWidth || 1) * dpr));
    var h = Math.max(1, Math.round((c.clientHeight || 1) * dpr));
    if (ctx && c.width === w && c.height === h) return ctx;
    return fitCanvasToStage();
  }

  // The bitmap is closed right after it is drawn, so the frame the screen shows
  // must also live in a canvas that is never closed. Repaint, scrub and resize
  // all copy from here rather than touching the bitmap again.
  var keepCanvas = document.createElement("canvas");
  var keepCtx = keepCanvas.getContext("2d");
  var keepHasFrame = false;

  function ensureKeepCanvas(bitmap) {
    if (keepCanvas.width !== bitmap.width || keepCanvas.height !== bitmap.height) {
      keepCanvas.width = bitmap.width;
      keepCanvas.height = bitmap.height;
      keepHasFrame = false;
    }
  }

  // Copies the frame into the keep canvas at its own size, so the keep canvas and
  // the screen stay in one coordinate space. The 5-argument drawImage takes
  // dx, dy BEFORE dw, dh: passing the bitmap's width and height there would
  // paint the frame at (w, h) -- entirely outside the keep canvas -- and the
  // repaint would then clear the visible canvas and paint an empty one.
  function copyToKeep(src) {
    ensureKeepCanvas(src);
    keepCtx.clearRect(0, 0, keepCanvas.width, keepCanvas.height);
    keepCtx.drawImage(src, 0, 0, keepCanvas.width, keepCanvas.height);
    keepHasFrame = true;
  }

  function drawBitmap(bitmap) {
    if (isBitmapClosed(bitmap)) return;
    ctx = ensureFitted();
    var c = ctx.canvas;
    var cw = c.width;
    var ch = c.height;
    var scale = Math.min(cw / bitmap.width, ch / bitmap.height);
    var dw = Math.max(1, Math.round(bitmap.width * scale));
    var dh = Math.max(1, Math.round(bitmap.height * scale));
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(bitmap, Math.round((cw - dw) / 2), Math.round((ch - dh) / 2), dw, dh);
    // Keep the frame before the caller closes the bitmap, so the repaint below
    // and every later redraw have something safe to draw from.
    copyToKeep(bitmap);
    kickRepaint(dw, dh);
  }

  // A drawBitmap is not always committed to the screen: on Android 15 the page
  // stayed blank until a touch. Drawing again from a requestAnimationFrame and
  // toggling visibility after reading offsetHeight forces the commit. The draw
  // comes from the keep canvas: the bitmap may already be closed by then, and
  // drawing a closed bitmap is what produced the phone's "Script error.".
  function kickRepaint(dw, dh) {
    var c = ctx.canvas;
    var raf = (typeof requestAnimationFrame === "function")
      ? requestAnimationFrame
      : function (cb) { setTimeout(cb, 0); };
    raf(rotoGuard("repaint", function () {
      if (!keepHasFrame) return;
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(keepCanvas, Math.round((c.width - dw) / 2), Math.round((c.height - dh) / 2), dw, dh);
      // Reading offsetHeight forces a layout pass, so the flip below is
      // committed rather than coalesced away.
      c.offsetHeight;
      c.style.visibility = "hidden";
      c.style.visibility = "visible";
    }));
  }

  // --- READOUT ---

  function setStage(text) {
    // Must be stageLabel, not stage: the div wrapping the canvas is also called
    // stage, and getElementById would return that one and wipe the canvas out.
    $("stageLabel").textContent = text;
  }

  function heapSuffix(parts) {
    var m = window.performance ? window.performance.memory : null;
    if (m && typeof m.usedJSHeapSize === "number") parts.push("heap " + rotoFmtMB(m.usedJSHeapSize));
    return parts;
  }

  // navigator.storage.estimate() and performance.memory are both optional: the
  // first is async and absent on old WebViews, the second is Chromium-only.
  function storageUsage() {
    var parts = [];
    if (navigator.storage && navigator.storage.estimate) {
      return navigator.storage.estimate().then(function (est) {
        if (typeof est.usage === "number") parts.push("used " + rotoFmtMB(est.usage));
        if (typeof est.quota === "number") parts.push("quota " + rotoFmtMB(est.quota));
        return heapSuffix(parts).join("  ");
      }, function () {
        return heapSuffix(parts).join("  ");
      });
    }
    return Promise.resolve(heapSuffix(parts).join("  "));
  }

  // The pipeline experiment's current setting. The phone asked for it on the
  // FIRST line of the stats box, so it rides on the WebView line before any
  // import has run, and RotoRunLine carries it above everything else once one
  // has. Read here rather than captured, because the select can be changed
  // between two imports and the pinned line is rebuilt each time.
  function pipelineSetting() {
    var el = $("pipeline");
    return (el && el.value === "on") ? "pipeline on" : "pipeline off";
  }

  // The WebView line the phone asked for: which Chrome the WebView reports and
  // whether the two APIs playback relies on exist here. RequestVideoFrameCallback
  // is the one that decides whether the clock can be paced by real frames.
  function headerLines() {
    var ua = String(navigator.userAgent || "");
    var m = /Chrome\/(\d+)/.exec(ua);
    var head = m ? "WebView Chrome/" + m[1] : "WebView (no Chrome token)";
    // Build 15: the same probe auto mode decides from, so the line on screen
    // and the choice the page makes can never disagree.
    var caps = RotoWebCaps();
    return [head + "  " + pipelineSetting(),
            "rVFC: " + (caps.rvfc ? "yes" : "no") + "  createImageBitmap: " + (caps.createImageBitmap ? "yes" : "no")];
  }

  // Lines that survive every refresh of the stats box. It starts as the WebView
  // line, and once a project is imported it also carries the frame count, the
  // file size, whether there is audio, and the importer's timings.
  var pinned = headerLines();

  // --- local storage for the test page's own bookkeeping ---
  // Two keys, both this page's: the run list, and the ids of the projects this
  // page created. Nothing else reads or writes them, which is what makes
  // "Clear test projects" able to delete ONLY its own work -- Stage A has no
  // listProjects() to ask the database for them.
  var RUN_KEY = "rotoImportTest.runs";
  var PROJECT_KEY = "rotoImportTest.projects";

  function lsGet(key) {
    if (typeof localStorage === "undefined" || !localStorage) return null;
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function lsSet(key, value) {
    if (typeof localStorage === "undefined" || !localStorage) return;
    try { localStorage.setItem(key, value); } catch (e) {}
  }

  function loadArray(key) {
    var raw = lsGet(key);
    if (!raw) return [];
    try {
      var v = JSON.parse(raw);
      return Object.prototype.toString.call(v) === "[object Array]" ? v : [];
    } catch (e) { return []; }
  }

  function saveArray(key, arr) {
    try { lsSet(key, JSON.stringify(arr)); } catch (e) {}
  }

  // Records that this page created a project, so Clear test projects can find
  // it later. Stage A has no way to list them, so the list is built as we go.
  function rememberProject(id) {
    var ids = loadArray(PROJECT_KEY);
    for (var i = 0; i < ids.length; i++) {
      if (ids[i] === id) return;
    }
    ids.push(String(id));
    saveArray(PROJECT_KEY, ids);
  }

  var runs = loadArray(RUN_KEY);

  function showStats(lines) {
    // The run list sits above everything else, so the last few imports stay on
    // screen no matter what the current operation reports.
    var text = runs.concat(pinned).concat(lines).join("\n");
    return storageUsage().then(function (usage) {
      if (usage) text += "\n" + usage;
      $("stats").textContent = text;
    });
  }

  // An error thrown anywhere in this page otherwise vanishes: the WebView
  // console is not on screen, and for a file:// script it reports only
  // "Script error." with no line or stack. Both handlers write to the stats box.
  window.onerror = function (message, source, line, col) {
    reportGuardError("error", { message: message },
      "at " + (source || "?") + ":" + line + ":" + col);
    return false;
  };

  window.onunhandledrejection = function (e) {
    var reason = e && e.reason;
    // A rejection carries no line of its own; the stack is the nearest thing to
    // one, and with no stack the handler has to say that instead.
    var where = (reason && reason.stack) ? null : "at no stack";
    reportGuardError("unhandled rejection", reason, where);
  };

  // --- IMPORT FEEDBACK ---

  // The importer's progress callback only carries stage/percent/state, so the
  // duration and size have to come from probing the file here to fill the stage
  // label during what is otherwise a silent stretch.
  var probed = { duration: 0, width: 0, height: 0, frameCount: 0 };
  var probeVideo = null;

  // Per-import feedback state. timer is the "no progress" watchdog, gotProgress
  // stops the probe from overwriting a stage the importer has already moved on
  // from, and frameSeen counts the one progress callback per extracted frame.
  // stalls counts how often the frame-loop watchdog had to fire, and paused
  // records that the page asked the importer to hold rather than to stop.
  var imp = { timer: 0, gotProgress: false, frameSeen: 0, stalls: 0, paused: false, frameTotal: 0 };

  function clearWatchdog() {
    if (imp.timer) {
      clearTimeout(imp.timer);
      imp.timer = 0;
    }
  }

  // 8s with no progress callback means the video is not loading. It only
  // reports. Cancelling here would destroy the very thing being tested. Shared
  // by a fresh import and by a resume, because a backgrounded page that came
  // back without ever loading needs the same sentence as one that never started.
  function armNoProgressWatchdog() {
    clearWatchdog();
    imp.timer = setTimeout(function () {
      imp.timer = 0;
      if (imp.gotProgress) return;
      showStats(["no progress for 8 s: video not loading?"]);
    }, 8000);
  }

  // ---- BUILD 17: THE IMPORT OVERLAY ----
  // While frames are importing, the capture video itself is the centrepiece:
  // this section puts classes on that element (the CSS does the full-width,
  // natural-aspect, clear-to-blurred fade work) and drives the opaque cover,
  // the purple veil, the message and the percentage around it. The video is
  // captured by reference here because the importer is nulled at every
  // ending, and both classes are taken back off at every ending, so the
  // element returns to the importer's own 160px corner.

  var overlayVideo = null;
  var overlayLastTick = 0;
  var overlayLastText = "";

  // Strip both backdrop classes, engaged first: "rotoVideoBackdropOn" starts
  // with "rotoVideoBackdrop", so the other order would leave a stray "On".
  function overlayStripVideo() {
    if (!overlayVideo) return;
    overlayVideo.className =
      String(overlayVideo.className || "")
        .replace(/ ?rotoVideoBackdropOn/, "")
        .replace(/ ?rotoVideoBackdrop/, "");
  }

  // Take the running importer's video element and mark it as the backdrop
  // (the CLEAR state -- no blur, full opacity; the engaged class is separate
  // so the fade has a start value). Called on show and on every progress tick
  // because the element is created inside importVideo -- a tick is the first
  // moment it is guaranteed to exist. A retry builds a whole new importer (and
  // a whole new element), so a backdrop that is no longer the running
  // importer's own is taken off the old one and put on the new one.
  function overlayAdoptVideo() {
    if (!importer || !importer.videoElement) return;
    if (overlayVideo === importer.videoElement) return;
    overlayStripVideo();
    overlayVideo = importer.videoElement;
    var cls = overlayVideo.className || "";
    if ((" " + cls + " ").indexOf(" rotoVideoBackdrop ") === -1) {
      overlayVideo.className = cls ? (cls + " rotoVideoBackdrop") : "rotoVideoBackdrop";
    }
  }

  // The engaged class carries the blur and the opacity. Idempotent: a tick
  // that re-finds the same element must not restart the fade.
  function overlayEngageVideo() {
    if (!overlayVideo) return;
    var cls = overlayVideo.className || "";
    if ((" " + cls + " ").indexOf(" rotoVideoBackdropOn ") === -1) {
      overlayVideo.className = (cls ? cls + " " : "") + "rotoVideoBackdropOn";
    }
  }

  function overlayShowShade() {
    var shade = $("importShade");
    if (!shade) return;
    shade.style.display = "block";
    var cls = shade.className || "";
    if ((" " + cls + " ").indexOf(" rotoShadeOn ") === -1) {
      shade.className = (cls ? cls + " " : "") + "rotoShadeOn";
    }
  }

  function overlayHideShade() {
    var shade = $("importShade");
    if (!shade) return;
    shade.style.display = "none";
    shade.className = String(shade.className || "").replace(/ ?rotoShadeOn/, "");
  }

  function overlayShow() {
    var box = $("importOverlay");
    if (!box) return;
    overlayAdoptVideo();
    box.style.display = "flex";
    overlayShowShade();
    // Paint the clear state first (video unblurred, veil at opacity 0), then
    // engage, so the 600 ms CSS transition has a start value. The reflow is a
    // read of offsetWidth -- Chrome 55 has it; the test stub's plain object
    // just yields undefined, which is just as forced and just as harmless.
    if (overlayVideo) void overlayVideo.offsetWidth;
    overlayEngageVideo();
    overlayLastTick = 0;
    overlayLastText = "";
    var pct = $("importPercent");
    if (pct) {
      pct.textContent = RotoOverlayPercentText(imp.frameSeen,
        imp.frameTotal || probed.frameCount || 0);
    }
  }

  // One line per progress callback, at most four a second and only when the
  // number actually changed: a percentage that rewrites itself 15 times a
  // second is both wasted work and text nobody can read.
  function overlayTick() {
    var box = $("importOverlay");
    if (!box || !box.style.display || box.style.display === "none") return;
    overlayAdoptVideo();
    overlayEngageVideo();
    var text = RotoOverlayPercentText(imp.frameSeen,
      imp.frameTotal || probed.frameCount || 0);
    if (text === overlayLastText) return;
    var now = Date.now();
    if (overlayLastTick && (now - overlayLastTick) < 250) return;
    overlayLastTick = now;
    overlayLastText = text;
    var pct = $("importPercent");
    if (pct) pct.textContent = text;
  }

  function overlayHide() {
    var box = $("importOverlay");
    if (box) box.style.display = "none";
    overlayHideShade();
    overlayStripVideo();
    overlayVideo = null;
    overlayLastTick = 0;
    overlayLastText = "";
  }

  function overlayApplyShade(id) {
    var root = (typeof document !== "undefined") ? document.documentElement : null;
    if (root && root.style && root.style.setProperty) {
      root.style.setProperty("--overlay-shade", RotoShadeColor(id));
    }
  }

  // The selector is built from the shade table, so a new shade needs no
  // wiring here -- the tuning constants are pushed to :root for the stylesheet
  // to read -- and the overlay starts hidden no matter what the markup
  // carried, so the first frame after load can never flash it.
  (function () {
    overlayHide();
    var root = (typeof document !== "undefined") ? document.documentElement : null;
    if (root && root.style && root.style.setProperty) {
      root.style.setProperty("--overlay-blur", OVERLAY_BLUR_PX + "px");
      root.style.setProperty("--overlay-opacity", String(OVERLAY_VIDEO_OPACITY));
      root.style.setProperty("--overlay-shade-strength", String(OVERLAY_SHADE_ALPHA));
      root.style.setProperty("--overlay-fade", OVERLAY_FADE_MS + "ms");
    }
    var sel = $("overlayShade");
    if (!sel) return;
    var shades = RotoOverlayShades();
    var parts = [];
    for (var i = 0; i < shades.length; i++) {
      parts.push('<option value="' + shades[i].id + '">' + shades[i].label + "</option>");
    }
    sel.innerHTML = parts.join("");
    sel.value = shades.length > 0 ? shades[0].id : "";
    sel.onchange = function () { overlayApplyShade(sel.value); };
    overlayApplyShade(sel.value);
  })();

  function probeFile(file, fps) {
    if (probeVideo) {
      probeVideo.onloadedmetadata = null;
      probeVideo.onerror = null;
      probeVideo.removeAttribute("src");
      probeVideo = null;
    }
    probed = { duration: 0, width: 0, height: 0, frameCount: 0 };
    setStage("probing");

    var v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    probeVideo = v;

    var url = URL.createObjectURL(file);
    v.onloadedmetadata = function () {
      probed.duration = v.duration || 0;
      probed.width = v.videoWidth || 0;
      probed.height = v.videoHeight || 0;
      probed.frameCount = Math.round(probed.duration * fps);
      URL.revokeObjectURL(url);
      // Do not talk over a stage the importer has already advanced past.
      if (!imp.gotProgress) {
        setStage("probing " + probed.duration.toFixed(1) + "s " +
          probed.width + "x" + probed.height);
      }
    };
    v.onerror = function () {
      URL.revokeObjectURL(url);
    };
    v.src = url;
  }

  // --- CROP WINDOW (build 12) ---
  // A video longer than 15 s is no longer refused at the button: the strip
  // appears the moment one is picked, the user chooses a window of at most
  // 15 s (minimum 0.5 s), and only that window is extracted. Everything in
  // this section is pick-time: lay the strip out, hand the window to the
  // importer, and keep the strip quiet while a run is going.

  // The window's own blob URL, kept for as long as the file is the picked
  // one: the thumbnails and the drag preview both read from it, and it is
  // revoked when another file replaces it or the page goes away.
  var cropUrl = null;
  var cropProbe = null;

  // The slider is an optional extra on this page -- roto-crop.js provides it
  // -- and a missing or broken one must degrade to "no slider", never to a
  // thrown error in the middle of a pick or an import.
  function crop(fnName, arg) {
    var api = (typeof window !== "undefined") ? window : null;
    if (!api || typeof api[fnName] !== "function") return undefined;
    return api[fnName](arg);
  }

  // The window as the page currently holds it, or null when there is no
  // slider to read. start/end/frames are the numbers the importer is given.
  function cropWindow() {
    var w = (typeof window !== "undefined") ? window.rotoCrop : null;
    if (!w || !w.ready) return null;
    return w;
  }

  // The strip appears at PICK time, because a window the user cannot see
  // before pressing Import is a window they cannot choose. The probe reads
  // only the duration; the importer probes the file again for itself, as it
  // always has.
  function probeCrop(file) {
    if (cropProbe) {
      cropProbe.onloadedmetadata = null;
      cropProbe.onerror = null;
      cropProbe.removeAttribute("src");
      cropProbe = null;
    }
    if (cropUrl) {
      URL.revokeObjectURL(cropUrl);
      cropUrl = null;
    }
    crop("rotoCropReset");
    if (!file) return;

    cropUrl = URL.createObjectURL(file);
    var v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    cropProbe = v;

    v.onloadedmetadata = function () {
      if (cropProbe !== v) return;
      cropProbe = null;
      var duration = v.duration || 0;
      crop("rotoCropInit", duration);
      crop("rotoCropSetFps", Number($("fps").value));
      crop("rotoCropSetVideo", cropUrl);
      // Picking a file WHILE one is running must not hand the strip back to
      // the user mid-run: the window for that run was already taken.
      if (importer) crop("rotoCropSetDisabled", true);
    };
    v.onerror = function () {
      if (cropProbe === v) cropProbe = null;
    };
    v.src = cropUrl;
  }

  // --- FRAME READING ---

  function frameBlob(index) {
    if (!meta) return Promise.reject(new Error("no project imported"));
    return storage.getFrameBlob(meta.id, index);
  }

  // One stored frame onto the canvas. The bitmap is closed as soon as it has
  // been drawn: a decoded frame is not a small object and the page keeps no
  // decoded frame except during playback.
  function showFrame(index) {
    return frameBlob(index).then(function (blob) {
      if (!blob) throw new Error("frame " + index + " is not stored");
      return createImageBitmap(blob);
    }).then(function (bitmap) {
      // Read the size before close(): a closed ImageBitmap reports 0x0, which
      // is how this line came to say "frame 0 drawn 0x0" while drawing fine.
      var w = bitmap.width;
      var h = bitmap.height;
      drawBitmap(bitmap);
      bitmap.close();
      // Proof the draw happened, readable from a screenshot.
      showStats(["frame " + index + " drawn " + w + "x" + h]);
      $("frameNum").textContent = index;
    }, function (err) {
      showStats(["frame " + index + ": " + err.message]);
    });
  }

  // --- SLIDING WINDOW (Play frames) ---

  function windowCloseAll() {
    for (var i = 0; i < play.frames.length; i++) play.frames[i].bitmap.close();
    play.frames = [];
    play.inflight = 0;
  }

  // Anything older than the window is closed here, so the held count can never
  // exceed ROTO_PLAY_WINDOW.
  function windowTrim(before) {
    var i = 0;
    while (i < play.frames.length && play.frames[i].index < before) {
      play.frames[i].bitmap.close();
      play.frames.splice(i, 1);
    }
  }

  function windowHas(index) {
    for (var i = 0; i < play.frames.length; i++) {
      if (play.frames[i].index === index) return true;
    }
    return false;
  }

  function windowFetch(index) {
    if (index < 0 || index >= frameCount || windowHas(index)) return;
    play.inflight++;
    var requestedAt = rotoNow();
    frameBlob(index).then(function (blob) {
      return createImageBitmap(blob);
    }).then(function (bitmap) {
      play.inflight--;
      var waited = rotoNow() - requestedAt;
      if (waited > play.worstDecodeWaitMs) play.worstDecodeWaitMs = waited;
      // The window moved on, or playback stopped, while this was decoding.
      if (!play.running || play.frames.length + play.inflight >= ROTO_PLAY_WINDOW) {
        bitmap.close();
        return;
      }
      play.frames.push({ index: index, bitmap: bitmap });
      play.frames.sort(function (a, b) { return a.index - b.index; });
    }, function () {
      play.inflight--;
      play.failed++;
    });
  }

  function windowFill(centre) {
    for (var n = 0; n < ROTO_PLAY_WINDOW; n++) {
      if (play.frames.length + play.inflight >= ROTO_PLAY_WINDOW) return;
      windowFetch(centre - 1 + n);
    }
  }

  // The window's entries in the shape RotoPlayStep expects, with the live closed
  // state of each bitmap: a frame can be closed while its entry is still in the
  // window (a stop, or a trim racing this tick) and must not be drawn then.
  function windowView() {
    var view = [];
    for (var i = 0; i < play.frames.length; i++) {
      view.push({
        index: play.frames[i].index,
        closed: isBitmapClosed(play.frames[i].bitmap)
      });
    }
    return view;
  }

  function stopPlayback(reason) {
    if (!play.running) return;
    play.running = false;
    if (play.timer) clearTimeout(play.timer);
    if (play.waitTimer) clearTimeout(play.waitTimer);
    play.timer = null;
    play.waitTimer = null;
    var elapsed = play.startedAt ? (rotoNow() - play.startedAt) / 1000 : 0;
    var achieved = elapsed > 0 ? play.shown / elapsed : 0;
    windowCloseAll();
    $("playFrames").className = "off";
    setStage(reason);
    showStats([
      "played " + play.shown + " of " + frameCount + " frames",
      "elapsed " + (Math.round(elapsed * 1000) / 1000) + "s at " + play.fps + "fps target",
      "achieved " + (Math.round(achieved * 100) / 100) + "fps",
      "late " + play.late + "  skipped " + play.skipped + " frame(s)",
      "worst decode wait " + rotoFmtMs(play.worstDecodeWaitMs)
    ]);
  }

  function playTick() {
    if (!play.running) return;

    var interval = 1000 / play.fps;
    var clock = new RotoPlayIndex(play.startIndex, frameCount,
      rotoNow() - play.startedAt, interval);

    if (clock.finished) {
      stopPlayback("finished");
      return;
    }

    var want = clock.due;
    var step = RotoPlayStep(windowView(), want, play.drawn);

    if (step.show < 0) {
      // Nothing decoded yet for this tick. The clock keeps running.
      play.skipped++;
    } else {
      if (step.late) play.late++;
      for (var k = 0; k < play.frames.length; k++) {
        if (play.frames[k].index === step.show &&
            !isBitmapClosed(play.frames[k].bitmap)) {
          drawBitmap(play.frames[k].bitmap);
        }
      }
      $("frameNum").textContent = step.show;
      $("scrub").value = step.show;
      // Distinct frames only: a tick that re-shows a frame already on screen
      // must not inflate "played N of M", which is how the phone came to report
      // 18 frames in 0.462s at a 25fps target.
      if (step.isNew) {
        play.drawn.add(step.show);
        play.shown++;
      }
    }

    windowTrim(step.show < 0 ? want - 1 : step.show - 1);
    windowFill(step.show < 0 ? want : step.show);

    // Never stop the clock: the next tick is due on the clock, not on however
    // many frames happened to be drawn.
    var nextDue = play.startedAt + (clock.due - play.startIndex + 1) * interval;
    play.timer = setTimeout(rotoGuard("playTick", playTick),
      Math.max(0, nextDue - rotoNow()));
  }

  // Fill the window, then wait for the first frame to actually decode before
  // the clock starts. Starting the timer first would charge the first decode to
  // playback and report an achieved fps that is really a decode time.
  function waitForFirstFrame() {
    if (!play.running) return;
    if (play.frames.length > 0) {
      play.startedAt = rotoNow();
      play.timer = setTimeout(rotoGuard("playTick", playTick), 1000 / play.fps);
      return;
    }
    if (play.inflight === 0 && play.failed > 0) {
      stopPlayback("error: first frame did not decode");
      return;
    }
    play.waitTimer = setTimeout(rotoGuard("waitForFirstFrame", waitForFirstFrame), 10);
  }

  // --- CONTROLS ---

  // Build 12: the strip is laid out at PICK time, and the fps select still
  // talks to it -- the count on the strip is window length x fps, so the
  // number has to follow the select before Import is pressed. The page never
  // had handlers on either of these.
  $("file").onchange = rotoGuard("filePick", function () {
    probeCrop(this.files && this.files[0]);
  });

  $("fps").onchange = rotoGuard("fpsChange", function () {
    crop("rotoCropSetFps", Number(this.value));
  });

  $("import").onclick = rotoGuard("import", function () {
    var file = $("file").files[0];
    if (!file) {
      showStats(["pick a video file first"]);
      return;
    }
    if (importer) {
      showStats(["an import is already running -- cancel it first"]);
      return;
    }

    // First line of the handler: what was actually handed to the importer, so a
    // wrong pick is visible before any of it starts.
    showStats(["Import tapped: " + file.name + ", " + file.size +
      " bytes, type " + (file.type || "unknown")]);

    // Build 12: from here the window is FROZEN. The strip stops seeking
    // (nothing competes with the import's own seeks for the decoder) and
    // goes inert (nothing can move a window that has already been handed
    // over). The slider stays on screen showing the chosen window and comes
    // back to life when the run ends, fails or is cancelled.
    crop("rotoCropStopThumbs");
    crop("rotoCropSetDisabled", true);

    var fps = Number($("fps").value);
    var longSide = Number($("longSide").value);
    var quality = Number($("jpegQuality").value);
    var willRead = $("willReadFrequently").value === "on";
    // Build 15: auto asks this page's own probe which of the two modes this
    // WebView can do. Seek and play still run exactly as named, and anything
    // else the select may hold -- including a saved "native" from build 14 --
    // still runs as play, so a removed mode can never be asked for here.
    var modeValue = $("captureMode").value;
    var requestedMode = (modeValue === "seek" || modeValue === "play" ||
      modeValue === "auto") ? modeValue : "play";
    var autoMode = requestedMode === "auto";
    var pipelineOn = $("pipeline").value === "on";

    meta = null;
    frameCount = 0;
    $("bar").value = 0;
    $("scrub").max = 0;
    $("frameCount").textContent = "0";
    $("playAudio").className = "off";
    $("playFrames").className = "off";
    $("bench").className = "off";
    $("deleteProject").className = "off";

    probeFile(file, fps);
    // Build 12: the window, named exactly as the strip shows it. The count
    // the stage label prints during the run comes from here too, so it is
    // the window's frames and not the whole source's. With no slider ready
    // the options carry nothing at all and the importer falls back to the
    // first 15 s of the clip itself -- never a rejection.
    var windowPick = cropWindow();

    // Build 15: auto's ONE retry. retried makes sure a failed retry cannot
    // become a second one, and retryLine is the line written to the log when
    // it happens, so the retry is still readable after the import is over.
    var retried = false;
    var retryLine = "";

    runAttempt(autoMode ? RotoChooseMode(RotoWebCaps()) : requestedMode, false);

    // One attempt of the import, mode named. Auto resolves before it starts
    // and may come back here once more in seek, so everything a run owns -- the
    // clock, the counters, the importer and the promise handlers -- lives in
    // here rather than in the tap handler.
    function runAttempt(mode, isRetry) {
      var startedAt = Date.now();
      meta = null;
      frameCount = 0;
      $("bar").value = 0;
      $("scrub").max = 0;
      $("frameCount").textContent = "0";
      $("playAudio").className = "off";
      $("playFrames").className = "off";
      $("bench").className = "off";
      $("deleteProject").className = "off";

      // Watchdog: 8s with no progress callback means the video is not loading.
      // It only reports. Cancelling here would destroy the very thing being tested.
      clearWatchdog();
      imp.gotProgress = false;
      imp.frameSeen = 0;
      imp.frameTotal = windowPick ? windowPick.frames : 0;
      imp.stalls = 0;
      imp.paused = false;

      armNoProgressWatchdog();

      var importOptions = {
        longSide: longSide,
        jpegQuality: quality,
        willReadFrequently: willRead,
        importMode: mode,
        pipeline: pipelineOn
      };
      if (windowPick) {
        importOptions.cropStart = windowPick.start;
        importOptions.cropEnd = windowPick.end;
      }
      importer = new RotoVideoImporter(storage, importOptions);
      setStage("importing");
      if (isRetry) showStats([retryLine]);

      var importPromise = importer.importVideo(file, fps, rotoGuard("importProgress", function (p) {
        if (p.stall) {
          // The frame loop stopped handing back frames. Count it, say which frame
          // and stage it stopped at, what the page and element looked like when
          // it happened, and leave the bar exactly where it was: a stall carries
          // no percent and a bar that jumps reads as a failure.
          imp.stalls = p.stall.count;
          imp.gotProgress = true;
          clearWatchdog();
          setStage("stalled at frame " + p.stall.frame);
          showStats([p.stall.message, RotoStallLine(p.stall), "stalls " + imp.stalls]);
          return;
        }
        $("bar").value = p.percent;
        imp.gotProgress = true;
        clearWatchdog();
        if (p.stage === "frames") {
          // One "frames" progress callback per saved frame, so counting them is
          // the exact frame number.
          imp.frameSeen++;
          // Build 12: the total is the WINDOW's frames when the strip chose
          // one, and the probed source's when nothing did (a pick the slider
          // never laid out).
          setStage("frames " + imp.frameSeen + "/" +
            (imp.frameTotal || probed.frameCount || "?"));
        } else {
          setStage(p.stage + " " + p.percent + "%");
        }
        overlayTick();
      }));
      overlayShow();
      importPromise.then(function (result) {
        overlayHide();
        meta = result;
        frameCount = result.frameCount;
        clearWatchdog();
        $("bar").value = 100;
        $("scrub").max = Math.max(0, frameCount - 1);
        $("scrub").value = 0;
        $("frameCount").textContent = frameCount;
        $("playAudio").className = result.hasAudio ? "on" : "off";
        $("playFrames").className = "on";
        $("bench").className = "on";
        $("deleteProject").className = "on";
        setStage("ready");
        importer = null;
        // Build 12: the run is over, so the strip takes drags and taps again.
        crop("rotoCropSetDisabled", false);

        var elapsed = Date.now() - startedAt;
        var t = result.timings || {};
        var sec = function (ms) { return (Math.round((ms || 0) / 100) / 10) + "s"; };
        // What actually ran: the mode that did run, the mode that was asked for
        // (they differ when play fell back to seek, and when auto resolved to
        // one of them), how many slots were filled from an earlier stored
        // frame, and any note about it. Auto names itself -- "auto->play" is
        // the probe's answer, not a third mode the importer was handed.
        var usedMode = result.captureMode || "seek";
        var modeDisplay = (requestedMode === "auto") ? ("auto->" + usedMode) : usedMode;
        var modeLine = "mode " + (result.captureMode || "seek") +
          " (requested " + (result.importMode || "seek") + ")" +
          "  filledFrames " + (result.filledFrames || 0);
        if (requestedMode === "auto") {
          modeLine = "mode " + modeDisplay + "  filledFrames " + (result.filledFrames || 0);
        }
        if (result.captureNote) modeLine += "\ncaptureNote: " + result.captureNote;
        // Pin this summary: the stats box is rewritten by every playback, scrub
        // and repaint event afterwards, and frameCount, size, hasAudio, the audio
        // note, the elapsed time, the mode and the timings are what must stay on
        // screen. A retry that got here is on the list too, right under the mode.
        var summary = headerLines().concat([
          "imported " + result.id,
          "frameCount " + result.frameCount + "  size " + result.width + "x" + result.height +
            "  hasAudio " + result.hasAudio,
          "audio: " + (result.audioNote || "ok"),
          "elapsed " + elapsed + "ms  (" + (Math.round(elapsed / frameCount)) + "ms/frame)",
          modeLine
        ]);
        if (retryLine) summary.push(retryLine);
        pinned = summary.concat([
          // Build 9: wall-clock seconds and what the three working phases added
          // up to, printed beside the breakdown that is about to itemise them.
          RotoTimingLine(t, elapsed),
          "timings seek " + sec(t.seekMs) + " encode " + sec(t.encodeMs) +
            " write " + sec(t.writeMs) + " audio " + sec(t.audioMs) +
            " rafWait " + sec(t.rafWaitMs) + " draw " + sec(t.drawMs) +
            " blob " + sec(t.blobMs) +
            " frames " + (t.frames || frameCount) +
            "  stalls " + imp.stalls,
          // Build 10: how often the loop had to ask again, and how often a touch
          // is what got a stuck frame moving. Both counts come off the timings
          // the importer itself kept, so they describe what actually happened.
          RotoCounterLine(t)
        ]);

        // One line per finished import, newest first, last 8 kept on screen.
        runs = RotoRunList(runs, RotoRunLine({
          captureMode: modeDisplay,
          importMode: result.importMode,
          pipeline: pipelineOn,
          quality: quality,
          longSide: longSide,
          fps: result.fps,
          frames: frameCount,
          totalMs: elapsed,
          rafWaitMs: t.rafWaitMs,
          drawMs: t.drawMs,
          blobMs: t.blobMs,
          seekMs: t.seekMs,
          writeMs: t.writeMs,
          audioMs: t.audioMs,
          seekRetries: t.seekRetries,
          touchResumed: t.touchResumed
        }));
        saveArray(RUN_KEY, runs);
        rememberProject(result.id);

        showStats([]).then(function () {
          // Re-fit before the first draw: the stage may have been laid out while
          // the import was running, and a stale 1x1 backing store draws nothing.
          fitCanvasToStage();
          return showFrame(0);
        });
    }, rotoGuard("importFailed", function (err) {
      var cancelled = !!(err && err.cancelled);
      // Build 15: auto asked for play and play failed. ONE retry in seek, once
      // only, never on a cancel and never when the user named the mode
      // themselves -- this is the last thing auto can still do, not a loop. The
      // second attempt starts its own clock, counters and importer from zero,
      // and the failure that ends IT is what gets reported, so a retry is
      // never mistaken for the first attempt.
      if (!cancelled && autoMode && mode === "play" && !retried) {
        retried = true;
        retryLine = "auto picked play, play failed (" +
          ((err && err.message) ? err.message : String(err)) +
          ") -- one retry in seek";
        runAttempt("seek", true);
        return;
      }
      // Build 16: this ending is a failure or a cancel, so the overlay is
      // over. A retry never reaches this line -- the next attempt shows it
      // again rather than flickering it off and on.
      overlayHide();
      clearWatchdog();
      imp.paused = false;
      setStage(cancelled ? "cancelled" : "failed");
      importer = null;
      // Build 12: a failure and a cancel both give the strip back -- the
      // window it was showing is still the one that was chosen.
      crop("rotoCropSetDisabled", false);

      if (cancelled) {
        // A cancel is an answer, not a failure: there is no stage that "failed"
        // and no element error to report, so the short line still applies.
        showStats([
          "cancelled by user",
          "storage left " + "nothing behind: cleanup ran"
        ]);
        return;
      }

      // The reason, spelled out: what was handed to the importer, what the
      // element said, and the stage and frame it died on -- the three facts
      // that were previously thrown away. The same lines go into the run list
      // so the reason is still on screen after the next run finishes.
      var ctx = (err && err.rotoContext) || {};
      var lines = [];
      // Three stalls on one frame stops the import rather than hanging it, and
      // that case gets its own line first: frame, stage and the element's error
      // code in one place, which is the whole answer to "why did it stop".
      if (err && err.stallStop) lines.push(RotoStallStopLine(err.stallStop));
      lines = lines.concat(RotoFailureReport({
        message: (err && err.message) ? err.message : String(err),
        name: (file && file.name) ? file.name : "unknown",
        size: (file && file.size) ? file.size : 0,
        duration: ctx.duration || probed.duration,
        width: ctx.width || probed.width,
        height: ctx.height || probed.height,
        videoError: ctx.error || null,
        stage: ctx.stage || "unknown",
        frame: (typeof ctx.frame === "number") ? ctx.frame : imp.frameSeen
      }));
      // Build 15: when this failure ENDED a retry, the retry itself is part of
      // the reason and stays on the list beside it.
      if (retryLine) lines.push(retryLine);
      lines.push("storage left " + "nothing behind: cleanup ran");

      runs = RotoRunList(runs, lines.join(" | "));
      saveArray(RUN_KEY, runs);
      showStats(lines);
    }));
    }
  });

  $("cancel").onclick = rotoGuard("cancel", function () {
    if (!importer) {
      showStats(["nothing to cancel"]);
      return;
    }
    setStage("cancelling");
    importer.cancel().catch(function () {});   // the import promise reports it
  });

  // Build 17: the overlay's own Cancel is this same handler, not a second
  // copy of the logic -- one path, one guard, one stage line.
  if ($("overlayCancel")) $("overlayCancel").onclick = $("cancel").onclick;

  $("scrub").oninput = rotoGuard("scrub", function () {
    if (!meta) return;
    stopPlayback("stopped by scrub");
    showFrame(Number(this.value));
  });

  // Every frame, read one at a time and decoded, so the numbers are the cost of
  // IndexedDB plus decode rather than of one pipeline saturating another.
  $("bench").onclick = rotoGuard("bench", function () {
    if (!meta) {
      showStats(["import something first"]);
      return;
    }
    setStage("benchmark");
    var timings = [];
    var index = 0;

    // Called from promise callbacks, so it needs a guard of its own: the handler's
    // guard cannot see a throw that happens on a later turn of the event loop.
    var step = rotoGuard("benchStep", function (failedAt) {
      if (failedAt !== undefined) {
        showStats(["benchmark stopped at frame " + failedAt]);
        return;
      }
      if (index >= frameCount) {
        var s = new RotoBenchStats(timings, 40);
        setStage("ready");
        showStats([
          "benchmark over " + s.count + " frames (budget " + s.budgetMs + "ms)",
          "average " + rotoFmtMs(s.averageMs) + "  worst " + rotoFmtMs(s.worstMs) +
            "  p95 " + rotoFmtMs(s.p95Ms),
          "over budget " + s.overBudget + " frame(s)"
        ]);
        return;
      }
      var n = index++;
      var t0 = rotoNow();
      frameBlob(n).then(function (blob) {
        if (!blob) throw new Error("frame " + n + " is not stored");
        return createImageBitmap(blob);
      }).then(function (bitmap) {
        timings.push(rotoNow() - t0);
        bitmap.close();
        step();
      }, function (err) {
        timings.push(rotoNow() - t0);
        step(n + ": " + err.message);
      });
    });
    step();
  });

  $("playFrames").onclick = rotoGuard("playFrames", function () {
    if (!meta) {
      showStats(["import something first"]);
      return;
    }
    if (play.running) {
      stopPlayback("stopped by tap");
      return;
    }

    // A slider parked on the last frame has nowhere to go, so start over.
    var start = Number($("scrub").value) || 0;
    if (start >= frameCount - 1) start = 0;

    play.running = true;
    play.startIndex = start;
    play.shown = 0;
    play.late = 0;
    play.skipped = 0;
    play.failed = 0;
    play.worstDecodeWaitMs = 0;
    play.frames = [];
    play.inflight = 0;
    play.startedAt = 0;
    play.drawn = new Set();
    play.fps = Number($("fps").value);
    $("playFrames").className = "on";
    setStage("playing at " + play.fps + "fps");
    windowFill(start);
    waitForFirstFrame();
  });

  $("playAudio").onclick = rotoGuard("playAudio", function () {
    if (!meta) {
      showStats(["import something first"]);
      return;
    }
    if (!meta.hasAudio) {
      showStats(["this project has no audio"]);
      return;
    }
    storage.getAudioData(meta.id).then(function (blob) {
      if (!blob) throw new Error("no audio record stored");
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      audioUrl = URL.createObjectURL(blob);
      var el = $("audio");
      el.src = audioUrl;
      return el.play();
    }, function (err) {
      showStats(["audio failed: " + err.message]);
    });
  });

  $("deleteProject").onclick = rotoGuard("deleteProject", function () {
    if (!meta) {
      showStats(["nothing to delete"]);
      return;
    }
    var id = meta.id;
    stopPlayback("deleted");
    storage.deleteProjectData(id).then(function () {
      meta = null;
      frameCount = 0;
      $("bar").value = 0;
      $("scrub").max = 0;
      $("frameCount").textContent = "0";
      $("playFrames").className = "off";
      $("playAudio").className = "off";
      setStage("idle");
      showStats(["deleted " + id]);
    }, function (err) {
      showStats(["delete failed: " + err.message]);
    });
  });

  // Test-page housekeeping. Stage A has no listProjects(), so the only ids
  // this button may touch are the ones this page itself recorded; anything
  // created some other way is left alone. The count of what actually went is
  // reported, and ids that could not be deleted stay in the registry so a
  // second tap tries them again.
  $("clearTestProjects").onclick = rotoGuard("clearTestProjects", function () {
    var ids = loadArray(PROJECT_KEY);
    if (!ids.length) {
      showStats(["no test projects to clear"]);
      return;
    }
    var total = ids.length;
    var cleared = 0;
    var left = [];
    var pending = total;
    var current = meta ? meta.id : null;
    var currentGone = false;

    function done() {
      pending--;
      if (pending > 0) return;
      saveArray(PROJECT_KEY, left);
      if (currentGone) {
        stopPlayback("deleted");
        meta = null;
        frameCount = 0;
        $("bar").value = 0;
        $("scrub").max = 0;
        $("frameCount").textContent = "0";
        $("playFrames").className = "off";
        $("playAudio").className = "off";
        $("bench").className = "off";
        $("deleteProject").className = "off";
        keepHasFrame = false;
        setStage("idle");
      }
      showStats(["cleared " + cleared + " of " + total + " test project(s)"]);
    }

    ids.forEach(function (id) {
      storage.deleteProjectData(id).then(function () {
        cleared++;
        if (current !== null && String(current) === String(id)) currentGone = true;
        done();
      }, function () {
        left.push(id);
        done();
      });
    });
  });

  // Redraw the current frame whenever the page comes back into view: a refit or a
  // backgrounding can leave the canvas cleared. The draw comes from the keep
  // canvas, never from a fresh decode, so coming back costs no IndexedDB read and
  // cannot reach a closed bitmap.
  function redrawCurrent() {
    if (!meta || !keepHasFrame) return;
    ctx = ensureFitted();
    var cw = ctx.canvas.width;
    var ch = ctx.canvas.height;
    var scale = Math.min(cw / keepCanvas.width, ch / keepCanvas.height);
    var dw = Math.max(1, Math.round(keepCanvas.width * scale));
    var dh = Math.max(1, Math.round(keepCanvas.height * scale));
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(keepCanvas, Math.round((cw - dw) / 2), Math.round((ch - dh) / 2), dw, dh);
  }

  window.addEventListener("resize", rotoGuard("resize", function () {
    fitCanvasToStage();
    redrawCurrent();
  }));
  window.addEventListener("focus", rotoGuard("focus", redrawCurrent));

  // Build 12: the picked file's blob URL is this page's alone -- the strip
  // and its preview read from it for as long as the file stays picked, and
  // it is revoked when the page goes away or another file replaces it
  // (probeCrop does the replacing).
  window.addEventListener("pagehide", rotoGuard("pagehide", function () {
    if (cropUrl) {
      URL.revokeObjectURL(cropUrl);
      cropUrl = null;
    }
  }));

  document.addEventListener("visibilitychange", rotoGuard("visibilitychange", function () {
    if (document.hidden) {
      // Leaving the page must NOT cancel the import -- the user is allowed to
      // answer a message or switch apps mid-import. Hold it where it is instead,
      // and stop the no-progress watchdog for the duration: a backgrounded
      // WebView that delivers no callbacks is not a video that failed to load.
      if (!importer) return;
      var held = importer.pauseImport();
      if (!held || !held.paused) return;   // still probing: nothing is running
      imp.paused = true;
      clearWatchdog();
      setStage("paused");
      showStats([RotoPauseText("hide", true, held.frame, true)]);
      return;
    }

    if (imp.paused) {
      imp.paused = false;
      var held2 = { resumed: false };
      if (importer) held2 = importer.resumeImport() || held2;
      if (importer && held2.resumed) {
        setStage("importing");
        if (!imp.gotProgress) armNoProgressWatchdog();
      } else if (importer) {
        // The importer kept the loop but has nothing left to continue (it
        // reached the last frame while the page was away). Say so plainly
        // rather than resuming into a silent, already-finished import.
        showStats([RotoPauseText("show", true, importer.currentFrame, false)]);
      }
      // importer is null when the import finished or failed while the page was
      // hidden: that outcome is already on screen and needs no second line.
    }
    redrawCurrent();
  }));

  fitCanvasToStage();
  setStage("idle");

  // A previous run that died mid-import leaves status "importing" rows and their
  // frames behind. Clear them before anything else touches the database.
  storage.init().then(function () {
    return storage.deleteUnfinishedProjects();
  }).then(function (ids) {
    showStats([
      ids.length ? ("cleared " + ids.length + " unfinished project(s)") : "database clean"
    ]);
  }, function (err) {
    setStage("storage failed");
    showStats(["storage.init failed: " + err.message]);
  });
}

if (typeof document !== "undefined" && document.getElementById) {
  startImportHarness();
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    RotoBenchStats: RotoBenchStats,
    RotoPlayIndex: RotoPlayIndex,
    RotoPlayStep: RotoPlayStep,
    RotoBitmapClosed: isBitmapClosed,
    RotoRunList: RotoRunList,
    RotoRunLine: RotoRunLine,
    RotoTimingLine: RotoTimingLine,
    RotoCounterLine: RotoCounterLine,
    ROTO_RUN_LIMIT: ROTO_RUN_LIMIT,
    RotoPauseText: RotoPauseText,
    RotoFailureReport: RotoFailureReport,
    RotoMediaErrorText: RotoMediaErrorText,
    RotoDurationText: RotoDurationText,
    RotoStallLine: RotoStallLine,
    RotoStallStopLine: RotoStallStopLine,
    RotoWebCaps: RotoWebCaps,
    RotoChooseMode: RotoChooseMode,
    RotoOverlayShades: RotoOverlayShades,
    RotoShadeColor: RotoShadeColor,
    RotoOverlayPercent: RotoOverlayPercent,
    RotoOverlayPercentText: RotoOverlayPercentText,
    RotoOverlayTuning: RotoOverlayTuning
  };
}