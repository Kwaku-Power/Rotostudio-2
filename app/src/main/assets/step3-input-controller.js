// ==========================================
// STEP 3: ROTOSTUDIO INPUT CONTROLLER (v2)
// Pointer Events -> engine live overlay (preview) -> project (commit).
//
// Engine surface used (Step 2/3):
//   clientToProject(clientX, clientY) -> {x, y} | null   (CSS px -> project px)
//   beginLiveStroke(layerId, {color, size, erase}), appendLivePoint(x, y, p),
//   endLiveStroke(), renderLive(), renderNow()
//   and exactly one of: commitLiveStroke(postCommitStrokeCount)  (Step 3, hands
//   the live raster to the layer cache) or invalidateLayerFrame(frame, layerId)
//   (Step 3 cache drop) or invalidate() (Step 2, no cache).
// NOTE: `erase` in beginLiveStroke must be honoured by the engine.
// Project surface used (Step 1): width, height, currentFrameIndex, layers,
//   getLayer(id), addStrokeToFrame(frame, layerId, {color,size,erase,points}),
//   getStrokesForLayerFrame(frame, layerId) -> stroke[].
// This controller owns the closing sequence, including the post-commit stroke
// count, so an app cannot get the hand-off wrong by forgetting it.
// ==========================================

class RotoInputController {
  constructor(displayCanvas, project, engine, opts = {}) {
    this.canvas = displayCanvas;
    this.project = project;
    this.engine = engine;

    this.activeLayerId = null;
    this.activeColor = "#000000";
    this.activeSize = 5;
    this.isEraser = false;

    // (written out rather than `??`, so the file parses on the Node 8 the
    // test harness runs on; same semantics for null/undefined)
    this.minDistance = opts.minDistance == null ? 0.75 : opts.minDistance; // project px; drops redundant samples
    this.minPressure = opts.minPressure == null ? 0.1 : opts.minPressure;

    this._s = null;   // active stroke session (snapshot taken at pointerdown)
    this._raf = 0;

    this._onDown = this.onPointerDown.bind(this);
    this._onMove = this.onPointerMove.bind(this);
    this._onUp = this.onPointerUp.bind(this);
    this._onCancel = this.onPointerCancel.bind(this);
    this._onLostCapture = this.onLostCapture.bind(this);
    this._onContextMenu = (e) => e.preventDefault();
    this._onAbort = () => this._cancel();
    this._onVisibility = () => {
      if (typeof document !== "undefined" && document.hidden) this._cancel();
    };

    this.attach();
  }

  get isDrawing() { return this._s !== null; }

  attach() {
    const c = this.canvas;
    c.addEventListener("pointerdown", this._onDown);
    c.addEventListener("pointermove", this._onMove);
    c.addEventListener("pointerup", this._onUp);
    c.addEventListener("pointercancel", this._onCancel);
    c.addEventListener("lostpointercapture", this._onLostCapture);
    c.addEventListener("contextmenu", this._onContextMenu);
    if (typeof window !== "undefined") window.addEventListener("blur", this._onAbort);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this._onVisibility);
    c.style.touchAction = "none";
  }

  detach() {
    this._cancel(); // never leave a live stroke / capture behind
    const c = this.canvas;
    c.removeEventListener("pointerdown", this._onDown);
    c.removeEventListener("pointermove", this._onMove);
    c.removeEventListener("pointerup", this._onUp);
    c.removeEventListener("pointercancel", this._onCancel);
    c.removeEventListener("lostpointercapture", this._onLostCapture);
    c.removeEventListener("contextmenu", this._onContextMenu);
    if (typeof window !== "undefined") window.removeEventListener("blur", this._onAbort);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this._onVisibility);
  }

  // --- COORDINATES: client px -> project space; null if unusable ---
  getCanvasCoordinates(e) {
    const r = this.canvas.getBoundingClientRect();
    if (!r || !(r.width > 0) || !(r.height > 0)) return null;
    // The engine owns this mapping: it is the inverse of its own blit, so it is
    // the only thing that knows whether the view letterboxes or stretches. Asking
    // it here is what keeps the controller correct on a non-matching aspect ratio
    // (canvas 412x915 CSS in a 1080x1920 project letterboxes; a naive
    // scale-by-width would be off by 141px of y). Both shipped engines have it.
    let pt = null;
    if (this.engine.clientToProject) {
      pt = this.engine.clientToProject(e.clientX, e.clientY);
    } else {
      if (!this._warnedNoMapping) {
        console.warn("RotoInput: engine has no clientToProject(); falling back to stretch mapping");
        this._warnedNoMapping = true;
      }
      pt = { x: (e.clientX - r.left) * (this.project.width / r.width),
             y: (e.clientY - r.top) * (this.project.height / r.height) };
    }
    if (!pt) return null;
    const x = pt.x;
    const y = pt.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    // Only pens report meaningful pressure (mouse reports 0.5 while pressed).
    const raw = e.pointerType === "pen" ? e.pressure : 1;
    const pressure = Math.max(this.minPressure, raw > 0 ? raw : 1);
    return { x, y, pressure };
  }

  // --- HANDLERS ---
  onPointerDown(e) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.isPrimary === false) return;

    if (this._s) {
      // Palm already drawing and a pen arrives: pen wins.
      if (this._s.pointerType !== "pen" && e.pointerType === "pen") this._cancel();
      else return;
    }

    const layerId = this.activeLayerId == null
      ? (this.project.layers[0] && this.project.layers[0].id)
      : this.activeLayerId;
    const layer = layerId != null ? this.project.getLayer(layerId) : null;
    if (!layer || !layer.visible || layer.locked) return;

    const pt = this.getCanvasCoordinates(e);
    if (!pt) return;

    // Snapshot everything at down so mid-stroke scrubs / tool changes can't misfile it.
    const s = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      frameIndex: this.project.currentFrameIndex,
      layerId,
      color: this.activeColor,
      size: this.activeSize,
      erase: this.isEraser,
      points: [pt]
    };

    try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* non-fatal */ }
    if (e.preventDefault) e.preventDefault();

    try {
      this.engine.beginLiveStroke(layerId, { color: s.color, size: s.size, erase: s.erase });
      this.engine.appendLivePoint(pt.x, pt.y, pt.pressure);
    } catch (err) {
      console.error("RotoInput: beginLiveStroke failed", err);
      this._releaseCapture(s.pointerId);
      return;
    }
    this._s = s;
    this._scheduleLive();
  }

  onPointerMove(e) {
    const s = this._s;
    if (!s || e.pointerId !== s.pointerId) return;
    const events = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
    this._ingest(events.length ? events : [e]);
    this._scheduleLive();
  }

  onPointerUp(e) {
    const s = this._s;
    if (!s || e.pointerId !== s.pointerId) return;
    // pointerup reports pressure 0: reuse the last pressure, only add if it moved.
    const pt = this.getCanvasCoordinates(e);
    if (pt) {
      const last = s.points[s.points.length - 1];
      pt.pressure = last.pressure;
      this._push(s, pt, 0);
    }
    this._commit();
  }

  onPointerCancel(e) {
    if (this._s && e.pointerId === this._s.pointerId) this._cancel();
  }

  onLostCapture(e) {
    // Fires after normal pointerup too (then _s is already null = no-op).
    if (this._s && e.pointerId === this._s.pointerId) this._commit();
  }

  // --- INTERNALS ---
  _ingest(events) {
    const s = this._s;
    for (const ev of events) {
      const pt = this.getCanvasCoordinates(ev);
      if (pt) this._push(s, pt, this.minDistance);
    }
  }

  _push(s, pt, minDist) {
    const last = s.points[s.points.length - 1];
    if (minDist > 0 && Math.hypot(pt.x - last.x, pt.y - last.y) < minDist) return;
    if (minDist === 0 && pt.x === last.x && pt.y === last.y) return;
    s.points.push(pt);
    this.engine.appendLivePoint(pt.x, pt.y, pt.pressure);
  }

  _scheduleLive() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      if (!this._s) return;
      const fn = this.engine.renderLive || this.engine._renderLive;
      if (fn) fn.call(this.engine);
    });
  }

  _stopRaf() {
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
  }

  _releaseCapture(id) {
    try {
      if (!this.canvas.hasPointerCapture || this.canvas.hasPointerCapture(id)) {
        this.canvas.releasePointerCapture(id);
      }
    } catch (_) { /* already released */ }
  }

  _commit() {
    const s = this._s;
    this._s = null; // reset first: state can never stay stuck
    if (!s) return;
    this._stopRaf();
    let postCommitCount = -1;
    let wroteProject = false;
    try {
      if (s.points.length > 0) {
        this.project.addStrokeToFrame(s.frameIndex, s.layerId, {
          color: s.color, size: s.size, erase: s.erase, points: s.points
        });
        wroteProject = true;
        postCommitCount = this._postCommitStrokeCount(s.frameIndex, s.layerId);
      }
    } catch (err) {
      console.error("RotoInput: addStrokeToFrame failed", err);
      postCommitCount = -1;
    } finally {
      this._releaseCapture(s.pointerId);
      this._closeLiveStroke(s, postCommitCount, wroteProject);
    }
  }

  _cancel() {
    const s = this._s;
    this._s = null;
    if (!s) return;
    this._stopRaf();
    this._releaseCapture(s.pointerId);
    this._closeLiveStroke(s, -1, false);
  }

  // The engine cannot know how many strokes the project now holds: only the app
  // has just written one. So the count has to come back out of the project after
  // the write, and it is the only safe publish trigger -- off by one and the
  // engine throws the live raster away and re-rasters from scratch.
  _postCommitStrokeCount(frameIndex, layerId) {
    if (!this.project.getStrokesForLayerFrame) return -1;
    const strokes = this.project.getStrokesForLayerFrame(frameIndex, layerId);
    return strokes && strokes.length > 0 ? strokes.length : -1;
  }

  // Closing a stroke is a fixed order with a branch in the middle, and the app
  // gets the same two things wrong every time: publishing before
  // endLiveStroke() has lifted the raster (so nothing is published), and leaving
  // the lifted raster uncommitted, where it sits until a timer throws it away --
  // or, worse, is published by the *next* stroke's commit. Hence it lives here.
  _closeLiveStroke(s, postCommitCount, wroteProject) {
    const engine = this.engine;
    try {
      // 1. stop compositing the overlay and lift it out of the live slot
      if (engine.endLiveStroke) engine.endLiveStroke();

      if (postCommitCount > 0 && engine.commitLiveStroke) {
        // 2a. confirmed: the overlay *is* the finished layer raster, publish it
        engine.commitLiveStroke(postCommitCount);
      } else {
        // 2b. unpublishable, so it must not survive as a pending stroke.
        //     (On cancel the project never changed, so a valid cached layer
        //     raster is still valid and must be kept.)
        if (engine.discardLiveStroke) engine.discardLiveStroke();
        if (wroteProject && engine.invalidateLayerFrame) {
          // 2c. the project moved but the overlay cannot vouch for it -- the
          //     stored stroke may differ from what was drawn (quantisation, a
          //     pack that dropped a point, a rejected write) -- so drop that one
          //     cached raster and let the engine re-stroke from the project.
          engine.invalidateLayerFrame(s.frameIndex, s.layerId);
        } else if (!engine.invalidateLayerFrame && engine.invalidate) {
          // 2d. an engine with no cache (Step 2) has nothing targeted to drop, so
          //     it just repaints from the project. Never do this on an engine
          //     that does have a cache: it would throw every layer raster away.
          engine.invalidate();
        }
      }
      // 3. repaint. After a confirmed commit the layer raster is the overlay we
      //    just drew; otherwise it is re-stroked from the project.
      if (engine.renderNow) engine.renderNow();
    } catch (err) {
      console.error("RotoInput: engine close failed", err);
    }
  }
}

if (typeof module !== "undefined" && module.exports) module.exports = { RotoInputController };
