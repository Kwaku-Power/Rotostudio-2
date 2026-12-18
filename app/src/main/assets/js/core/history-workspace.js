  undoBtn.addEventListener("click", () => {
    lassoFlush();
    if (!historyStack || !historyStack.undo()) return;
    syncHistoryBtns();
  });
  redoBtn.addEventListener("click", () => {
    lassoFlush();
    if (!historyStack || !historyStack.redo()) return;
    syncHistoryBtns();
  });
  function commit(dirty) {
    const f = frames[cur];
    if (f) materializeFrame(f);
    const activeId = LY.list[LY.active].id;
    const ly = Object.assign({}, f && f._ly);
    const prevLayer = ly[activeId];
    const canPatch = !!(dirty && f && f.data &&
      f.width === cv.width && f.height === cv.height &&
      prevLayer && prevLayer.width === cv.width && prevLayer.height === cv.height &&
      f.data.data.length === cv.width * cv.height * 4);
    let img;
    if (canPatch) {
      const layer = new ImageData(new Uint8ClampedArray(prevLayer.data), cv.width, cv.height);
      blitPatch(layer.data, cv.width, ctx.getImageData(dirty.x, dirty.y, dirty.w, dirty.h), dirty.x, dirty.y);
      ly[activeId] = layer;
      img = new ImageData(new Uint8ClampedArray(f.data.data), cv.width, cv.height);
      blitPatch(img.data, cv.width, composeStagePatch(dirty.x, dirty.y, dirty.w, dirty.h), dirty.x, dirty.y);
    } else {
      ly[activeId] = ctx.getImageData(0, 0, cv.width, cv.height);
      img = composeFrame(ly);
    }
    img = { width: cv.width, height: cv.height, data: img, _ly: ly };
    ShapeEd.tag(img);
    if (f && f._grp) img._grp = f._grp; if (f && f._key) img._key = true; if (f && f._ease) img._ease = f._ease; if (window.autoTween) autoTween(f, img);
    frames[cur] = img; if (f && f !== img) releaseFlat(f);
    renderTimeline();
    pushSnap();
    return img;
  }
  // ---- one separate project per mode (Animate / Sketch / Rotoscope never share frames, layers, history or size) ----
  const WS = {};
  let wsMode = null;                                   // the mode whose project is on screen right now
  // ---- project library: every project you make is kept per type; home groups them (or lists them flat when "Ungroup projects" is on) ----
  const LIB = [];                       // { id, mode, name, ws, thumb, t }
  const CURID = {};                     // mode -> id of the project open in that mode
  let libSeq = 0, ungroupOn = false;
  function newLib(mode) {
    const n = LIB.filter(p => p.mode === mode).length + 1;
    const p = { id: ++libSeq, mode: mode, name: mode + " " + n, ws: null, thumb: "", t: Date.now() };
    LIB.push(p); CURID[mode] = p.id; return p;
  }
  function makeThumb() {
    try {
      const f = frames[0]; if (!f) return "";
      const flat = getFlat(f);
      const a = document.createElement("canvas"); a.width = f.width; a.height = f.height;
      a.getContext("2d").putImageData(flat, 0, 0);
      const k = Math.min(1, 184 / a.width), t = document.createElement("canvas");
      t.width = Math.max(1, Math.round(a.width * k)); t.height = Math.max(1, Math.round(a.height * k));
      const c = t.getContext("2d"); c.fillStyle = "#fff"; c.fillRect(0, 0, t.width, t.height); c.drawImage(a, 0, 0, t.width, t.height);
      return t.toDataURL("image/jpeg", 0.7);
    } catch (e) { return ""; }
  }
  function saveWS() {
    if (!wsMode) return;
    WS[wsMode] = {
      frames: frames.slice(), cur: cur, undo: historyStack ? historyStack.undoStack.slice() : [],
      redo: historyStack ? historyStack.redoStack.slice() : [], audio: audioState(),
      layers: { list: LY.list.map(l => ({ id: l.id, name: l.name, opacity: l.opacity, locked: l.locked })), active: LY.active, seq: LY.seq, id: LY.id },
      project: Object.assign({}, PROJECT), fps: projectFps, limit: undoLimit
    };
    const p = LIB.filter(x => x.id === CURID[wsMode])[0];
    if (p) { p.ws = WS[wsMode]; p.t = Date.now(); p.thumb = makeThumb(); }
  }
  function loadWS(mode) {
    const w = WS[mode]; if (!w) return false;
    setPlaying(false);
    Object.assign(PROJECT, w.project);
    [cv, onionCv, loCv, hiCv].forEach(c => { c.width = PROJECT.w; c.height = PROJECT.h; });
    const refCvW = document.getElementById("refVideo");
    if (refCvW) { refCvW.width = PROJECT.w; refCvW.height = PROJECT.h; }
    LY.list = w.layers.list.map(l => Object.assign({}, l)); LY.active = w.layers.active; LY.seq = w.layers.seq; LY.id = Math.max(LY.id, w.layers.id);
    frames.length = 0; w.frames.forEach(f => frames.push(f));
    if (w.audio && window.AU && window.AU.applyHistory) window.AU.applyHistory(w.audio);
    if (historyStack) historyStack.load(w.undo, w.redo);
    projectFps = w.fps; undoLimit = w.limit;
    if (typeof resetView === "function") resetView();
    layoutSheet();
    showFrame(Math.min(w.cur, frames.length - 1));
    renderLayers();
    syncHistoryBtns();
    wsMode = mode;
    if (!historyStack || !historyStack.undoStack.length) resetHistory();   // a restored project keeps its history
    return true;
  }
  commit(); // blank starting state
  resetHistory(); // the blank frame is the baseline, not an undo step

  // ---- eye toggle, history, layers ----
  let controlsHidden = false;
  // the sheet follows the stage (keeps the project ratio, never stretches the drawing)
  function refit() { layoutSheet(); }
  document.getElementById("eyeBtn").addEventListener("click", e => {
    e.stopPropagation();
    controlsHidden = !controlsHidden;
    settingsMenu.classList.remove("open");
    closeFlyouts();
    document.getElementById("picker").classList.remove("open");
    sheetClose();
    document.getElementById("app").classList.toggle("focus", controlsHidden);
    document.getElementById("eyeUse").setAttribute("href", controlsHidden ? "#i-eye-off" : "#i-eye");
    document.getElementById("eyeBtn").setAttribute("aria-label", controlsHidden ? "Show tools and controls" : "Hide tools and controls");
    refit();
  });

  // ---- settings dropdown + toolbox / shapes flyouts ----
  const settingsMenu = document.getElementById("settingsMenu");
  const toolbox = document.getElementById("toolbox");
  const toolboxBtn = document.getElementById("toolsMenu");
  const shapesPill = document.getElementById("shapes");
  const shapesBtn = document.getElementById("shapesBtn");
  const brushPanel = document.getElementById("brushes");
  const brushBtn = document.getElementById("brushBtn");
  function paintShapeIcon() {
    const use = shapesBtn.querySelector("use");
    if (use) { use.setAttribute("href", "#i-" + currentShape); }
  }
  function toolPanelOpenEl() {
    var ids = ["toolOpts", "vectorPanel", "shapes", "brushes", "picker"];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el && el.classList.contains("open")) { return el; }
    }
    return null;
  }
  function syncSheetMin() {
    var tl = document.getElementById("timeline");
    var fb = document.getElementById("framebar");
    var tb = document.getElementById("toolbox");
    var app = document.getElementById("app");
    var h = 0, room = window.innerHeight;
    if (tl) { h += tl.getBoundingClientRect().height; }
    if (fb) { h += fb.getBoundingClientRect().height; }
    if (tb) {
      var r = tb.getBoundingClientRect();
      if (r.height > 0) {
        room = window.innerHeight - r.bottom;
        app.style.setProperty("--sheet-left", Math.ceil(r.right) + "px");
      }
    }
    app.style.setProperty("--sheet-min", Math.ceil(h) + "px");
    app.style.setProperty("--sheet-max", Math.ceil(Math.max(room, h)) + "px");
  }
  function openToolPanel(el) {
    var ids = ["toolOpts", "vectorPanel", "shapes", "brushes", "picker"];
    var hadPicker = false;
    for (var i = 0; i < ids.length; i++) {
      var p = document.getElementById(ids[i]);
      if (p && p !== el) {
        if (p.id === "picker" && p.classList.contains("open")) { hadPicker = true; }
        p.classList.remove("open");
      }
    }
    if (hadPicker && typeof ShapeEd !== "undefined" && ShapeEd.flushColor) { ShapeEd.flushColor(); }
    if (!el) { return; }
    syncSheetMin();
    el.classList.remove("open");
    void el.offsetWidth;
    el.classList.add("open");
    document.getElementById("app").classList.add("panel-open");
  }
  function closeToolPanels() {
    var ids = ["toolOpts", "vectorPanel", "shapes", "brushes", "picker"];
    var hadPicker = false;
    for (var i = 0; i < ids.length; i++) {
      var p = document.getElementById(ids[i]);
      if (p) {
        if (p.id === "picker" && p.classList.contains("open")) { hadPicker = true; }
        p.classList.remove("open");
      }
    }
    document.getElementById("app").classList.remove("panel-open");
    if (hadPicker && typeof ShapeEd !== "undefined" && ShapeEd.flushColor) { ShapeEd.flushColor(); }
  }
  var panelScrim = document.getElementById("panelScrim");
  panelScrim.addEventListener("pointerdown", function (e) {
    if (!toolPanelOpenEl()) { return; }
    closeToolPanels();
    panelTapGuard = true;
    setTimeout(function () { panelTapGuard = false; }, 400);
    e.stopPropagation();
    e.preventDefault();
  }, true);
  window.addEventListener("resize", syncSheetMin);
  window.addEventListener("orientationchange", syncSheetMin);
  function closeFlyouts() {
    closeToolPanels();
    toolbox.classList.remove("open");
    toolboxBtn.classList.remove("active");
  }