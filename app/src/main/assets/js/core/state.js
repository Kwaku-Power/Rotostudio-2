
  // ---- tool switching ----
  const labels = {
    brush: "Brush: draw on the sheet",
    eraser: "Eraser: rub out lines",
    bucket: "Fill: tap an area to colour it",
    pipette: "Colour picker: tap the canvas to pick a colour",
    line: "Line: drag on the canvas",
    rect: "Rectangle: drag corner to corner",
    square: "Square: drag from a corner",
    circle: "Circle: drag from a corner",
    vpen: "Vector pen: tap to place points",
    vedit: "Vector edit: tap a path to select it",
    cut: "Lasso: draw around a part to cut it out and move it"
  };
  let currentTool = "brush";
  let currentShape = "line";
  const status = (() => {
    const el = document.createElement("div");
    el.id = "status";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.style.cssText = "position:fixed;left:50%;bottom:calc(96px + env(safe-area-inset-bottom, 0px));transform:translate(-50%,12px);z-index:3001;max-width:86vw;padding:10px 16px;border-radius:14px;background:rgba(20,16,35,.92);color:#fff;font:600 14px/1.35 system-ui,sans-serif;text-align:center;opacity:0;transition:opacity .2s,transform .2s;pointer-events:none;";
    document.body.appendChild(el);
    let timer = 0;
    function show(value, ms) {
      el.textContent = value == null ? "" : String(value);
      el.style.opacity = value ? "1" : "0";
      el.style.transform = value ? "translate(-50%,0)" : "translate(-50%,12px)";
      clearTimeout(timer);
      if (value) timer = setTimeout(() => {
        el.style.opacity = "0";
        el.style.transform = "translate(-50%,12px)";
      }, ms || 2800);
    }
    return {
      get textContent() { return el.textContent; },
      set textContent(value) { show(value, 2800); },
      show: show
    };
  })();
  const toolBtns = document.querySelectorAll("[data-tool]");
  toolBtns.forEach(btn => btn.addEventListener("click", () => {
    currentTool = btn.dataset.tool;
    if (btn.dataset.brush) brushType = btn.dataset.brush;
    if (btn.closest("#shapes")) { currentShape = btn.dataset.tool; paintShapeIcon(); }
    toolBtns.forEach(b => b.classList.toggle("active", b === btn));
    document.getElementById("brushBtn").classList.toggle("active", currentTool === "brush");
    document.getElementById("vectorBtn").classList.remove("active");
    closeToolPanels();
    document.getElementById("shapesBtn").classList.toggle("active", ["line", "rect", "square", "circle"].includes(currentTool));
  }));

  // ---- simple drawing demo (brush + eraser) ----
  const cv = document.getElementById("sheet");
  let panelTapGuard = false;
  document.getElementById("sheetWrap").addEventListener("pointerdown", function (e) {
    if (!toolPanelOpenEl()) { return; }
    closeToolPanels();
    panelTapGuard = true;
    setTimeout(function () { panelTapGuard = false; }, 400);
    e.stopPropagation();
    e.preventDefault();
  }, true);
  document.addEventListener("click", function (e) {
    if (!panelTapGuard) { return; }
    panelTapGuard = false;
    e.stopPropagation();
    e.preventDefault();
  }, true);
  const ctx = cv.getContext("2d");
  const onionCv = document.getElementById("onion");
  const octx = onionCv.getContext("2d");
  const previewCv = document.getElementById("preview");
  const pctx = previewCv.getContext("2d");
  const frames = [];
  let cur = 0, playing = false, brushColor = "#A855F7", brushType = "pen", brushSize = 12, brushBlur = 0;
  let eraserSize = 30, usePressure = true, smoothOn = true, projectFps = 10;   // set from the Settings screen
  let stabilizer = 45;                                                          // 0-90: how much a stroke trails the finger (45 = the old fixed 0.55 pull)
  let rawEnd = null;                                                            // where the finger really is (a stabilised stroke trails behind it)
  let brushOpacity = 100, eraserOpacity = 100;                                  // set from the long-press size/opacity dropdown

  // ---- real layers: every frame keeps one bitmap per layer (frame._ly[id]); frame itself is the flattened result ----
  // The sheet canvas only ever holds the ACTIVE layer, so brush and eraser can't touch the others.
  // Layers under/over it are shown on layLo / layHi.
  const loCv = document.getElementById("layLo"), loX = loCv.getContext("2d");
  const hiCv = document.getElementById("layHi"), hiX = hiCv.getContext("2d");
  const lyTmp = document.createElement("canvas"), lyTmpX = lyTmp.getContext("2d");
  const lyOut = document.createElement("canvas"), lyOutX = lyOut.getContext("2d");
  const liveSrc = document.createElement("canvas"), liveX = liveSrc.getContext("2d");
  // Stroke path canvas: accumulates points for one anti-aliased path drawn once on pointer up
  const stCv = document.createElement("canvas");
  stCv.width = cv.width;
  stCv.height = cv.height;
  const stctx = stCv.getContext("2d");
  const LY = { active: 0, seq: 1, id: 1, list: [{ id: 1, name: "Layer 1", opacity: 100, locked: false }] };
  function lyFit(c, w, h) { if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } }
  function setCanvasVisible(el, on) {                  // skip empty overlay layers instead of compositing them
    const v = on ? "block" : "none";
    if (el.style.display !== v) el.style.display = v;
  }
  function composeFrame(ly) {                          // flatten all layers (index 0 = top) into one ImageData
    const w = cv.width, h = cv.height;
    lyFit(lyOut, w, h); lyFit(lyTmp, w, h);
    lyOutX.clearRect(0, 0, w, h);
    for (let i = LY.list.length - 1; i >= 0; i--) {
      const L = LY.list[i], d = ly[L.id];
      if (!d || d.width !== w || d.height !== h) continue;
      lyTmpX.putImageData(d, 0, 0);
      lyOutX.globalAlpha = L.opacity / 100;
      lyOutX.drawImage(lyTmp, 0, 0);
    }
    lyOutX.globalAlpha = 1;
    return lyOutX.getImageData(0, 0, w, h);
  }
  function getFlat(f) {                                // always hand back a real ImageData (a frame itself may already be one)
    if (!f) return composeFrame({});
    if (typeof ImageData !== "undefined" && f instanceof ImageData) return f;
    var d = f.data;
    if (d && typeof ImageData !== "undefined" && d instanceof ImageData) return d;
    if (d && d.data) d = d.data;
    var w = f.width || f.naturalWidth || 0, h = f.height || f.naturalHeight || 0;
    if (d && (d instanceof Uint8ClampedArray || d instanceof Uint8Array) && w > 0 && h > 0) {
      return new ImageData(new Uint8ClampedArray(d), w, h);
    }
    if ((typeof ImageBitmap !== "undefined" && f instanceof ImageBitmap) ||
        (typeof HTMLCanvasElement !== "undefined" && f instanceof HTMLCanvasElement) ||
        (typeof HTMLImageElement !== "undefined" && f instanceof HTMLImageElement)) {
      w = w || cv.width; h = h || cv.height;
      var c = document.createElement("canvas"); c.width = w; c.height = h;
      var x = c.getContext("2d"); x.drawImage(f, 0, 0);
      return x.getImageData(0, 0, w, h);
    }
    return composeFrame((f && f._ly) || {});
  }
  function makeFrame(w, h, ly) { return { width: w, height: h, data: null, _ly: ly || {} }; }
  function materializeFrame(f) {
    if (f && !f.data) f.data = composeFrame(f._ly || {});
    return f && f.data;
  }
  function releaseFlat(f) {
    if (!f) return;
    f.data = null;
  }
  function recompose(f) {                              // refresh a frame's flattened image in place (opacity / delete changes)
    if (!f) return;
    f.data = null;                                // inactive frames rebuild on demand
    f._thumb = null; f._ink = undefined;
  }
  function recomposeAll() { frames.forEach(recompose); }
  function stampLayer(target, d, alpha) {
    lyFit(lyTmp, d.width, d.height);
    lyTmpX.putImageData(d, 0, 0);
    target.globalAlpha = alpha;
    target.drawImage(lyTmp, 0, 0);
    target.globalAlpha = 1;
  }
  function refreshStack(f) {                           // draw the layers below / above the active one
    f = f || frames[cur];
    lyFit(loCv, cv.width, cv.height); lyFit(hiCv, cv.width, cv.height);
    loX.clearRect(0, 0, loCv.width, loCv.height);
    hiX.clearRect(0, 0, hiCv.width, hiCv.height);
    const ly = (f && f._ly) || {};
    let hasLo = false, hasHi = false;
    for (let i = LY.list.length - 1; i >= 0; i--) {
      if (i === LY.active) continue;
      const L = LY.list[i], d = ly[L.id];
      if (!d) continue;
      if (i > LY.active) { stampLayer(loX, d, L.opacity / 100); hasLo = true; }
      else { stampLayer(hiX, d, L.opacity / 100); hasHi = true; }
    }
    cv.style.opacity = LY.list[LY.active].opacity / 100;
    setCanvasVisible(loCv, hasLo);
    setCanvasVisible(hiCv, hasHi);
  }
  function loadActive(f) {                             // put the active layer's pixels on the sheet
    f = f || frames[cur];
    const d = f && f._ly && f._ly[LY.list[LY.active].id];
    if (d && d.width === cv.width && d.height === cv.height) { ctx.putImageData(d, 0, 0); }
    else { ctx.clearRect(0, 0, cv.width, cv.height); }
    refreshStack(f);
  }
  function liveComposite() {                           // what the frame looks like right now (for the timeline thumbnail)
    lyFit(liveSrc, cv.width, cv.height);
    liveX.clearRect(0, 0, liveSrc.width, liveSrc.height);
    liveX.drawImage(loCv, 0, 0);
    liveX.globalAlpha = LY.list[LY.active].opacity / 100;
    liveX.drawImage(cv, 0, 0);
    liveX.globalAlpha = 1;
    liveX.drawImage(hiCv, 0, 0);
    return liveSrc;
  }
  const stageTmp = document.createElement("canvas"), stageTmpX = stageTmp.getContext("2d");