  function viewAnchor(mx0, my0) {   // snapshot of the current view (C = where the sheet centre sits with no transform)
    const r = wrapEl.getBoundingClientRect();
    return { s0: view.s, x0: view.x, y0: view.y, mx0: mx0, my0: my0,
             cx: r.left + r.width / 2 - view.x, cy: r.top + r.height / 2 - view.y };
  }
  function zoomStep(f) {
    const r = stageEl.getBoundingClientRect();
    const mx = r.left + r.width / 2, my = r.top + r.height / 2;
    viewAround(viewAnchor(mx, my), mx, my, view.s * f);
  }

  const touches = new Map(), ignoredTouch = new Set();
  let pinch = null, synthCancel = false;
  function canvasTouch(t) { return t === cv || t === stageEl || t === wrapEl; }
  function startPinch() {
    const it = touches.values(), a = it.next().value, b = it.next().value;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    pinch = viewAnchor(mx, my);
    pinch.d0 = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
  }
  function abortStroke(id) {   // the first finger had already started a stroke / shape drag: undo it
    if (drawing) {
      drawing = false; stopHold();
      recompose(frames[cur]); loadActive(frames[cur]);
      try { ShapeEd.load(frames[cur], true); } catch (err) {}
      frames[cur]._thumb = null;
      renderTimeline();
    }
    synthCancel = true;
    try { cv.dispatchEvent(new PointerEvent("pointercancel", { pointerId: id, pointerType: "touch", bubbles: true })); } catch (err) {}
    synthCancel = false;
  }
  window.addEventListener("pointerdown", e => {
    if (synthCancel || e.pointerType !== "touch" || !canvasTouch(e.target)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size >= 2) {
      e.stopPropagation();
      ignoredTouch.add(e.pointerId);
      if (touches.size === 2) {
        const first = touches.keys().next().value;
        ignoredTouch.add(first);
        abortStroke(first);
      }
      startPinch();
    }
  }, true);
  window.addEventListener("pointermove", e => {
    const p = touches.get(e.pointerId);
    if (!p || synthCancel) return;
    p.x = e.clientX; p.y = e.clientY;
    if (!ignoredTouch.has(e.pointerId)) return;
    e.stopPropagation();
    if (!pinch || touches.size < 2) return;
    const it = touches.values(), a = it.next().value, b = it.next().value;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    viewAround(pinch, (a.x + b.x) / 2, (a.y + b.y) / 2, pinch.s0 * d / pinch.d0);
  }, true);
  function touchEnd(e) {
    if (synthCancel || !touches.has(e.pointerId)) return;
    const wasIgnored = ignoredTouch.has(e.pointerId);
    touches.delete(e.pointerId); ignoredTouch.delete(e.pointerId);
    if (touches.size >= 2) startPinch(); else pinch = null;   // re-anchor so the view doesn't jump
    if (wasIgnored) e.stopPropagation();
  }
  window.addEventListener("pointerup", touchEnd, true);
  window.addEventListener("pointercancel", touchEnd, true);
  window.addEventListener("blur", () => { touches.clear(); ignoredTouch.clear(); pinch = null; });

  window.RV = { on: false, built: false, image: false, fps: 15, secs: 3, opacity: 50, saturation: 100, brightness: 100, shown: true, thumbs: [] };