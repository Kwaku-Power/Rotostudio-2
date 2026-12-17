  function composeStagePatch(x, y, w, h) {             // flatten only the dirty box from the live layer canvases
    if (stageTmp.width !== w || stageTmp.height !== h) { stageTmp.width = w; stageTmp.height = h; }
    stageTmpX.clearRect(0, 0, w, h);
    stageTmpX.globalCompositeOperation = "source-over";
    stageTmpX.globalAlpha = 1;
    stageTmpX.drawImage(loCv, x, y, w, h, 0, 0, w, h);
    stageTmpX.globalAlpha = LY.list[LY.active].opacity / 100;
    stageTmpX.drawImage(cv, x, y, w, h, 0, 0, w, h);
    stageTmpX.globalAlpha = 1;
    stageTmpX.drawImage(hiCv, x, y, w, h, 0, 0, w, h);
    return stageTmpX.getImageData(0, 0, w, h);
  }
  function blitPatch(dst, dstW, patch, dx, dy) {       // copy a small ImageData into a full-size pixel buffer
    const src = patch.data, row = patch.width * 4;
    for (let y = 0; y < patch.height; y++) {
      dst.set(src.subarray(y * row, y * row + row), ((dy + y) * dstW + dx) * 4);
    }
  }
  const onion = { alpha: 0.4, hue: 270, shade: 0, prev: true, next: true, ready: false, offset: 1, custom: null };
  const tbDrag = { moved: false };   // true right after the toolbox was dragged (swallows the click)
  function onionColor() {   // selected onion colour from the hue + shade sliders (or a colour picked in Settings)
    if (onion.custom) return onion.custom;
    const l = Math.max(15, Math.min(90, 55 + onion.shade * 0.35));
    return "hsl(" + onion.hue + ", 80%, " + l + "%)";
  }
  // The drawing surface has a fixed size per project (shown letterboxed inside the stage).
  // Portrait is 1080x1440; landscape is 1920x1080 (16:9). The surface is kept at half of that so drawing stays
  // smooth on phones.
  // Sizes: 480p / 720p / 1080p / 4K. The number is the short side. Landscape is 16:9, portrait is 3:4.
  const PROJECT = { orient: "portrait", q: 1080, w: 540, h: 720, label: "1080 \u00d7 1440" };
  function sizeFor(orient, q) {
    const land = orient === "landscape";
    const w = land ? Math.round(q * 16 / 9 / 2) * 2 : q;
    const h = land ? q : Math.round(q * 4 / 3 / 2) * 2;
    return { w: w, h: h };
  }
  function layoutSheet() {
    const stg = document.getElementById("stage"), wrap = document.getElementById("sheetWrap");
    const cs = window.getComputedStyle(stg);
    const aw = stg.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ah = stg.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (!(aw > 0 && ah > 0)) return;
    const ar = cv.width / cv.height;
    let w = aw, h = aw / ar;
    if (h > ah) { h = ah; w = ah * ar; }
    wrap.style.width = Math.floor(w) + "px";
    wrap.style.height = Math.floor(h) + "px";
    fitOverlay();
    if (typeof applyView === "function") applyView();
  }
  function unit() { const r = cv.getBoundingClientRect(); return r.width ? cv.width / r.width / (window.devicePixelRatio || 1) : 1; }   // canvas px per screen px, DPR-adjusted
  function fitOverlay() {                  // selection-handle overlay: viewport CSS size, DPR backing store capped at 3
    const stageEl = document.getElementById("stage"); if (!previewCv || !stageEl) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const r = stageEl.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    previewCv.style.width = w + "px"; previewCv.style.height = h + "px";
    if (previewCv.width !== w * dpr || previewCv.height !== h * dpr) {
      previewCv.width = w * dpr; previewCv.height = h * dpr;
    }
    pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener("resize", layoutSheet);
  window.addEventListener("resize", () => setTimeout(layoutSheet, 450));   // again once the timeline's padding animation has finished (turning the phone)
  const SKETCH_PX = 4000000;       // a sketch is drawn at its real size up to about this many pixels (memory), bigger sizes are scaled to fit
  let undoLimit = 30;
  function setProject(orient, q, mode, dims) {
    const land = orient === "landscape";
    const full = sizeFor(land ? "landscape" : "portrait", q || 1080);
    PROJECT.orient = land ? "landscape" : "portrait";
    PROJECT.q = q || 1080;
    if (dims) {                                    // a project whose shape comes from a chosen video
      PROJECT.w = Math.max(2, Math.round(dims.w / 2) * 2);
      PROJECT.h = Math.max(2, Math.round(dims.h / 2) * 2);
      PROJECT.label = (PROJECT.w * 2) + " \u00d7 " + (PROJECT.h * 2);
    } else if (mode === "Sketch") {
      const k = Math.min(1, Math.sqrt(SKETCH_PX / (full.w * full.h)));
      PROJECT.w = Math.max(2, Math.round(full.w * k / 2) * 2);
      PROJECT.h = Math.max(2, Math.round(full.h * k / 2) * 2);
      PROJECT.label = full.w + " \u00d7 " + full.h;
    } else {
      PROJECT.w = Math.round(full.w / 4) * 2;      // drawing surface = half of the size shown
      PROJECT.h = Math.round(full.h / 4) * 2;
      PROJECT.label = full.w + " \u00d7 " + full.h;
    }
    const dpr = window.devicePixelRatio || 1;
    if (dpr > 1) {
      PROJECT.w = Math.round(PROJECT.w * dpr / 2) * 2;
      PROJECT.h = Math.round(PROJECT.h * dpr / 2) * 2;
    }
    undoLimit = Math.max(4, Math.min(30, Math.floor(240e6 / (PROJECT.w * PROJECT.h * 8))));   // big canvases keep fewer undo steps
    if (window.RV) { RV.on = false; if (window.rtClearImage) window.rtClearImage(); }
    if (window.RV && RV.applyShown) RV.applyShown();
    setPlaying(false);
    [cv, onionCv, loCv, hiCv].forEach(c => { c.width = PROJECT.w; c.height = PROJECT.h; });
    LY.list = [{ id: ++LY.id, name: "Layer 1", opacity: 100, locked: false }]; LY.active = 0; LY.seq = 1;   // a new project starts with one layer
    frames.length = 0;
    frames.push(blank());
    cur = 0;
    if (typeof resetView === "function") resetView();
    layoutSheet();
    showFrame(0);            // paints the blank frame, rebuilds the timeline and the counter
    resetHistory();
  }

  let drawing = false, last = null;
  let strokePoints = [];                           // accumulated points for one stroke
  function pos(e) {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) * cv.width / r.width,
             y: (e.clientY - r.top) * cv.height / r.height,
             p: (usePressure && e.pressure > 0) ? e.pressure : 0.5 };
  }
  // ---- shapes: editable objects (tap to select, then move / resize / rotate) ----
  // Merged in from roto_shape_demo2.html. Shapes are kept per frame as vector objects that sit above the ink.
  var SHAPE_TOOLS = ["line", "rect", "square", "circle", "vpen", "vedit"];