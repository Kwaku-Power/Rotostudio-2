  // ---- stroke opacity: under 100% the stroke is drawn on its own layer and laid over the sheet once,
  //      so overlapping parts of one stroke do not get darker (brush) or more erased (eraser). At 100% none of this runs. ----
  let opBuf = null;
  const opBase = document.createElement("canvas"), opBaseX = opBase.getContext("2d");
  const opStroke = document.createElement("canvas"), opStrokeX = opStroke.getContext("2d");
  function opStart(erase, alpha, blur) {
    if (opBase.width !== cv.width || opBase.height !== cv.height) { opBase.width = cv.width; opBase.height = cv.height; }
    if (opStroke.width !== cv.width || opStroke.height !== cv.height) { opStroke.width = cv.width; opStroke.height = cv.height; }
    opBaseX.globalCompositeOperation = "source-over";
    opBaseX.clearRect(0, 0, opBase.width, opBase.height);
    opBaseX.drawImage(cv, 0, 0);                 // the layer as it was before this stroke
    opStrokeX.clearRect(0, 0, opStroke.width, opStroke.height);
    opBuf = { erase: erase, alpha: alpha, blur: blur || 0 };
  }
  function opShow(x0, y0, x1, y1) {              // redraw one box of the sheet: old layer + this stroke at its opacity
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(cv.width, Math.ceil(x1)); y1 = Math.min(cv.height, Math.ceil(y1));
    const w = x1 - x0, h = y1 - y0;
    if (w <= 0 || h <= 0) return;
    ctx.save();
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
    ctx.clearRect(x0, y0, w, h);
    ctx.drawImage(opBase, x0, y0, w, h, x0, y0, w, h);
    ctx.globalAlpha = opBuf.alpha;
    ctx.globalCompositeOperation = opBuf.erase ? "destination-out" : "source-over";
    if (opBuf.blur) {                            // blur only this box, reading a margin around it so the edges match their neighbours
      const m = Math.ceil(opBuf.blur * 3);
      const sx0 = Math.max(0, x0 - m), sy0 = Math.max(0, y0 - m), sx1 = Math.min(cv.width, x1 + m), sy1 = Math.min(cv.height, y1 + m);
      ctx.beginPath(); ctx.rect(x0, y0, w, h); ctx.clip();
      ctx.filter = "blur(" + opBuf.blur + "px)";
      ctx.drawImage(opStroke, sx0, sy0, sx1 - sx0, sy1 - sy0, sx0, sy0, sx1 - sx0, sy1 - sy0);
    } else {
      ctx.drawImage(opStroke, x0, y0, w, h, x0, y0, w, h);
    }
    ctx.restore();
  }
  function opShowSeg(a, b, size) {                // the box a stroke segment touched
    const m = size * unit() * 1.1 + 6 + (opBuf && opBuf.blur ? opBuf.blur * 3 : 0);
    opShow(Math.min(a.x, b.x) - m, Math.min(a.y, b.y) - m, Math.max(a.x, b.x) + m, Math.max(a.y, b.y) + m);
  }
  function opEnd() {                              // stroke finished: one full redraw, then back to normal
    if (!opBuf) return;
    if (!opBuf.blur) opShow(0, 0, cv.width, cv.height);     // (a blurred stroke is already complete: every box was redrawn with its margin)
    opBuf = null;
  }
  let brushSt = null, holdTimer = null, strokeDirty = null, strokeRadius = 0;
  function brushOpts() { return { color: brushColor, rgb: hexRgb(brushColor).join(","), size: brushSize, unit: unit() }; }
  function stopHold() { if (holdTimer) { clearInterval(holdTimer); holdTimer = null; } }
  function strokeMarkRadius() {   // conservative box around a dab / segment, including blur spill
    const size = currentTool === "eraser" ? eraserSize : brushSize;
    const blur = currentTool === "brush" ? strokeBlur() : 0;
    return size * unit() * 1.1 + 6 + blur * 3;
  }
  function markStrokeDirty(x0, y0, x1, y1) {
    if (!strokeDirty) strokeDirty = { x0: x0, y0: y0, x1: x1, y1: y1 };
    else {
      if (x0 < strokeDirty.x0) strokeDirty.x0 = x0;
      if (y0 < strokeDirty.y0) strokeDirty.y0 = y0;
      if (x1 > strokeDirty.x1) strokeDirty.x1 = x1;
      if (y1 > strokeDirty.y1) strokeDirty.y1 = y1;
    }
  }
  function markStrokePoint(x, y, r) { markStrokeDirty(x - r, y - r, x + r, y + r); }
  function markStrokeSegment(a, b, r) {
    markStrokeDirty(Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r);
  }
  function takeStrokeDirty() {
    const d = strokeDirty;
    strokeDirty = null;
    if (!d) return null;
    const x = Math.max(0, Math.floor(d.x0)), y = Math.max(0, Math.floor(d.y0));
    const x1 = Math.min(cv.width, Math.ceil(d.x1)), y1 = Math.min(cv.height, Math.ceil(d.y1));
    if (x1 <= x || y1 <= y) return null;
    return { x: x, y: y, w: x1 - x, h: y1 - y };
  }
  function startHold() {          // airbrush + spray keep spraying while you hold still (slower = more paint)
    stopHold();
    if (brushType !== "airbrush" && brushType !== "spray") return;
    holdTimer = setInterval(() => {
      if (!drawing || !last || currentTool !== "brush") { stopHold(); return; }
      dab(opBuf ? opStrokeX : ctx, brushType, last.x, last.y, last.p, brushOpts());
      if (opBuf) opShowSeg(last, last, brushSize);
      markStrokePoint(last.x, last.y, strokeRadius);
    }, 45);
  }
  function bakeShapesNear(a, b) {
    const r = eraserSize * unit() * 0.85 + 2;
    return ShapeEd.bake(Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r, ctx);
  }
  cv.addEventListener("pointerdown", e => {
    if (playing) return;
    if (currentTool !== "brush" && currentTool !== "eraser") return;   // shape tools are handled by ShapeEd above
    if (LY.list[LY.active].locked) { status.textContent = LY.list[LY.active].name + " is locked"; return; }
    drawing = true; last = pos(e); cv.setPointerCapture(e.pointerId);
    rawEnd = { x: e.clientX, y: e.clientY, pr: e.pressure, id: e.pointerId, type: e.pointerType };
    brushSt = { carry: 0 };
    opBuf = null;
    strokeDirty = null;
    strokeRadius = strokeMarkRadius();
    strokePoints = [];                           // reset stroke points for new stroke
    markStrokePoint(last.x, last.y, strokeRadius);
    const opv = currentTool === "eraser" ? eraserOpacity : (brushType === "sketch" ? Math.min(brushOpacity, 70) : brushOpacity);
    const blurPx = currentTool === "brush" ? strokeBlur() : 0;
    if (opv < 100 || blurPx > 0) opStart(currentTool === "eraser", opv / 100, blurPx);
    if (currentTool === "brush") {
      stctx.beginPath(); stctx.moveTo(last.x, last.y);   // start path on stroke canvas
      stctx.lineCap = "round"; stctx.lineJoin = "round";
      stctx.lineWidth = brushSize * unit();
      stctx.strokeStyle = brushColor;
    }
  });
  cv.addEventListener("pointermove", e => {
    if (!drawing) return;
    const cur = pos(e);
    rawEnd = { x: e.clientX, y: e.clientY, pr: e.pressure, id: e.pointerId, type: e.pointerType };
    if (smoothOn) { const f = 1 - stabilizer / 100; cur.x = last.x + (cur.x - last.x) * f; cur.y = last.y + (cur.y - last.y) * f; }   // stroke smoothing (stabilizer slider)
    // Coalesce close points: skip if too close to previous (reduces overlap and over-painting)
    if (strokePoints.length > 0) {
      const prev = strokePoints[strokePoints.length - 1];
      if (Math.hypot(cur.x - prev.x, cur.y - prev.y) < 1.5) { last = cur; return; }
    }
    strokePoints.push({ x: cur.x, y: cur.y, p: e.pressure });
    // Live preview: redraw the path so far on the stroke canvas
    if (currentTool === "brush") {
      const m0 = brushSt.m || { x: last.x, y: last.y, p: last.p };
      const m1 = { x: (last.x + cur.x) / 2, y: (last.y + cur.y) / 2, p: (last.p + cur.p) / 2 };
      const steps = Math.max(1, Math.min(24, Math.ceil((Math.hypot(last.x - m0.x, last.y - m0.y) + Math.hypot(m1.x - last.x, m1.y - last.y)) / 3)));
      const gt = opBuf ? opStrokeX : ctx, bo = brushOpts();
      let pv = m0;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        const q = { x: u * u * m0.x + 2 * u * t * last.x + t * t * m1.x, y: u * u * m0.y + 2 * u * t * last.y + t * t * m1.y, p: m0.p + (m1.p - m0.p) * t };
        paintSegment(gt, brushType, pv, q, bo, brushSt);
        pv = q;
      }
      brushSt.m = m1;
      const lo = { x: Math.min(m0.x, last.x, m1.x), y: Math.min(m0.y, last.y, m1.y) }, hi = { x: Math.max(m0.x, last.x, m1.x), y: Math.max(m0.y, last.y, m1.y) };
      if (opBuf) opShowSeg(lo, hi, brushSize);
      markStrokeSegment(lo, hi, strokeRadius);
      
    } else if (currentTool === "eraser") {
      const m0 = brushSt.m || { x: last.x, y: last.y, p: last.p };
      const m1 = { x: (last.x + cur.x) / 2, y: (last.y + cur.y) / 2, p: (last.p + cur.p) / 2 };
      eraseCurve(m0, last, m1);
      brushSt.m = m1;
    } else if (false) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.lineCap = ctx.lineJoin = "round";
      ctx.strokeStyle = "#000";
      ctx.lineWidth = eraserSize * brushOpts().unit * Math.max(0.3, Math.min(1.6, last.p + cur.p));
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(cur.x, cur.y); ctx.stroke();
      ctx.globalCompositeOperation = "source-over";
    }
    last = cur;
  });
  // ---- undo / redo (RAM-budgeted snapshot stack) ----
  const undoBtn = document.getElementById("undoBtn");
  const redoBtn = document.getElementById("redoBtn");
  function syncHistoryBtns() {
    undoBtn.disabled = !historyStack || !historyStack.canUndo();
    redoBtn.disabled = !historyStack || !historyStack.canRedo();
  }
  // One history for the whole project. Every step (stroke, shape, fill, lasso, add / duplicate / delete frame,
  // keyframe, tween, group duplicate, add / delete layer, audio edit) saves a snapshot of the frame list, so undo
  // walks back through all of them in order, whichever frame you are looking at.
  function audioState() {
    return (window.AU && window.AU.historyState) ? window.AU.historyState() : null;
  }
  function snapshot() {
    return {
      cur: cur,
      layers: { list: LY.list.map(l => ({ id: l.id, name: l.name, opacity: l.opacity, locked: l.locked })), active: LY.active, seq: LY.seq, id: LY.id },
      frames: frames.map(f => ({ f: f, ly: f._ly, sh: f._sh, shn: f._shn, key: !!f._key, grp: f._grp, ease: f._ease })),
      audio: audioState()
    };
  }
  const HB = window.RotoHistoryBudget;
  const historyStack = HB ? new HB.HistoryStack({
    snapshot: snapshot,
    restore: function (s, popped) {
      restoreSnap(s, popped && popped.frames.length === s.frames.length ? popped.cur : s.cur);
    },
    budget: HB.memoryBudget(window.RotoMemoryInfo),
    minSnapshots: 4
  }) : null;
  function pushSnap() {
    if (!historyStack) return;
    historyStack.push();
    syncHistoryBtns();
  }
  function restoreSnap(s, goTo) {
    setPlaying(false);
    if (s.audio && window.AU && window.AU.applyHistory) window.AU.applyHistory(s.audio);
    const idsOf = list => list.map(l => l.id).join(",");
    const idsChanged = idsOf(s.layers.list) !== idsOf(LY.list);
    const opacityOf = list => list.map(l => l.id + ":" + l.opacity).join(",");
    const opacityChanged = opacityOf(s.layers.list) !== opacityOf(LY.list);
    const needsRecompose = idsChanged || opacityChanged;
    LY.list = s.layers.list.map(l => ({ id: l.id, name: l.name, opacity: l.opacity, locked: l.locked }));
    if (idsChanged) LY.active = Math.max(0, Math.min(LY.list.length - 1, s.layers.active));
    else LY.active = Math.max(0, Math.min(LY.list.length - 1, LY.active));
    LY.seq = s.layers.seq; LY.id = Math.max(LY.id, s.layers.id);
    frames.length = 0;
    s.frames.forEach(e => {
      const f = e.f, changed = f._ly !== e.ly || f._sh !== e.sh;
      const inkChanged = f._ly !== e.ly;
      f._ly = e.ly; f._sh = e.sh; f._shn = e.shn; f._key = e.key; f._grp = e.grp; f._ease = e.ease;
      if (changed) f._thumb = null;
      if (inkChanged && !needsRecompose) recompose(f);
      frames.push(f);
    });
    if (needsRecompose) recomposeAll();
    const t = Math.max(0, Math.min(frames.length - 1, goTo));
    frames.forEach((f, i) => { if (i !== t) releaseFlat(f); });
    showFrame(t);
    renderLayers();
    syncHistoryBtns();
  }