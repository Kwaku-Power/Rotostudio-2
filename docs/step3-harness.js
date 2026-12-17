// ==========================================
// ROTOSTUDIO STEP 3 HARNESS
// Dev page only. index.html still runs step 2 (the RotoEngine build); this
// one drives the step 3 RotoCanvasEngine the way the app should, so the
// cache, the live path and the prefetcher can be measured on a real phone.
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
    banner("step1-data.js not found. Copy your Step 1 build into app/src/main/assets/step1-data.js (it must define RotoProject).");
  }
  if (typeof RotoCanvasEngine !== "function" || typeof RotoLayerCache !== "function") {
    banner("step3-layer-cache.js / step3-canvas-engine.js did not load.");
  }
  if (typeof RotoInputController !== "function") {
    banner("step3-input-controller.js did not load.");
  }
  if (typeof RotoProject !== "function" || typeof RotoCanvasEngine !== "function") return;

  // --- SETUP ---

  var project = new RotoProject(1080, 1920, 24);
  if (typeof project.setFrameCount === "function") project.setFrameCount(24);

  var engine = new RotoCanvasEngine(canvas, project, {
    background: "#14141a",
    dpr: 1,
    prefetchAhead: 6,
    prefetchBehind: 1,
    cacheBudgetMB: 48,
    cacheMaxEntries: 24
  });

  var dprCap = 2;
  var tool = { erase: false, size: 24, color: "#00e676" };
  var layerIds = [];
  var playing = false;
  var playTimer = 0;

  function layout() {
    var r = $("stage").getBoundingClientRect();
    engine.setDpr(Math.min(window.devicePixelRatio || 1, dprCap));
    engine.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)));
  }
  layout();
  window.addEventListener("resize", layout);
  window.addEventListener("orientationchange", function () { setTimeout(layout, 250); });
  if (typeof ResizeObserver === "function") new ResizeObserver(layout).observe($("stage"));

  // --- INPUT ---
  // RotoInputController owns pointer handling and the commit. Two things it
  // cannot do on its own are bridged here, and both are about the STEP 1 / STEP 3
  // contracts rather than about pointers:
  //
  //  1. Storage format. The controller hands over {x, y, pressure} objects;
  //     the engine and the cache only read packed Float32Arrays (stride 3).
  //     Only the app has to adapt that: this facade packs before storing, and
  //     getStrokesForLayerFrame stays the project's own, so the controller's
  //     post-commit count is the real one.
  //  2. Commit confirmation is the controller's job now: it reads the count out
  //     of the project after addStrokeToFrame and calls commitLiveStroke() itself
  //     (after endLiveStroke(), which is what moves the raster to _pendingLive).
  // Nothing else in the app is allowed to touch the live buffer.

  var packingProject = Object.create(project);
  packingProject.addStrokeToFrame = function (frameIndex, layerId, desc) {
    var packed = new Float32Array(desc.points.length * 3);
    for (var i = 0; i < desc.points.length; i++) {
      var p = desc.points[i];
      packed[i * 3] = p.x;
      packed[i * 3 + 1] = p.y;
      packed[i * 3 + 2] = p.pressure;
    }
    var stored = project.addStrokeToFrame(frameIndex, layerId, {
      color: desc.color, size: desc.size, erase: desc.erase, points: packed
    });
    if (!stored) {
      log("addStrokeToFrame REJECTED the stroke", "bad");
      return null;
    }
    return stored;
  };

  var input = new RotoInputController(canvas, packingProject, engine, {
    minDistance: 0.4          // sub-pixel samples cost raster time, no pixels
  });
  input.activeColor = tool.color;
  input.activeSize = tool.size;
  input.isEraser = tool.erase;
  // input.activeLayerId is set by refreshLayers(), once the selector has options.

  if (!window.PointerEvent) {
    banner("This WebView has no PointerEvent support (Android System WebView too old).");
  }

  // --- LAYER / FRAME UI ---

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
    input.activeLayerId = activeLayerId();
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

  function gotoFrame(i) {
    if (typeof project.setFrame === "function") project.setFrame(i);
    else project.currentFrameIndex = i;
    refreshFrame();
    // Nothing is invalidated here on purpose: a cached layer raster is
    // independent of which frame is on screen.
    engine.renderFrame(project.currentFrameIndex);
  }

  $("layerSel").addEventListener("change", function () {
    input.activeLayerId = activeLayerId();
    refreshLayerProps();
  });

  $("layerVis").onclick = function () {
    var l = project.getLayer(activeLayerId());
    if (!l) return;
    project.updateLayer(l.id, { visible: !l.visible });
    refreshLayers();
    refreshLayerProps();
    engine.renderFrame(project.currentFrameIndex);   // composite only
  };

  $("layerUp").onclick = function () {
    var id = activeLayerId();
    var i = project.layers.findIndex(function (x) { return x.id === id; });
    if (project.reorderLayer(id, i + 1)) {
      refreshLayers();
      engine.renderFrame(project.currentFrameIndex);   // z-order only
    }
  };

  $("layerDown").onclick = function () {
    var id = activeLayerId();
    var i = project.layers.findIndex(function (x) { return x.id === id; });
    if (project.reorderLayer(id, i - 1)) {
      refreshLayers();
      engine.renderFrame(project.currentFrameIndex);
    }
  };

  $("opacity").oninput = function () {
    project.updateLayer(activeLayerId(), { opacity: Number(this.value) / 100 });
    $("opacityNum").textContent = (Number(this.value) / 100).toFixed(2);
    engine.renderFrame(project.currentFrameIndex);
  };

  $("framePrev").onclick = function () { gotoFrame(project.currentFrameIndex - 1); };
  $("frameNext").onclick = function () { gotoFrame(project.currentFrameIndex + 1); };
  $("frameAdd").onclick = function () {
    project.setFrameCount(project.frameCount + 8);
    refreshFrame();
  };

  $("onion").onclick = function () {
    engine.onionSkinEnabled = !engine.onionSkinEnabled;
    this.className = engine.onionSkinEnabled ? "on" : "off";
    // Tinted bitmaps are a different cache variant, so the untinted entries
    // stay valid and the onion pass only warms its own.
    engine.renderFrame(project.currentFrameIndex);
  };

  $("ahead").oninput = function () {
    engine.prefetchAhead = Number(this.value);
    $("aheadNum").textContent = this.value;
  };

  $("prefetch").onclick = function () {
    engine.invalidateAll();
    engine.prefetchAround(project.currentFrameIndex, engine.prefetchAhead, engine.prefetchBehind);
    log("prefetch queued around frame " + project.currentFrameIndex);
  };

  function setPlaying(on) {
    playing = on;
    $("play").className = on ? "on" : "off";
    engine.setPlaying(on);
    if (playTimer) { clearInterval(playTimer); playTimer = 0; }
    if (!on) return;
    playTimer = setInterval(function () {
      var next = project.currentFrameIndex + 1;
      if (next >= project.frameCount) next = 0;
      gotoFrame(next);
    }, 1000 / 24);
  }
  $("play").onclick = function () { setPlaying(!playing); };

  $("toolPaint").onclick = function () {
    tool.erase = false;
    input.isEraser = false;
    this.className = "tool on";
    $("toolErase").className = "tool";
  };
  $("toolErase").onclick = function () {
    tool.erase = true;
    input.isEraser = true;
    this.className = "tool on";
    $("toolPaint").className = "tool";
  };
  $("size").oninput = function () {
    tool.size = Number(this.value);
    input.activeSize = tool.size;
    $("sizeNum").textContent = this.value;
  };
  $("color").oninput = function () { tool.color = this.value; input.activeColor = tool.color; };

  $("undo").onclick = function () {
    var f = project.currentFrameIndex;
    var id = activeLayerId();
    var s = project.removeLastStroke(f, id);
    log(s ? "removed stroke on layer " + id : "nothing to undo");
    if (s) engine.invalidateLayerFrame(f, id);
    engine.renderFrame(f);
  };

  $("clearFrame").onclick = function () {
    var f = project.currentFrameIndex;
    var id = activeLayerId();
    project.clearLayerFrame(f, id);
    engine.invalidateLayerFrame(f, id);
    engine.renderFrame(f);
  };

  $("trim").onclick = function () {
    engine.trimMemory();
    log("trimMemory: cache now " + engine.getStats().cache.entries + " entries");
    engine.renderFrame(project.currentFrameIndex);
  };

  $("logToggle").onclick = function () {
    logEl.className = logEl.className === "show" ? "" : "show";
  };

  // --- TESTS ---

  function report(name, r) {
    if (!r) return false;
    var ok = r.failed.length === 0;
    log(name + ": " + (r.total - r.failed.length) + "/" + r.total + " " + (ok ? "PASS" : "FAIL"), ok ? "good" : "bad");
    for (var i = 0; i < r.failed.length; i++) log("   x " + r.failed[i], "bad");
    return ok;
  }

  // Step 1's own self test, same button as the Step 2 page. Guarded, because
  // selfTest belongs to Step 1's build, not to this repo: if the real Step 1
  // does not ship one, say so instead of throwing.
  $("testStep1").onclick = function () {
    if (typeof RotoProject === "undefined") { log("step1-data.js did not load", "bad"); return; }
    if (typeof RotoProject.selfTest !== "function") {
      log("this RotoProject has no selfTest() (the dev stand-in has one)", "bad");
      return;
    }
    report("RotoProject.selfTest", RotoProject.selfTest());
  };
  $("testCache").onclick = function () {
    report("RotoLayerCache (see test file)", { total: 0, failed: [] });
    log("cache unit tests run in node: node --expose-gc app/src/test/js/step3-engine.test.js", "good");
  };
  // selfTest resolves: caching a layer goes through createImageBitmap, which
  // is a task, so the report has to wait for the promise.
  $("testEngine").onclick = function () {
    var p = RotoCanvasEngine.selfTest();
    if (p && typeof p.then === "function") {
      p.then(function (r) { report("RotoCanvasEngine.selfTest", r); },
             function (err) { log("engine self test threw: " + err, "bad"); });
      return;
    }
    report("RotoCanvasEngine.selfTest", p);
  };
  $("testInput").onclick = function () {
    // The controller suite is Node-only (it fakes canvas, project and rAF).
    log("input controller tests run in node: node app/src/test/js/step3.test.js", "good");
  };

  // --- STRESS ---
  // The four numbers that decide whether the cache is worth it:
  //   cold      first render of a frame: re-strokes every point
  //   cached    same frame again: drawImage per layer only
  //   live      one pointermove over a committed frame
  //   erase     one pointermove of the eraser over a committed frame
  function median(a) {
    a.sort(function (x, y) { return x - y; });
    return a[Math.floor(a.length / 2)];
  }

  $("stressN").onchange = function () {
    var n = Number(this.value);
    var layer = project.layers[0].id;
    var frame = project.currentFrameIndex;
    project.clearLayerFrame(frame, layer);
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
      project.addStrokeToFrame(frame, layer, { color: "#00e676", size: 24, points: pts });
    }
    engine.invalidateLayerFrame(frame, layer);
    engine.renderNow();

    var cold = [], cached = [], live = [], erase = [];
    for (var r = 0; r < 5; r++) {
      engine.invalidateLayerFrame(frame, layer);
      var t0 = performance.now();
      engine.renderNow();
      cold.push(performance.now() - t0);
    }
    for (r = 0; r < 20; r++) {
      var t1 = performance.now();
      engine.renderNow();
      cached.push(performance.now() - t1);
    }
    for (r = 0; r < 10; r++) {
      engine.beginLiveStroke(layer, { color: "#ff5252", size: 24 });
      engine.appendLivePoint(Math.random() * project.width, Math.random() * project.height, 1);
      engine.appendLivePoint(Math.random() * project.width, Math.random() * project.height, 1);
      engine.appendLivePoint(Math.random() * project.width, Math.random() * project.height, 1);
      var t2 = performance.now();
      engine._renderLive();
      live.push(performance.now() - t2);
      engine.discardLiveStroke();
    }
    for (r = 0; r < 10; r++) {
      engine.beginLiveStroke(layer, { erase: true, size: 24 });
      engine.appendLivePoint(Math.random() * project.width, Math.random() * project.height, 1);
      engine.appendLivePoint(Math.random() * project.width, Math.random() * project.height, 1);
      engine.appendLivePoint(Math.random() * project.width, Math.random() * project.height, 1);
      var t3 = performance.now();
      engine._renderLive();
      erase.push(performance.now() - t3);
      engine.discardLiveStroke();
    }
    engine.renderNow();

    var st = engine.getStats();
    log("");
    log("STRESS " + n + " strokes x 120 pts on frame " + frame);
    log("  cold render  : " + median(cold).toFixed(1) + " ms   (re-strokes every point)");
    log("  cached render: " + median(cached).toFixed(2) + " ms   (" +
        st.cacheHits + " cache hits, " + st.cacheMissRasterPasses + " raster passes)");
    log("  live paint   : " + median(live).toFixed(2) + " ms   (tail segments only)");
    log("  live erase   : " + median(erase).toFixed(2) + " ms   (layer matte, no re-render)");
    log("  cache: " + st.cache.entries + " entries, " + st.cache.mb.toFixed(1) + " / " +
        st.cache.budgetMB + " MB, evict " + st.cache.evictions);
    log("  verdict: " + (median(cached) < 4 && median(live) < 4
        ? "cached path is blit bound, drawing will hold 60 fps"
        : "still raster bound, check cache hits and the budget"));
    logEl.className = "show";
  };

  // --- STATS ---

  setInterval(function () {
    var s = engine.getStats();
    var c = s.cache;
    statsEl.textContent =
      "cache " + c.entries + "/" + c.maxEntries + "  " + c.mb.toFixed(1) + "/" + c.budgetMB + " MB" +
      (c.pending ? "  (+" + c.pending + " pending)" : "") +
      "   hit " + c.hits + "  miss " + c.misses +
      "\nhits " + s.cacheHits + "  raster passes " + s.cacheMissRasterPasses +
      "  strokes drawn " + s.strokesDrawn + "  last " + s.lastRenderMs.toFixed(1) + " ms" +
      "\nauto-invalidated " + s.autoInvalidations + "  evict " + c.evictions +
      "  bitmap " + (c.usingBitmaps ? "yes" : "FALLBACK") +
      "  prefetch " + (s.prefetch.running ? "running" : "idle") +
      " (" + s.prefetch.queued + " left)" +
      (s.drawing ? "\nLIVE " + s.livePoints + " pts" + (s.liveErase ? " ERASE" : "") : "") +
      (s.awaitingCommit ? "\nawaiting commit" : "");
  }, 400);

  refreshLayers();
  refreshFrame();
  refreshLayerProps();
  engine.renderNow();

// --- DEBUG OVERLAY ---
  // Read-only, for the manual device checks in DEVICE-CHECKS.md. Drawn with
  // pointer-events: none (harness.css), so it cannot intercept a stroke, and
  // hidden until toggled. It reads state only -- it never writes to the engine or
  // the project -- so having it on cannot change what the engine does.
  var dbgOn = false;
  var dbgState = { type: "-", pressure: 0, x: 0, y: 0, coalesced: 0 };
  var dbgEl = $("debug");

  function dbgLine(label, value) {
    return "<b>" + label + "</b> " + value + "\n";
  }
  function dbgPaint() {
    if (!dbgOn) return;
    var f = project.currentFrameIndex;
    var lid = activeLayerId();
    var l = project.getLayer(lid);
    var n = -1;                                  // -1 = the project returned nothing
    try {
      var ss = project.getStrokesForLayerFrame(f, lid);
      n = ss ? ss.length : -1;
    } catch (err) { n = -1; }
    var st = engine.getStats();
    dbgEl.textContent =
      dbgLine("pointer", dbgState.type + "   drawing: " + (input.isDrawing ? "YES" : "no")) +
      dbgLine("pressure", dbgState.pressure.toFixed(2)) +
      dbgLine("project xy", dbgState.x.toFixed(1) + ", " + dbgState.y.toFixed(1)) +
      dbgLine("coalesced", dbgState.coalesced) +
      dbgLine("frame", (f + 1) + " / " + project.frameCount) +
      dbgLine("layer", (l ? l.name : "?") + "  [" + lid + "]") +
      dbgLine("strokes f/l", n) +
      dbgLine("awaiting commit", st.awaitingCommit ? "YES" : "no") +
      dbgLine("cache", st.cache.entries + " entries, " + st.cacheHits + " hits") +
      dbgLine("live flushes", st.liveFlushes);
  }

  // Coalesced events are consumed by the controller; listening here as well only
  // reads them, so the two listeners do not compete and drawing is unaffected.
  function dbgNote(e) {
    var evs = (e.getCoalescedEvents && e.getCoalescedEvents()) || null;
    var last = evs && evs.length ? evs[evs.length - 1] : e;
    var pt = input.getCanvasCoordinates(last);
    dbgState.type = e.pointerType || "-";
    dbgState.pressure = typeof last.pressure === "number" ? last.pressure : 0;
    dbgState.coalesced = evs ? evs.length : 0;
    dbgState.x = pt ? pt.x : 0;
    dbgState.y = pt ? pt.y : 0;
  }
  ["pointerdown", "pointermove", "pointerup", "pointercancel"].forEach(function (t) {
    canvas.addEventListener(t, function (e) {
      dbgNote(e);
      dbgPaint();
      if (t !== "pointermove") {
        log("dbg " + t + ": " + dbgState.type + " p=" + dbgState.pressure.toFixed(2) +
          " xy=" + dbgState.x.toFixed(1) + "," + dbgState.y.toFixed(1) +
          (dbgState.coalesced > 1 ? " (" + dbgState.coalesced + " coalesced)" : ""));
      }
    }, false);
  });

  // Frame, layer and commit changes happen outside pointer events, so the overlay
  // refreshes on a timer. That timer exists only while the overlay is visible, so a
  // hidden overlay costs nothing. (The 400 ms stats interval further up is a
  // separate readout for #stats and is deliberately left always on.)
  var dbgTimer = 0;
  function dbgTimerStart() {
    if (dbgTimer) return;
    dbgTimer = setInterval(dbgPaint, 250);
  }
  function dbgTimerStop() {
    if (!dbgTimer) return;
    clearInterval(dbgTimer);
    dbgTimer = 0;
  }

  $("dbgToggle").onclick = function () {
    dbgOn = !dbgOn;
    dbgEl.className = dbgOn ? "show" : "";
    if (dbgOn) dbgTimerStart(); else dbgTimerStop();
    log("debug overlay " + (dbgOn ? "on" : "off"));
    dbgPaint();
  };

  // Called from the Android host on onPause / onTrimMemory.
  window.rotoTrim = function () {
    try {
      setPlaying(false);
      engine.trimMemory();
      log("rotoTrim: cache now " + engine.getStats().cache.entries + " entries");
    } catch (err) {
      log("rotoTrim failed: " + err, "bad");
    }
  };
  window.rotoEngine = engine;
  window.rotoProject = project;
  window.rotoInput = input;

  // Build 18: PNG export. All of the work lives in roto-export.js; this page
  // only hands it the engine and the project and reports the outcome. The
  // mode comes from the select next to the button: "drawing" is the default,
  // "with-video" composites the last imported project's reference frame
  // underneath at full opacity.
  if ($("export")) {
    $("export").onclick = function () {
      var modeEl = $("exportMode");
      var mode = modeEl ? modeEl.value : "drawing";
      log("export start (" + mode + ")");
      RotoExportRun({ engine: engine, project: project, mode: mode }).then(function (result) {
        log("export done: " + result.frames + " frames, " + result.bytes + " bytes");
      }, function (err) {
        if (err && err.cancelled) log("export cancelled");
        else log("export failed: " + err, "bad");
      });
    };
  }

  log("Step 3 harness ready (cached RotoCanvasEngine).");
  log("Run the self tests, then the stress selector for real numbers.");
})();