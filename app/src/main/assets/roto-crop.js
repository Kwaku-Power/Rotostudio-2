// ==========================================
// CROP WINDOW -- pure math + film strip slider
// ==========================================
// A video of any length is imported as the window (minimum 0.5 s) chosen on a
// film strip below the import settings. Two halves live in this file:
//
//   1. RotoCropMath -- the window arithmetic, pure, no DOM. clampWindow() is
//      THE window function: every drag path and the readout go through it, so
//      the slider can never hold a window the importer would refuse. Node
//      requires this file and tests it directly (module.exports below).
//
//   2. The slider widget -- markup lives in index-app.html and the developer
//      harness page, behaviour here. The whole widget half is guarded by
//      `typeof document`, so requiring this file under Node loads only the
//      math half.
//
// Chrome 55 syntax floor: ES5 only, no libraries, no CDNs.
// ==========================================

var RotoCropMath = (function () {
  "use strict";

  // The limits, in one place. The widget's drag rules and clampWindow's own
  // defaults both read these, so a limit cannot exist in one and not the other.
  var MAX_LEN = Infinity; // seconds; there is no maximum window length
  var MIN_LEN = 0.5;      // seconds; a window is never shorter than this
  var STEP = 0.05;        // seconds; drag positions snap to this grid

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  // Two decimals is the precision window.rotoCrop publishes and the precision
  // the readout prints, so rounding lives here rather than at each call site.
  function r2(v) {
    return Math.round(v * 100) / 100;
  }

  function snap(v) {
    return Math.round(v / STEP) * STEP;
  }

  // ------------------------------------------
  // clampWindow(start, end, duration, maxLen, minLen) -> {start, end}
  // ------------------------------------------
  // Corrects a window against the rules, in this order:
  //   1. a non-positive or missing duration means there is no window: {0, 0};
  //   2. both ends clamp into [0, duration];
  //   3. crossing handles are ordered (start becomes the smaller end);
  //   4. a window shorter than minLen grows at its END, pulling start back
  //      when the end would pass duration (so a 0.3 s video stays 0..0.3);
  //   5. a window longer than maxLen is capped at start + maxLen when a
  //      finite maxLen is supplied. The default is unlimited.
  // Both returned values are rounded to 2 decimals.
  function clampWindow(start, end, duration, maxLen, minLen) {
    var d = (typeof duration === "number" && duration === duration && duration > 0)
      ? duration : 0;
    var maxL = (typeof maxLen === "number" && maxLen > 0) ? maxLen : MAX_LEN;
    var minL = (typeof minLen === "number" && minLen > 0) ? minLen : MIN_LEN;
    if (d === 0) return { start: 0, end: 0 };

    var s = (typeof start === "number" && start === start) ? start : 0;
    var e = (typeof end === "number" && end === end) ? end : 0;
    s = clamp(s, 0, d);
    e = clamp(e, 0, d);

    if (e < s) {
      var swap = s;
      s = e;
      e = swap;
    }

    if (e - s < minL) {
      e = Math.min(d, s + minL);
      s = Math.max(0, e - minL);
    }

    if (e - s > maxL) {
      e = Math.min(d, s + maxL);
    }

    return { start: r2(s), end: r2(e) };
  }

  // The frame count, in one place: window length x fps, rounded, never below
  // one frame. The slider readout and the importer both call this, so the
  // number on screen is the number of frames that get extracted.
  function frameCount(windowLen, fps) {
    var len = (typeof windowLen === "number" && windowLen === windowLen && windowLen > 0)
      ? windowLen : 0;
    var f = (typeof fps === "number" && fps === fps && fps > 0) ? fps : 0;
    return Math.max(1, Math.round(len * f));
  }

  return {
    MAX_LEN: MAX_LEN,
    MIN_LEN: MIN_LEN,
    STEP: STEP,
    clamp: clamp,
    r2: r2,
    snap: snap,
    clampWindow: clampWindow,
    frameCount: frameCount
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = RotoCropMath;
}

// ==========================================
// THE SLIDER WIDGET (browser only)
// ==========================================
if (typeof document !== "undefined" && document.getElementById &&
    typeof window !== "undefined") {
  (function () {
    "use strict";

    var M = RotoCropMath;
    var MAX_LEN = M.MAX_LEN;
    var MIN_LEN = M.MIN_LEN;
    var STEP = M.STEP;
    var HANDLE_W = 22;    // wide enough for a thumb or an S-Pen tip
    var THUMB_MIN = 6;    // 6..10 framed thumbnails across the WHOLE video
    var THUMB_MAX = 10;
    var THUMB_PX = 46;    // aim for one frame per ~46 css px of strip width
    var SEEK_TIMEOUT_MS = 3000;

    // ---- Public state ----------------------------------------------------
    window.rotoCrop = { start: 0, end: 0, duration: 0, frames: 0, ready: false };

    // ---- DOM refs (markup lives in index-import.html) --------------------
    var block = document.getElementById("cropBlock");
    var track = document.getElementById("cropTrack");
    var strip = document.getElementById("cropStrip");
    var holesTop = document.getElementById("cropHolesTop");
    var holesBot = document.getElementById("cropHolesBot");
    var dimL = document.getElementById("cropDimL");
    var dimR = document.getElementById("cropDimR");
    var selTop = document.getElementById("cropSelTop");
    var selBot = document.getElementById("cropSelBot");
    var thumbL = document.getElementById("cropThumbL");
    var thumbR = document.getElementById("cropThumbR");
    var playhead = document.getElementById("cropPlayhead");
    var grab = document.getElementById("cropGrab");
    var readout = document.getElementById("cropReadout");

    if (!block || !track || !strip || !readout) return;

    // Sprocket hole tile, drawn once as an inline SVG.
    var holeSvg = "<svg xmlns='http://www.w3.org/2000/svg' width='16' height='11'>" +
      "<rect x='4' y='2.5' width='8' height='6' rx='1.5' fill='#f2f2f2'/></svg>";
    var holeUrl = 'url("data:image/svg+xml,' + encodeURIComponent(holeSvg) + '")';
    if (holesTop) holesTop.style.backgroundImage = holeUrl;
    if (holesBot) holesBot.style.backgroundImage = holeUrl;

    // ---- Internal state --------------------------------------------------
    var srcDur = 0;
    var startSec = 0;
    var endSec = 0;
    var fps = 15;
    var playSec = 0;
    var disabled = false;   // true while an import runs: the strip is inert

    var thumbVideo = null;
    var thumbCanvases = [];
    var thumbTimestamps = [];
    var loadId = 0;         // bumping this cancels any thumbnail load in flight
    var pendingBlobUrl = null;

    // A second, hidden element owns the preview frame the handles scrub to.
    // It is separate from thumbVideo so a drag can never interrupt the
    // one-at-a-time thumbnail walk, and it parks its src while disabled so it
    // cannot compete with a running import.
    var previewVideo = null;
    var previewWanted = -1;
    var previewBusy = false;
    var previewDraws = 0;   // drops stale seeks: only the newest time draws

    // ---- Small helpers ---------------------------------------------------
    function pctOf(t) { return srcDur > 0 ? (t / srcDur) * 100 : 0; }

    function fmtSec(t) { return t.toFixed(1); }

    function timeAtClientX(clientX) {
      var rect = track.getBoundingClientRect();
      var w = track.clientWidth;
      var x = M.clamp(clientX - rect.left - track.clientLeft, 0, w);
      var t = w > 0 ? (x / w) * srcDur : 0;
      return M.snap(M.clamp(t, 0, srcDur));
    }

    // ---- Render ----------------------------------------------------------
    function render() {
      var lp = pctOf(startSec);
      var rp = pctOf(endSec);

      thumbL.style.left = lp + "%";
      thumbR.style.left = "calc(" + rp + "% - " + HANDLE_W + "px)";

      dimL.style.width = lp + "%";
      dimR.style.width = (100 - rp) + "%";

      selTop.style.left = lp + "%";
      selTop.style.width = (rp - lp) + "%";
      selBot.style.left = lp + "%";
      selBot.style.width = (rp - lp) + "%";

      var selPx = ((rp - lp) / 100) * track.clientWidth;
      grab.style.left = "calc(" + lp + "% + " + HANDLE_W + "px)";
      if (selPx > 2 * HANDLE_W) {
        grab.style.width = "calc(" + (rp - lp) + "% - " + (2 * HANDLE_W) + "px)";
      } else {
        grab.style.width = "0px";
      }

      playhead.style.left = pctOf(playSec) + "%";

      var len = endSec - startSec;
      // The readout the user reads: start, end and length, seconds, one decimal.
      readout.textContent =
        fmtSec(startSec) + " s to " + fmtSec(endSec) + " s (" + fmtSec(len) + " s)";

      window.rotoCrop.start = M.r2(startSec);
      window.rotoCrop.end = M.r2(endSec);
      window.rotoCrop.duration = M.r2(len);
      window.rotoCrop.frames = M.frameCount(len, fps);
    }

    // Apply a corrected window from the pure function and refresh everything.
    function applyWindow(w) {
      startSec = w.start;
      endSec = w.end;
      render();
    }

    // ---- Preview: dragging a handle moves the preview to that time --------
    function drawPreview(v) {
      var cv = document.getElementById("cropPreview") || document.getElementById("view");
      if (!cv || !v || !v.videoWidth || !v.videoHeight) return;
      // Fit the backing store to what the stage is actually displaying,
      // same formula fitCanvasToStage() in the harness uses: before an
      // import the canvas is still its default 300x150, and a frame drawn
      // into that would be stretched blurry across the whole stage.
      var dpr = window.devicePixelRatio || 1;
      var cw = Math.max(1, Math.round((cv.clientWidth || 1) * dpr));
      var ch = Math.max(1, Math.round((cv.clientHeight || 1) * dpr));
      if (!cw || !ch) return;
      if (cv.width !== cw) cv.width = cw;
      if (cv.height !== ch) cv.height = ch;
      var ctx = cv.getContext("2d");
      if (!ctx) return;
      // Cover-fit: fill the canvas, cut the overflow, never stretch.
      var scale = Math.max(cw / v.videoWidth, ch / v.videoHeight);
      var sw = cw / scale;
      var sh = ch / scale;
      var sx = (v.videoWidth - sw) / 2;
      var sy = (v.videoHeight - sh) / 2;
      ctx.drawImage(v, sx, sy, sw, sh, 0, 0, cw, ch);
    }

    function previewPump() {
      if (!previewVideo || previewWanted < 0) { previewBusy = false; return; }
      previewBusy = true;
      var target = previewWanted;
      previewWanted = -1;
      var myDraw = ++previewDraws;
      var settled = false;
      function done() {
        if (settled) return;
        settled = true;
        previewVideo.removeEventListener("seeked", onSeeked, false);
        previewVideo.removeEventListener("error", onErr, false);
        clearTimeout(timer);
        if (myDraw === previewDraws) drawPreview(previewVideo);
        previewBusy = false;
        previewPump();
      }
      function onSeeked() { done(); }
      function onErr() { done(); }
      var timer = setTimeout(done, SEEK_TIMEOUT_MS);
      previewVideo.addEventListener("seeked", onSeeked, false);
      previewVideo.addEventListener("error", onErr, false);
      try {
        previewVideo.currentTime = target;
      } catch (e) {
        done();
      }
    }

    function previewSeek(t) {
      if (disabled || !pendingBlobUrl || srcDur <= 0) return;
      if (!previewVideo) {
        var v = document.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.setAttribute("playsinline", "");
        v.setAttribute("webkit-playsinline", "");
        v.preload = "auto";
        v.style.position = "fixed";
        v.style.top = "-200px";
        v.style.left = "-200px";
        v.style.width = "1px";
        v.style.height = "1px";
        v.style.opacity = "0.001";
        v.style.pointerEvents = "none";
        document.body.appendChild(v);
        previewVideo = v;
      }
      if (!previewVideo.src) previewVideo.src = pendingBlobUrl;
      previewWanted = t;
      if (!previewBusy) previewPump();
    }

    // ---- Thumbnail strip -------------------------------------------------
    function buildThumbSlots() {
      while (strip.firstChild) strip.removeChild(strip.firstChild);
      thumbCanvases = [];
      thumbTimestamps = [];
      if (srcDur <= 0) return;

      var n = THUMB_MAX;
      var tw = track.clientWidth;
      if (tw > 0) n = M.clamp(Math.round(tw / THUMB_PX), THUMB_MIN, THUMB_MAX);

      var i;
      for (i = 0; i < n; i++) {
        var c = document.createElement("canvas");
        c.style.flex = "1 1 0";
        c.style.minWidth = "0";
        c.style.height = "100%";
        c.style.display = "block";
        c.style.boxSizing = "border-box";
        c.style.border = "1px solid rgba(255,255,255,0.5)";
        c.style.borderRadius = "2px";
        c.style.background = "#181818";
        c.style.marginLeft = i === 0 ? "0" : "3px";
        strip.appendChild(c);
        thumbCanvases.push(c);
        // Slots spread across the WHOLE video, one frame per slot.
        thumbTimestamps.push(((i + 0.5) / n) * srcDur);
      }
    }

    // Size a canvas from what it is DISPLAYED as right now, so the bitmap is
    // never stretched to a bigger box (the build-12 defect: an 8px bitmap
    // painted at build time, then CSS-stretched over the real slot).
    function sizeCanvas(cv) {
      if (!cv) return false;
      var dpr = window.devicePixelRatio || 1;
      if (dpr > 2) dpr = 2;
      var cw = Math.max(8, cv.clientWidth - 2);
      var ch = Math.max(8, cv.clientHeight - 2);
      var w = Math.min(120, Math.round(cw * dpr));
      var h = Math.min(120, Math.round(ch * dpr));
      if (cv.width === w && cv.height === h) return false;
      cv.width = w;
      cv.height = h;
      var ctx = cv.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#181818";
        ctx.fillRect(0, 0, w, h);
      }
      return true;
    }

    function stopThumbLoading() {
      loadId++;
      if (thumbVideo) {
        try {
          thumbVideo.removeAttribute("src");
          if (thumbVideo.parentNode) thumbVideo.parentNode.removeChild(thumbVideo);
        } catch (e) { /* ignore */ }
        thumbVideo = null;
      }
    }

    // Sequential loader. One seek at a time, 3 s limit each; a slot that
    // fails stays an empty framed slot and the slider keeps working. Never
    // throws, never touches the import.
    function loadThumbnails(blobUrl) {
      if (!blobUrl || srcDur <= 0) return;
      stopThumbLoading();
      var myId = loadId;

      var v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.setAttribute("playsinline", "");
      v.setAttribute("webkit-playsinline", "");
      v.preload = "auto";
      v.style.position = "fixed";
      v.style.top = "-200px";
      v.style.left = "-200px";
      v.style.width = "1px";
      v.style.height = "1px";
      v.style.opacity = "0.001";
      v.style.pointerEvents = "none";
      v.src = blobUrl;
      document.body.appendChild(v);
      thumbVideo = v;

      var done = false;
      function finish() {
        if (done) return;
        done = true;
        try {
          v.removeAttribute("src");
          if (v.parentNode) v.parentNode.removeChild(v);
        } catch (e) { /* ignore */ }
        if (thumbVideo === v) thumbVideo = null;
      }

      function nextSlot(i) {
        if (myId !== loadId) { finish(); return; }
        if (i >= thumbCanvases.length) { finish(); return; }

        var target = thumbTimestamps[i];
        var canvas = thumbCanvases[i];
        var settled = false;
        var timer = null;

        function advance() {
          if (settled) return;
          settled = true;
          v.removeEventListener("seeked", onSeeked, false);
          v.removeEventListener("error", onErr, false);
          clearTimeout(timer);
          nextSlot(i + 1);
        }

        function onSeeked() {
          try {
            var vw = v.videoWidth;
            var vh = v.videoHeight;
            if (vw > 0 && vh > 0) {
              sizeCanvas(canvas);
              var ctx = canvas.getContext("2d");
              if (ctx) {
                var cw = canvas.width;
                var ch = canvas.height;
                // Cover-crop: fill the slot, cut the overflow, no stretching.
                var scale = Math.max(cw / vw, ch / vh);
                var sw = cw / scale;
                var sh = ch / scale;
                var sx = (vw - sw) / 2;
                var sy = (vh - sh) / 2;
                ctx.drawImage(v, sx, sy, sw, sh, 0, 0, cw, ch);
              }
            }
          } catch (e) { /* leave the empty framed slot */ }
          advance();
        }

        function onErr() { advance(); }

        timer = setTimeout(advance, SEEK_TIMEOUT_MS);
        v.addEventListener("seeked", onSeeked, false);
        v.addEventListener("error", onErr, false);

        try { v.currentTime = target; } catch (e) { advance(); }
      }

      var metaTimer = setTimeout(function () {
        if (myId !== loadId) { finish(); return; }
        if (v.readyState < 1) { finish(); } else { nextSlot(0); }
      }, SEEK_TIMEOUT_MS);

      v.addEventListener("loadedmetadata", function () {
        if (myId !== loadId) return;
        clearTimeout(metaTimer);
        nextSlot(0);
      }, false);

      v.addEventListener("error", function () {
        if (myId !== loadId) return;
        clearTimeout(metaTimer);
        finish();
      }, false);
    }

    // ---- Dragging --------------------------------------------------------
    var dragging = null;   // "L", "R" or "W"
    var dragStartX = 0;
    var dragStartStart = 0;
    var dragStartEnd = 0;

    function applyDrag(clientX) {
      if (!dragging || srcDur <= 0) return;
      var t = timeAtClientX(clientX);

      if (dragging === "L") {
        // The RIGHT end stays put. The dragged left handle stops at the limit:
        // never below 0, never past end-MIN, never leaving a window > MAX.
        var minL = Math.max(0, endSec - MAX_LEN);
        var maxL = Math.max(0, endSec - MIN_LEN);
        applyWindow(M.clampWindow(M.clamp(t, minL, maxL), endSec, srcDur, MAX_LEN, MIN_LEN));
        playSec = startSec;
        previewSeek(playSec);
      } else if (dragging === "R") {
        // The LEFT end stays put; the dragged right handle stops at the limits.
        var minR = startSec + MIN_LEN;
        var maxR = Math.min(srcDur, startSec + MAX_LEN);
        applyWindow(M.clampWindow(startSec, M.clamp(t, minR, maxR), srcDur, MAX_LEN, MIN_LEN));
        playSec = endSec;
        previewSeek(playSec);
      } else if (dragging === "W") {
        var w = track.clientWidth;
        var dt = w > 0 ? ((clientX - dragStartX) / w) * srcDur : 0;
        var len = dragStartEnd - dragStartStart;
        var cand = M.clamp(M.snap(dragStartStart + dt), 0, srcDur - len);
        applyWindow(M.clampWindow(cand, cand + len, srcDur, MAX_LEN, MIN_LEN));
        // The preview keeps showing where the playhead is; only handles scrub.
      }
    }

    function beginDrag(which, ev) {
      if (disabled) return;
      ev.preventDefault();
      dragging = which;
      var cx = ev.touches ? ev.touches[0].clientX : ev.clientX;
      dragStartX = cx;
      dragStartStart = startSec;
      dragStartEnd = endSec;
      if (which !== "W") applyDrag(cx);
      if (ev.pointerId !== undefined && track.setPointerCapture) {
        track.setPointerCapture(ev.pointerId);
      }
    }

    function onMove(ev) {
      if (!dragging) return;
      ev.preventDefault();
      applyDrag(ev.touches ? ev.touches[0].clientX : ev.clientX);
    }

    function onUp() { dragging = null; }

    // ---- Event wiring ----------------------------------------------------
    thumbL.addEventListener("pointerdown", function (e) { beginDrag("L", e); });
    thumbR.addEventListener("pointerdown", function (e) { beginDrag("R", e); });
    grab.addEventListener("pointerdown", function (e) { beginDrag("W", e); });
    track.addEventListener("pointermove", onMove, false);
    track.addEventListener("pointerup", onUp, false);
    track.addEventListener("pointercancel", onUp, false);

    if (!window.PointerEvent) {
      thumbL.addEventListener("touchstart", function (e) { beginDrag("L", e); }, { passive: false });
      thumbR.addEventListener("touchstart", function (e) { beginDrag("R", e); }, { passive: false });
      grab.addEventListener("touchstart", function (e) { beginDrag("W", e); }, { passive: false });
      track.addEventListener("touchmove", onMove, { passive: false });
      track.addEventListener("touchend", onUp, false);
      track.addEventListener("touchcancel", onUp, false);
    }

    // Tap anywhere else on the strip: move the playhead there and show that
    // frame in the preview.
    track.addEventListener("pointerdown", function (e) {
      if (disabled) return;
      if (e.target === thumbL || e.target === thumbR || e.target === grab) return;
      if (e.target.parentNode === thumbL || e.target.parentNode === thumbR) return;
      playSec = timeAtClientX(e.clientX);
      render();
      previewSeek(playSec);
    }, false);

    // ---- Public API ------------------------------------------------------
    window.rotoCropInit = function (durationSeconds) {
      var d = (typeof durationSeconds === "number" && durationSeconds > 0)
        ? durationSeconds : 0;
      srcDur = d;
      // Default window: the whole video, whatever its length.
      var w = M.clampWindow(0, srcDur, srcDur, MAX_LEN, MIN_LEN);
      startSec = w.start;
      endSec = w.end;
      playSec = 0;

      block.style.display = srcDur > 0 ? "block" : "none";
      window.rotoCrop.ready = srcDur > 0;

      buildThumbSlots();
      render();
      if (pendingBlobUrl && srcDur > 0) loadThumbnails(pendingBlobUrl);
    };

    window.rotoCropSetFps = function (newFps) {
      fps = (typeof newFps === "number" && newFps > 0) ? newFps : 15;
      render();
    };

    // Blob URL of the source video. Works before or after rotoCropInit.
    window.rotoCropSetVideo = function (blobUrl) {
      if (!blobUrl) return;
      pendingBlobUrl = blobUrl;
      if (srcDur > 0) loadThumbnails(blobUrl);
    };

    // Stop the thumbnail loading (and park the preview element) without
    // hiding the slider. Called when an import starts and when it ends,
    // fails or is cancelled, so nothing here can slow the import down.
    window.rotoCropStopThumbs = function () {
      stopThumbLoading();
      previewWanted = -1;
      if (previewVideo) {
        try {
          previewVideo.pause();
          previewVideo.removeAttribute("src");
        } catch (e) { /* ignore */ }
      }
    };

    // While an import runs the strip is inert: no drags, no taps, handles
    // dimmed, but the slider stays visible so the chosen window remains on
    // screen. Enabled again when the import ends, fails or is cancelled.
    window.rotoCropSetDisabled = function (on) {
      disabled = !!on;
      var op = disabled ? "0.45" : "1";
      thumbL.style.opacity = op;
      thumbR.style.opacity = op;
      grab.style.opacity = op;
      if (disabled) {
        dragging = null;
        previewWanted = -1;
        if (previewVideo) {
          try { previewVideo.pause(); } catch (e) { /* ignore */ }
        }
      }
    };

    window.rotoCropReset = function () {
      stopThumbLoading();
      srcDur = 0;
      startSec = 0;
      endSec = 0;
      playSec = 0;
      window.rotoCrop.ready = false;
      block.style.display = "none";
      while (strip.firstChild) strip.removeChild(strip.firstChild);
      thumbCanvases = [];
      thumbTimestamps = [];
      pendingBlobUrl = null;
      previewWanted = -1;
      if (previewVideo) {
        try {
          previewVideo.pause();
          previewVideo.removeAttribute("src");
        } catch (e) { /* ignore */ }
      }
    };
  })();
}
