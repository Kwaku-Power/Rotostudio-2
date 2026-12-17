// ============================================================================
// !! TEMPORARY DEV STAND-IN -- NOT THE APP'S DATA, NOT STEP 1'S BUILD !!
// ============================================================================
//
// This file is a placeholder so that index.html and index-step3.html can run on
// a device or emulator right now. It is a blank 1080x1920, 24-frame project
// with one layer: no frames, no layers of the real document, no strokes.
//
// REPLACE IT WITH STEP 1'S BUILD before shipping anything. Nothing in this repo
// needs changing when you do: both pages <script src="step1-data.js"> it and
// only require `window.RotoProject`.
//
// The implementation below is a copy of createProject() in
// app/src/test/js/canvas-mock.js, which is the reference implementation of the
// contract. If you change one, change the other -- app/src/test/js/
// step1-data.test.js checks the two agree on behaviour.
//
// ---------------------------------------------------------------------------
// WHAT STEP 1 MUST EXPORT (what this file provides)
// ---------------------------------------------------------------------------
// One global class, RotoProject, constructed as
// new RotoProject(width, height, frameCount) with project-space pixels.
//
// Fields, read directly by the engines:
//   width, height          numbers, project-space pixels
//   frameCount             number of frames
//   currentFrameIndex      0-based, writable (harness scrubbing sets it)
//   layers                 array painted back-to-front; each { id, name,
//                          visible, opacity: 0..1 }; `locked` is read by the
//                          input controller; `id` only has to be comparable
//
// Methods, called synchronously:
//   getStrokesForLayerFrame(frameIndex, layerId) -> stroke[]
//        MUST return an array, never null/undefined: its length is the
//        post-commit count RotoInputController feeds to engine.commitLiveStroke(),
//        and a null there costs a full re-raster on every stroke.
//   addStrokeToFrame(frameIndex, layerId, desc) -> truthy | falsy
//        desc = { color, size, erase, points }. points may be {x,y,pressure}[]
//        (what the controller passes) or a packed Float32Array stride 3.
//        pressure defaults to 0.5 when absent, which is what the engines draw.
//   getLayer(id) -> layer | null
//   addLayer(name) -> layer | null
//   updateLayer(id, { visible, opacity }) -> truthy
//   reorderLayer(id, toIndex) -> truthy | false
//   removeLastStroke(frameIndex, layerId) -> stroke | null
//   clearLayerFrame(frameIndex, layerId) -> number of strokes removed
//   setFrameCount(n) -> frameCount
//   setFrame(i) -> truthy | false
// setFrameCount/setFrame are feature-detected by both harnesses; everything else
// is called unconditionally, on a real device, on every frame.
//
// A stroke, as returned:
//   { color: "#rrggbb", size, erase, points: Float32Array, length = n * 3 }
//   in order, [x, y, pressure] triples, a trailing partial triple ignored.
//
// If Step 1's real build stores strokes its own way (JSON, per-frame objects,
// its own packing), adapt it in ITS file -- this one is the only place the app
// talks to Step 1.
// ============================================================================

(function (global) {
  "use strict";

  // {x,y,pressure}[] or packed Float32Array -> packed Float32Array, stride 3.
  function pack(src) {
    var out = [];
    if (src instanceof Float32Array || typeof src[0] === "number") {
      // Missing pressure becomes 0.5, the same default the engines draw with, so
      // a stored stroke always rasterises as it did live.
      for (var i = 0; i + 2 < src.length; i += 3) {
        out.push(src[i], src[i + 1], Number.isFinite(src[i + 2]) ? src[i + 2] : 0.5);
      }
    } else {
      for (var j = 0; j < src.length; j++) {
        var p = src[j];
        out.push(p.x, p.y, Number.isFinite(p.pressure) ? p.pressure : 0.5);
      }
    }
    return new Float32Array(out);
  }

  var MAX_LAYERS = 12;

  class RotoProject {
    constructor(w, h, fc) {
      this.width = w;
      this.height = h;
      this.currentFrameIndex = 0;
      this.frameCount = fc || 24;
      this.layers = [{ id: "layer_1", name: "Layer 1", visible: true, opacity: 1 }];
      this.map = new Map();          // (frameIndex + "|" + layerId) -> stroke[]
      this._n = 2;
    }

    getLayer(id) {
      for (var i = 0; i < this.layers.length; i++) {
        if (this.layers[i].id === id) return this.layers[i];
      }
      return null;
    }

    addLayer(name) {
      if (this.layers.length >= MAX_LAYERS) return null;
      var l = { id: "layer_" + this._n++, name: name, visible: true, opacity: 1 };
      this.layers.push(l);
      return l;
    }

    updateLayer(id, props) {
      var l = this.getLayer(id);
      if (!l) return false;
      if (typeof props.visible === "boolean") l.visible = props.visible;
      if (Number.isFinite(props.opacity)) l.opacity = props.opacity;
      return true;
    }

    reorderLayer(id, to) {
      var from = -1;
      for (var i = 0; i < this.layers.length; i++) {
        if (this.layers[i].id === id) { from = i; break; }
      }
      if (from === -1 || to < 0 || to >= this.layers.length || to === from) return false;
      var l = this.layers.splice(from, 1)[0];
      this.layers.splice(to, 0, l);
      return true;
    }

    addStrokeToFrame(f, layerId, d) {
      if (!this.getLayer(layerId)) return null;
      var key = f + "|" + layerId;
      var arr = this.map.get(key);
      if (!arr) { arr = []; this.map.set(key, arr); }
      var s = {
        id: this.map.size + 1,
        layerId: layerId,
        color: d.color || "#000000",
        size: Number.isFinite(d.size) && d.size > 0 ? d.size : 5,
        erase: d.erase === true,
        points: pack(d.points)
      };
      arr.push(s);
      return s;
    }

    getStrokesForLayerFrame(f, layerId) {
      // Never null: the length of this array is the post-commit stroke count.
      return this.map.get(f + "|" + layerId) || [];
    }

    removeLastStroke(f, layerId) {
      var arr = this.map.get(f + "|" + layerId);
      return arr && arr.length ? arr.pop() : null;
    }

    clearLayerFrame(f, layerId) {
      var key = f + "|" + layerId;
      var n = this.map.has(key) ? this.map.get(key).length : 0;
      this.map.set(key, []);
      return n;
    }

    setFrame(i) {
      if (!Number.isFinite(i) || i < 0 || i >= this.frameCount) return false;
      this.currentFrameIndex = i;
      return true;
    }

    setFrameCount(n) {
      this.frameCount = Math.max(1, Math.min(9999, Math.floor(n)));
      if (this.currentFrameIndex >= this.frameCount) this.currentFrameIndex = this.frameCount - 1;
      return this.frameCount;
    }
  }

  // The Step 2 page's "test step1" button, and the same button on the Step 3
  // page, report this. It checks the contract the engines actually rely on --
  // in particular the array-returning getStrokesForLayerFrame and the packed
  // point stride, which are the two things a real Step 1 build is most likely
  // to get wrong.
  RotoProject.selfTest = function () {
    var total = 0;
    var failed = [];
    function check(name, cond) {
      total++;
      if (!cond) failed.push(name);
    }
    var p = new RotoProject(108, 192, 8);
    var L1 = p.layers[0].id;

    check("dimensions", p.width === 108 && p.height === 192);
    check("frameCount from the constructor", p.frameCount === 8);
    check("starts on frame 0", p.currentFrameIndex === 0);
    check("one visible layer", p.layers.length === 1 && p.layers[0].visible === true);
    check("getLayer finds it", p.getLayer(L1) === p.layers[0]);
    check("getLayer misses safely", p.getLayer("nope") === null);
    check("empty frame returns an array", Array.isArray(p.getStrokesForLayerFrame(0, L1)));
    check("empty frame has length 0", p.getStrokesForLayerFrame(0, L1).length === 0);

    var stored = p.addStrokeToFrame(0, L1, {
      color: "#ff0000", size: 8, erase: false,
      points: [{ x: 10, y: 20, pressure: 0.25 }, { x: 30, y: 40, pressure: 1 }]
    });
    check("addStrokeToFrame returns truthy", !!stored);
    var s = p.getStrokesForLayerFrame(0, L1)[0];
    check("stroke count is the post-commit count", p.getStrokesForLayerFrame(0, L1).length === 1);
    check("colour kept", s.color === "#ff0000");
    check("size kept", s.size === 8);
    check("erase defaults to false", s.erase === false);
    check("points packed to stride 3", s.points instanceof Float32Array && s.points.length === 6);
    check("xy kept", s.points[0] === 10 && s.points[1] === 20 && s.points[3] === 30);
    check("pressure kept", Math.abs(s.points[2] - 0.25) < 1e-6 && Math.abs(s.points[5] - 1) < 1e-6);

    p.addStrokeToFrame(0, L1, { points: [{ x: 1, y: 1 }], erase: true });
    check("second stroke appended", p.getStrokesForLayerFrame(0, L1).length === 2);
    check("erase flag kept", p.getStrokesForLayerFrame(0, L1)[1].erase === true);
    check("missing pressure defaults to 0.5",
      Math.abs(p.getStrokesForLayerFrame(0, L1)[1].points[2] - 0.5) < 1e-6);
    check("packed input accepted",
      (function () {
        var a = p.addStrokeToFrame(1, L1, { points: new Float32Array([5, 6, 0.5, 7, 8, 0.5]) });
        return !!a && a.points.length === 6 && a.points[1] === 6;
      })());

    check("frames are independent", p.getStrokesForLayerFrame(2, L1).length === 0);
    check("layers are independent",
      p.getStrokesForLayerFrame(0, p.addLayer("Top").id).length === 0);
    check("unknown layer rejects the write", p.addStrokeToFrame(0, "nope", { points: [] }) === null);

    var popped = p.removeLastStroke(0, L1);
    check("removeLastStroke returns the stroke", !!popped && popped.erase === true);
    check("removeLastStroke shrank the count", p.getStrokesForLayerFrame(0, L1).length === 1);
    check("removeLastStroke on an empty frame is null", p.removeLastStroke(2, L1) === null);

    check("clearLayerFrame reports the count", p.clearLayerFrame(0, L1) === 1);
    check("clearLayerFrame emptied it", p.getStrokesForLayerFrame(0, L1).length === 0);

    var top = p.addLayer("Third");
    check("addLayer appends with a fresh id", top.id !== L1 && p.layers.length === 3);
    check("reorderLayer moves it up", p.reorderLayer(top.id, 0) && p.layers[0] === top);
    check("reorderLayer rejected out of range", p.reorderLayer(top.id, 9) === false);
    check("reorderLayer kept every layer",
      p.layers.length === 3 && !!p.getLayer(L1) && !!p.getLayer(top.id));
    check("updateLayer visibility",
      p.updateLayer(L1, { visible: false }) && p.getLayer(L1).visible === false);
    check("updateLayer opacity", p.updateLayer(L1, { opacity: 0.5 }) &&
      Math.abs(p.getLayer(L1).opacity - 0.5) < 1e-9);
    check("updateLayer misses safely", p.updateLayer("nope", { visible: true }) === false);

    check("setFrame moves", p.setFrame(3) && p.currentFrameIndex === 3);
    check("setFrame rejects out of range", p.setFrame(99) === false && p.currentFrameIndex === 3);
    check("setFrameCount clamps", p.setFrameCount(0) === 1 && p.frameCount === 1);
    check("setFrameCount pulls the frame back in range", p.currentFrameIndex === 0);

    return { total: total, failed: failed };
  };

  global.RotoProject = RotoProject;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { RotoProject: RotoProject, pack: pack };
  }
})(typeof window !== "undefined" ? window : this);
