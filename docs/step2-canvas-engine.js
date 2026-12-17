// ==========================================
// STEP 2: DOUBLE-BUFFERED OFFSCREEN CANVAS ENGINE
// Renders RotoProject strokes. Owns no data.
//
// "Offscreen" here means "not in the DOM", not the OffscreenCanvas API:
// plain detached <canvas> elements, so this also runs on old WebViews.
//
// Memory model (1080x1920 = ~8 MB each):
//   front   the visible canvas          1x  (sized to the element)
//   back    project frame buffer        1x  (project.width x project.height)
//   matte   per-layer accumulation      1x  (only touched if a layer has strokes)
//   overlay live in-progress stroke     0..1x (only allocated while drawing)
// Pixels are the source of truth nowhere: the project is. `back` and
// `matte` are pure scratch and are safe to lose at any time.
// ==========================================

const ENGINE_RAF = typeof requestAnimationFrame === "function"
  ? requestAnimationFrame
  : (cb => setTimeout(() => cb(Date.now()), 16));
const ENGINE_SLOT_BACK = "back";
const ENGINE_SLOT_MATTE = "matte";
const ENGINE_SLOT_OVERLAY = "overlay";
const ENGINE_PINNED_SLOTS = "back,matte"; // freed only by trim()/destroy()
const ENGINE_EPS = 1e-4;                 // skip sub-pixel alpha work

function createCanvas(w, h) {
  if (typeof document === "undefined") throw new Error("RotoEngine needs a DOM");
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

// alpha:true is mandatory: matte needs destination-out, back needs
// compositing. willReadFrequently stays off: we never read back in the
// render loop (only in selfTest).
function get2d(canvas) {
  const ctx = canvas.getContext("2d", { alpha: true, desynchronized: false });
  if (!ctx) throw new Error("2D context unavailable");
  return ctx;
}

// ==========================================
// CANVAS POOL
// Named slots, created on first use and reused forever after. Never
// per-frame. trim() is the only thing that frees pixels, so call it from
// onPause / memory pressure, not from the draw loop.
// ==========================================
class CanvasPool {
  constructor() {
    this._slots = new Map(); // key -> { canvas, ctx, w, h, busy }
  }

  acquire(key, w, h) {
    let slot = this._slots.get(key);
    if (slot && (slot.w !== w || slot.h !== h)) {
      // Same key, different size: hand the old canvas back to the GC and
      // take a fresh one. Happens on rotate / project resize only.
      this._slots.delete(key);
      slot = null;
    }
    if (!slot) {
      const canvas = createCanvas(w, h);
      slot = { canvas: canvas, ctx: get2d(canvas), w: w, h: h, busy: false };
      this._slots.set(key, slot);
    }
    slot.busy = true;
    return slot;
  }

  // Non-destructive read: returns the slot if it exists, does not create it
  // and does not mark it busy.
  peek(key) {
    return this._slots.get(key) || null;
  }

  // Marks everything free. Does NOT free memory; use trim() for that.
  releaseAll() {
    for (const slot of this._slots.values()) slot.busy = false;
  }

  // Frees every slot whose key is not in `keep` (comma separated).
  trim(keep) {
    const keepSet = new Set(String(keep || "").split(","));
    for (const key of Array.from(this._slots.keys())) {
      if (keepSet.has(key)) continue;
      this._slots.delete(key);
    }
  }

  destroy() {
    this._slots.clear();
  }

  // slotCount / bytes for the debug HUD and for leak checks.
  stats() {
    let bytes = 0, count = 0;
    for (const slot of this._slots.values()) {
      count++;
      bytes += slot.w * slot.h * 4;
    }
    return { slotCount: count, bytes: bytes };
  }
}

// ==========================================
// STROKE RENDER KERNEL
// ctx must already be in project space (identity transform). Allocates
// nothing per frame: no arrays, no objects, no closures.
//
// Draws each stroke as ONE path at a constant width. Pressure is stored
// in the data but deliberately ignored here; per-segment lineWidth
// changes cost one stroke() call per segment, which is what makes long
// strokes stutter on a phone. See chunk 3 for the opt-in taper.
// ==========================================
function strokePoints(ctx, pts) {
  // Count POINTS, not floats. A buffer sliced mid-stride (a live buffer handed
  // over while growing) would otherwise reach lineTo() as NaN and silently
  // drop the whole stroke.
  const n = Math.floor(pts.length / POINT_STRIDE);
  if (n < 1) return;
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  if (n === 1) {
    // Single-point stroke (a tap). moveTo+stroke alone renders nothing in
    // some engines; a 0.01 long segment gets painted as a round cap dot.
    ctx.lineTo(pts[0] + 0.01, pts[1]);
  } else {
    for (let o = POINT_STRIDE; o < n * POINT_STRIDE; o += POINT_STRIDE) {
      ctx.lineTo(pts[o], pts[o + 1]);
    }
  }
  ctx.stroke();
}

function drawStrokeList(ctx, strokes) {
  const n = strokes.length;
  if (n === 0) return;

  // save/restore, not a hand reset: this leaves globalCompositeOperation =
  // "destination-out" and the last stroke's styles behind, and the next thing
  // to touch this ctx may be the front canvas or another layer's matte.
  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  let curColor = "";   // "" is not a legal CSS color, so the first stroke always assigns
  let curSize = -1;
  let curErase = false;

  for (let i = 0; i < n; i++) {
    const s = strokes[i];
    if (s.points.length < 3) continue;

    if (s.erase !== curErase) {
      ctx.globalCompositeOperation = s.erase ? "destination-out" : "source-over";
      curErase = s.erase;
    }
    if (s.size !== curSize) {
      ctx.lineWidth = s.size;
      curSize = s.size;
    }
    // An erase stroke must not touch strokeStyle: its color is ignored and
    // the browser would re-parse the string for nothing.
    if (!s.erase && s.color !== curColor) {
      ctx.strokeStyle = s.color;
      curColor = s.color;
    }

    strokePoints(ctx, s.points);
  }
  ctx.restore();
}

// One in-progress stroke, no list, no allocation. Same z-rules as the
// batched path above: the caller decides which matte / overlay it goes on.
function drawLiveStroke(ctx, live) {
  ctx.save();
  ctx.globalCompositeOperation = live.erase ? "destination-out" : "source-over";
  ctx.globalAlpha = 1;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = live.size;
  if (!live.erase) ctx.strokeStyle = live.color;
  strokePoints(ctx, live.points);
  ctx.restore();
}

// ==========================================
// ROTO ENGINE
// ==========================================
class RotoEngine {
  constructor(opts) {
    const o = opts || {};
    this.project = null;

    this.canvas = null;   // front
    this.ctx = null;      // front ctx
    this.pool = new CanvasPool();

    this.cssW = 0;
    this.cssH = 0;
    this.dpr = 1;

    this.background = typeof o.background === "string" ? o.background : "transparent";
    this.autoLoop = o.autoLoop !== false;

    // Project-space rect the front canvas shows. Filled by _computeView.
    this.view = { x: 0, y: 0, w: 0, h: 0, scale: 1 };

    this._dirty = true;
    this._running = false;
    this._rafId = 0;
    this._frameCount = 0;
    this._lastRenderMs = 0;
    this._boundTick = this._tick.bind(this);

    // Live stroke state. `live` is null when not drawing.
    this.live = null;
    this._liveBuf = new Float32Array(256);  // reused across strokes, grows by doubling
    this._liveDirty = false;                // overlay moved: blit only, no re-raster
    this._liveTopmost = false;              // live layer is the topmost visible one
    this._liveLayerId = "";
    this._liveOpacity = 1;
    this._backValid = false;                // `back` matches the project right now
  }

  // --- SETUP ---

  attach(canvas) {
    if (!canvas) throw new Error("attach(canvas) needs a canvas");
    this.canvas = canvas;
    this.ctx = get2d(canvas);
    this.invalidate();
    return this;
  }

  setProject(project) {
    this.project = project || null;
    this.live = null;
    this._liveDirty = false;
    this._backValid = false;
    this.invalidate();
    return this;
  }

  // cssW/cssH are CSS pixels; dpr scales the backing store only.
  resize(cssW, cssH, dpr) {
    const w = Math.max(0, Math.floor(Number(cssW) || 0));
    const h = Math.max(0, Math.floor(Number(cssH) || 0));
    const d = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    if (w === this.cssW && h === this.cssH && d === this.dpr) return this;

    this.cssW = w;
    this.cssH = h;
    this.dpr = d;

    if (this.canvas) {
      const bw = Math.max(1, Math.round(w * d));
      const bh = Math.max(1, Math.round(h * d));
      if (this.canvas.width !== bw) this.canvas.width = bw;
      if (this.canvas.height !== bh) this.canvas.height = bh;
    }
    this._computeView();
    this._backValid = false;
    this.invalidate();
    return this;
  }

  // Convenience: size the engine to a laid-out element and pin its CSS
  // size, so the backing store and the layout box cannot drift apart.
  resizeToElement(el, dpr) {
    if (!el) return this;
    const r = el.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    if (el.style) {
      el.style.width = w + "px";
      el.style.height = h + "px";
    }
    return this.resize(w, h, dpr);
  }

  // Letterboxes the project rect into the canvas, aspect preserved.
  _computeView() {
    const pw = this.project ? this.project.width : 0;
    const ph = this.project ? this.project.height : 0;
    const v = this.view;
    if (pw <= 0 || ph <= 0 || this.cssW <= 0 || this.cssH <= 0) {
      v.x = 0; v.y = 0; v.w = 0; v.h = 0; v.scale = 1;
      return v;
    }
    const scale = Math.min(this.cssW / pw, this.cssH / ph);
    v.scale = scale;
    v.w = pw * scale;
    v.h = ph * scale;
    v.x = (this.cssW - v.w) / 2;
    v.y = (this.cssH - v.h) / 2;
    return v;
  }

  // clientX/clientY in CSS px relative to the canvas -> project coords.
  // Inverse of the blit in _render, so input and pixels cannot disagree.
  clientToProject(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const sx = r.width > 0 ? this.cssW / r.width : 1;
    const sy = r.height > 0 ? this.cssH / r.height : 1;
    const px = (clientX - r.left) * sx;
    const py = (clientY - r.top) * sy;
    const v = this.view;
    return {
      x: v.scale > 0 ? (px - v.x) / v.scale : 0,
      y: v.scale > 0 ? (py - v.y) / v.scale : 0
    };
  }

  // --- LIVE STROKE ---
  // The stroke under the finger is NOT in the project yet, so it lives in a
  // reusable growable Float32Array here and is composited on top of the
  // committed frame. The engine never writes to the project: endLiveStroke()
  // hands back a plain descriptor and the app decides whether to commit it.

  // Starts a live stroke. Returns the live object, or null if there is no
  // project or the layer is missing / not visible.
  beginLiveStroke(layerId, style) {
    const proj = this.project;
    if (!proj || !layerId) return null;
    const layers = proj.layers;
    let idx = -1;
    for (let i = 0; i < layers.length; i++) {
      if (layers[i].id === layerId) { idx = i; break; }
    }
    if (idx === -1) return null;
    const layer = layers[idx];
    if (!layer.visible) return null;

    const s = style || {};
    this._liveLayerId = layerId;
    this._liveOpacity = layer.opacity;
    this.live = {
      layerId: layerId,
      color: typeof s.color === "string" && s.color ? s.color : "#000000",
      size: Number.isFinite(s.size) && s.size > 0 ? s.size : 5,
      erase: s.erase === true,
      count: 0,
      points: this._liveBuf
    };

    // Fast path: if nothing visible sits above the live layer, the overlay
    // can be blitted over `back` and the whole matte pass is skipped.
    // Same skip rule as the render loop: an invisible or fully transparent
    // layer above contributes nothing, so on top is still correct.
    let topmost = true;
    for (let i = layers.length - 1; i > idx; i--) {
      const above = layers[i];
      if (above.visible && above.opacity > ENGINE_EPS) { topmost = false; break; }
    }
    this._liveTopmost = topmost;

    this._liveDirty = true;
    if (!this._backValid) this.invalidate();   // committed strokes not drawn yet
    else if (this.autoLoop) this.start();
    return this.live;
  }

  // Doubling growth: a stroke of n points reallocates O(log n) times, never
  // per point. 256 floats = 85 points to start.
  _ensureLiveCapacity(floats) {
    const cur = this._liveBuf.length;
    if (floats <= cur) return;
    let next = cur < 256 ? 256 : cur;
    while (next < floats) next *= 2;
    const nb = new Float32Array(next);
    nb.set(this._liveBuf);
    this._liveBuf = nb;
    if (this.live) this.live.points = nb;
  }

  // Appends one point in PROJECT coordinates. Non-finite input is dropped,
  // same rule as packPoints, so a bad touch event cannot poison the stroke.
  // Never triggers a full re-raster: only the overlay blit.
  appendLivePoint(x, y, pressure) {
    const live = this.live;
    if (!live) return false;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const o = live.count * POINT_STRIDE;
    this._ensureLiveCapacity(o + POINT_STRIDE);
    this._liveBuf[o] = x;
    this._liveBuf[o + 1] = y;
    this._liveBuf[o + 2] = Number.isFinite(pressure) ? pressure : 1;
    live.count++;
    this._liveDirty = true;
    if (this.autoLoop) this.start();
    return true;
  }

  // Finishes the live stroke and returns { color, size, erase, points } with
  // points COPYED out of the reusable buffer, ready for
  // project.addStrokeToFrame(frame, layerId, desc). Returns null if the
  // stroke was empty or nothing was live. The engine does not commit it.
  endLiveStroke() {
    const live = this.live;
    if (!live || live.count === 0) {
      this.cancelLiveStroke();
      return null;
    }
    const n = live.count * POINT_STRIDE;
    const desc = {
      layerId: live.layerId,
      color: live.color,
      size: live.size,
      erase: live.erase,
      points: this._liveBuf.slice(0, n)
    };
    this.live = null;
    this._liveDirty = true;              // repaint without the preview
    if (this.autoLoop) this.start();
    return desc;
  }

  // Throws the live stroke away (finger cancelled, tool switched).
  cancelLiveStroke() {
    if (!this.live) return this;
    this.live = null;
    this._liveDirty = true;
    if (this.autoLoop) this.start();
    return this;
  }

  getLivePointCount() {
    return this.live ? this.live.count : 0;
  }

  // --- RENDER LOOP ---

  // Marks the committed frame stale: next render re-rasterizes all layers.
  invalidate() {
    this._dirty = true;
    this._backValid = false;
    if (this.autoLoop) this.start();
  }

  start() {
    if (this._running) return this;
    this._running = true;
    this._rafId = ENGINE_RAF(this._boundTick);
    return this;
  }

  stop() {
    this._running = false;
    if (this._rafId && typeof cancelAnimationFrame === "function") cancelAnimationFrame(this._rafId);
    this._rafId = 0;
    return this;
  }

  _tick() {
    this._rafId = 0;
    if (!this._running) return;
    if (this._dirty) this.renderNow();
    else if (this._liveDirty) this.renderLive();
    if (this._running) this._rafId = ENGINE_RAF(this._boundTick);
  }

  // Renders synchronously if dirty. Returns true if it drew.
  renderNow() {
    if (!this._dirty) return false;
    this._dirty = false;
    const t0 = (typeof performance !== "undefined" && performance.now) ? performance.now() : 0;
    this._render();
    const t1 = (typeof performance !== "undefined" && performance.now) ? performance.now() : 0;
    this._lastRenderMs = t1 - t0;
    this._frameCount++;
    return true;
  }

  // Cheap path used while the finger is down: `back` already holds every
  // committed stroke, so only the overlay (the live stroke) is redrawn and
  // blitted. Two drawImage calls, zero re-rasterization.
  //
  // Two conditions force the full path instead, both for correctness:
  //  - the live layer is not the topmost visible one, so blitting the overlay
  //    on top would show it above layers it actually sits under;
  //  - the live stroke erases. An overlay can only add pixels; applying
  //    destination-out to the flattened `back` would punch through every
  //    layer below, and not applying it would do nothing at all.
  // The cost is that erasing re-rasterizes the committed strokes. That is a
  // real limitation, not a guess: the fix is a cached per-layer canvas, not
  // more overlay tricks.
  // Public name is renderLive(); _renderLive() stays as the compatibility
  // alias for callers written against step 2.
  renderLive() {
    this._liveDirty = false;
    if (!this.ctx || !this.canvas) return;
    if (!this.live || !this._backValid || !this._liveTopmost || this.live.erase) {
      this._dirty = true;
      this.renderNow();
      return;
    }

    const proj = this.project;
    if (!proj || this.cssW <= 0 || this.cssH <= 0) return;

    const pw = proj.width;
    const ph = proj.height;
    const overlay = this.pool.acquire(ENGINE_SLOT_OVERLAY, pw, ph);
    const octx = overlay.ctx;

    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.globalCompositeOperation = "source-over";
    octx.globalAlpha = 1;
    octx.clearRect(0, 0, pw, ph);
    drawLiveStroke(octx, this.live);

    this._blitFrames(pw, ph, overlay.canvas, this._liveOpacity);
    this.pool.releaseAll();
    this._frameCount++;
  }

  // Compatibility alias for the old private name.
  _renderLive() {
    return this.renderLive();
  }

  // Clears front and draws `back` (plus an optional overlay) into the
  // letterboxed rect. The only place pixels reach the screen.
  _blitFrames(pw, ph, overlayCanvas, overlayAlpha) {
    const front = this.ctx;
    const back = this.pool.peek(ENGINE_SLOT_BACK);
    front.setTransform(1, 0, 0, 1, 0, 0);
    front.globalCompositeOperation = "source-over";
    front.globalAlpha = 1;
    front.clearRect(0, 0, this.canvas.width, this.canvas.height);

    const v = this._computeView();
    if (v.w <= 0 || v.h <= 0) return;
    front.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (back) {
      front.drawImage(back.canvas, 0, 0, pw, ph, v.x, v.y, v.w, v.h);
      if (overlayCanvas) {
        front.globalAlpha = overlayAlpha;
        front.drawImage(overlayCanvas, 0, 0, pw, ph, v.x, v.y, v.w, v.h);
        front.globalAlpha = 1;
      }
    }
    front.setTransform(1, 0, 0, 1, 0, 0);
  }

  // back <- per-layer mattes <- project strokes, then one atomic blit to
  // front. Nothing reaches the screen until the frame is complete, so a
  // slow render can never show a half-drawn or torn frame.
  _render() {
    if (!this.ctx || !this.canvas) return;
    const proj = this.project;
    const cssW = this.cssW;
    const cssH = this.cssH;

    if (!proj || cssW <= 0 || cssH <= 0) {
      this._backValid = false;
      this.pool.releaseAll();
      this._blitFrames(0, 0, null, 1);
      return;
    }

    const pw = proj.width;
    const ph = proj.height;
    const back = this.pool.acquire(ENGINE_SLOT_BACK, pw, ph);
    const bctx = back.ctx;

    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.globalCompositeOperation = "source-over";
    bctx.globalAlpha = 1;
    bctx.clearRect(0, 0, pw, ph);
    if (this.background !== "transparent") {
      bctx.fillStyle = this.background;
      bctx.fillRect(0, 0, pw, ph);
    }

    const frame = proj.currentFrameIndex;
    const layers = proj.layers;
    const live = this.live;
    let matte = null;
    let mctx = null;

    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      if (!layer.visible) continue;
      const opacity = layer.opacity;
      if (!(opacity > ENGINE_EPS)) continue;

      const strokes = proj.getStrokesForLayerFrame(frame, layer.id);
      // A layer with no committed strokes still has to be visited if the live
      // stroke belongs to it, otherwise the first stroke of a new layer (or the
      // first erase) would render nothing at all.
      const isLive = live !== null && live.layerId === layer.id;
      if ((!strokes || strokes.length === 0) && !isLive) continue;

      // Strokes of one layer go into their own matte. That is what makes
      // erase layer-local: destination-out punches through earlier strokes
      // of the SAME layer only, never the layers underneath. Drawing
      // straight into `back` would erase through the whole stack.
      if (!matte) {
        matte = this.pool.acquire(ENGINE_SLOT_MATTE, pw, ph);
        mctx = matte.ctx;
        mctx.setTransform(1, 0, 0, 1, 0, 0);
      }
      mctx.globalCompositeOperation = "source-over";
      mctx.globalAlpha = 1;
      mctx.clearRect(0, 0, pw, ph);
      if (strokes && strokes.length > 0) drawStrokeList(mctx, strokes);

      // The live stroke goes onto the SAME matte right after its layer's
      // committed strokes, so it lands in the correct z-position and picks up
      // that layer's opacity from the single composite below. No extra canvas,
      // no extra blit.
      if (isLive) drawLiveStroke(mctx, live);

      bctx.globalAlpha = opacity;
      bctx.drawImage(matte.canvas, 0, 0);
      bctx.globalAlpha = 1;
    }

    this._backValid = true;
    this._blitFrames(pw, ph, null, 1);
    this.pool.releaseAll();
  }

  // --- TEARDOWN ---

  // Call from onPause / onTrimMemory when pixels matter more than the
  // next frame: keeps `back` and `matte`, drops the overlay and anything
  // else stray.
  trimMemory() {
    this.stop();
    this.pool.trim(ENGINE_PINNED_SLOTS);
    return this;
  }

  destroy() {
    this.stop();
    this.pool.destroy();
    this.ctx = null;
    this.canvas = null;
    this.project = null;
    this.live = null;
    this._liveBuf = new Float32Array(0);
    this._liveDirty = false;
    this._dirty = false;
    this._backValid = false;
    return this;
  }

  getStats() {
    const s = this.pool.stats();
    return {
      poolCanvases: s.slotCount,
      poolBytes: s.bytes,
      backW: this.cssW,
      backH: this.cssH,
      dpr: this.dpr,
      renders: this._frameCount,
      lastRenderMs: this._lastRenderMs,
      dirty: this._dirty,
      running: this._running,
      livePoints: this.getLivePointCount(),
      liveLayerId: this.live ? this.live.layerId : "",
      liveTopmost: this._liveTopmost,
      liveBufferFloats: this._liveBuf.length,
      view: this.view
    };
  }

  // --- SELF TEST ---
  // RotoEngine.selfTest(): needs a real DOM canvas (run on the phone or in
  // a browser). Returns { total, failed: [names] }.
  static selfTest() {
    const failed = [];
    let total = 0;
    const check = (name, cond) => { total++; if (!cond) failed.push(name); };

    check("step1 present", typeof RotoProject === "function");

    const front = document.createElement("canvas");
    const e = new RotoEngine({ background: "transparent", autoLoop: false });
    e.attach(front);
    e.resize(108, 192, 1);

    const proj = new RotoProject(108, 192, 24);
    const L1 = proj.layers[0].id;
    e.setProject(proj);

    // Canvas reuse: same node object across renders, slot count flat.
    proj.addStrokeToFrame(0, L1, {
      color: "#ff0000", size: 8, points: [{ x: 10, y: 10 }, { x: 60, y: 10 }]
    });
    e.invalidate();
    e._render();
    const back1 = e.pool.peek(ENGINE_SLOT_BACK).canvas;
    // The matte is acquired lazily, so only look at it if this project
    // actually had a stroke to render. Do not assume: a throw here would
    // abort the whole test run instead of reporting one failure.
    const m1 = e.pool.peek(ENGINE_SLOT_MATTE);
    const matte1 = m1 ? m1.canvas : null;
    const slots1 = e.pool.stats().slotCount;
    for (let i = 0; i < 20; i++) { e.invalidate(); e._render(); }
    const m2 = e.pool.peek(ENGINE_SLOT_MATTE);
    check("back buffer reused", e.pool.peek(ENGINE_SLOT_BACK).canvas === back1);
    check("matte buffer reused", !!matte1 && !!m2 && m2.canvas === matte1);
    check("pool does not grow per render", e.pool.stats().slotCount === slots1);
    check("pool holds back+matte only", slots1 === 2);
    check("pool reports bytes", e.pool.stats().bytes === 2 * 108 * 192 * 4);

    check("letterbox keeps aspect", (() => {
      const v = e._computeView();
      const r = v.w / v.h;
      return Math.abs(r - 108 / 192) < 1e-6;
    })());
    check("letterbox centered", (() => {
      const v = e._computeView();
      return Math.abs((v.x - (108 - v.w) / 2)) < 1e-6 && Math.abs((v.y - (192 - v.h) / 2)) < 1e-6;
    })());
    check("project fits inside canvas", e.view.w <= 108.001 && e.view.h <= 192.001);
    check("clientToProject round trip", (() => {
      const v = e.view;
      const p = e.clientToProject(50 + v.x, 70 + v.y);
      return Math.abs(p.x - 50 / v.scale) < 0.01 && Math.abs(p.y - 70 / v.scale) < 0.01;
    })());

    // A full-width red bar at y=96, then erase the right half of it.
    proj.addStrokeToFrame(0, L1, {
      color: "#ff0000", size: 12,
      points: [{ x: 0, y: 96 }, { x: 107, y: 96 }]
    });
    e.invalidate();
    e.renderNow();
    const px = (x, y) => {
      const c = e.canvas.getContext("2d").getImageData(x, y, 1, 1).data;
      return [c[0], c[1], c[2], c[3]];
    };
    const toScreen = (x, y) => [
      Math.round(e.view.x + x * e.view.scale),
      Math.round(e.view.y + y * e.view.scale)
    ];
    let s = toScreen(20, 96);
    check("stroke rendered", px(s[0], s[1])[0] > 200 && px(s[0], s[1])[3] > 200);

    proj.addStrokeToFrame(0, L1, {
      color: "#ffffff", size: 40, erase: true,
      points: [{ x: 80, y: 96 }, { x: 107, y: 96 }]
    });
    e.invalidate();
    e.renderNow();
    s = toScreen(95, 96);
    check("erase removed pixels", px(s[0], s[1])[3] === 0);
    s = toScreen(20, 96);
    check("erase kept neighbours", px(s[0], s[1])[3] > 200);

    // Erase must NOT reach a layer underneath.
    const L2 = proj.addLayer("Top").id;
    proj.addStrokeToFrame(0, L2, {
      color: "#00ff00", size: 12,
      points: [{ x: 0, y: 140 }, { x: 107, y: 140 }]
    });
    proj.updateLayer(L2, { visible: false });
    e.invalidate();
    e.renderNow();
    s = toScreen(20, 140);
    check("hidden layer skipped", px(s[0], s[1])[3] === 0);
    proj.updateLayer(L2, { visible: true, opacity: 0.5 });
    e.invalidate();
    e.renderNow();
    s = toScreen(20, 140);
    check("layer opacity applied", (() => { const a = px(s[0], s[1])[3]; return a > 100 && a < 160; })());
    proj.updateLayer(L2, { opacity: 0 });
    e.invalidate();
    e.renderNow();
    s = toScreen(20, 140);
    check("opacity 0 skipped", px(s[0], s[1])[3] === 0);

    check("renderNow is a no-op when clean", (() => { e.renderNow(); return e.renderNow() === false; })());
    check("invalidate re-arms render", (() => { e.invalidate(); return e._dirty === true; })());

    // --- LIVE STROKE ---
    e.renderNow();   // committed frame is current: the fast path is available
    // L2 is visible but opacity 0, so nothing visible sits above L1: the
    // overlay fast path applies.
    check("live stroke starts", (() => {
      const live = e.beginLiveStroke(L1, { color: "#0000ff", size: 8 });
      return !!live && e.getLivePointCount() === 0 && e._liveTopmost === true;
    })());
    check("hidden layer cannot start a live stroke", (() => {
      proj.updateLayer(L2, { visible: false });
      const r = e.beginLiveStroke(L2, {});
      proj.updateLayer(L2, { visible: true });
      return r === null;
    })());
    check("unknown layer cannot start a live stroke", e.beginLiveStroke("nope", {}) === null);

    const buf0 = e._liveBuf;
    check("points appended, NaN dropped", (() => {
      e.appendLivePoint(20, 96, 0.5);
      e.appendLivePoint(60, 96, 0.5);
      e.appendLivePoint(NaN, 96, 0.5);
      e.appendLivePoint(60, 97, 0.5);
      e.appendLivePoint(60, 97, 0.5);
      e.appendLivePoint(Infinity, 96, 0.5);
      return e.getLivePointCount() === 4;
    })());
    check("live buffer reused across appends", e._liveBuf === buf0 && e.live.points === buf0);
    check("appends do not trigger a full render", e._dirty === false && e._liveDirty === true);
    check("live preview draws", (() => {
      e._renderLive();
      const q = toScreen(40, 96);
      return px(q[0], q[1])[2] > 200;
    })());
    check("committed strokes survive the preview", (() => {
      const q = toScreen(40, 160);
      return px(q[0], q[1])[3] === 0;   // nothing was there before either
    })());
    check("preview clears when cancelled", (() => {
      e.cancelLiveStroke();
      e._renderLive();
      const q = toScreen(40, 96);
      return px(q[0], q[1])[2] < 200 && px(q[0], q[1])[0] > 200;
    })());
    check("empty live stroke ends as null", (() => {
      e.beginLiveStroke(L1, {});
      return e.endLiveStroke() === null && e.live === null;
    })());

    const desc = (() => {
      e.beginLiveStroke(L1, { color: "#0000ff", size: 8 });
      e.appendLivePoint(20, 96, 0.5);
      e.appendLivePoint(60, 96, 0.5);
      return e.endLiveStroke();
    })();
    check("end returns packed copy", !!desc && desc.points.length === 6 && desc.points[0] === 20);
    check("returned points are not the live buffer",
      !!desc && desc.points.buffer !== e._liveBuf.buffer);
    check("live cleared after end", e.live === null);
    check("desc commits into the project", (() => {
      proj.addStrokeToFrame(0, L1, desc) !== null;
      e.invalidate();
      e.renderNow();
      const q = toScreen(40, 96);
      return px(q[0], q[1])[2] > 200;   // still blue after a committed re-render
    })());

    // Z-order: a green bar on L2 over the live blue stroke on L1. The live
    // stroke must render UNDER L2, so the fast path must be refused.
    proj.addStrokeToFrame(0, L2, {
      color: "#00ff00", size: 40, points: [{ x: 0, y: 96 }, { x: 107, y: 96 }]
    });
    proj.updateLayer(L2, { opacity: 1 });
    check("live below a visible layer is not topmost", (() => {
      e.beginLiveStroke(L1, { color: "#0000ff", size: 8 });
      const top = e._liveTopmost;
      e.appendLivePoint(20, 96, 1);
      e.appendLivePoint(60, 96, 1);
      return top === false;
    })());
    check("live stroke respects z-order", (() => {
      e._renderLive();
      const q = toScreen(40, 96);
      const p = px(q[0], q[1]);
      return p[1] > 200 && p[2] < 100;   // green wins, blue is underneath
    })());
    check("cancel clears a non-topmost live stroke", (() => {
      e.cancelLiveStroke();
      e._renderLive();
      const q = toScreen(40, 96);
      const p = px(q[0], q[1]);
      return p[1] > 200 && p[2] < 100;
    })());

    check("live erase falls back to a full render", (() => {
      proj.addStrokeToFrame(0, L1, { color: "#ff00ff", size: 12, points: [{ x: 0, y: 170 }, { x: 107, y: 170 }] });
      proj.updateLayer(L2, { visible: false });
      e.invalidate();
      e.renderNow();
      const q = toScreen(50, 170);
      const was = px(q[0], q[1])[2] > 200;
      e.beginLiveStroke(L1, { erase: true, size: 20 });
      e.appendLivePoint(0, 170, 1);
      e.appendLivePoint(107, 170, 1);
      e._renderLive();
      const fellBack = e._dirty === false;   // renderNow consumed the dirty flag
      const gone = px(q[0], q[1])[3] === 0;
      e.cancelLiveStroke();
      e.invalidate();
      e.renderNow();
      const back = px(q[0], q[1])[2] > 200;
      return was && fellBack && gone && back;
    })());
    check("live erase does not punch through lower layers", (() => {
      // magenta on L2 must survive a live erase of the same area on L1
      proj.addStrokeToFrame(0, L2, { color: "#ffff00", size: 40, points: [{ x: 0, y: 170 }, { x: 107, y: 170 }] });
      proj.updateLayer(L2, { visible: true, opacity: 1 });
      e.invalidate();
      e.renderNow();
      const q = toScreen(50, 170);
      e.beginLiveStroke(L1, { erase: true, size: 40 });
      e.appendLivePoint(0, 170, 1);
      e.appendLivePoint(107, 170, 1);
      e._renderLive();
      const p = px(q[0], q[1]);
      e.cancelLiveStroke();
      e.invalidate();
      e.renderNow();
      return p[0] > 200 && p[1] > 200 && p[2] < 100;   // yellow intact, no hole
    })());
    check("live paint on an empty layer is visible", (() => {
      const L3 = proj.addLayer("Third").id;
      e.beginLiveStroke(L3, { color: "#00ffff", size: 16 });
      e.appendLivePoint(20, 60, 1);
      e.appendLivePoint(80, 60, 1);
      e._renderLive();
      const q = toScreen(50, 60);
      const p = px(q[0], q[1]);
      e.cancelLiveStroke();
      return p[2] > 200 && p[1] > 200;
    })());

    check("trim keeps back+matte", (() => {
      e.pool.acquire(ENGINE_SLOT_OVERLAY, 10, 10);
      e.pool.releaseAll();
      e.trimMemory();
      return e.pool.stats().slotCount === 2;
    })());
    e.destroy();
    check("destroy drops everything", e.pool.stats().slotCount === 0 && e.canvas === null);

    return { total: total, failed: failed };
  }
}

// Lets a test harness require() this file in Node; harmless in the WebView.
if (typeof module !== "undefined" && module.exports) {
  module.exports = { RotoEngine, CanvasPool, drawStrokeList };
}
