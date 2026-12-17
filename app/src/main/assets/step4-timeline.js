// ==========================================
// STEP 4: ROTOSTUDIO TIMELINE
// Frame navigation, the playback clock and frame-count editing on top of the
// shipping engine. Classic script, no libraries, hangs off `window` exactly as
// step1-data.js does (ES modules are blocked over file:// in a WebView).
//
// STEP 1 SURFACE USED -- public only
//   frameCount, currentFrameIndex      fields
//   setFrame(i)          -> truthy | false
//   setFrameCount(n)     -> frameCount
// Step 1 has NO insert / delete / duplicate frame API, so this file offers
// none: appendFrame() is the only edit, and it appends at the end. Inserting
// or deleting at an index would have to shift every later frame's strokes,
// which the public API cannot do (the stroke map is private), and reaching
// into it would break the moment the real Step 1 build replaces the stand-in.
//
// ENGINE SURFACE USED -- RotoCanvasEngine (step3-canvas-engine.js)
//   renderFrame(i)             schedule the frame to be shown
//   setPlaying(on)             from here on, prefetch follows the playhead
//   prefetchAround(f, a, b)    warm the rasters playback is about to need
// This file never calls invalidateLayerFrame / invalidateAll, and that is not
// an oversight: appending does not move any existing frame's index, so every
// cached layer raster is still the right pixels, and moving the playhead never
// invalidates anything either -- a cached raster does not care which frame is
// on screen. Only an edit to a *layer's strokes on a frame* needs a drop, and
// this file makes none.
//
// WebView floor: Chrome 55. No ??, no ?., no ||= , no object spread, no class
// fields, no optional catch binding, no trailing commas in argument lists.
// ==========================================

// How many frames one tick may catch up on. Bounds the damage after a stall
// while still letting a 60fps timeline keep up on a 60Hz display.
const ROTO_TIMELINE_MAX_STEPS = 4;

class RotoTimeline {
  // controller is optional and only `controller.isDrawing` is ever read; pass
  // the RotoInputController so playback yields to a finger on the glass.
  constructor(project, engine, controller, opts) {
    const o = opts || {};
    this.project = project;
    this.engine = engine;
    this.controller = controller || null;

    this.onChange = typeof o.onChange === "function" ? o.onChange : null;

    this._fps = 24;
    this._loop = o.loop === true;
    this._lockFrameCount = o.lockFrameCount === true;
    this._playing = false;
    this._raf = 0;
    this._lastAdvance = 0;
    this._acc = 0;
    this._destroyed = false;

    // undefined means "let the engine use its own prefetchAhead/prefetchBehind".
    this._prefetchAhead = o.prefetchAhead === undefined
      ? undefined : Math.max(0, Math.floor(Number(o.prefetchAhead) || 0));
    this._prefetchBehind = o.prefetchBehind === undefined
      ? undefined : Math.max(0, Math.floor(Number(o.prefetchBehind) || 0));

    this._boundTick = this._tick.bind(this);
    this.setFps(o.fps === undefined ? 24 : o.fps);
  }

  // --- STATE ---

  get frame() { return this.project.currentFrameIndex; }
  get frameCount() { return this.project.frameCount; }
  get fps() { return this._fps; }
  get loop() { return this._loop; }
  get lockFrameCount() { return this._lockFrameCount; }
  get isPlaying() { return this._playing; }

  setFps(n) {
    // A non-finite rate is refused rather than guessed: 1000/NaN is NaN, and
    // `dt >= NaN` is false, so a NaN fps would silently freeze playback
    // instead of throwing.
    const v = Number(n);
    if (!Number.isFinite(v)) return false;
    this._fps = Math.max(1, Math.min(60, Math.round(v)));
    return true;
  }

  setLoop(on) { this._loop = on === true; return this._loop; }

  // --- NAVIGATION ---

  // Step 1 validates the index itself, but it *refuses* an out-of-range one.
  // A timeline that refused too would make nextFrame() a no-op at the last
  // frame instead of a clamp, so the range is clamped here and the project is
  // only asked to move inside it.
  setFrame(i) {
    if (this._destroyed) return false;
    // Number(null) and Number("") are both 0, so a caller that forgot to pass
    // an index would silently jump to the first frame instead of being told.
    if (i === null || i === undefined || i === "") return false;
    const v = Number(i);
    if (!Number.isFinite(v)) return false;
    const last = this.frameCount - 1;
    let f = Math.floor(v);
    if (f < 0) f = 0;
    if (f > last) f = last;

    if (typeof this.project.setFrame === "function") {
      if (!this.project.setFrame(f)) return false;
    } else {
      this.project.currentFrameIndex = f;
    }
    this.engine.renderFrame(f);
    this._changed();
    return true;
  }

  nextFrame() { return this.setFrame(this.frame + 1); }
  prevFrame() { return this.setFrame(this.frame - 1); }

  // --- PLAYBACK ---

  play() {
    if (this._destroyed || this._playing) return false;
    if (typeof requestAnimationFrame !== "function") return false;
    // Starting under the finger would put the playhead somewhere else while
    // the stroke is still landing on the frame that was showing at pointerdown.
    if (this._isDrawing()) return false;

    this._playing = true;
    this._lastAdvance = this._now();
    this._acc = 0;
    this.engine.setPlaying(true);
    // setPlaying(true) already primes the queue; asking again is idempotent and
    // makes the caller's intent explicit at the one moment the playhead is
    // known. From here on the engine re-primes itself as the frame changes.
    this.engine.prefetchAround(this.frame, this._prefetchAhead, this._prefetchBehind);
    this._changed();
    this._raf = requestAnimationFrame(this._boundTick);
    return true;
  }

  pause() {
    if (!this._playing) return false;
    this._playing = false;
    this._stopRaf();
    this.engine.setPlaying(false);
    this._changed();
    return true;
  }

  togglePlay() { return this._playing ? this.pause() : this.play(); }
  setPlaying(on) { return on ? this.play() : this.pause(); }

  _tick() {
    this._raf = 0;
    if (this._destroyed || !this._playing) return;
    // A finger wins over the playhead, checked on every tick rather than once
    // at play(): the stroke can start at any point during playback.
    if (this._isDrawing()) { this.pause(); return; }

    const now = this._now();
    const frameMs = 1000 / this._fps;
    this._acc += now - this._lastAdvance;
    this._lastAdvance = now;

    // The remainder carries into the next tick. Discarding it instead makes
    // the rate depend on how the frame period happens to divide by the
    // refresh interval: a 60fps timeline on a 16ms display would advance only
    // on every other tick and deliver 31fps, forever.
    let steps = 0;
    while (this._acc >= frameMs && steps < ROTO_TIMELINE_MAX_STEPS) {
      this._acc -= frameMs;
      steps++;
    }
    // Too far behind to catch up -- a stall, a backgrounded tab. Drop the
    // backlog instead of sprinting through every frame the user missed:
    // playback jumps forward, it does not fast-forward.
    if (this._acc >= frameMs) this._acc = 0;

    for (let i = 0; i < steps; i++) {
      if (!this._advance()) return;   // reached the end with loop off: stopped
    }
    this._raf = requestAnimationFrame(this._boundTick);
  }

  // False when playback stopped, true when the playhead moved.
  _advance() {
    const last = this.frameCount - 1;
    let next = this.frame + 1;
    if (next > last) {
      if (!this._loop) { this.pause(); return false; }
      next = 0;
    }
    return this.setFrame(next);
  }

  // --- EDITING ---

  // Append only. Step 1's setFrameCount grows the count and leaves every
  // existing frame's index alone, so no cache entry and no stroke moves.
  appendFrame() {
    if (this._destroyed || this._lockFrameCount) return false;
    const n = Number(this.project.frameCount);
    if (!Number.isFinite(n)) return false;
    const before = n;
    const after = this.project.setFrameCount(n + 1);
    // setFrameCount clamps to its own [1, 9999], so at the ceiling it reports
    // the old count back and nothing was added.
    if (after === before) return false;
    this._changed();
    return true;
  }

  // --- TEARDOWN ---

  destroy() {
    if (this._destroyed) return false;
    const wasPlaying = this._playing;
    this._destroyed = true;
    this._playing = false;
    this._stopRaf();
    this.onChange = null;
    this._lastAdvance = 0;
    this._acc = 0;
    // Leaving the engine flagged as playing would keep its prefetcher running
    // for a playhead nothing drives any more.
    if (wasPlaying) this.engine.setPlaying(false);
    return true;
  }

  // --- INTERNALS ---

  _stopRaf() {
    if (this._raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(this._raf);
    this._raf = 0;
  }

  _isDrawing() { return !!(this.controller && this.controller.isDrawing); }

  _now() {
    return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  }

  _changed() {
    if (!this.onChange) return;
    this.onChange(this.frame, this.frameCount, this._playing);
  }
}

if (typeof window !== "undefined") window.RotoTimeline = RotoTimeline;
// Object.assign, not `module.exports = {...}`: the test suites concatenate the
// assets into one scope the way the WebView does, and a plain assignment here
// would throw away whatever step1-data.js and step3-*.js had already exported.
if (typeof module !== "undefined" && module.exports) {
  module.exports = Object.assign(module.exports || {}, { RotoTimeline: RotoTimeline });
}
