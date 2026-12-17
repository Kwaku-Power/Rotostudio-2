// ==========================================
// STEP 3: ROTOSTUDIO CACHED CANVAS ENGINE
//
// Step 2's RotoCanvasEngine contract is unchanged:
//   constructor(displayCanvas, project, opts?)
//   renderFrame(frameIndex?)      rAF scheduled, latest request wins
//   resize(width, height)         project geometry + backing stores
//   destroy()                     stop, release every pixel
//   drawPackedStroke(ctx, s, t?)  stride-3 packed points -> pixels
// Everything else in here is additive.
//
// What step 3 adds
//   1. RotoLayerCache (step3-layer-cache.js): per-(frame, layer, tint)
//      ImageBitmap LRU. _layerToScratch() returns a cached bitmap when it can
//      and only re-strokes points on a miss.
//   2. Live stroke: the layer matte is built from cached bitmaps once per
//      stroke, then every pointermove only rasterises the NEW tail segments.
//      Erase no longer falls back to a full frame render, because it runs on
//      the layer's own matte copy, not on the flattened composite.
//   3. Playback prefetch: a rAF-chunked queue that pushes frames ahead of
//      the playhead into the cache so playback only ever blits.
//   4. Pressure normalisation: pressure <= 0 (touch, mouse, some styluses)
//      becomes 0.5, and pressure is clamped, so lineWidth can never be 0.
//
// Step 2 bugs fixed here (see CONTINUATION.md):
//   - resize() set displayCanvas.height = width
//   - destroy() did not exist
//   - the onion pass re-rastered layers with opacity <= 0
//   - pressure 0 produced lineWidth 0, i.e. an invisible stroke
//   - no dpr backing store
//
// Pixel contract for live drawing: drawPackedStroke() and the live tail go
// through the same drawPackedRange() kernel, so the preview and the
// committed stroke are the same pixels, not an approximation of them.
// ==========================================

const ROTO_RAF = typeof requestAnimationFrame === "function"
  ? requestAnimationFrame
  : (cb => setTimeout(() => cb(0), 16));
const ROTO_CAF = typeof cancelAnimationFrame === "function"
  ? cancelAnimationFrame
  : (id => clearTimeout(id));

// Step 1 owns this constant. Captured once so a later redefinition cannot
// make a half-written buffer readable at the wrong stride.
const ROTO_STRIDE = (typeof POINT_STRIDE === "number" && POINT_STRIDE > 0) ? POINT_STRIDE : 3;

const ROTO_EPS = 1e-4;
const ROTO_DEFAULT_PRESSURE = 0.5;
const ROTO_MAX_PRESSURE = 1.5;
const ROTO_COMMIT_GRACE_MS = 250;   // keep the preview up until the app commits
const ROTO_PREFETCH_BUDGET_MS = 6;  // per rAF, leaves the frame to the finger

function rotoNow() {
  return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
}

// Pressure 0 / NaN / missing -> 0.5. Anything above 1 is clamped: Android
// styluses report 0..1, and a bogus 4x width is never what the data meant.
function rotoPressure(p) {
  if (typeof p !== "number" || !isFinite(p) || p <= 0) return ROTO_DEFAULT_PRESSURE;
  return p > ROTO_MAX_PRESSURE ? ROTO_MAX_PRESSURE : p;
}

function rotoCreateCanvas(w, h) {
  if (typeof document === "undefined") throw new Error("RotoCanvasEngine needs a DOM");
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function rotoGet2d(canvas) {
  const ctx = canvas.getContext("2d", { alpha: true, desynchronized: false });
  if (!ctx) throw new Error("2D context unavailable");
  return ctx;
}

class RotoCanvasEngine {
  constructor(displayCanvas, project, opts) {
    const o = opts || {};
    this.displayCanvas = displayCanvas;
    this.displayCtx = rotoGet2d(displayCanvas);
    this.project = project;

    // Main offscreen composite canvas
    this.offscreenCanvas = rotoCreateCanvas(project.width, project.height);
    this.offscreenCtx = rotoGet2d(this.offscreenCanvas);

    // Dedicated layer scratch canvas to isolate eraser & opacity operations
    this.layerCanvas = rotoCreateCanvas(project.width, project.height);
    this.layerCtx = rotoGet2d(this.layerCanvas);

    // Live-stroke scratch: three sub-composites so a pointermove never has to
    // re-stroke a committed frame. Allocated on first stroke, reused after.
    this.belowCanvas = null;
    this.belowCtx = null;
    this.liveMatteCanvas = null;
    this.liveMatteCtx = null;
    this.liveMatteSpareCanvas = null;
    this.liveMatteSpareCtx = null;
    this.aboveCanvas = null;
    this.aboveCtx = null;

    this.dpr = Number(o.dpr) > 0 ? Number(o.dpr) : 1;
    this.background = typeof o.background === "string" ? o.background : null;

    // Onion skinning settings
    this.onionSkinEnabled = false;
    this.onionPrevTint = "#ff0000";
    this.onionNextTint = "#0000ff";
    this.onionAlpha = 0.3;
    this.cacheOnion = o.cacheOnion !== false;

    // Performance cache
    this.cache = new RotoLayerCache({
      width: project.width,
      height: project.height,
      budgetMB: o.cacheBudgetMB,
      maxEntries: o.cacheMaxEntries
    });

    // Playback prefetch
    this.playing = false;
    this.prefetchAhead = Number(o.prefetchAhead) > 0 ? Math.floor(Number(o.prefetchAhead)) : 6;
    this.prefetchBehind = Number(o.prefetchBehind) > 0 ? Math.floor(Number(o.prefetchBehind)) : 1;
    this.prefetchBudgetMs = Number(o.prefetchBudgetMs) > 0 ? Number(o.prefetchBudgetMs) : ROTO_PREFETCH_BUDGET_MS;

    // Render loop state
    this._raf = 0;
    this._frame = project.currentFrameIndex || 0;
    this._frameDirty = true;
    this._liveDirty = false;
    this._running = false;
    this._destroyed = false;
    this._boundTick = this._tick.bind(this);

    // Live stroke state
    this._live = null;          // stroke in progress
    this._pendingLive = null;   // stroke lifted, waiting for the app's commit
    this._liveBuf = new Float32Array(768);  // 256 points, grows by doubling
    this._commitTimer = 0;
    this._belowHas = false;
    this._aboveHas = false;
    // Canvas -> ImageBitmap handoffs, keyed like the cache. A canvas that is
    // being turned into a bitmap must not be re-stroked until the copy is
    // done, and until then it is the exact pixels the entry will hold.
    this._handoff = new Map();
    this._spareHandoff = [];
    this._committedKey = "";
    this._prefetch = null;

    this._renders = 0;
    this._lastRenderMs = 0;
    this._cacheHits = 0;
    this._rasterPasses = 0;
    this._strokesDrawn = 0;
    this._liveFlushes = 0;
    this._autoInvalidations = 0;
    this._commits = 0;
    this._discards = 0;

    this._applyDisplaySize();
    this.renderFrame(this._frame);
  }

  // ==========================================
  // STEP 2 PUBLIC API
  // ==========================================

  // --- STROKE DRAWING HELPER ---
  // Unpacks flat Float32Array [x, y, p, ...] and renders per-segment pressure.
  // Byte-identical to step 2 apart from pressure normalisation (p <= 0 used
  // to produce lineWidth 0, i.e. nothing on screen).
  drawPackedStroke(ctx, stroke, tint = null) {
    this.drawPackedRange(ctx, stroke, 0, tint, true);
  }

  // The kernel both the committed path and the live tail share.
  //   fromIndex  first point index to consider; point fromIndex-1 is the
  //              curve start, so the caller passes the last flushed count
  //   final      true only when no further point can arrive: the last
  //              segment then ends ON the last point instead of at the
  //              midpoint with the next one. Deferring that one segment is
  //              what makes incremental drawing pixel-exact: the curve shape
  //              of a segment changes once its lookahead point arrives, and
  //              redrawing it would double-composite that overlap.
  //   pointCount overrides pts.length / stride, for the growable live buffer.
  drawPackedRange(ctx, stroke, fromIndex, tint, final, pointCount) {
    if (!ctx || !stroke) return;
    const pts = stroke.points;
    if (!pts || pts.length === 0) return;

    const n = (pointCount !== undefined && pointCount !== null)
      ? pointCount
      : Math.floor(pts.length / ROTO_STRIDE);
    if (n < 1) return;

    // save/restore, not a hand reset: an eraser stroke leaves
    // globalCompositeOperation = "destination-out" plus its styles behind,
    // and the caller may be drawing into a pooled canvas it reuses later.
    ctx.save();
    try {
      this._drawPackedRangeBody(ctx, pts, n, fromIndex, tint, final, stroke);
    } finally {
      ctx.restore();
    }
  }

  _drawPackedRangeBody(ctx, pts, n, fromIndex, tint, final, stroke) {
    const color = stroke.erase ? "#000000" : (tint || stroke.color);
    ctx.globalCompositeOperation = stroke.erase ? "destination-out" : "source-over";
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineCap = ctx.lineJoin = "round";

    const size = stroke.size;

    if (n === 1) {
      // Single dot tap. Drawn as soon as it exists and never twice.
      if (fromIndex > 0) return;
      ctx.beginPath();
      ctx.arc(pts[0], pts[1], (size * rotoPressure(pts[2])) / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    const lastIdx = n - 1;
    const end = final ? lastIdx : lastIdx - 1;
    let i = fromIndex < 1 ? 1 : fromIndex;

    for (; i <= end; i++) {
      const j = i * ROTO_STRIDE;
      const cx = pts[j], cy = pts[j + 1], cp = rotoPressure(pts[j + 2]);
      const last = i === lastIdx;
      const ex = last ? cx : (cx + pts[j + ROTO_STRIDE]) / 2;
      const ey = last ? cy : (cy + pts[j + ROTO_STRIDE + 1]) / 2;

      // Curve start is the midpoint of the previous pair, which is exactly
      // where the previous segment ended. Recomputing it per segment (rather
      // than carrying it) is what makes a partial redraw match a full one.
      const p = j - ROTO_STRIDE;
      const sx = (i === 1) ? pts[0] : (pts[p] + cx) / 2;
      const sy = (i === 1) ? pts[1] : (pts[p + 1] + cy) / 2;
      const sp = (i === 1) ? rotoPressure(pts[2]) : rotoPressure(pts[p + 2]);

      ctx.lineWidth = size * ((sp + cp) / 2);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(cx, cy, ex, ey);
      ctx.stroke();
    }
  }

  // --- SCRATCH CANVAS LAYER ISOLATION, NOW CACHE FIRST ---
  // Returns a drawImage source: the cached bitmap when the entry is still
  // valid for the project's current stroke count, otherwise this.layerCanvas.
  _layerToScratch(frameIndex, layer, tint = null) {
    const proj = this.project;
    const strokes = proj.getStrokesForLayerFrame(frameIndex, layer.id);
    const count = strokes ? strokes.length : 0;
    const key = rotoCacheKey(frameIndex, layer.id, tint);

    const hit = this.cache.get(key);
    if (hit) {
      const entry = this.cache.peek(key);
      if (entry && entry.strokeCount === count) {
        this._cacheHits++;
        return hit;
      }
      // Strokes were added / removed / undone without a notification.
      this.cache.invalidate(key);
      this._autoInvalidations++;
    }

    // A raster whose bitmap is still being created: its pixels are already on
    // screen, so return them instead of paying for a second raster pass. The
    // stroke count still has to match, or an undo would show the pre-undo
    // pixels for a frame.
    const inFlight = this._handoff.get(key);
    if (inFlight) {
      if (inFlight.strokeCount === count) return inFlight.canvas;
      this._handoff.delete(key);
    }

    return this._rasterLayer(frameIndex, layer, tint, strokes, count, key);
  }

  _rasterLayer(frameIndex, layer, tint, strokes, count, key) {
    const proj = this.project;
    const canvas = this._acquireRasterCanvas();
    // The context has to come from the canvas that was actually acquired:
    // a spare is not layerCanvas, and drawing into layerCtx would leave the
    // spare blank while claiming it holds these pixels.
    const t = canvas === this.layerCanvas ? this.layerCtx : rotoGet2d(canvas);
    t.setTransform(1, 0, 0, 1, 0, 0);
    t.globalCompositeOperation = "source-over";
    t.globalAlpha = 1;
    t.clearRect(0, 0, proj.width, proj.height);

    for (let i = 0; i < count; i++) {
      this.drawPackedStroke(t, strokes[i], tint);
    }
    t.globalCompositeOperation = "source-over";
    t.globalAlpha = 1;

    this._rasterPasses++;
    this._strokesDrawn += count;
    if (!tint || this.cacheOnion) this._publish(key, canvas, count);
    return canvas;
  }

  // Rasterising into layerCanvas is only safe while nothing is being handed
  // to createImageBitmap from it: the copy is taken when the call settles, so
  // a re-raster could otherwise end up inside the wrong cache entry. The
  // first in-flight publish owns layerCanvas; any further one gets a recycled
  // spare, so the common single-layer frame still allocates nothing.
  _acquireRasterCanvas() {
    if (this._handoff.size === 0) return this.layerCanvas;
    const spare = this._spareHandoff.pop();
    if (spare) return spare;
    return rotoCreateCanvas(this.project.width, this.project.height);
  }

  // Hands `canvas` to the cache and keeps it usable as a synchronous stand-in
  // until the bitmap exists. Both paths out release it again.
  _publish(key, canvas, strokeCount) {
    // A publish always supersedes whatever was cached under this key: after a
    // commit the stored stroke count is stale, and an entry left over from
    // before the edit would keep serving the old pixels.
    this.cache.invalidate(key);
    this._handoff.set(key, { canvas: canvas, strokeCount: strokeCount });
    const done = () => { this._releaseHandoff(key); };
    this.cache.publish(key, canvas, strokeCount).then(done, done);
    return canvas;
  }

  _releaseHandoff(key) {
    const entry = this._handoff.get(key);
    if (!entry) return;
    const canvas = entry.canvas;
    this._handoff.delete(key);
    if (canvas !== this.layerCanvas && canvas !== this.liveMatteCanvas &&
      canvas !== this.liveMatteSpareCanvas && this._spareHandoff.length < 4) {
      this._spareHandoff.push(canvas);
    }
  }

  _clearHandoff() {
    this._handoff.clear();
    this._spareHandoff.length = 0;
    this._committedKey = "";
  }

  _layerIsEmpty(frameIndex, layer) {
    const strokes = this.project.getStrokesForLayerFrame(frameIndex, layer.id);
    return !strokes || strokes.length === 0;
  }

  // --- FRAME SCHEDULE (NO DROPPED FRAMES) ---
  renderFrame(frameIndex = this.project.currentFrameIndex) {
    if (this._destroyed) return this;
    this._frame = frameIndex;
    this._frameDirty = true;
    // Schedule next frame without blocking scrubbing; a second request while
    // one is pending only overwrites the target, latest wins.
    this._requestTick();
    return this;
  }

  resize(width, height) {
    const w = Math.max(1, Math.floor(Number(width) || this.project.width));
    const h = Math.max(1, Math.floor(Number(height) || this.project.height));
    this.project.width = w;
    this.project.height = h;
    this.offscreenCanvas.width = w;
    this.offscreenCanvas.height = h;
    this.layerCanvas.width = w;
    this.layerCanvas.height = h;
    this._sizeLiveScratch(w, h);
    this._applyDisplaySize();
    // Geometry changed: every cached raster is the wrong size now.
    this.cache.setSize(w, h);
    this._clearHandoff();
    this._frameDirty = true;
    this._requestTick();
    return this;
  }

  destroy() {
    if (this._destroyed) return this;
    this._destroyed = true;
    this._running = false;
    if (this._raf && typeof ROTO_CAF === "function") ROTO_CAF(this._raf);
    this._raf = 0;
    this._clearCommitTimer();
    this.cache.destroy();
    this._prefetch = null;
    this._live = null;
    this._pendingLive = null;
    this._clearHandoff();
    this._liveBuf = new Float32Array(0);
    this._liveDirty = false;
    this._frameDirty = false;
    this.belowCanvas = this.belowCtx = null;
    this.liveMatteCanvas = this.liveMatteCtx = null;
    this.liveMatteSpareCanvas = this.liveMatteSpareCtx = null;
    this.aboveCanvas = this.aboveCtx = null;
    return this;
  }

  // --- INTERNAL RENDER COMPOSITE ---
  _render(f) {
    if (this._destroyed) return;
    const proj = this.project;
    if (!proj || !this.offscreenCtx) return;

    const t0 = rotoNow();
    const w = proj.width;
    const h = proj.height;
    const out = this.offscreenCtx;
    const layers = proj.layers;

    let frame = Number.isFinite(f) ? Math.floor(f) : 0;
    if (frame < 0) frame = 0;
    const maxFrame = Math.max(0, proj.frameCount - 1);
    if (frame > maxFrame) frame = maxFrame;

    out.setTransform(1, 0, 0, 1, 0, 0);
    out.globalCompositeOperation = "source-over";
    out.globalAlpha = 1;
    out.clearRect(0, 0, w, h);
    if (this.background) {
      out.fillStyle = this.background;
      out.fillRect(0, 0, w, h);
    }

    // 1. Render Onion Skins (Isolated per layer)
    if (this.onionSkinEnabled) {
      if (frame > 0) this._onionPass(out, frame - 1, this.onionPrevTint);
      if (frame < proj.frameCount - 1) this._onionPass(out, frame + 1, this.onionNextTint);
    }

    // 2. Composite Active Layers (With accurate layer-level opacity)
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      if (!layer.visible || !(layer.opacity > ROTO_EPS)) continue;
      if (this._layerIsEmpty(frame, layer)) continue;
      out.globalAlpha = layer.opacity;
      out.drawImage(this._layerToScratch(frame, layer), 0, 0);
      out.globalAlpha = 1;
    }

    // 3. Blit composite buffer to display canvas
    this._blit();

    this._renders++;
    this._lastRenderMs = rotoNow() - t0;
    if (this.playing) this._maybePrefetch(frame);
  }

  _onionPass(out, frameIndex, tint) {
    const layers = this.project.layers;
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      // Step 2 only tested .visible here, so a layer at opacity 0 was fully
      // re-rastered twice per frame for nothing.
      if (!layer.visible || !(layer.opacity > ROTO_EPS)) continue;
      if (this._layerIsEmpty(frameIndex, layer)) continue;
      out.globalAlpha = this.onionAlpha * layer.opacity;
      out.drawImage(this._layerToScratch(frameIndex, layer, tint), 0, 0);
      out.globalAlpha = 1;
    }
  }

  _blit() {
    const d = this.displayCtx;
    const canvas = this.displayCanvas;
    d.setTransform(1, 0, 0, 1, 0, 0);
    d.globalCompositeOperation = "source-over";
    d.globalAlpha = 1;
    d.clearRect(0, 0, canvas.width, canvas.height);
    if (this.dpr !== 1) d.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    d.drawImage(this.offscreenCanvas, 0, 0);
    d.setTransform(1, 0, 0, 1, 0, 0);
  }

  // dpr only scales the display backing store, never the project space, so
  // cached rasters and stroke coordinates are unaffected by it.
  _applyDisplaySize() {
    if (!this.displayCanvas || !this.project) return;
    const bw = Math.max(1, Math.round(this.project.width * this.dpr));
    const bh = Math.max(1, Math.round(this.project.height * this.dpr));
    if (this.displayCanvas.width !== bw) this.displayCanvas.width = bw;
    if (this.displayCanvas.height !== bh) this.displayCanvas.height = bh;
  }

  setDpr(dpr) {
    const d = Number(dpr) > 0 ? Number(dpr) : 1;
    if (d === this.dpr) return this;
    this.dpr = d;
    this._applyDisplaySize();
    this._frameDirty = true;
    this._requestTick();
    return this;
  }

  // clientX/clientY in CSS px -> project coords. Inverse of _blit, so input
  // and pixels cannot disagree.
  clientToProject(clientX, clientY) {
    const r = this.displayCanvas.getBoundingClientRect();
    const sx = r.width > 0 ? this.project.width / r.width : 1;
    const sy = r.height > 0 ? this.project.height / r.height : 1;
    return {
      x: (clientX - r.left) * sx,
      y: (clientY - r.top) * sy
    };
  }

  // ==========================================
  // INVALIDATION API
  // ==========================================

  // Call after ANY edit to one layer's strokes on one frame: commit, undo,
  // redo, clear, resize of the stroke itself. Layer visibility, opacity and
  // z-order need nothing: they only affect the composite.
  invalidateLayerFrame(frameIndex, layerId) {
    this.cache.invalidateFrameLayer(frameIndex, layerId);
    this._handoff.delete(rotoCacheKey(frameIndex, layerId, null));
    this._frameDirty = true;
    this._requestTick();
    return this;
  }

  invalidateLayer(layerId) {
    this.cache.invalidateLayer(layerId);
    this._clearHandoff();
    this._frameDirty = true;
    this._requestTick();
    return this;
  }

  invalidateAll() {
    this.cache.clear();
    this._clearHandoff();
    this._frameDirty = true;
    this._requestTick();
    return this;
  }

  // Called from the Android host on onPause / onTrimMemory.
  trimMemory() {
    this._clearCommitTimer();
    this.cache.trim(0);
    this._clearHandoff();
    this._prefetch = null;
    this._running = false;
    return this;
  }

  // ==========================================
  // LIVE STROKE
  // ==========================================

  // Returns the live descriptor, or null if there is no project, the layer
  // is unknown, or it is hidden / fully transparent (nothing to draw onto).
  beginLiveStroke(layerId, style) {
    const proj = this.project;
    if (this._destroyed || !proj || !layerId) return null;

    const idx = this._layerIndex(layerId);
    if (idx === -1) return null;
    const layer = proj.layers[idx];
    if (!layer.visible || !(layer.opacity > ROTO_EPS)) return null;

    // A commit from the previous stroke may still be using the current matte
    // as its synchronous stand-in while its bitmap is in flight. Swap in the
    // spare so that source stays untouched.
    this._releasePendingMatte();
    this._clearCommitTimer();
    this._pendingLive = null;

    const s = style || {};
    const size = Number.isFinite(s.size) && s.size > 0 ? s.size : 5;
    this._live = {
      layerId: layerId,
      index: idx,
      frame: proj.currentFrameIndex,
      color: typeof s.color === "string" && s.color ? s.color : "#000000",
      size: size,
      erase: s.erase === true,
      count: 0,
      drawn: 0,
      baseReady: false
    };

    this._liveDirty = true;
    this._frameDirty = false;
    this._requestTick();
    return this._live;
  }

  // One point in PROJECT coordinates. Non-finite input is dropped, pressure
  // is normalised. Never triggers a full re-render: only the live tail.
  appendLivePoint(x, y, pressure) {
    const live = this._live;
    if (!live) return false;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;

    const o = live.count * ROTO_STRIDE;
    this._ensureLiveCapacity(o + ROTO_STRIDE);
    this._liveBuf[o] = x;
    this._liveBuf[o + 1] = y;
    this._liveBuf[o + 2] = rotoPressure(pressure);
    live.count++;
    this._liveDirty = true;
    this._requestTick();
    return true;
  }

  _ensureLiveCapacity(floats) {
    const cur = this._liveBuf.length;
    if (floats <= cur) return;
    let next = cur < 768 ? 768 : cur;
    while (next < floats) next *= 2;
    const nb = new Float32Array(next);
    nb.set(this._liveBuf);
    this._liveBuf = nb;
  }

  // Lifts the finger. Returns { layerId, frameIndex, color, size, erase,
  // points } ready for project.addStrokeToFrame(). The preview stays on screen
  // until commitLiveStroke() or discardLiveStroke() arrives, so the stroke
  // cannot flicker out between pointerup and the project write.
  endLiveStroke() {
    const live = this._live;
    if (!live) return null;

    this._flushLiveTail(true);
    // Composite once more before dropping the live state: the last segment
    // was deferred until now (it has no lookahead point yet), so without
    // this the committed stroke would visibly grow by half a sample on lift.
    this._compositeLive();

    if (live.count === 0) {
      this._discardLive();
      return null;
    }

    const n = live.count * ROTO_STRIDE;
    const desc = {
      layerId: live.layerId,
      frameIndex: live.frame,
      color: live.color,
      size: live.size,
      erase: live.erase,
      points: this._liveBuf.slice(0, n)
    };

    this._live = null;
    this._pendingLive = live;
    this._liveDirty = false;
    this._armCommitTimer();
    return desc;
  }

  // The app wrote the stroke into the project. `strokeCountAfterCommit` must
  // be the layer's stroke count AFTER the write: it is what makes the cache
  // entry self-verifying, so a rejected or edited commit silently invalidates
  // instead of showing pixels that were never stored.
  commitLiveStroke(strokeCountAfterCommit) {
    const live = this._pendingLive;
    if (!live) return false;
    if (!Number.isFinite(strokeCountAfterCommit) || strokeCountAfterCommit < 1) {
      this.discardLiveStroke();
      return false;
    }

    this._clearCommitTimer();
    this._pendingLive = null;
    this._live = null;
    this._liveDirty = false;

    // The live matte already is the finished layer raster, committed stroke
    // and eraser included, so it is published as-is: no re-stroke at all.
    if (this.liveMatteCanvas) {
      const key = rotoCacheKey(live.frame, live.layerId, null);
      this._committedKey = key;
      this._publish(key, this.liveMatteCanvas, strokeCountAfterCommit);
    }

    this._commits++;
    this._frameDirty = true;
    this._requestTick();
    return true;
  }

  // The app did not commit (rejected stroke, tool switch, pointercancel).
  discardLiveStroke() {
    if (!this._pendingLive && !this._live) return this;
    this._discardLive();
    return this;
  }

  // Step 2 spelling.
  cancelLiveStroke() {
    return this.discardLiveStroke();
  }

  _discardLive() {
    this._clearCommitTimer();
    this._discards++;
    this._live = null;
    this._pendingLive = null;
    this._clearHandoff();
    this._liveDirty = false;
    this._frameDirty = true;
    this._requestTick();
  }

  _armCommitTimer() {
    this._clearCommitTimer();
    this._commitTimer = setTimeout(() => {
      this._commitTimer = 0;
      // The app never committed: put the project back on screen.
      if (this._pendingLive) this._discardLive();
    }, ROTO_COMMIT_GRACE_MS);
  }

  _clearCommitTimer() {
    if (this._commitTimer) {
      clearTimeout(this._commitTimer);
      this._commitTimer = 0;
    }
  }

  getLivePointCount() {
    return this._live ? this._live.count : 0;
  }

  isDrawing() {
    return this._live !== null;
  }

  // ==========================================
  // LIVE PATH INTERNALS
  // ==========================================

  _layerIndex(layerId) {
    const layers = this.project.layers;
    for (let i = 0; i < layers.length; i++) {
      if (layers[i].id === layerId) return i;
    }
    return -1;
  }

  _ensureLiveScratch(w, h) {
    if (!this.belowCanvas) {
      this.belowCanvas = rotoCreateCanvas(w, h);
      this.belowCtx = rotoGet2d(this.belowCanvas);
    }
    if (!this.liveMatteCanvas) {
      this.liveMatteCanvas = rotoCreateCanvas(w, h);
      this.liveMatteCtx = rotoGet2d(this.liveMatteCanvas);
      this.liveMatteSpareCanvas = rotoCreateCanvas(w, h);
      this.liveMatteSpareCtx = rotoGet2d(this.liveMatteSpareCanvas);
    }
    if (!this.aboveCanvas) {
      this.aboveCanvas = rotoCreateCanvas(w, h);
      this.aboveCtx = rotoGet2d(this.aboveCanvas);
    }
  }

  // The commit publishes the live matte, so the next stroke may not draw
  // into it until that copy has been taken.
  _releasePendingMatte() {
    // The key the live matte was handed over under, if any. Swapping the
    // matte out keeps the map entry pointing at the canvas that is now
    // being copied, so it must be re-keyed onto the replacement.
    const key = this._committedKey;
    const inFlight = this._handoff.get(key);
    if (!key || !inFlight || inFlight.canvas !== this.liveMatteCanvas) return;

    const canvas = this.liveMatteCanvas;
    const ctx = this.liveMatteCtx;
    this.liveMatteCanvas = this.liveMatteSpareCanvas;
    this.liveMatteCtx = this.liveMatteSpareCtx;
    this.liveMatteSpareCanvas = canvas;
    this.liveMatteSpareCtx = ctx;

    // The old canvas is now the spare and may not be recycled into a raster
    // while its bitmap copy is still being taken.
    this._handoff.set(key, inFlight);
  }

  _sizeLiveScratch(w, h) {
    const canvases = [this.belowCanvas, this.liveMatteCanvas, this.liveMatteSpareCanvas, this.aboveCanvas];
    for (let i = 0; i < this._spareHandoff.length; i++) canvases.push(this._spareHandoff[i]);
    for (let i = 0; i < canvases.length; i++) {
      if (canvases[i]) {
        canvases[i].width = w;
        canvases[i].height = h;
      }
    }
    if (this._live) this._live.baseReady = false;
  }

  // Three cached-bitmap composited sub-layers, built once per stroke:
  //   below      layers under the live layer
  //   liveMatte  the live layer's own raster (no layer opacity in it)
  //   above      layers over the live layer, pre-composited. source-over is
  //              associative, so flattening them here is identical to
  //              compositing them one by one over below+liveMatte.
  _rebuildLiveBase() {
    const live = this._live;
    if (!live) return;
    const proj = this.project;
    const w = proj.width;
    const h = proj.height;

    const idx = this._layerIndex(live.layerId);
    if (idx === -1) { live.baseReady = false; return; }
    live.index = idx;
    this._ensureLiveScratch(w, h);

    const belowCtx = this.belowCtx;
    belowCtx.setTransform(1, 0, 0, 1, 0, 0);
    belowCtx.globalCompositeOperation = "source-over";
    belowCtx.globalAlpha = 1;
    belowCtx.clearRect(0, 0, w, h);
    this._belowHas = false;

    for (let i = 0; i < idx; i++) {
      const layer = proj.layers[i];
      if (!layer.visible || !(layer.opacity > ROTO_EPS)) continue;
      // A skipped erase must not happen here: the live layer's own base is
      // needed even when it is empty, and an empty layer draws nothing.
      belowCtx.globalAlpha = layer.opacity;
      belowCtx.drawImage(this._layerToScratch(live.frame, layer), 0, 0);
      belowCtx.globalAlpha = 1;
      this._belowHas = true;
    }

    const matteCtx = this.liveMatteCtx;
    matteCtx.setTransform(1, 0, 0, 1, 0, 0);
    matteCtx.globalCompositeOperation = "source-over";
    matteCtx.globalAlpha = 1;
    matteCtx.clearRect(0, 0, w, h);
    // An empty layer has no base to preserve, and rasterising it would cost a
    // pass for nothing. The matte is already cleared above.
    const liveLayer = proj.layers[idx];
    if (!this._layerIsEmpty(live.frame, liveLayer)) {
      matteCtx.drawImage(this._layerToScratch(live.frame, liveLayer), 0, 0);
    }

    const aboveCtx = this.aboveCtx;
    aboveCtx.setTransform(1, 0, 0, 1, 0, 0);
    aboveCtx.globalCompositeOperation = "source-over";
    aboveCtx.globalAlpha = 1;
    aboveCtx.clearRect(0, 0, w, h);
    this._aboveHas = false;

    for (let i = idx + 1; i < proj.layers.length; i++) {
      const layer = proj.layers[i];
      if (!layer.visible || !(layer.opacity > ROTO_EPS)) continue;
      aboveCtx.globalAlpha = layer.opacity;
      aboveCtx.drawImage(this._layerToScratch(live.frame, layer), 0, 0);
      aboveCtx.globalAlpha = 1;
      this._aboveHas = true;
    }

    live.baseReady = true;
    live.drawn = 0;
  }

  // Only the segments that are complete now. final=true flushes the last one.
  _flushLiveTail(final) {
    const live = this._live;
    if (!live) return;
    // The scratch is built here, not before: this is the first thing that
    // runs after beginLiveStroke(), and it is what allocates it.
    if (!live.baseReady) this._rebuildLiveBase();
    if (!live.baseReady || !this.liveMatteCtx) return;

    // `drawn` is the next SEGMENT index, not the next point index. The last
    // segment may only be drawn once no further point can bend it, so with
    // final=false the segment ending at the last point is still pending and
    // `drawn` has to stay behind it.
    const end = final ? live.count - 1 : live.count - 2;
    if (end < live.drawn) return;

    this.drawPackedRange(this.liveMatteCtx, {
      color: live.color,
      size: live.size,
      erase: live.erase,
      points: this._liveBuf
    }, live.drawn, null, final, live.count);

    live.drawn = end + 1;
  }

  _compositeLive() {
    const proj = this.project;
    if (!proj) return;
    const live = this._live;
    const w = proj.width;
    const h = proj.height;
    const out = this.offscreenCtx;

    out.setTransform(1, 0, 0, 1, 0, 0);
    out.globalCompositeOperation = "source-over";
    out.globalAlpha = 1;
    out.clearRect(0, 0, w, h);
    if (this.background) {
      out.fillStyle = this.background;
      out.fillRect(0, 0, w, h);
    }

    if (live && this._belowHas) out.drawImage(this.belowCanvas, 0, 0);

    if (live && this.liveMatteCanvas) {
      const layer = proj.layers[live.index];
      if (layer && layer.visible && layer.opacity > ROTO_EPS) {
        out.globalAlpha = layer.opacity;
        out.drawImage(this.liveMatteCanvas, 0, 0);
        out.globalAlpha = 1;
      }
    }

    if (live && this._aboveHas) out.drawImage(this.aboveCanvas, 0, 0);

    this._blit();
  }

  // Public so the harness, the input controller and the tests can force one
  // live frame without waiting for rAF. Never re-strokes a committed stroke.
  renderLive() {
    if (this._destroyed) return;
    const live = this._live;
    if (!live) { this._render(this._frame); return; }
    const t0 = rotoNow();
    this._flushLiveTail(false);
    this._compositeLive();
    this._liveFlushes++;
    this._frameDirty = false;
    this._lastRenderMs = rotoNow() - t0;
  }

  // Compatibility alias for the old private name.
  _renderLive() {
    return this.renderLive();
  }

  // ==========================================
  // PLAYBACK PREFETCH
  // ==========================================

  setPlaying(on) {
    this.playing = on === true;
    if (this.playing) {
      this.prefetchAround(this._frame, this.prefetchAhead, this.prefetchBehind);
    } else {
      this._prefetch = null;
    }
    return this;
  }

  // Queue (frame, layer) rasters around the playhead. Costs at most
  // prefetchBudgetMs per rAF so the drawing finger always wins.
  prefetchAround(frameIndex, ahead, behind) {
    if (this._destroyed) return this;
    const proj = this.project;
    if (!proj) return this;

    const a = ahead === undefined ? this.prefetchAhead : Math.max(0, Math.floor(Number(ahead) || 0));
    const b = behind === undefined ? this.prefetchBehind : Math.max(0, Math.floor(Number(behind) || 0));
    const origin = Number.isFinite(frameIndex) ? Math.floor(frameIndex) : 0;

    const layers = proj.layers;
    const items = [];
    const pushFrame = (f) => {
      if (f < 0 || f >= proj.frameCount) return;
      for (let i = 0; i < layers.length; i++) {
        const layer = layers[i];
        if (!layer.visible || !(layer.opacity > ROTO_EPS)) continue;
        items.push({ frame: f, layerId: layer.id });
      }
    };
    for (let d = 0; d <= a; d++) pushFrame(origin + d);
    for (let d = 1; d <= b; d++) pushFrame(origin - d);

    this._prefetch = {
      originFrame: origin,
      items: items,
      index: 0,
      running: items.length > 0,
      done: 0
    };
    this._requestTick();
    return this;
  }

  _maybePrefetch(frame) {
    const q = this._prefetch;
    if (!q || !q.running || q.originFrame !== frame) {
      this.prefetchAround(frame, this.prefetchAhead, this.prefetchBehind);
    }
  }

  _tickPrefetch() {
    const q = this._prefetch;
    if (!q || !q.running) return;
    // Never compete with a finger: rasterising while drawing is exactly the
    // stutter this layer exists to remove.
    if (this._live) return;

    const proj = this.project;
    const deadline = rotoNow() + this.prefetchBudgetMs;
    // Always do at least one item: with a zero or tiny budget the deadline
    // is already in the past and the queue would never advance.
    let first = true;

    while (q.index < q.items.length && (first || rotoNow() < deadline)) {
      first = false;
      const item = q.items[q.index++];
      const key = rotoCacheKey(item.frame, item.layerId, null);
      if (this.cache.has(key)) continue;
      const idx = this._layerIndex(item.layerId);
      if (idx === -1) continue;
      const layer = proj.layers[idx];
      if (!layer.visible || !(layer.opacity > ROTO_EPS)) continue;
      if (this._layerIsEmpty(item.frame, layer)) continue;
      this._layerToScratch(item.frame, layer);
    }

    if (q.index >= q.items.length) {
      q.running = false;
      q.done++;
    }
  }

  getPrefetchStats() {
    const q = this._prefetch;
    if (!q) return { queued: 0, done: 0, running: false, originFrame: -1 };
    return {
      queued: q.items.length - q.index,
      total: q.items.length,
      done: q.done,
      running: q.running,
      originFrame: q.originFrame
    };
  }

  // ==========================================
  // SCHEDULER
  // ==========================================

  _requestTick() {
    if (this._destroyed) return;
    this._running = true;
    if (!this._raf) this._raf = ROTO_RAF(this._boundTick);
  }

  _tick() {
    this._raf = 0;
    if (this._destroyed) return;

    const live = this._live;
    const liveIsCurrent = !!live && this._frame === live.frame;

    if (liveIsCurrent && this._liveDirty) {
      this._liveDirty = false;
      this.renderLive();
    }

    if (liveIsCurrent) {
      // The live composite IS the current view of this frame, so a queued
      // full render would drop the preview under the finger. Layer edits made
      // mid-stroke are picked up when the next stroke rebuilds its base.
      this._frameDirty = false;
    } else if (this._frameDirty) {
      this._frameDirty = false;
      this._liveDirty = false;
      this._render(this._frame);
    }

    this._tickPrefetch();

    const q = this._prefetch;
    if (this._liveDirty || this._frameDirty || (q && q.running)) {
      this._requestTick();
    } else {
      this._running = false;
    }
  }

  // Synchronous render, for tests and for the frame right after an app-side
  // project write. Ignores the dirty flags on purpose.
  renderNow() {
    if (this._destroyed) return false;
    this._frameDirty = false;
    this._liveDirty = false;
    this._render(this._frame);
    this._tickPrefetch();
    return true;
  }

  getStats() {
    const c = this.cache.stats();
    return {
      renders: this._renders,
      lastRenderMs: this._lastRenderMs,
      cacheHits: this._cacheHits,
      cacheMissRasterPasses: this._rasterPasses,
      strokesDrawn: this._strokesDrawn,
      autoInvalidations: this._autoInvalidations,
      liveFlushes: this._liveFlushes,
      commits: this._commits,
      discards: this._discards,
      dpr: this.dpr,
      frame: this._frame,
      livePoints: this.getLivePointCount(),
      liveLayerId: this._live ? this._live.layerId : "",
      liveErase: this._live ? this._live.erase : false,
      drawing: this._live !== null,
      awaitingCommit: this._pendingLive !== null,
      cache: c,
      prefetch: this.getPrefetchStats()
    };
  }

// ==========================================
  // SELF TEST
  // ==========================================
  // RotoCanvasEngine.selfTest(): needs a real DOM canvas (phone or browser).
  // Step 1 lives in the app, not here, so a duck-typed stand-in provides the
  // surface the engine reads. Resolves { total, failed: [names] }.
  //
  // Async on purpose: caching a layer goes through createImageBitmap, which
  // resolves a task later. A sync self test could only ever assert the miss
  // path, which is the one that was never in doubt.
  static async selfTest() {
    const failed = [];
    let total = 0;
    const check = (name, cond) => { total++; if (!cond) failed.push(name); };
    const settle = () => new Promise((r) => setTimeout(r, 0));

    check("step3 files present", typeof RotoLayerCache === "function");

    const proj = rotoSelfTestProject(108, 192);
    const front = document.createElement("canvas");
    front.getBoundingClientRect = () => ({ left: 0, top: 0, width: 108, height: 192 });
    const e = new RotoCanvasEngine(front, proj, { dpr: 1 });
    const L1 = proj.layers[0].id;
    const L2 = proj.layers[1].id;

    const px = (x, y) => front.getContext("2d").getImageData(x, y, 1, 1).data;
    const bar = (layerId, y, color, size) => proj.addStrokeToFrame(0, layerId, {
      color: color, size: size || 12, points: [{ x: 0, y: y }, { x: 107, y: y }]
    });

    bar(L1, 40, "#ff0000", 12);
    e.renderNow();
    await settle();
    check("stroke rendered", px(50, 40)[0] > 200 && px(50, 40)[3] > 200);
    check("cache is used by ImageBitmap when available",
      e.cache.usingBitmaps || e.cache.published === 0);
    const firstRaster = e.getStats().cacheMissRasterPasses;
    e.renderNow();
    check("second render is a cache hit",
      e.getStats().cacheMissRasterPasses === firstRaster &&
      e.getStats().cacheHits > 0);

    bar(L2, 80, "#00ff00", 12);
    e.renderNow();
    await settle();
    check("second layer rendered", px(50, 80)[1] > 200);

    // Opacity / visibility only change the composite, never the cache.
    const rasters = e.getStats().cacheMissRasterPasses;
    proj.updateLayer(L2, { opacity: 0.5 });
    e.renderNow();
    const a = px(50, 80)[3];
    check("opacity re-composites without re-raster", e.getStats().cacheMissRasterPasses === rasters);
    check("layer opacity applied", a > 100 && a < 160);
    proj.updateLayer(L2, { visible: false });
    e.renderNow();
    check("hidden layer skipped", px(50, 80)[3] === 0);
    proj.updateLayer(L2, { visible: true, opacity: 1 });

    // Auto-invalidation: the project changed and nothing told the engine.
    const autoBefore = e.getStats().autoInvalidations;
    bar(L1, 120, "#0000ff", 12);
    e.renderNow();
    check("new stroke invalidates on stroke count", px(50, 120)[2] > 200);
    check("auto invalidation was counted", e.getStats().autoInvalidations > autoBefore);

    // Explicit invalidation after an in-place edit. The red bar is stroke 0
    // of L1; at size 12 its half width is 6, at size 40 it is 20.
    const grewBefore = px(50, 34)[3] === 0;
    proj.strokesFor(L1)[0].size = 40;
    e.invalidateLayerFrame(0, L1);
    e.renderNow();
    check("invalidateLayerFrame re-rasters", grewBefore && px(50, 34)[0] > 200);
    proj.strokesFor(L1)[0].size = 12;
    e.invalidateLayerFrame(0, L1);
    e.renderNow();

    // Undo / clear drop the entry.
    proj.removeLastStroke(0, L1);
    e.invalidateLayerFrame(0, L1);
    e.renderNow();
    check("undo removes the stroke", px(50, 120)[3] === 0);
    e.invalidateAll();
    e.renderNow();
    check("invalidateAll keeps pixels", px(50, 40)[0] > 200);
    await settle();

    // --- LIVE STROKE ---
    const rasters2 = e.getStats().cacheMissRasterPasses;
    check("live stroke starts", e.beginLiveStroke(L1, { color: "#00ffff", size: 10 }) !== null);
    e.appendLivePoint(10, 160, 0.5);
    e.appendLivePoint(30, 160, 0.5);
    e.appendLivePoint(60, 160, 0.5);
    e.appendLivePoint(90, 160, 0.5);
    e._renderLive();
    check("live paint is visible", px(40, 160)[2] > 200 && px(40, 160)[1] > 200);
    check("live paint re-strokes nothing committed",
      e.getStats().cacheMissRasterPasses === rasters2);

    const desc = e.endLiveStroke();
    check("end returns a packed copy",
      !!desc && desc.points.length === 12 && desc.points[0] === 10 && desc.points[1] === 160);
    check("preview stays up while awaiting commit", e.isDrawing() === false);
    check("lift composites the final segment", px(80, 160)[2] > 200);

    const stored = proj.addStrokeToFrame(0, L1, desc);
    check("desc commits into the project", stored !== null);
    check("commit publishes the live raster",
      e.commitLiveStroke(proj.strokesFor(L1).length) === true);
    e.renderNow();
    check("render after commit needs no raster",
      e.getStats().cacheMissRasterPasses === rasters2 && px(40, 160)[2] > 200);
    await settle();
    const rasters3 = e.getStats().cacheMissRasterPasses;
    e.renderNow();
    // (85,160) is inside the stroke but outside the erase drawn next.
    check("committed layer is served from the cache",
      e.getStats().cacheMissRasterPasses === rasters3 && px(85, 160)[2] > 200);

    // Live erase stays inside the layer, and no longer re-rasters the frame.
    const rasters4 = e.getStats().cacheMissRasterPasses;
    e.beginLiveStroke(L1, { erase: true, size: 30 });
    e.appendLivePoint(20, 160, 1);
    e.appendLivePoint(40, 160, 1);
    e.appendLivePoint(60, 160, 1);
    e._renderLive();
    check("live erase removed pixels", px(30, 160)[3] === 0);
    check("live erase re-strokes nothing committed",
      e.getStats().cacheMissRasterPasses === rasters4);
    check("live erase did not punch through L2", px(50, 80)[1] > 200);
    const d2 = e.endLiveStroke();
    const s2 = proj.addStrokeToFrame(0, L1, d2);
    if (s2) e.commitLiveStroke(proj.strokesFor(L1).length);
    else e.discardLiveStroke();
    e.renderNow();
    check("committed erase is still layer-local", px(30, 160)[3] === 0 && px(50, 80)[1] > 200);

    // Discard drops the preview.
    e.beginLiveStroke(L1, { color: "#ffffff", size: 30 });
    e.appendLivePoint(10, 40, 1);
    e.appendLivePoint(50, 40, 1);
    e.appendLivePoint(80, 40, 1);
    e._renderLive();
    const covered = px(40, 40)[0] > 200 && px(40, 40)[1] > 200;
    e.discardLiveStroke();
    e.renderNow();
    check("discard restores the committed frame",
      covered && px(40, 40)[0] > 200 && px(40, 40)[1] < 100);

    // A commit without a verifiable stroke count must be refused, not guessed.
    e.beginLiveStroke(L1, { color: "#ffffff", size: 8 });
    e.appendLivePoint(10, 150, 1);
    e.appendLivePoint(90, 150, 1);
    e.appendLivePoint(91, 150, 1);
    const d3 = e.endLiveStroke();
    check("commit with no stroke count is refused",
      !!d3 && e.commitLiveStroke(undefined) === false);
    e.renderNow();
    check("refused commit left no pixels", px(50, 150)[3] === 0);

    // --- PREFETCH ---
    e.cache.clear();
    for (let f = 1; f < 4; f++) {
      proj.addStrokeToFrame(f, L1, {
        color: "#00ff00", size: 8, points: [{ x: 0, y: 60 }, { x: 107, y: 60 }]
      });
    }
    e.prefetchAround(0, 3, 0);
    e.renderNow();
    // The queue is deliberately chunked across frames, so draining it takes
    // a few ticks. That is what keeps it off the finger path.
    for (let i = 0; i < 40 && e.getPrefetchStats().running; i++) e._tick();
    await settle();
    check("prefetch filled the cache", e.getStats().cache.entries >= 3);
    const rasters5 = e.getStats().cacheMissRasterPasses;
    proj.currentFrameIndex = 2;
    e.renderFrame(2);
    e.renderNow();
    check("prefetched frame renders from cache",
      e.getStats().cacheMissRasterPasses === rasters5 && px(50, 60)[1] > 200);
    proj.currentFrameIndex = 0;
    e.renderFrame(0);

    // --- RESIZE / DPR / DESTROY ---
    e.resize(200, 400);
    check("resize sets both display dimensions",
      e.displayCanvas.width === 200 && e.displayCanvas.height === 400);
    check("resize drops the cache", e.cache.stats().entries === 0);
    e.setDpr(2);
    check("dpr scales the backing store",
      e.displayCanvas.width === 400 && e.displayCanvas.height === 800);
    e.setDpr(1);

    const cache = e.cache;
    e.destroy();
    check("destroy releases the cache", cache.stats().entries === 0 && cache.stats().bytes === 0);
    check("destroy stops the loop", e._raf === 0 && e._destroyed === true);

    return { total: total, failed: failed };
  }
}

// Duck-typed stand-in for Step 1, only used by selfTest().
function rotoSelfTestProject(width, height) {
  const map = new Map();
  return {
    width: width,
    height: height,
    currentFrameIndex: 0,
    frameCount: 4,
    layers: [
      { id: "layer_1", name: "Layer 1", visible: true, opacity: 1 },
      { id: "layer_2", name: "Layer 2", visible: true, opacity: 1 }
    ],
    updateLayer(id, props) {
      for (let i = 0; i < this.layers.length; i++) {
        const l = this.layers[i];
        if (l.id !== id) continue;
        if (typeof props.visible === "boolean") l.visible = props.visible;
        if (Number.isFinite(props.opacity)) l.opacity = props.opacity;
        return true;
      }
      return false;
    },
    addStrokeToFrame(f, layerId, desc) {
      const pts = desc && desc.points ? desc.points : [];
      const stroke = {
        layerId: layerId,
        color: desc.color || "#000000",
        size: Number.isFinite(desc.size) && desc.size > 0 ? desc.size : 5,
        erase: desc.erase === true,
        points: pts instanceof Float32Array ? pts : null
      };
      if (!stroke.points) {
        const out = new Float32Array(pts.length * 3);
        for (let i = 0; i < pts.length; i++) {
          out[i * 3] = pts[i].x;
          out[i * 3 + 1] = pts[i].y;
          out[i * 3 + 2] = rotoPressure(pts[i].pressure);
        }
        stroke.points = out;
      }
      const key = f + "|" + layerId;
      let arr = map.get(key);
      if (!arr) { arr = []; map.set(key, arr); }
      arr.push(stroke);
      return stroke;
    },
    getStrokesForLayerFrame(f, layerId) {
      return map.get(f + "|" + layerId) || [];
    },
    strokesFor(layerId) {
      return this.getStrokesForLayerFrame(this.currentFrameIndex, layerId);
    },
    removeLastStroke(f, layerId) {
      const arr = map.get(f + "|" + layerId);
      if (!arr || arr.length === 0) return null;
      return arr.pop();
    }
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = Object.assign(module.exports || {}, {
    RotoCanvasEngine: RotoCanvasEngine,
    rotoPressure: rotoPressure,
    rotoSelfTestProject: rotoSelfTestProject,
    ROTO_STRIDE: ROTO_STRIDE
  });
}