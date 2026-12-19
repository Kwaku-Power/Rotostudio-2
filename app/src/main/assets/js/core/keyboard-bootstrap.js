
  onion.ready = true;
  applyOnionUI();
  setProject("portrait");

  // ---- desktop keyboard shortcuts (editors only; touch input paths untouched) ----
  (function () {
    var kbHome = document.getElementById("home");
    function kbTyping() {
      var a = document.activeElement;
      if (!a) return false;
      var t = a.tagName;
      return t === "INPUT" || t === "SELECT" || t === "TEXTAREA" || a.isContentEditable === true;
    }
    function kbOpen(id) {
      var el = document.getElementById(id);
      return !!(el && el.classList.contains("open"));
    }
    var kbSheets = ["rtImport", "audioScreen", "orientSheet", "grpSheet", "picker",
      "layersPanel", "onionPanel", "toolOpts", "tweenPanel", "groupPanel",
      "videoPanel", "exportPanel", "gridPanel", "settingsMenu"];
    var kbFlyouts = ["toolbox", "shapes", "brushes"];   // tool popovers: Esc closes them, they never block keys
    function kbList(ids) {
      for (var i = 0; i < ids.length; i++) if (kbOpen(ids[i])) return true;
      return false;
    }
    // every sheet/dialog window.rotoBack() can close (its home / pc-view branches left out)
    function kbSheetOpen() {
      var ex = document.getElementById("exportOverlay");
      if (ex && ex.style.display !== "none") return true;
      return kbList(kbSheets) || kbList(kbFlyouts);
    }
    // dialogs and sheets: while one is open only Esc does anything
    function kbModalOpen() {
      var ex = document.getElementById("exportOverlay");
      if (ex && ex.style.display !== "none") return true;
      return kbList(kbSheets);
    }
    function kbEditor() {
      if (!kbHome || !kbHome.classList.contains("hidden")) return false;
      if (kbOpen("settings")) return false;
      var pf = document.getElementById("profileScreen");
      if (pf && pf.classList.contains("pf-open")) return false;
      return true;
    }
    function kbBtn(id) { var b = document.getElementById(id); if (b) b.click(); return !!b; }
    function kbSel() {
      try { return (typeof ShapeEd !== "undefined" && ShapeEd) ? ShapeEd.test.sel().length : 0; } catch (err) { return 0; }
    }
    function kbShapeMode() { return SHAPE_TOOLS.indexOf(currentTool) >= 0; }
    function kbBrushStep(dir) {                      // drives the real size slider, so every listener fires
      var p = Math.max(0, Math.min(1000, (+sizeRangeEl.value || 0) + dir * 25));
      sizeRangeEl.value = p;
      sizeRangeEl.dispatchEvent(new Event("input", { bubbles: true }));
    }
    function kbCell(i) {                             // first / last frame, through a real timeline button
      var cells = document.querySelectorAll("#tlCells .tl-cell");
      if (!cells.length) return false;
      var b = cells[i < 0 ? cells.length + i : i];
      if (!b) return false;
      var idx = +b.dataset.i;
      if (!(idx >= 0 && idx < frames.length)) return false;
      b.click();
      return true;
    }
    function kbBrushTool() {                         // same lookup sbExit and the colour picker use
      var b = document.querySelector('.bf-tile[data-tool="brush"][data-brush="' + brushType + '"]') || document.querySelector('[data-tool="brush"]');
      if (b) b.click();
      return !!b;
    }
    function kbTool(name) {
      var b = document.querySelector('[data-tool="' + name + '"]');
      if (b) b.click();
      return !!b;
    }

    document.addEventListener("keydown", function (e) {
      if (kbTyping()) return;
      var mod = e.ctrlKey || e.metaKey;              // Cmd acts like Ctrl on Mac
      var key = e.key;
      var sheet = kbSheetOpen();                   // anything Esc is allowed to close
      var piece = document.getElementById("lassoPill").classList.contains("show");
      var blocked = kbModalOpen() || piece || !kbEditor();

      if (key === "Escape") {                        // Esc works even outside the editor
        if (sheet && typeof window.rotoBack === "function") { window.rotoBack(); e.preventDefault(); return; }
        if (blocked) return;                         // a floating lasso piece has no existing cancel action
        if (kbShapeMode() || kbSel()) { kbBtn("sbExit"); e.preventDefault(); }
        return;
      }
      if (blocked) return;                           // dialog/sheet open or no editor: only Esc

      if (!mod && !e.altKey && (key === " " || key === "Spacebar")) {
        e.preventDefault();                          // Space is ours: never let it scroll the page
        if (e.repeat) return;                        // but a held key must not toggle play repeatedly
        kbBtn("playBtn"); return;
      }
      if (!mod && !e.altKey && e.shiftKey && (key === "l" || key === "L")) {
        e.preventDefault();
        if (e.repeat) return;
        kbBtn("loopBtn"); return;
      }

      if (mod && !e.altKey) {                        // edit + file (Ctrl/⌘)
        var low = key.length === 1 ? key.toLowerCase() : key;
        if (low === "z" && !e.shiftKey) { kbBtn("undoBtn"); e.preventDefault(); return; }
        if (low === "z" && e.shiftKey) { kbBtn("redoBtn"); e.preventDefault(); return; }
        if (low === "y") { kbBtn("redoBtn"); e.preventDefault(); return; }
        if (low === "d") { if (e.shiftKey || e.altKey) return; kbBtn("dupBtn"); e.preventDefault(); return; }
        if (low === "m" && e.shiftKey) { kbBtn("sbSplit"); e.preventDefault(); return; }
        if (low === "m") { kbBtn("sbMerge"); e.preventDefault(); return; }
        if (low === "s") { saveWS(); e.preventDefault(); return; }
        if (low === "e") { kbBtn("exportBtn"); e.preventDefault(); return; }
        if (low === "i") { kbBtn("importImage"); e.preventDefault(); return; }
        return;
      }
      if (e.altKey && !mod && (key === "h" || key === "H")) {
        kbBtn("homeBtn"); e.preventDefault(); return;
      }
      if (e.altKey || mod) return;

      if (key === "Delete" || key === "Backspace") { // the button no-ops when nothing is selected
        if (kbSel()) { kbBtn("sbDelete"); e.preventDefault(); }
        return;
      }
      if (key === "Enter") {
        if (kbShapeMode() || kbSel()) { kbBtn("sbExit"); e.preventDefault(); }
        return;
      }

      if (key === "ArrowLeft" || key === "ArrowRight") {
        var fwd = key === "ArrowRight";
        var steps = e.shiftKey ? 5 : 1;
        for (var i = 0; i < steps; i++) kbBtn(fwd ? "nextBtn" : "prevBtn");
        e.preventDefault(); return;
      }
      if (key === "Home") { if (kbCell(0)) e.preventDefault(); return; }
      if (key === "End") { if (kbCell(-1)) e.preventDefault(); return; }

      if (key === "b" || key === "B") { if (kbBrushTool()) e.preventDefault(); return; }
      if (key === "e" || key === "E") { if (kbTool("eraser")) e.preventDefault(); return; }
      if (key === "l" || key === "L") { if (kbTool("cut")) e.preventDefault(); return; }
      if (key === "r" || key === "R") { if (kbTool("rect")) e.preventDefault(); return; }
      if (key === "[") { kbBrushStep(-1); e.preventDefault(); return; }
      if (key === "]") { kbBrushStep(1); e.preventDefault(); return; }
      if (key === "o" || key === "O") { kbBtn("eyeBtn"); e.preventDefault(); return; }

      if (key === "+" || key === "=") { zoomStep(1.25); e.preventDefault(); return; }
      if (key === "-" || key === "_") { zoomStep(1 / 1.25); e.preventDefault(); return; }
      if (key === "0") { resetView(); e.preventDefault(); return; }
    }, false);

    document.addEventListener("wheel", function (e) {       // Ctrl/⌘ + wheel zooms the sheet
      if (!(e.ctrlKey || e.metaKey)) return;
      if (kbTyping() || kbModalOpen() || !kbEditor()) return;
      var t = e.target;
      if (!(t === stageEl || wrapEl.contains(t))) return;  // only over the drawing area
      zoomStep(e.deltaY < 0 ? 1.15 : 1 / 1.15);
      e.preventDefault();
    }, { passive: false });

    var kbPan = null;                                       // Alt + mouse drag pans (mouse only: touch untouched)
    window.addEventListener("pointerdown", function (e) {
      if (e.pointerType !== "mouse" || e.button !== 0 || !e.altKey) return;
      if (kbTyping() || kbModalOpen() || !kbEditor()) return;
      if (!wrapEl.contains(e.target)) return;
      kbPan = { id: e.pointerId, x: e.clientX, y: e.clientY };
      e.stopPropagation();
      e.preventDefault();
    }, true);
    window.addEventListener("pointermove", function (e) {
      if (!kbPan || e.pointerId !== kbPan.id) return;
      view.x += e.clientX - kbPan.x;
      view.y += e.clientY - kbPan.y;
      kbPan.x = e.clientX;
      kbPan.y = e.clientY;
      applyView();
      e.stopPropagation();
      e.preventDefault();
    }, true);
    function kbPanEnd(e) { if (kbPan && e.pointerId === kbPan.id) kbPan = null; }
    window.addEventListener("pointerup", kbPanEnd, true);
    window.addEventListener("pointercancel", kbPanEnd, true);
  })();

;(function () {
  const acc = {}, cnt = {};
  const names = ["paintSegment", "opStart", "opShowSeg", "packLayer", "unpackedCopy", "composeStagePatch", "pushSnap"];
  names.forEach(function (n) {
    const o = window[n];
    if (typeof o !== "function") return;
    window[n] = function () {
      const t = performance.now();
      try { return o.apply(this, arguments); }
      finally { acc[n] = (acc[n] || 0) + performance.now() - t; cnt[n] = (cnt[n] || 0) + 1; }
    };
  });
  const oc = window.commit;
  window.commit = function () {
    const t = performance.now();
    const r = oc.apply(this, arguments);
    const total = performance.now() - t;
    const parts = names.filter(function (n) { return cnt[n]; }).map(function (n) { return n + " " + Math.round(acc[n]) + "ms x" + cnt[n]; });
    status.show("commit " + Math.round(total) + "ms | " + parts.join(" | "), 9000);
    names.forEach(function (n) { acc[n] = 0; cnt[n] = 0; });
    return r;
  };
})();