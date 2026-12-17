// ==========================================
// ROTOSTUDIO STEP 2 HARNESS
// Dev page only. Drives the engine exactly the way the app should, so you
// can verify pixels and timings on the real phone.
//
// Classic scripts on purpose: ES modules are blocked over file:// in a
// WebView, so everything hangs off globals.
// ==========================================

(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var canvas = $("view");
  var logEl = $("log");
  var statsEl = $("stats");

  function log(msg, cls) {
    if (cls) msg = "<span class=\"" + cls + "\">" + msg + "</span>";
    logEl.innerHTML += msg + "\n";
    logEl.scrollTop = logEl.scrollHeight;
    if (typeof console !== "undefined") console.log(msg.replace(/<[^>]*>/g, ""));
  }

  function banner(msg) {
    var b = document.createElement("div");
    b.id = "banner";
    b.className = "show";
    b.textContent = msg;
    $("ui").insertBefore(b, $("ui").firstChild);
  }

  if (typeof RotoProject !== "function") {
    banner("step1-data.js not found. Copy your Step 1 build into app/src/main/assets/step1-data.js (it must define RotoProject). Nothing else is needed.");
  }
  if (typeof RotoEngine !== "function") {
    banner("step2-canvas-engine.js did not load.");
  }
  if (typeof RotoProject !== "function" || typeof RotoEngine !== "function") return;

  // --- SETUP ---

  var project = new RotoProject(1080, 1920, 24);
  project.setFrameCount(24);

  var engine = new RotoEngine({ background: "#14141a" });
  engine.attach(canvas);
  engine.setProject(project);

  // dpr is a memory lever, not a detail: the front canvas is
  // cssSize * dpr, and on a 1080p phone that is another ~10 MB at dpr 2.75.
  var dprCap = 2;
  var drawing = null;
  var tool = { erase: false, size: 24, color: "#00e676" };

  function layout() {
    var r = $("stage").getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    engine.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)), dpr);
  }
  layout();
  window.addEventListener("resize", layout);
  window.addEventListener("orientationchange", function () { setTimeout(layout, 250); });
  if (typeof ResizeObserver === "function") new ResizeObserver(layout).observe($("stage"));

  // --- INPUT ---
  // Pointer events + capture, and touch-action:none in the CSS. Without all
  // three, a fast drag leaves gaps and the WebView scrolls mid-stroke.

  if (!window.PointerEvent) {
    banner("This WebView has no PointerEvent support (Android System WebView too old). Update it via the Play Store, or Chrome on the device.");
    return;
  }

  function toProject(ev) {
    return engine.clientToProject(ev.clientX, ev.clientY);
  }

  canvas.addEventListener("pointerdown", function (ev) {
    if (drawing) return;
    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    var p = toProject(ev);
    drawing = engine.beginLiveStroke(activeLayerId(), {
      color: tool.color,
      size: tool.size,
      erase: tool.erase
    });
    if (!drawing) { log("beginLiveStroke refused (layer missing or hidden)", "bad"); return; }
    engine.appendLivePoint(p.x, p.y, 1);
  });

  canvas.addEventListener("pointermove", function (ev) {
    if (!drawing) return;
    ev.preventDefault();
    // Android batches touchmoves; one input event can carry several samples.
    var list = (typeof ev.getCoalescedEvents === "function") ? ev.getCoalescedEvents() : null;
    if (list && list.length) {
      for (var i = 0; i < list.length; i++) {
        var q = toProject(list[i]);
        engine.appendLivePoint(q.x, q.y, 1);
      }
    } else {
      var p = toProject(ev);
      engine.appendLivePoint(p.x, p.y, 1);
    }
  });

  function endStroke(ev) {
    if (!drawing) return;
    if (ev) ev.preventDefault();
    var desc = engine.endLiveStroke();
    drawing = null;
    if (!desc) { engine.invalidate(); return; }
    var stored = project.addStrokeToFrame(project.currentFrameIndex, activeLayerId(), desc);
    if (!stored) log("addStrokeToFrame REJECTED the stroke", "bad");
    engine.invalidate();
  }
  canvas.addEventListener("pointerup", endStroke);
  canvas.addEventListener("pointercancel", function (ev) {
    if (!drawing) return;
    engine.cancelLiveStroke();
    drawing = null;
    engine.invalidate();
  });

  // --- LAYER / FRAME UI ---

  var layerIds = [];

  function activeLayerId() {
    var sel = $("layerSel").value;
    return sel || layerIds[layerIds.length - 1];
  }

  function refreshLayers() {
    var sel = $("layerSel");
    var prev = sel.value;
    sel.innerHTML = "";
    layerIds = [];
    for (var i = 0; i < project.layers.length; i++) {
      var l = project.layers[i];
      layerIds.push(l.id);
      var o = document.createElement("option");
      o.value = l.id;
      o.textContent = (i + 1) + ". " + l.name + (l.visible ? "" : " (hidden)");
      sel.appendChild(o);
    }
    if (prev) sel.value = prev;
    if (!sel.value && layerIds.length) sel.value = layerIds[layerIds.length - 1];
  }

  function refreshFrame() {
    $("frameNum").textContent = project.currentFrameIndex;
    $("frameCount").textContent = project.frameCount;
  }

  function refreshLayerProps() {
    var l = project.getLayer(activeLayerId());
    if (!l) return;
    $("layerVis").className = l.visible ? "on" : "off";
    $("opacity").value = Math.round(l.opacity * 100);
    $("opacityNum").textContent = l.opacity.toFixed(2);
  }

  $("layerSel").addEventListener("change", refreshLayerProps);
  $("layerVis").onclick = function () {
    var l = project.getLayer(activeLayerId());
    if (!l) return;
    project.updateLayer(l.id, { visible: !l.visible });
    refreshLayers();
    refreshLayerProps();
    engine.invalidate();
  };
  $("layerUp").onclick = function () {
    var id = activeLayerId();
    var i = project.layers.findIndex(function (x) { return x.id === id; });
    if (project.reorderLayer(id, i + 1)) { refreshLayers(); engine.invalidate(); }
  };
  $("layerDown").onclick = function () {
    var id = activeLayerId();
    var i = project.layers.findIndex(function (x) { return x.id === id; });
    if (project.reorderLayer(id, i - 1)) { refreshLayers(); engine.invalidate(); }
  };
  $("opacity").oninput = function () {
    project.updateLayer(activeLayerId(), { opacity: Number(this.value) / 100 });
    $("opacityNum").textContent = (Number(this.value) / 100).toFixed(2);
    engine.invalidate();
  };

  $("framePrev").onclick = function () {
    if (project.setFrame(project.currentFrameIndex - 1)) { refreshFrame(); engine.invalidate(); }
  };
  $("frameNext").onclick = function () {
    if (project.setFrame(project.currentFrameIndex + 1)) { refreshFrame(); engine.invalidate(); }
  };
  $("frameAdd").onclick = function () {
    project.setFrameCount(project.frameCount + 8);
    refreshFrame();
  };
  $("onion").onclick = function () {
    log("onion skin is not in step 2 (engine renders currentFrameIndex only)", "bad");
  };

  $("toolPaint").onclick = function () {
    tool.erase = false;
    this.className = "tool on";
    $("toolErase").className = "tool";
  };
  $("toolErase").onclick = function () {
    tool.erase = true;
    this.className = "tool on";
    $("toolPaint").className = "tool";
  };
  $("size").oninput = function () {
    tool.size = Number(this.value);
    $("sizeNum").textContent = this.value;
  };
  $("color").oninput = function () { tool.color = this.value; };

  $("undo").onclick = function () {
    var s = project.removeLastStroke(project.currentFrameIndex, activeLayerId());
    log(s ? "removed stroke " + s.id : "nothing to undo");
    engine.invalidate();
  };
  $("clearFrame").onclick = function () {
    project.clearLayerFrame(project.currentFrameIndex, activeLayerId());
    engine.invalidate();
  };
  $("trim").onclick = function () {
    engine.trimMemory();
    log("trimMemory: pool now " + engine.getStats().poolCanvases + " canvases");
    engine.invalidate();
  };
  $("logToggle").onclick = function () {
    logEl.className = logEl.className === "show" ? "" : "show";
  };

  // --- TESTS ---

  function report(name, r) {
    var ok = r.failed.length === 0;
    log(name + ": " + (r.total - r.failed.length) + "/" + r.total + " passed " + (ok ? "PASS" : "FAIL"), ok ? "good" : "bad");
    for (var i = 0; i < r.failed.length; i++) log("   x " + r.failed[i], "bad");
    return ok;
  }

  $("test1").onclick = function () { report("RotoProject.selfTest", RotoProject.selfTest()); };
  $("test2").onclick = function () { report("RotoEngine.selfTest", RotoEngine.selfTest()); };

  // --- STRESS ---
  // This is the measurement that decides whether we need cached per-layer
  // canvases. It reports three separate numbers, because they have very
  // different costs:
  //   full render   re-rasterizes every stroke of the frame
  //   live paint    overlay blit only (the fast path)
  //   live erase    falls back to a full render by design
  function median(a) {
    a.sort(function (x, y) { return x - y; });
    return a[Math.floor(a.length / 2)];
  }

  $("stressN").onchange = function () {
    var n = Number(this.value);
    var layer = project.layers[0].id;
    project.clearLayerFrame(project.currentFrameIndex, layer);
    for (var s = 0; s < n; s++) {
      var pts = [];
      var x = Math.random() * project.width;
      var y = Math.random() * project.height;
      for (var k = 0; k < 120; k++) {
        x += (Math.random() - 0.5) * 120;
        y += (Math.random() - 0.5) * 120;
        pts.push({
          x: Math.max(0, Math.min(project.width, x)),
          y: Math.max(0, Math.min(project.height, y)),
          pressure: 1
        });
      }
      project.addStrokeToFrame(project.currentFrameIndex, layer, {
        color: "#00e676", size: 24, points: pts
      });
    }
    engine.invalidate();
    engine.renderNow();

    var full = [], paint = [], erase = [];
    for (var r = 0; r < 5; r++) {
      var t0 = performance.now();
      engine.invalidate();
      engine.renderNow();
      full.push(performance.now() - t0);
    }
    for (r = 0; r < 5; r++) {
      engine.beginLiveStroke(layer, { color: "#ff5252", size: 24 });
      engine.appendLivePoint(Math.random() * 1080, Math.random() * 1920, 1);
      var t1 = performance.now();
      engine._renderLive();
      paint.push(performance.now() - t1);
      engine.cancelLiveStroke();
    }
    for (r = 0; r < 5; r++) {
      engine.beginLiveStroke(layer, { erase: true, size: 24 });
      engine.appendLivePoint(Math.random() * 1080, Math.random() * 1920, 1);
      var t2 = performance.now();
      engine._renderLive();
      erase.push(performance.now() - t2);
      engine.cancelLiveStroke();
      engine.invalidate();
    }
    engine.invalidate();

    var mf = median(full), mp = median(paint), me = median(erase);
    log("");
    log("STRESS " + n + " strokes x 120 pts on frame " + project.currentFrameIndex);
    log("  full render : " + mf.toFixed(1) + " ms  (" + (1000 / Math.max(mf, 0.01)).toFixed(0) + " fps ceiling)");
    log("  live paint  : " + mp.toFixed(1) + " ms  (" + (1000 / Math.max(mp, 0.01)).toFixed(0) + " fps ceiling)");
    log("  live erase  : " + me.toFixed(1) + " ms  (falls back to full render)");
    log("  pool: " + engine.getStats().poolCanvases + " canvases, " +
        (engine.getStats().poolBytes / 1048576).toFixed(1) + " MB, dpr " + engine.getStats().dpr);
    log("  verdict: " + (mf < 16.7 ? "full render is fine, no per-layer cache needed"
        : mf < 41 ? "full render misses 24 fps, cache would help"
        : "full render is too slow, per-layer cache is required"));
    logEl.className = "show";
  };

  // --- STATS ---

  function fmtBytes(n) { return (n / 1048576).toFixed(1) + " MB"; }

  setInterval(function () {
    var s = engine.getStats();
    statsEl.textContent =
      "pool " + s.poolCanvases + " canv / " + fmtBytes(s.poolBytes) +
      "   front " + s.backW + "x" + s.backH + " @" + s.dpr.toFixed(2) +
      "\nview scale " + s.view.scale.toFixed(3) +
      "   renders " + s.renders +
      "   last " + s.lastRenderMs.toFixed(1) + " ms" +
      (s.livePoints ? "   LIVE " + s.livePoints + " pts" + (s.liveTopmost ? " (fast)" : " (full)") : "");
  }, 400);

  refreshLayers();
  refreshFrame();
  refreshLayerProps();
  engine.invalidate();
  engine.renderNow();

  // Called from the Android host on onPause / onTrimMemory.
  window.rotoTrim = function () {
    try {
      engine.trimMemory();
      log("rotoTrim: pool now " + engine.getStats().poolCanvases + " canvases");
    } catch (err) {
      log("rotoTrim failed: " + err, "bad");
    }
  };
  window.rotoEngine = engine;
  window.rotoProject = project;

  log("Step 2 harness ready.");
  log("dpr capped at " + dprCap + " (window.devicePixelRatio = " + window.devicePixelRatio + ")");
  log("Run both self tests, then use the stress selector to get real numbers.");
})();
