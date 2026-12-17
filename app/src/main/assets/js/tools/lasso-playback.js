  function setPlaying(on) {
    if (on && frames.length < 2) { status.textContent = "Add a frame to play"; return; }
    const was = playing;
    playing = on;
    if (window.AU) AU.onEditorPlay(on);
    cancelAnimationFrame(timer);
    playUse.setAttribute("href", on ? "#i-pause" : "#i-play");
    document.getElementById("app").classList.toggle("playing", on);
    if (on) {
      closeFlyouts();
      document.getElementById("picker").classList.remove("open");
      sheetClose();
      // One steady clock: a frame is shown when its time has come, every frame is shown in order (none skipped),
      // and if the device falls behind it simply resyncs instead of rushing to catch up.
      let last = 0, acc = 0;
      const tick = now => {
        if (!playing) return;
        timer = requestAnimationFrame(tick);
        if (!last) { last = now; return; }
        acc += now - last; last = now;
        const step = 1000 / Math.max(1, Math.min(40, projectFps));
        if (acc + 2 < step) return;                  // 2 ms of slack so 10 fps on a 60 Hz screen is exactly 6 refreshes
        acc -= step;
        if (acc > step) acc = 0;                     // fell behind (or the app was in the background): resync
        let n = cur + 1;
        if (n >= frames.length) {
          if (loopOn) { n = 0; if (window.AU) AU.onEditorPlay(true, 0); } else { setPlaying(false); return; }
        }
        showFrame(n);
      };
      timer = requestAnimationFrame(tick);
    }
    if (was !== on) { animateRefit(480); if (!on) renderTimeline(); }
    renderOnion();
  }
  document.getElementById("playBtn").addEventListener("click", () => setPlaying(!playing));
  loopBtn.addEventListener("click", () => {
    loopOn = !loopOn;
    loopBtn.classList.toggle("active", loopOn);
  });

  function stabilizeFlush() {      // a stabilised stroke trails the finger: let it catch up before the stroke ends
    if (!smoothOn || stabilizer <= 0 || !rawEnd || !last) return;
    for (let i = 0; i < 60; i++) {
      const t = pos({ clientX: rawEnd.x, clientY: rawEnd.y, pressure: rawEnd.pr });
      if (Math.hypot(t.x - last.x, t.y - last.y) < 0.6) break;
      cv.dispatchEvent(new PointerEvent("pointermove", { clientX: rawEnd.x, clientY: rawEnd.y, pressure: rawEnd.pr, pointerId: rawEnd.id, pointerType: rawEnd.type, bubbles: true }));
    }
  }
  cv.addEventListener("pointerup", () => {
    if (!drawing) return;
    // Render the accumulated stroke path as one anti-aliased path on the main canvas
    if (false && currentTool === "brush" && strokePoints.length > 0) {
      ctx.globalCompositeOperation = "source-over";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = brushColor;
      // Use pressure-based width: average of first and last point pressure, bounded like original
      const firstP = strokePoints[0].p || 1;
      const lastP = strokePoints[strokePoints.length - 1].p || 1;
      ctx.lineWidth = brushSize * unit() * Math.max(0.3, Math.min(1.6, (firstP + lastP) / 2));
      ctx.beginPath();
      ctx.moveTo(strokePoints[0].x, strokePoints[0].y);
      for (let i = 1; i < strokePoints.length; i++) {
        ctx.lineTo(strokePoints[i].x, strokePoints[i].y);
      }
      ctx.stroke();
    }
    stabilizeFlush();
    if (brushSt && !brushSt.m && last && !strokePoints.length) {
      const tip = { x: last.x + 0.01, y: last.y, p: last.p };
      if (currentTool === "eraser") eraseCurve(last, last, tip);
      if (currentTool === "brush") {
        paintSegment(opBuf ? opStrokeX : ctx, brushType, last, tip, brushOpts(), brushSt);
        if (opBuf) opShowSeg(last, tip, brushSize);
        markStrokeSegment(last, tip, strokeRadius);
      }
    }
    if (currentTool === "eraser" && brushSt && brushSt.m && last) {
      eraseCurve(brushSt.m, last, last);
      brushSt.m = null;
    }
    if (currentTool === "brush" && brushSt && brushSt.m && last) {
      paintSegment(opBuf ? opStrokeX : ctx, brushType, brushSt.m, last, brushOpts(), brushSt);
      if (opBuf) opShowSeg(brushSt.m, last, brushSize);
      markStrokeSegment(brushSt.m, last, strokeRadius);
      brushSt.m = null;
    }
    drawing = false;
    stopHold();
    opEnd();
    commit(takeStrokeDirty());
  });
  cv.addEventListener("pointercancel", () => {
    if (!drawing) return;
    drawing = false;
    stopHold();
    opEnd();
    commit(takeStrokeDirty());
  });


  // ===== lasso (cut tool) · colour fill (bucket) · colour picker (pipette) =====
  // All three work on the ACTIVE layer only and refuse to touch a locked layer.
  // Lasso: draw a loop -> that part is cut out of the layer and kept as a piece you can move. "Done" (or tapping elsewhere) puts it down.
  const lassoCv = document.getElementById("lassoLayer"), lassoX = lassoCv.getContext("2d");
  setCanvasVisible(lassoCv, false);
  const lassoPill = document.getElementById("lassoPill");
  const stageBox = document.getElementById("stage");
  const LAS = { state: "idle", path: [], p2d: null, bb: null, lyId: null, frame: 0, pid: null, drag: null, piece: null, raf: 0 };

  function activeLocked() {
    const L = LY.list[LY.active];
    if (L.locked) { status.textContent = L.name + " is locked"; return true; }
    return false;
  }
  function pathOf(pts) {
    const p = new Path2D();
    pts.forEach((q, i) => i ? p.lineTo(q.x, q.y) : p.moveTo(q.x, q.y));
    p.closePath();
    return p;
  }
  function polyBox(pts) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    pts.forEach(q => { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); });
    return { x0: Math.max(0, x0 - 2), y0: Math.max(0, y0 - 2), x1: Math.min(cv.width, x1 + 2), y1: Math.min(cv.height, y1 + 2) };
  }
  function lassoLoop() { if (!LAS.raf) LAS.raf = requestAnimationFrame(drawLasso); }
  function clearLasso() {
    LAS.state = "idle"; LAS.path = []; LAS.p2d = null; LAS.bb = null; LAS.drag = null; LAS.pid = null; LAS.piece = null;
    lassoPill.classList.remove("show");
    lyFit(lassoCv, cv.width, cv.height);
    lassoX.clearRect(0, 0, lassoCv.width, lassoCv.height);
    setCanvasVisible(lassoCv, false);
  }
  // shapes that touch the loop become ink on the active layer, so they can be cut out too
  function bakeShapesIn(path, bb) {
    const W = cv.width, H = cv.height;
    const m = document.createElement("canvas"); m.width = W; m.height = H;
    const mx = m.getContext("2d"); mx.fillStyle = "#000"; mx.fill(path);
    const md = mx.getImageData(0, 0, W, H).data;
    return ShapeEd.bake(bb.x0, bb.y0, bb.x1, bb.y1, ctx, (x, y) => md[(y * W + x) * 4 + 3] > 20);
  }
  function eraseRegion(path) {
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "#000"; ctx.strokeStyle = "#000"; ctx.lineWidth = 1.4; ctx.lineJoin = "round";
    ctx.fill(path); ctx.stroke(path);
    ctx.restore();
  }
  function lassoPlace() {            // put the piece down where it is now
    if (LAS.state !== "floating") return;
    const pc = LAS.piece;
    ctx.save(); ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
    ctx.drawImage(pc.f, Math.round(pc.dx), Math.round(pc.dy));
    ctx.restore();
    commit();
    queueLiveThumb();
    clearLasso();
  }
  function lassoFlush() { try { lassoPlace(); } catch (err) {} }   // safe to call from anywhere (before a frame / layer / tool change)
  function closeLoop() {
    const pts = LAS.path, bb = polyBox(pts), u = unit();
    if (pts.length < 6 || bb.x1 - bb.x0 < 10 * u || bb.y1 - bb.y0 < 10 * u) {
      clearLasso(); status.textContent = "Draw a loop around the part you want"; return;
    }
    const path = pathOf(pts);
    bakeShapesIn(path, bb);
    const f = document.createElement("canvas"); f.width = cv.width; f.height = cv.height;
    const fx = f.getContext("2d");
    fx.save(); fx.clip(path); fx.drawImage(cv, 0, 0); fx.restore();
    const w = Math.ceil(bb.x1 - bb.x0), h = Math.ceil(bb.y1 - bb.y0);
    const px = fx.getImageData(Math.floor(bb.x0), Math.floor(bb.y0), w, h).data;
    let any = false;
    for (let i = 3; i < px.length; i += 4) { if (px[i] > 8) { any = true; break; } }
    if (!any) { clearLasso(); return; }
    eraseRegion(path);               // cut out of the layer; the piece lives on until it is put down
    LAS.p2d = path; LAS.bb = bb; LAS.piece = { f: f, dx: 0, dy: 0 };
    LAS.state = "floating"; LAS.lyId = LY.list[LY.active].id; LAS.frame = cur;
    status.textContent = "Cut. Drag the piece, then tap Done";
  }

  cv.addEventListener("pointerdown", e => {
    if (playing || currentTool !== "cut" || LAS.pid !== null) return;
    if (activeLocked()) return;
    lyFit(lassoCv, cv.width, cv.height);
    const p = pos(e);
    if (LAS.state === "floating") {
      const pc = LAS.piece;
      if (lassoX.isPointInPath(LAS.p2d, p.x - pc.dx, p.y - pc.dy)) {          // grab the piece
        LAS.pid = e.pointerId; LAS.drag = { sx: p.x, sy: p.y, ox: pc.dx, oy: pc.dy };
        cv.setPointerCapture(e.pointerId);
        return;
      }
      lassoPlace();                                                          // tapped elsewhere: put it down, then lasso again
    }
    LAS.state = "drawing"; LAS.pid = e.pointerId; LAS.path = [p];
    cv.setPointerCapture(e.pointerId);
    lassoLoop();
  });
  cv.addEventListener("pointermove", e => {
    if (LAS.pid !== e.pointerId) return;
    const p = pos(e);
    if (LAS.state === "drawing") {
      const l = LAS.path[LAS.path.length - 1];
      if (Math.hypot(p.x - l.x, p.y - l.y) > 1.4 * unit()) LAS.path.push(p);
    } else if (LAS.drag) {
      LAS.piece.dx = LAS.drag.ox + p.x - LAS.drag.sx;
      LAS.piece.dy = LAS.drag.oy + p.y - LAS.drag.sy;
    }
  });
  cv.addEventListener("pointerup", e => {
    if (LAS.pid !== e.pointerId) return;
    LAS.pid = null;
    if (LAS.state === "drawing") closeLoop(); else LAS.drag = null;
    lassoLoop();
  });