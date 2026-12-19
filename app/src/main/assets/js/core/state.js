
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
  const PK_T = 64;
  let pkScratch = null;
  function isPacked(d) { return !!d && d._pk === 1; }
  function packLayer(d) {
    if (!d || d._pk === 1 || !d.data) return d;
    const w = d.width, h = d.height, T = PK_T, tw = Math.ceil(w / T), th = Math.ceil(h / T);
    const u = new Uint32Array(d.data.buffer, d.data.byteOffset, w * h);
    const tiles = new Array(tw * th);
    let bytes = 0;
    for (let ty = 0; ty < th; ty++) {
      for (let tx = 0; tx < tw; tx++) {
        const x0 = tx * T, y0 = ty * T, x1 = Math.min(w, x0 + T), y1 = Math.min(h, y0 + T);
        let used = false;
        for (let y = y0; y < y1 && !used; y++) {
          for (let x = y * w + x0, e = y * w + x1; x < e; x++) { if (u[x] !== 0) { used = true; break; } }
        }
        if (!used) { tiles[ty * tw + tx] = null; continue; }
        const rw = (x1 - x0) * 4, t = new Uint8ClampedArray(rw * (y1 - y0));
        for (let y = y0; y < y1; y++) t.set(d.data.subarray((y * w + x0) * 4, (y * w + x0) * 4 + rw), (y - y0) * rw);
        tiles[ty * tw + tx] = t;
        bytes += t.length;
      }
    }
    return { _pk: 1, width: w, height: h, tw: tw, th: th, tiles: tiles, bytes: bytes };
  }
  function unpackInto(p, img) {
    const T = PK_T, w = p.width, out = img.data;
    out.fill(0);
    for (let i = 0; i < p.tiles.length; i++) {
      const t = p.tiles[i];
      if (!t) continue;
      const x0 = (i % p.tw) * T, y0 = Math.floor(i / p.tw) * T, rw = Math.min(w - x0, T) * 4, rows = t.length / rw;
      for (let r = 0; r < rows; r++) out.set(t.subarray(r * rw, (r + 1) * rw), ((y0 + r) * w + x0) * 4);
    }
  }
  function putLayer(c2d, d) {
    if (!isPacked(d)) { c2d.putImageData(d, 0, 0); return; }
    if (!pkScratch || pkScratch.width !== d.width || pkScratch.height !== d.height) pkScratch = new ImageData(d.width, d.height);
    unpackInto(d, pkScratch);
    c2d.putImageData(pkScratch, 0, 0);
  }
  function unpackedCopy(d) {
    if (!isPacked(d)) return new ImageData(new Uint8ClampedArray(d.data), d.width, d.height);
    const img = new ImageData(d.width, d.height);
    unpackInto(d, img);
    return img;
  }
  function packAll(ly) { const o = {}; for (const k in ly) o[k] = packLayer(ly[k]); return o; }
  function composeFrame(ly) {                          // flatten all layers (index 0 = top) into one ImageData
    const w = cv.width, h = cv.height;
    lyFit(lyOut, w, h); lyFit(lyTmp, w, h);
    lyOutX.clearRect(0, 0, w, h);
    for (let i = LY.list.length - 1; i >= 0; i--) {
      const L = LY.list[i], d = ly[L.id];
      if (!d || d.width !== w || d.height !== h) continue;
      putLayer(lyTmpX, d);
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
    putLayer(lyTmpX, d);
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
    if (d && d.width === cv.width && d.height === cv.height) { putLayer(ctx, d); }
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