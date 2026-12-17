// ==========================================
// UNDO/REDO HISTORY BUDGET -- pure math + byte accounting
// ==========================================
// The Settings screen offers Recommended, 50, 100, 200 or 400 history steps.
// Recommended comes from the Android MemoryInfo reading:
//
//   min(availMem - threshold - reserve, memoryClass * 1024 * 1024 / 2)
//
// divided by the measured average bytes per history step, then snapped down
// to one of 50/100/200/400. The reserve is 2 GB normally, 4 GB when the phone
// has under 8 GB of RAM or is already more than 70% used.
//
// The HistoryMeter below counts the real bytes retained by snapshots. Frames
// and layer bitmaps are shared between snapshots, so a reference is counted
// once and released only when the last snapshot holding it is dropped.
//
// Node requires this file directly; the page loads it before its own script.
// ==========================================

(function (root) {
  "use strict";

  var MB = 1024 * 1024;
  var GB = 1024 * MB;
  var STEPS = [50, 100, 200, 400];
  var FALLBACK_BUDGET = 240 * MB;

  function num(v) {
    return (typeof v === "number" && isFinite(v) && v > 0) ? v : 0;
  }

  // The memory the history is allowed to retain. No MemoryInfo reading (the
  // developer harness, or a WebView without the bridge) keeps the old 240 MB
  // working budget rather than dropping history to nothing.
  function memoryBudget(info) {
    var total = num(info && info.totalMem);
    var avail = num(info && info.availMem);
    var threshold = num(info && info.threshold);
    var heap = num(info && info.memoryClass) * MB;
    if (!total || !heap) return FALLBACK_BUDGET;
    var used = (total - avail) / total;
    var reserve = (total < 8 * GB || used > 0.70) ? 4 * GB : 2 * GB;
    var freeBudget = avail - threshold - reserve;
    var heapBudget = heap * 0.5;
    var budget = Math.min(freeBudget, heapBudget);
    return budget > 0 ? budget : 0;
  }

  function snapSteps(raw) {
    var r = Math.floor(num(raw));
    if (r >= 400) return 400;
    if (r >= 200) return 200;
    if (r >= 100) return 100;
    return 50;
  }

  function recommendSteps(info, avgBytes) {
    var avg = num(avgBytes);
    if (!avg) avg = 1;
    return snapSteps(memoryBudget(info) / avg);
  }

  function stepLimit(pref, recommended) {
    if (pref === "Recommended" || pref == null || pref === "") return recommended;
    var n = parseInt(pref, 10);
    return STEPS.indexOf(n) >= 0 ? n : recommended;
  }

  // Every distinct bitmap and shape string a snapshot keeps alive. Frame
  // objects themselves are tiny next to their pixels, so the bytes counted
  // here are the data the history is really holding.
  function snapshotRefs(snap) {
    var seen = typeof Set !== "undefined" ? new Set() : null;
    var refs = [];
    function add(key, bytes) {
      if (!key || !(bytes > 0)) return;
      if (seen) {
        if (seen.has(key)) return;
        seen.add(key);
      }
      refs.push({ key: key, bytes: bytes });
    }
    var list = (snap && snap.frames) || [];
    for (var i = 0; i < list.length; i++) {
      var f = list[i] && list[i].f;
      if (!f) continue;
      if (f.data && f.data.data) {
        add(f.data, (f.data.data && f.data.data.byteLength) || (f.width * f.height * 4));
      }
      if (f._ly) {
        var ids = Object.keys(f._ly);
        for (var j = 0; j < ids.length; j++) {
          var d = f._ly[ids[j]];
          if (d) add(d, (d.data && d.data.byteLength) || (d.width * d.height * 4));
        }
      }
      if (f._sh) add(f._sh, f._sh.length * 2);
      if (f._thumb) add(f._thumb, (f._thumb.width * f._thumb.height * 4) || 0);
    }
    var audio = snap && snap.audio;
    if (audio && audio.clips) {
      for (var a = 0; a < audio.clips.length; a++) {
        var c = audio.clips[a];
        if (!c) continue;
        if (c.buf) add(c.buf, (c.buf.length || 0) * (c.buf.numberOfChannels || 1) * 4);
        if (c.peaks) add(c.peaks, c.peaks.byteLength || c.peaks.length || 0);
      }
    }
    return refs;
  }

  function HistoryMeter() {
    this.refs = new Map();
    this.bytes = 0;
  }

  HistoryMeter.prototype.add = function (snap) {
    var refs = (snap && snap._refs) || snapshotRefs(snap);
    if (snap) snap._refs = refs;
    for (var i = 0; i < refs.length; i++) {
      var r = refs[i];
      var n = this.refs.get(r.key) || 0;
      if (!n) this.bytes += r.bytes;
      this.refs.set(r.key, n + 1);
    }
    return refs;
  };

  HistoryMeter.prototype.release = function (snap) {
    var refs = (snap && snap._refs) || [];
    for (var i = 0; i < refs.length; i++) {
      var r = refs[i];
      var n = this.refs.get(r.key) || 0;
      if (n <= 1) {
        this.refs.delete(r.key);
        this.bytes -= r.bytes;
      } else {
        this.refs.set(r.key, n - 1);
      }
    }
    if (this.bytes < 0) this.bytes = 0;
  };

  HistoryMeter.prototype.clear = function () {
    this.refs.clear();
    this.bytes = 0;
  };

  // A bounded undo/redo stack. The page supplies snapshot() and restore();
  // the stack owns the RAM meter, the redo invalidation and the last-10 rule.
  // Snapshot objects are opaque to this class except for snapshotRefs(), which
  // knows how to count the bitmaps, shapes and audio a snapshot keeps alive.
  function HistoryStack(opts) {
    opts = opts || {};
    this.snapshot = opts.snapshot || function () { return null; };
    this.restore = opts.restore || function () {};
    this.budget = num(opts.budget) || FALLBACK_BUDGET;
    this.minSnapshots = opts.minSnapshots > 0 ? opts.minSnapshots : 11;
    this.meter = new HistoryMeter();
    this.undoStack = [];
    this.redoStack = [];
    this.reset();
  }

  HistoryStack.prototype.reset = function () {
    this.meter.clear();
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    var s = this.snapshot();
    this.undoStack.push(s);
    this.meter.add(s);
  };

  HistoryStack.prototype.push = function () {
    var s = this.snapshot();
    this.undoStack.push(s);
    this.meter.add(s);
    for (var i = 0; i < this.redoStack.length; i++) this.meter.release(this.redoStack[i]);
    this.redoStack.length = 0;
    this.trim();
  };

  HistoryStack.prototype.trim = function () {
    while (this.meter.bytes > this.budget && this.undoStack.length > this.minSnapshots) {
      this.meter.release(this.undoStack.shift());
    }
  };

  HistoryStack.prototype.canUndo = function () {
    return this.undoStack.length >= 2;
  };

  HistoryStack.prototype.canRedo = function () {
    return this.redoStack.length > 0;
  };

  HistoryStack.prototype.undo = function () {
    if (!this.canUndo()) return false;
    var popped = this.undoStack.pop();
    this.redoStack.push(popped);
    this.restore(this.undoStack[this.undoStack.length - 1], popped);
    return true;
  };

  HistoryStack.prototype.redo = function () {
    if (!this.canRedo()) return false;
    var next = this.redoStack.pop();
    this.undoStack.push(next);
    this.restore(next, null);
    return true;
  };

  HistoryStack.prototype.load = function (undo, redo) {
    this.meter.clear();
    this.undoStack = (undo || []).slice();
    this.redoStack = (redo || []).slice();
    for (var i = 0; i < this.undoStack.length; i++) this.meter.add(this.undoStack[i]);
    for (var j = 0; j < this.redoStack.length; j++) this.meter.add(this.redoStack[j]);
    this.trim();
  };

  HistoryStack.prototype.bytes = function () {
    return this.meter.bytes;
  };

  var api = {
    MB: MB,
    GB: GB,
    STEPS: STEPS,
    memoryBudget: memoryBudget,
    snapSteps: snapSteps,
    recommendSteps: recommendSteps,
    stepLimit: stepLimit,
    snapshotRefs: snapshotRefs,
    HistoryMeter: HistoryMeter,
    HistoryStack: HistoryStack
  };

  root.RotoHistoryBudget = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
