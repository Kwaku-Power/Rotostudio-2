  function pencilGrain(ix, iy) {
    let h = (ix * 374761393 + iy * 668265263) | 0;
    h = (h ^ (h >>> 13)) * 1274126177 | 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }
  function vnoise1(t, seed) {
    const i = Math.floor(t), f = t - i, s = f * f * (3 - 2 * f), a = pencilGrain(i, seed), b = pencilGrain(i + 1, seed);
    return a + (b - a) * s;
  }
  function vnoise2(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = pencilGrain(ix, iy), b = pencilGrain(ix + 1, iy), c = pencilGrain(ix, iy + 1), d = pencilGrain(ix + 1, iy + 1);
    return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  }
  function dab(g, type, x, y, p, o, st) {          // one stamp of a dab-based brush
    const R = o.size * o.unit * 0.5;           // brush radius in canvas px
    g.globalCompositeOperation = "source-over";
    if (type === "pencil") {
      const s = Math.max(0.15, Math.min(1, p * 1.6));
      const tp = st ? Math.min(1, 0.35 + (st.n = (st.n || 0) + 1) * 0.1) : 1;
      const r = R * (0.5 + 0.6 * s) * tp;
      g.fillStyle = o.color;
      g.globalAlpha = (0.05 + 0.12 * s) * tp;
      g.beginPath(); g.arc(x, y, r * 0.7, 0, Math.PI * 2); g.fill();
      const cell = Math.max(1, Math.round(o.unit * 1.6)), n = Math.max(6, Math.round(r * r * 0.5 + r * 2));
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2, d = r * Math.pow(Math.random(), 0.75);
        const cx = Math.floor((x + Math.cos(ang) * d) / cell), cy = Math.floor((y + Math.sin(ang) * d) / cell);
        if (pencilGrain(cx, cy) > 0.3 + 0.62 * s) continue;
        g.globalAlpha = rnd(0.35, 0.9) * (0.4 + 0.6 * s) * tp;
        g.fillRect(cx * cell, cy * cell, cell, cell);
      }
      g.globalAlpha = 1;
    } else if (type === "sketch") {
      const s = Math.max(0.2, Math.min(1, p * 1.4));
      const u = st ? (st.n = (st.n || 0) + 1) * Math.max(1, R * 0.35) : 999;
      if (st && !st.seed) st.seed = 1 + Math.floor(Math.random() * 5000);
      const sp = st && st.v ? Math.min(1, st.v / (R * 4 + 8)) : 0;
      const taper = Math.min(1, 0.2 + u / (R * 5 + 6));
      const wob = st ? 0.7 + 0.5 * vnoise1(u / (R * 4 + 8), st.seed) : 1;
      const r = R * (0.35 + 0.55 * s) * wob * taper * (1 - 0.4 * sp);
      const light = 1 - 0.35 * sp;
      const mott = 0.55 + 0.9 * vnoise2(x / Math.max(5, o.unit * 8), y / Math.max(5, o.unit * 8));
      g.fillStyle = o.color;
      g.globalAlpha = Math.min(1, (0.16 + 0.32 * s) * light * mott);
      g.beginPath(); g.arc(x, y, r * 0.75, 0, Math.PI * 2); g.fill();
      const cell = Math.max(1, Math.round(o.unit * 1.3)), n = Math.max(5, Math.round(r * r * 0.35 + r * 1.6));
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2, d = r * Math.pow(Math.random(), 0.9);
        const cx = Math.floor((x + Math.cos(ang) * d) / cell), cy = Math.floor((y + Math.sin(ang) * d) / cell);
        if (pencilGrain(cx, cy) > 0.3 + 0.8 * s * light) continue;
        g.globalAlpha = Math.min(1, rnd(0.3, 0.8) * (0.35 + 0.65 * s) * light * mott);
        g.fillRect(cx * cell, cy * cell, cell, cell);
      }
      g.globalAlpha = 1;
    } else if (type === "airbrush") {                 // soft radial puffs that build up
      const r = R * 1.9;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      const a = 0.16 * Math.min(1.6, p * 2);
      grad.addColorStop(0, "rgba(" + o.rgb + "," + a + ")");
      grad.addColorStop(1, "rgba(" + o.rgb + ",0)");
      g.fillStyle = grad;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    } else if (type === "crayon") {            // waxy, grainy specks
      const n = Math.max(10, Math.round(R * R * 0.07));     // grain grows with the area, so big crayons stay textured
      g.fillStyle = o.color;
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * R * 1.05;
        g.globalAlpha = rnd(0.3, 0.9);
        const sz = rnd(1, 2.6) * o.unit;
        g.fillRect(x + Math.cos(ang) * d, y + Math.sin(ang) * d, sz, sz * rnd(0.8, 1.6));
      }
      g.globalAlpha = 1;
    } else if (type === "pixel") {             // hard square blocks on a grid
      const cell = Math.max(1, Math.round(o.size * o.unit * 0.3));
      g.fillStyle = o.color;
      g.fillRect(Math.floor(x / cell) * cell, Math.floor(y / cell) * cell, cell, cell);
    } else if (type === "spray") {             // scattered paint dots
      const r = R * 1.6, n = Math.max(14, Math.round(r * r * 0.03));
      g.fillStyle = o.color;
      for (let i = 0; i < n; i++) {
        const ang = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r;
        g.globalAlpha = rnd(0.5, 1);
        g.beginPath(); g.arc(x + Math.cos(ang) * d, y + Math.sin(ang) * d, rnd(0.45, 1.1) * o.unit + 0.3, 0, Math.PI * 2); g.fill();
      }
      g.globalAlpha = 1;
    }
  }
  function paintSegment(g, type, a, b, o, st) {
    g.globalCompositeOperation = "source-over";
    if (type === "pen") {                      // smooth round line, pressure changes the width
      g.lineCap = g.lineJoin = "round";
      g.strokeStyle = o.color;
      g.lineWidth = o.size * o.unit * Math.max(0.3, Math.min(1.6, a.p + b.p));
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
      return;
    }
    const R = o.size * o.unit * 0.5;
    const spacing = Math.max(1, type === "pixel" ? Math.max(1, Math.round(o.size * o.unit * 0.3)) * 0.5 : R * (type === "airbrush" ? 0.22 : 0.35));
    const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy); st.v = dist;
    let t = st.carry;                          // distance to the next stamp (keeps spacing even across segments)
    while (t <= dist) {
      const k = dist ? t / dist : 0;
      dab(g, type, a.x + dx * k, a.y + dy * k, a.p + (b.p - a.p) * k, o, st);
      t += spacing;
    }
    st.carry = t - dist;
  }
  function renderBrushPreviews() {             // each tile shows a real sample stroke of its brush
    document.querySelectorAll(".bf-prev").forEach(c => {
      const g = c.getContext("2d");
      g.clearRect(0, 0, c.width, c.height);
      const o = { color: brushColor, rgb: hexRgb(brushColor).join(","), size: 9, unit: 1 };
      const st = { carry: 0 };
      let prev = null;
      for (let i = 0; i <= 28; i++) {
        const x = 10 + (c.width - 20) * i / 28;
        const pt = { x: x, y: c.height / 2 + Math.sin(i / 28 * Math.PI * 2) * c.height * 0.24, p: 0.5 };
        if (prev) paintSegment(g, c.dataset.brush, prev, pt, o, st); else paintSegment(g, c.dataset.brush, pt, pt, o, st);
        prev = pt;
      }
    });
  }
  renderBrushPreviews.ready = true;
  renderBrushPreviews();
  // The size slider runs from each brush's true smallest to its true largest (a hairline up to a huge brush).
  // It is spread on a curve so the small sizes are still easy to hit.
  const BRUSH_RANGE = { pen: [0.5, 500], pencil: [1, 120], sketch: [1, 60], airbrush: [1, 300], crayon: [1, 300], pixel: [1, 400], spray: [1, 300] };
  const sizeRangeEl = document.getElementById("sizeRange"), sizeValEl = document.getElementById("sizeVal");
  function brushRange() { return BRUSH_RANGE[brushType] || BRUSH_RANGE.pen; }
  function posToSize(pos) { const r = brushRange(); return r[0] * Math.pow(r[1] / r[0], pos / 1000); }
  function sizeToPos(size) { const r = brushRange(); return Math.round(1000 * Math.log(size / r[0]) / Math.log(r[1] / r[0])); }
  function fmtSize(v) { return v < 10 ? (Math.round(v * 10) / 10).toString() : String(Math.round(v)); }
  function setBrushSize(v) {                       // from the slider, Settings, or a brush change
    const r = brushRange();
    brushSize = Math.max(r[0], Math.min(r[1], +v || r[0]));
    sizeRangeEl.value = sizeToPos(brushSize);
    sizeValEl.textContent = fmtSize(brushSize);
  }
  sizeRangeEl.addEventListener("input", () => {
    brushSize = posToSize(+sizeRangeEl.value);
    if (brushSize >= 10) brushSize = Math.round(brushSize); else brushSize = Math.round(brushSize * 10) / 10;
    sizeValEl.textContent = fmtSize(brushSize);
  });
  document.querySelectorAll(".bf-tile[data-brush]").forEach(t => t.addEventListener("click", () => setBrushSize(brushSize)));
  setBrushSize(brushSize);
  // ---- blur: strokes and shapes turn soft and blend, like an airbrush ----
  const blurRangeEl = document.getElementById("blurRange"), blurValEl = document.getElementById("blurVal");
  function setBrushBlur(v) {
    brushBlur = Math.max(0, Math.min(100, Math.round(+v) || 0));
    blurRangeEl.value = brushBlur; blurValEl.textContent = brushBlur;
    const sb = document.getElementById("sbBlur"); if (sb) { sb.value = brushBlur; document.getElementById("sbBlurV").textContent = brushBlur; }
  }
  blurRangeEl.addEventListener("input", () => { setBrushBlur(blurRangeEl.value); renderBrushPreview(); });
  function strokeBlur() {                          // blur radius for a new stroke, in canvas px (grows with the brush size)
    if (brushBlur <= 0) return 0;
    return Math.max(0.4, Math.min(40, brushBlur / 100 * brushSize * unit() * 0.6));
  }

  // ---- live previews: show what the size + opacity will look like ----
  const pvTmp = document.createElement("canvas"), pvTmpX = pvTmp.getContext("2d");
  function pvWave(g, w, h, pt, unitPx) {           // a gentle wave across the box, drawn with the real brush code
    const o = { color: brushColor, rgb: hexRgb(brushColor).join(","), size: pt.size, unit: unitPx };
    const st = { carry: 0 };
    let prev = null;
    for (let i = 0; i <= 28; i++) {
      const p = { x: 14 + (w - 28) * i / 28, y: h / 2 + Math.sin(i / 28 * Math.PI * 2) * h * 0.2, p: 0.5 };
      if (prev) paintSegment(g, pt.type, prev, p, o, st); else paintSegment(g, pt.type, p, p, o, st);
      prev = p;
    }
  }
  function prevSetup(c) {                           // returns false while the panel is hidden
    const cw = c.clientWidth, ch = c.clientHeight;
    if (!cw || !ch) return false;
    const w = cw * 2, h = ch * 2;                   // drawn at 2x, so 1 screen px = 2 canvas px
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    if (pvTmp.width !== w || pvTmp.height !== h) { pvTmp.width = w; pvTmp.height = h; }
    return true;
  }
  function renderBrushPreview() {
    const c = document.getElementById("brushPrev");
    if (!prevSetup(c)) return;
    const g = c.getContext("2d");
    g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
    g.clearRect(0, 0, c.width, c.height);
    pvTmpX.globalCompositeOperation = "source-over";
    pvTmpX.clearRect(0, 0, pvTmp.width, pvTmp.height);
    const pvSize = Math.min(brushSize, 40);               // the preview box is small: it shows sizes up to 40
    pvWave(pvTmpX, c.width, c.height, { type: brushType, size: pvSize }, 2);
    g.globalAlpha = brushOpacity / 100;
    if (brushBlur > 0) g.filter = "blur(" + Math.max(0.4, brushBlur / 100 * pvSize * 2 * 0.6) + "px)";
    g.drawImage(pvTmp, 0, 0);
    g.filter = "none";
    g.globalAlpha = 1;
  }
  function renderEraserPreview() {
    const c = document.getElementById("eraserPrev");
    if (!prevSetup(c)) return;
    const g = c.getContext("2d");
    g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = brushColor; g.fillRect(0, 0, c.width, c.height);          // some ink to rub out
    pvTmpX.globalCompositeOperation = "source-over";
    pvTmpX.clearRect(0, 0, pvTmp.width, pvTmp.height);
    pvTmpX.lineCap = pvTmpX.lineJoin = "round"; pvTmpX.strokeStyle = "#000"; pvTmpX.lineWidth = eraserSize * 2;
    pvTmpX.beginPath();
    for (let i = 0; i <= 28; i++) {
      const x = 14 + (c.width - 28) * i / 28, y = c.height / 2 + Math.sin(i / 28 * Math.PI * 2) * c.height * 0.2;
      if (i) pvTmpX.lineTo(x, y); else pvTmpX.moveTo(x, y);
    }
    pvTmpX.stroke();
    g.globalCompositeOperation = "destination-out"; g.globalAlpha = eraserOpacity / 100;
    g.drawImage(pvTmp, 0, 0);
    g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
  }

  // brush panel: opacity slider (under Size) + preview
  (function () {
    const op = document.getElementById("brushOpRange"), opV = document.getElementById("brushOpVal");
    op.addEventListener("input", function () {
      brushOpacity = +op.value;
      opV.textContent = brushOpacity + "%";
      renderBrushPreview();
    });
    const stab = document.getElementById("stabRange"), stabV = document.getElementById("stabVal");
    stab.addEventListener("input", function () { stabilizer = +stab.value; stabV.textContent = stabilizer + "%"; });
    document.getElementById("sizeRange").addEventListener("input", renderBrushPreview);
    document.getElementById("brushBtn").addEventListener("click", function () { renderBrushPreview(); });
    document.querySelectorAll("#brushes .bf-tile").forEach(function (t) { t.addEventListener("click", renderBrushPreview); });
  })();

  // ---- long-press the ERASER: a dropdown with Size + Opacity + preview ----