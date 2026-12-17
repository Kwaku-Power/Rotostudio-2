// ==========================================
// STEP 3a: PER-(FRAME, LAYER) RASTER CACHE
// ImageBitmap store for rendered layer frames, bounded by bytes, evicted
// least-recently-used. Classic script on purpose: ES modules are blocked
// over file:// in the WebView.
//
// What is cached is ONE LAYER'S OWN RASTER, never a flattened frame:
//   - alpha is preserved, so layer.opacity still applies at composite time
//   - erasing stays layer-local, because the eraser already ran inside
//     the layer raster before it was cached
//   - visibility / opacity / reorder NEVER invalidate anything, only the
//     composite has to run again
// Cache key: frame + "/" + layerId + "/" + variant, variant "b" for the
// real stroke colours and "t<colour>" for an onion-skin tint pass.
//
// Eviction is only ever called with a source that owns GPU/CPU memory:
// ImageBitmap.close(). Canvas sources (the fallback path) are plain GC.
//
// Invalidation contract: the cache cannot observe the project, so
// (1) the engine auto-drops an entry whose stroke count no longer matches
//     getStrokesForLayerFrame(), which covers add / undo / redo / clear
//     even if the app forgets to notify, and
// (2) the app additionally calls engine.invalidateLayerFrame() for edits
//     that change strokes in place.
// ==========================================

const ROTO_CACHE_MB = 1048576;
const ROTO_CACHE_VARIANT_BASE = "b";

function rotoCacheKey(frameIndex, layerId, tint) {
  return frameIndex + "/" + layerId + "/" + (tint ? "t" + tint : ROTO_CACHE_VARIANT_BASE);
}

// An ImageBitmap holds pixels outside the JS heap; dropping the reference
// is not enough, it has to be closed or the memory stays with the WebView.
function rotoCloseSource(src) {
  if (src && typeof src.close === "function") {
    try { src.close(); } catch (e) { /* already closed or detached */ }
  }
}

// Mid-range Android WebViews report 2..8 GB. 10% of RAM, clamped, keeps a
// 1080x1920 layer (8.3 MB) at 5-10 cached entries instead of 50.
function rotoDefaultCacheBudgetMB() {
  const nav = (typeof navigator !== "undefined") ? navigator : null;
  const dm = nav && typeof nav.deviceMemory === "number" ? nav.deviceMemory : 0;
  if (!dm) return 48;
  return Math.max(24, Math.min(96, dm * 10));
}

class RotoLayerCache {
  constructor(opts) {
    const o = opts || {};
    this.width = Math.max(1, Math.floor(Number(o.width) || 1));
    this.height = Math.max(1, Math.floor(Number(o.height) || 1));
    this.budgetMB = Number(o.budgetMB) > 0 ? Number(o.budgetMB) : rotoDefaultCacheBudgetMB();
    this.maxEntries = Number(o.maxEntries) > 0 ? Math.floor(Number(o.maxEntries)) : 24;
    this.enabled = o.enabled !== false;

    this._bytesPerEntry = this.width * this.height * 4;
    // Never configured below one entry: a layer that cannot be cached at all
    // would make the whole cache useless, one entry is the floor.
    this.maxBytes = Math.max(this._bytesPerEntry, Math.round(this.budgetMB * ROTO_CACHE_MB));

    this._entries = new Map();   // key -> { source, strokeCount, bytes, w, h }
    this._pending = new Map();   // key -> true, publish in flight
    this._gen = new Map();       // key -> generation, bumps on invalidate
    this._sizeGen = 0;
    this._bytes = 0;
    this._destroyed = false;
    this.usingBitmaps = (typeof createImageBitmap === "function");

    this.hits = 0;
    this.misses = 0;
    this.published = 0;
    this.evictions = 0;
    this.dropped = 0;            // publishes discarded because they were stale
  }

  bytesForEntry() {
    return this._bytesPerEntry;
  }

  setBudgetMB(mb) {
    if (!(Number(mb) > 0)) return this;
    this.budgetMB = Number(mb);
    this.maxBytes = Math.max(this._bytesPerEntry, Math.round(this.budgetMB * ROTO_CACHE_MB));
    this._evict();
    return this;
  }

  setMaxEntries(n) {
    if (!(Number(n) > 0)) return this;
    this.maxEntries = Math.floor(Number(n));
    this._evict();
    return this;
  }

  // --- READS ---

  // Non-destructive: returns the entry without touching LRU order.
  peek(key) {
    return this._entries.get(key) || null;
  }

  // A pending key counts as cached only while its publish is still the
  // live one: an invalidated publish is dead, and pretending otherwise would
  // leave the prefetcher skipping a key nothing will ever fill.
  _pendingIsLive(key) {
    const g = this._pending.get(key);
    return g !== undefined && g === this._genOf(key);
  }

  has(key) {
    return this._entries.has(key) || this._pendingIsLive(key);
  }

  isPending(key) {
    return this._pendingIsLive(key);
  }

  // Returns a drawImage source (ImageBitmap, or canvas on the fallback
  // path) and marks the entry most-recently-used. null on a miss.
  get(key) {
    const e = this._entries.get(key);
    if (!e || e.w !== this.width || e.h !== this.height) {
      if (e) this._drop(key);
      this.misses++;
      return null;
    }
    // Map preserves insertion order, so re-inserting is the LRU touch.
    this._entries.delete(key);
    this._entries.set(key, e);
    this.hits++;
    return e.source;
  }

  // --- WRITES ---

  // Snapshot `source` and store it under `key` once the browser is done
  // copying. The copy happens inside createImageBitmap at call time, so the
  // caller may reuse its scratch canvas immediately afterwards.
  // `strokeCount` is the project truth the entry is valid for: a mismatch on
  // the next read invalidates the entry instead of showing stale pixels.
  // Resolves with the stored source, or null if it lost the race.
  publish(key, source, strokeCount) {
    if (this._destroyed || !this.enabled) return Promise.resolve(null);
    const pendingGen = this._pending.get(key);
    if (pendingGen !== undefined && pendingGen === this._genOf(key)) {
      // Genuinely in flight: this raster is already on its way.
      return Promise.resolve(null);
    }
    if (this._entries.has(key)) return Promise.resolve(null);

    const gen = this._bumpGen(key);
    const sizeGen = this._sizeGen;
    // The generation is stored with the key so a later publish can tell a
    // live publish apart from one that has already been invalidated, and is
    // therefore allowed to replace it instead of being refused.
    this._pending.set(key, gen);

    let p;
    if (this.usingBitmaps) {
      try {
        p = Promise.resolve(createImageBitmap(source));
      } catch (err) {
        p = Promise.reject(err);
      }
    } else {
      // No createImageBitmap: keep the canvas itself. Correct only because
      // the engine hands over dedicated canvases on this path.
      p = Promise.resolve(source);
    }

    return p.then((bmp) => {
      if (this._pending.get(key) === gen) this._pending.delete(key);
      if (this._destroyed || sizeGen !== this._sizeGen || this._genOf(key) !== gen) {
        rotoCloseSource(bmp);
        this.dropped++;
        return null;
      }
      if (this._entries.has(key)) {          // someone published meanwhile
        rotoCloseSource(bmp);
        this.dropped++;
        return null;
      }
      this._insert(key, bmp, strokeCount);
      return bmp;
    }, () => {
      if (this._pending.get(key) === gen) this._pending.delete(key);
      this.dropped++;
      return null;
    });
  }

  // --- INVALIDATION ---

  invalidate(key) {
    this._bumpGen(key);           // kills a publish that is still in flight
    this._drop(key);
    return this;
  }

  invalidateFrameLayer(frameIndex, layerId) {
    const prefix = frameIndex + "/" + layerId + "/";
    for (const key of Array.from(this._entries.keys())) {
      if (key.indexOf(prefix) === 0) this._drop(key);
    }
    // Pending keys are not in _entries, so sweep them separately.
    for (const key of Array.from(this._pending.keys())) {
      if (key.indexOf(prefix) === 0) this._bumpGen(key);
    }
    return this;
  }

  invalidateFrame(frameIndex) {
    const prefix = frameIndex + "/";
    for (const key of Array.from(this._entries.keys())) {
      if (key.indexOf(prefix) === 0) this._drop(key);
    }
    for (const key of Array.from(this._pending.keys())) {
      if (key.indexOf(prefix) === 0) this._bumpGen(key);
    }
    return this;
  }

  invalidateLayer(layerId) {
    const suffix = "/" + layerId + "/";
    for (const key of Array.from(this._entries.keys())) {
      if (key.indexOf(suffix) > 0) this._drop(key);
    }
    for (const key of Array.from(this._pending.keys())) {
      if (key.indexOf(suffix) > 0) this._bumpGen(key);
    }
    return this;
  }

  clear() {
    this._sizeGen++;
    this._entries.clear();
    this._bytes = 0;
    // Kill everything still in flight. The _gen map is deliberately NOT
    // cleared: the generation is what tells a later publish that the entry
    // it is looking at belongs to a publish that has already lost.
    for (const key of Array.from(this._pending.keys())) this._bumpGen(key);
    return this;
  }

  // Project geometry changed: every entry is wrong now, and any publish that
  // was in flight was sized against the old geometry.
  setSize(width, height) {
    const w = Math.max(1, Math.floor(Number(width) || 1));
    const h = Math.max(1, Math.floor(Number(height) || 1));
    if (w === this.width && h === this.height) return this;
    this.width = w;
    this.height = h;
    this._bytesPerEntry = w * h * 4;
    this.maxBytes = Math.max(this._bytesPerEntry, Math.round(this.budgetMB * ROTO_CACHE_MB));
    this.clear();
    return this;
  }

  // Evict down to keepBytes (0 drops everything). For onPause / trim.
  trim(keepBytes) {
    const keep = Math.max(0, Number(keepBytes) || 0);
    if (keep === 0) {
      this.clear();
      return this;
    }
    while (this._bytes > keep && this._entries.size > 0) this._dropOldest();
    return this;
  }

  destroy() {
    this._destroyed = true;
    this._sizeGen++;
    for (const key of Array.from(this._entries.keys())) this._drop(key);
    this._entries.clear();
    this._pending.clear();
    this._gen.clear();
    this._bytes = 0;
    return this;
  }

  stats() {
    return {
      entries: this._entries.size,
      pending: this._pending.size,
      bytes: this._bytes,
      mb: this._bytes / ROTO_CACHE_MB,
      budgetMB: this.budgetMB,
      maxEntries: this.maxEntries,
      bytesPerEntry: this._bytesPerEntry,
      hits: this.hits,
      misses: this.misses,
      published: this.published,
      evictions: this.evictions,
      dropped: this.dropped,
      usingBitmaps: this.usingBitmaps,
      enabled: this.enabled,
      width: this.width,
      height: this.height
    };
  }

  // --- INTERNALS ---

  _genOf(key) {
    return this._gen.get(key) || 0;
  }

  _bumpGen(key) {
    const g = this._genOf(key) + 1;
    this._gen.set(key, g);
    return g;
  }

  _insert(key, source, strokeCount) {
    this._entries.set(key, {
      key: key,
      source: source,
      strokeCount: Number.isFinite(strokeCount) ? strokeCount : -1,
      bytes: this._bytesPerEntry,
      w: this.width,
      h: this.height
    });
    this._bytes += this._bytesPerEntry;
    this.published++;
    this._evict();
  }

  _dropOldest() {
    const it = this._entries.keys().next();
    if (it.done) return false;
    this._drop(it.value);
    return true;
  }

  _drop(key) {
    const e = this._entries.get(key);
    if (!e) return false;
    this._entries.delete(key);
    this._bytes -= e.bytes;
    if (this._bytes < 0) this._bytes = 0;
    rotoCloseSource(e.source);
    return true;
  }

  _evict() {
    if (!this.enabled) return;
    while (this._entries.size > 0 &&
           (this._bytes > this.maxBytes || this._entries.size > this.maxEntries)) {
      if (!this._dropOldest()) break;
      this.evictions++;
    }
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = Object.assign(module.exports || {}, {
    RotoLayerCache: RotoLayerCache,
    rotoCacheKey: rotoCacheKey,
    rotoDefaultCacheBudgetMB: rotoDefaultCacheBudgetMB
  });
}