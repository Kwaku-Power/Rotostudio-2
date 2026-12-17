  cv.addEventListener("pointercancel", e => {
    if (LAS.pid !== e.pointerId) return;
    LAS.pid = null;
    if (LAS.state === "drawing") clearLasso(); else LAS.drag = null;
  });
  document.getElementById("lassoDone").addEventListener("click", lassoPlace);
  // anything that isn't the canvas (frames, layers, tools, undo, play...) puts the piece down first
  window.addEventListener("pointerdown", e => {
    if (LAS.state !== "floating") return;
    const t = e.target;
    if (t === cv || t === stageBox || t === document.getElementById("sheetWrap") || (t.closest && t.closest("#lassoPill, #rail"))) return;
    lassoPlace();
  }, true);

  function thin(pts, closed, u) {
    lassoX.lineCap = "butt"; lassoX.lineJoin = "round";
    lassoX.beginPath();
    pts.forEach((q, i) => i ? lassoX.lineTo(q.x, q.y) : lassoX.moveTo(q.x, q.y));
    if (closed) lassoX.closePath();
    const d = 5 * u, off = (performance.now() / 45 * u) % (2 * d);
    lassoX.lineWidth = 1.5 * u;
    lassoX.setLineDash([d, d]);
    lassoX.lineDashOffset = -off;
    lassoX.strokeStyle = "#000000"; lassoX.stroke();
    lassoX.lineDashOffset = d - off;
    lassoX.strokeStyle = "#ffffff"; lassoX.stroke();
    lassoX.setLineDash([]);
    lassoX.lineDashOffset = 0;
  }
  function drawLasso() {
    LAS.raf = 0;
    if (LAS.state === "idle") { setCanvasVisible(lassoCv, false); return; }
    if (LAS.state === "floating" && (LAS.frame !== cur || LAS.lyId !== LY.list[LY.active].id)) { clearLasso(); return; }
    setCanvasVisible(lassoCv, true);
    lyFit(lassoCv, cv.width, cv.height);
    const u = unit();
    lassoX.clearRect(0, 0, lassoCv.width, lassoCv.height);
    if (LAS.state === "drawing") {
      thin(LAS.path, false, u);
    } else {
      const pc = LAS.piece;
      lassoX.drawImage(pc.f, Math.round(pc.dx), Math.round(pc.dy));
      lassoX.save(); lassoX.translate(pc.dx, pc.dy); thin(LAS.path, true, u); lassoX.restore();
      const show = !LAS.drag;
      lassoPill.classList.toggle("show", show);
      if (show) {
        const r = cv.getBoundingClientRect(), sr = stageBox.getBoundingClientRect(), b = LAS.bb;
        const kx = r.width / cv.width, ky = r.height / cv.height;
        let x = r.left - sr.left + ((b.x0 + b.x1) / 2 + pc.dx) * kx, y = r.top - sr.top + (b.y0 + pc.dy) * ky - 50;
        if (y < 8) y = r.top - sr.top + (b.y1 + pc.dy) * ky + 10;
        x = Math.max(50, Math.min(stageBox.clientWidth - 50, x)); y = Math.max(8, Math.min(stageBox.clientHeight - 50, y));
        lassoPill.style.left = x + "px"; lassoPill.style.top = y + "px";
      }
    }
    if (LAS.state === "drawing" || LAS.drag) lassoLoop();
    else if (LAS.state === "floating") LAS.raf = requestAnimationFrame(drawLasso);
  }

  // ---- colour fill (bucket) + colour picker (pipette): tap the canvas ----
  document.querySelectorAll("[data-tool]").forEach(b => b.addEventListener("click", () => { if (currentTool !== "cut") lassoFlush(); }));
  const flatCv = document.createElement("canvas"), flatX = flatCv.getContext("2d");
  function flatImage() {   // what you see: all layers + shapes on the paper colour
    const W = cv.width, H = cv.height;
    lyFit(flatCv, W, H);
    flatX.globalCompositeOperation = "source-over"; flatX.globalAlpha = 1;
    let paper = getComputedStyle(document.getElementById("sheetWrap")).backgroundColor;
    if (!paper || /rgba\(.*,\s*0\)|transparent/.test(paper)) paper = "#ffffff";
    flatX.fillStyle = paper; flatX.fillRect(0, 0, W, H);
    flatX.drawImage(loCv, 0, 0);
    flatX.globalAlpha = LY.list[LY.active].opacity / 100; flatX.drawImage(cv, 0, 0); flatX.globalAlpha = 1;
    flatX.drawImage(hiCv, 0, 0);
    ShapeEd.paintLive(flatX);
    return flatX.getImageData(0, 0, W, H);
  }
  function fillAt(x, y) {
    if (activeLocked()) return;
    if (ShapeEd.colorAt(x, y, brushColor)) return;
    const W = cv.width, H = cv.height;
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const src = flatImage().data, i0 = (y * W + x) * 4, sr = src[i0], sg = src[i0 + 1], sb = src[i0 + 2];
    const fc = hexRgb(brushColor);
    if (Math.abs(sr - fc[0]) + Math.abs(sg - fc[1]) + Math.abs(sb - fc[2]) < 6) { status.textContent = "That area is already this colour"; return; }
    const TOL = 48;
    const near = i => Math.max(Math.abs(src[i] - sr), Math.abs(src[i + 1] - sg), Math.abs(src[i + 2] - sb)) <= TOL;
    let mask = new Uint8Array(W * H);
    const stack = [y * W + x];
    while (stack.length) {
      const n = stack.pop(), cy = (n / W) | 0, cx = n - cy * W;
      if (mask[n] || !near(n * 4)) continue;
      let l = cx, r = cx;
      while (l > 0 && !mask[cy * W + l - 1] && near((cy * W + l - 1) * 4)) l--;
      while (r < W - 1 && !mask[cy * W + r + 1] && near((cy * W + r + 1) * 4)) r++;
      for (let i = l; i <= r; i++) mask[cy * W + i] = 1;
      for (const ny of [cy - 1, cy + 1]) {
        if (ny < 0 || ny >= H) continue;
        let run = false;
        for (let i = l; i <= r; i++) {
          const k = ny * W + i, ok = !mask[k] && near(k * 4);
          if (ok && !run) { stack.push(k); run = true; } else if (!ok) run = false;
        }
      }
    }
    // grow 2px so the colour tucks under the soft edge of the lines (but never crosses a strong line, so thin lines don't leak)
    const soft = i => Math.max(Math.abs(src[i] - sr), Math.abs(src[i + 1] - sg), Math.abs(src[i + 2] - sb)) <= 190;
    for (let it = 0; it < 2; it++) {
      const nx = new Uint8Array(mask);
      for (let k = 0; k < W * H; k++) {
        if (!mask[k]) continue;
        const cx = k % W;
        if (cx > 0 && !mask[k - 1] && soft((k - 1) * 4)) nx[k - 1] = 2;
        if (cx < W - 1 && !mask[k + 1] && soft((k + 1) * 4)) nx[k + 1] = 2;
        if (k >= W && !mask[k - W] && soft((k - W) * 4)) nx[k - W] = 2;
        if (k < W * (H - 1) && !mask[k + W] && soft((k + W) * 4)) nx[k + W] = 2;
      }
      mask = nx;
    }
    const img = ctx.getImageData(0, 0, W, H), d = img.data;
    for (let k = 0; k < W * H; k++) {
      const m = mask[k];
      if (!m) continue;
      const j = k * 4;
      if (m === 1) { d[j] = fc[0]; d[j + 1] = fc[1]; d[j + 2] = fc[2]; d[j + 3] = 255; }
      else {                                     // soft-edge ring: colour goes UNDER whatever ink is already there
        const a = d[j + 3] / 255;
        if (a >= 1) continue;
        d[j] = d[j] * a + fc[0] * (1 - a); d[j + 1] = d[j + 1] * a + fc[1] * (1 - a); d[j + 2] = d[j + 2] * a + fc[2] * (1 - a); d[j + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    commit();
    queueLiveThumb();
  }
  const pickBubble = document.getElementById("pickBubble");
  let bubbleTimer = 0;
  function pickAt(x, y, e) {
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= cv.width || y >= cv.height) return;
    flatImage();
    const px = flatX.getImageData(x, y, 1, 1).data;
    const hex = "#" + [px[0], px[1], px[2]].map(v => v.toString(16).padStart(2, "0")).join("").toUpperCase();
    setHex(hex);                                  // goes through the colour palette: brush, fill and shapes all follow it
    const sr = stageBox.getBoundingClientRect();
    pickBubble.style.background = hex;
    pickBubble.style.left = (e.clientX - sr.left) + "px"; pickBubble.style.top = (e.clientY - sr.top) + "px";
    pickBubble.classList.add("show");
    clearTimeout(bubbleTimer); bubbleTimer = setTimeout(() => pickBubble.classList.remove("show"), 900);
    const b = document.querySelector('.bf-tile[data-tool="brush"][data-brush="' + brushType + '"]') || document.querySelector('[data-tool="brush"]');
    if (b) b.click();                             // back to the brush, ready to draw with the new colour
  }
  let tap = null;
  cv.addEventListener("pointerdown", e => {
    if (playing || (currentTool !== "bucket" && currentTool !== "pipette")) return;
    tap = { id: e.pointerId, x: e.clientX, y: e.clientY, tool: currentTool };
  });
  cv.addEventListener("pointermove", e => {
    if (tap && e.pointerId === tap.id && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 14) tap = null;
  });
  cv.addEventListener("pointerup", e => {
    if (!tap || e.pointerId !== tap.id) return;
    const t = tap; tap = null;
    const p = pos(e);
    if (t.tool === "bucket") fillAt(p.x, p.y); else pickAt(p.x, p.y, e);
  });
  cv.addEventListener("pointercancel", () => { tap = null; });

  // ---- pinch zoom + two-finger pan (touch only: one finger still draws) + zoom buttons ----
  var view = { s: 1, x: 0, y: 0 };
  var VIEW_MAX = 8;
  const stageEl = document.getElementById("stage"), wrapEl = document.getElementById("sheetWrap");
  function clampView() {
    view.s = Math.max(1, Math.min(VIEW_MAX, view.s));
    if (view.s < 1.02) { view.s = 1; view.x = 0; view.y = 0; return; }
    const mx = Math.max(0, (wrapEl.offsetWidth * view.s - stageEl.clientWidth) / 2) + 60;
    const my = Math.max(0, (wrapEl.offsetHeight * view.s - stageEl.clientHeight) / 2) + 60;
    view.x = Math.max(-mx, Math.min(mx, view.x));
    view.y = Math.max(-my, Math.min(my, view.y));
  }
  let viewRaf = 0;
  function applyView() {
    if (!view) return;
    clampView();
    wrapEl.style.transform = (view.s === 1) ? "" : "translate(" + view.x + "px," + view.y + "px) scale(" + view.s + ")";
    if (!viewRaf) viewRaf = requestAnimationFrame(function () {   // shape handles keep their on-screen size
      viewRaf = 0;
      try { if (typeof ShapeEd !== "undefined" && ShapeEd) ShapeEd.redrawOverlay(); } catch (err) {}
    });
  }
  function resetView() { view.s = 1; view.x = 0; view.y = 0; applyView(); }
  // keep the point under (mx, my) fixed while the zoom changes; (s0, x0, y0) is the view at the start of the gesture
  function viewAround(g, mx, my, ns) {
    ns = Math.max(1, Math.min(VIEW_MAX, ns));
    const k = ns / g.s0;
    view.s = ns;
    view.x = mx - g.cx - k * (g.mx0 - g.cx - g.x0);
    view.y = my - g.cy - k * (g.my0 - g.cy - g.y0);
    applyView();
  }