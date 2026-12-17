  var ShapeEd = (function () {
  "use strict";

  // ---- PURE MATH (no DOM; copy as-is into the app and test in Node) ----
  var MIN_SIZE = 1;

  function rotatePoint(x, y, a) {
    var c = Math.cos(a), s = Math.sin(a);
    return { x: x * c - y * s, y: x * s + y * c };
  }
  function toLocal(s, px, py) { return rotatePoint(px - s.cx, py - s.cy, -s.rot); }
  function toWorld(s, x, y) {
    var d = rotatePoint(x, y, s.rot);
    return { x: s.cx + d.x, y: s.cy + d.y };
  }
  function dist(a, b) { return Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y)); }

  // Box from the drag start corner to the current point. perfect = square/circle.
  function newBox(x0, y0, x1, y1, perfect) {
    var dx = x1 - x0, dy = y1 - y0;
    if (perfect) {
      var side = Math.max(Math.abs(dx), Math.abs(dy));
      dx = (dx < 0 ? -1 : 1) * side;
      dy = (dy < 0 ? -1 : 1) * side;
    }
    return { cx: x0 + dx / 2, cy: y0 + dy / 2, w: Math.abs(dx), h: Math.abs(dy) };
  }

  // Drag a handle (sx, sy in -1/0/1) of ONE shape. The opposite side stays fixed. Works when rotated.
  function resizeShape(s, sx, sy, px, py, perfect) {
    var l = toLocal(s, px, py);
    var ax = sx ? -sx * s.w / 2 : 0;
    var ay = sy ? -sy * s.h / 2 : 0;
    var w = sx ? Math.max(MIN_SIZE, sx * (l.x - ax)) : s.w;
    var h = sy ? Math.max(MIN_SIZE, sy * (l.y - ay)) : s.h;
    if (perfect) {
      if (sx && sy) { w = h = Math.max(w, h); }
      else if (sx) { h = w; }
      else { w = h; }
    }
    var ncx = sx ? ax + sx * w / 2 : 0;
    var ncy = sy ? ay + sy * h / 2 : 0;
    var d = rotatePoint(ncx, ncy, s.rot);
    return { cx: s.cx + d.x, cy: s.cy + d.y, w: w, h: h };
  }

  // Rotation from the handle position, snapping to 15 degrees when within 3.
  function rotationFor(s, px, py) {
    var a = Math.atan2(py - s.cy, px - s.cx) + Math.PI / 2;
    var deg = a * 180 / Math.PI;
    var snapped = Math.round(deg / 15) * 15;
    if (Math.abs(deg - snapped) < 3) { a = snapped * Math.PI / 180; }
    return a;
  }

  var HANDLES = [
    { id: "nw", sx: -1, sy: -1 }, { id: "n", sx: 0, sy: -1 }, { id: "ne", sx: 1, sy: -1 },
    { id: "e", sx: 1, sy: 0 }, { id: "se", sx: 1, sy: 1 }, { id: "s", sx: 0, sy: 1 },
    { id: "sw", sx: -1, sy: 1 }, { id: "w", sx: -1, sy: 0 }
  ];

  // Single shape: what did the pointer land on? hr = hit radius, rotOff = rotate handle distance.
  function hitTest(s, px, py, hr, rotOff) {
    var l = toLocal(s, px, py);
    var dxr = l.x, dyr = l.y + s.h / 2 + rotOff;
    if (dxr * dxr + dyr * dyr <= hr * hr) { return { kind: "rotate" }; }
    var best = null, bestD = hr * hr;
    for (var i = 0; i < HANDLES.length; i++) {
      var hd = HANDLES[i];
      var hx = hd.sx * s.w / 2, hy = hd.sy * s.h / 2;
      var d2 = (l.x - hx) * (l.x - hx) + (l.y - hy) * (l.y - hy);
      if (d2 <= bestD) { bestD = d2; best = hd; }
    }
    if (best) { return { kind: "resize", sx: best.sx, sy: best.sy }; }
    if (Math.abs(l.x) <= s.w / 2 && Math.abs(l.y) <= s.h / 2) { return { kind: "move" }; }
    return null;
  }

  // ---- point (node) editing ----
  // Turn a rectangle or ellipse into an editable polygon (ellipse becomes a smooth 16-point curve).
  function refit(s) {
    if (s.kind !== "poly" && s.kind !== "vpath") { return; }
    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity, i;
    for (i = 0; i < s.pts.length; i++) {
      var p = s.pts[i]; if (p.ix === undefined) { p.ix = 0; p.iy = 0; p.ox = 0; p.oy = 0; }
      minx = Math.min(minx, p.x, p.x + p.ix, p.x + p.ox); maxx = Math.max(maxx, p.x, p.x + p.ix, p.x + p.ox);
      miny = Math.min(miny, p.y, p.y + p.iy, p.y + p.oy); maxy = Math.max(maxy, p.y, p.y + p.iy, p.y + p.oy);
    }
    var mx = (minx + maxx) / 2, my = (miny + maxy) / 2;
    for (i = 0; i < s.pts.length; i++) { s.pts[i].x -= mx; s.pts[i].y -= my; }
    var d = rotatePoint(mx, my, s.rot);
    s.cx += d.x; s.cy += d.y;
    s.w = Math.max(1, maxx - minx); s.h = Math.max(1, maxy - miny);
  }
  function toPoly(s) {
    if (s.kind === "poly") { return; }
    var hw = s.w / 2, hh = s.h / 2, pts = [], i;
    if (s.kind === "ellipse") {
      for (i = 0; i < 16; i++) {
        var a = i * 2 * Math.PI / 16;
        pts.push({ x: Math.cos(a) * hw, y: Math.sin(a) * hh });
      }
      s.smooth = true;
    } else {
      pts = [{ x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh }];
      s.smooth = false;
    }
    s.pts = pts;
    s.kind = "poly";
    refit(s);
  }
  // Catmull-Rom segment i -> i+1 as a cubic bezier [p1, c1, c2, p2] (the smooth curve passes through every point)
  function catmull(pts, i) {
    var n = pts.length;
    var p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    return [p1,
      { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 },
      { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 },
      p2];
  }
  function bezierMid(b) {
    return { x: 0.125 * b[0].x + 0.375 * b[1].x + 0.375 * b[2].x + 0.125 * b[3].x,
             y: 0.125 * b[0].y + 0.375 * b[1].y + 0.375 * b[2].y + 0.125 * b[3].y };
  }
  // Closest edge of the control polygon: { idx, x, y (local, where to insert), d }
  function nearestEdge(s, px, py) {
    if (s.kind === "vpath") {
      var lv = toLocal(s, px, py), nv = vecNearest(s, lv.x, lv.y);
      return nv.idx < 0 ? null : { idx: nv.idx, t: nv.t, x: lv.x, y: lv.y, d: nv.d };
    }
    if (s.kind !== "poly") { return null; }
    var l = toLocal(s, px, py), best = null, n = s.pts.length;
    for (var i = 0; i < n; i++) {
      var a = s.pts[i], b = s.pts[(i + 1) % n];
      var vx = b.x - a.x, vy = b.y - a.y, len2 = vx * vx + vy * vy;
      var t = len2 ? ((l.x - a.x) * vx + (l.y - a.y) * vy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      var qx = a.x + vx * t, qy = a.y + vy * t;
      var d = Math.sqrt((l.x - qx) * (l.x - qx) + (l.y - qy) * (l.y - qy));
      if (!best || d < best.d) { best = { idx: i, x: qx, y: qy, d: d }; }
    }
    return best;
  }
  // Insert a point after edge idx. On a smooth shape it goes ON the curve so the shape does not change.
  function insertPoint(s, ne) {
    if (s.kind === "vpath") { return insertVecPoint(s, ne.idx, ne.t); }
    var q = { x: ne.x, y: ne.y };
    if (s.smooth) { q = bezierMid(catmull(s.pts, ne.idx)); }
    s.pts.splice(ne.idx + 1, 0, q);
    return ne.idx + 1;
  }
  function removePoint(s, idx) {
    if (s.kind === "vpath") {
      s.pts.splice(idx, 1);
      if (s.pts.length < 2) {
        shapes.splice(shapes.indexOf(s), 1);
        sel = [];
        selNode = null;
        return true;
      }
      if (s.pts.length < 3) { s.closed = false; }
      refit(s);
      return true;
    }
    if (s.kind !== "poly" || s.pts.length <= 3) { return false; }
    s.pts.splice(idx, 1);
    refit(s);
    return true;
  }

  // ---- vector paths (cubic bezier points with in/out handles) ----
  var vecStyle = { fill: true, stroke: true, width: 6, opacity: 100, fillCol: "#b79cf5", strokeCol: "#3b2a8c" };
  var vecAdd = false;
  var noLy = false; function lyFind(s) { var id = s === draft ? LY.list[LY.active].id : (s.ly == null ? LY.list[LY.list.length - 1].id : s.ly); for (var q = 0; q < LY.list.length; q++) { if (LY.list[q].id === id) { return LY.list[q]; } } return null; } function lyA(s) { if (noLy) { return 1; } var L = lyFind(s); return L ? L.opacity / 100 : 0; } function mine(s) { var L = lyFind(s); return !!L && L === LY.list[LY.active] && !L.locked; } function isVec(s) { return !!s && s.kind === "vpath"; }
  function clampN(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerpP(a, b, t) { return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; }
  function mkVecPt(x, y, ix, iy, ox, oy, smooth) {
    return { x: x, y: y, ix: ix || 0, iy: iy || 0, ox: ox || 0, oy: oy || 0, smooth: !!smooth };
  }
  function bezPoint(a, b, t) {
    var u = 1 - t, c0 = u * u * u, c1 = 3 * u * u * t, c2 = 3 * u * t * t, c3 = t * t * t;
    return {
      x: c0 * a.x + c1 * (a.x + a.ox) + c2 * (b.x + b.ix) + c3 * b.x,
      y: c0 * a.y + c1 * (a.y + a.oy) + c2 * (b.y + b.iy) + c3 * b.y
    };
  }
  function traceVPath(g, s) {
    var n = s.pts.length;
    if (!n) { return; }
    g.beginPath();
    g.moveTo(s.pts[0].x, s.pts[0].y);
    for (var i = 0; i < n - 1; i++) {
      var a = s.pts[i], b = s.pts[i + 1];
      g.bezierCurveTo(a.x + a.ox, a.y + a.oy, b.x + b.ix, b.y + b.iy, b.x, b.y);
    }
    if (s.closed && n > 1) {
      var p = s.pts[n - 1], q = s.pts[0];
      g.bezierCurveTo(p.x + p.ox, p.y + p.oy, q.x + q.ix, q.y + q.iy, q.x, q.y);
      g.closePath();
    }
  }
  function vecSegCount(s) { var n = s.pts.length; return s.closed ? n : n - 1; }
  function vecNearest(s, lx, ly) {
    var n = s.pts.length, best = { d: 1e9, idx: -1, t: 0 };
    for (var k = 0; k < vecSegCount(s); k++) {
      var a = s.pts[k], b = s.pts[(k + 1) % n];
      var prev = { x: a.x, y: a.y }, N = 32;
      for (var j = 1; j <= N; j++) {
        var t = j / N, q = bezPoint(a, b, t);
        var d = distToSeg(lx, ly, prev, q);
        if (d < best.d) { best = { d: d, idx: k, t: (j - 1) / N }; }
        prev = q;
      }
    }
    return best;
  }
  function insertVecPoint(s, k, t) {
    t = clampN(t, 0.03, 0.97);
    var n = s.pts.length, a = s.pts[k], b = s.pts[(k + 1) % n];
    var P0 = { x: a.x, y: a.y }, P1 = { x: a.x + a.ox, y: a.y + a.oy };
    var P2 = { x: b.x + b.ix, y: b.y + b.iy }, P3 = { x: b.x, y: b.y };
    var P01 = lerpP(P0, P1, t), P12 = lerpP(P1, P2, t), P23 = lerpP(P2, P3, t);
    var P012 = lerpP(P01, P12, t), P123 = lerpP(P12, P23, t), M = lerpP(P012, P123, t);
    a.ox = P01.x - a.x; a.oy = P01.y - a.y;
    b.ix = P23.x - b.x; b.iy = P23.y - b.y;
    s.pts.splice(k + 1, 0, mkVecPt(M.x, M.y, P012.x - M.x, P012.y - M.y, P123.x - M.x, P123.y - M.y, true));
    return k + 1;
  }
  function setVecHandle(q, which, dx, dy) {
    if (which === "out") { q.ox = dx; q.oy = dy; } else { q.ix = dx; q.iy = dy; }
    if (!q.smooth) { return; }
    var l = Math.hypot(dx, dy);
    if (l < 0.001) { return; }
    var oL = which === "out" ? Math.hypot(q.ix, q.iy) : Math.hypot(q.ox, q.oy);
    if (oL < 0.001) { oL = l; }
    var ux = -dx / l, uy = -dy / l;
    if (which === "out") { q.ix = ux * oL; q.iy = uy * oL; }
    else { q.ox = ux * oL; q.oy = uy * oL; }
  }
  function makeVecSmooth(s, i) {
    var n = s.pts.length, q = s.pts[i];
    var prev = i > 0 ? s.pts[i - 1] : (s.closed ? s.pts[n - 1] : null);
    var next = i < n - 1 ? s.pts[i + 1] : (s.closed ? s.pts[0] : null);
    var dx, dy;
    if (prev && next) { dx = next.x - prev.x; dy = next.y - prev.y; }
    else if (next) { dx = next.x - q.x; dy = next.y - q.y; }
    else if (prev) { dx = q.x - prev.x; dy = q.y - prev.y; }
    else { return; }
    var len = Math.hypot(dx, dy);
    if (len < 0.001) { return; }
    dx /= len; dy /= len;
    var dp = prev ? Math.hypot(q.x - prev.x, q.y - prev.y) : 0;
    var dn = next ? Math.hypot(next.x - q.x, next.y - q.y) : 0;
    if (!prev) { dp = dn; }
    if (!next) { dn = dp; }
    q.ox = dx * dn / 3; q.oy = dy * dn / 3; q.ix = -dx * dp / 3; q.iy = -dy * dp / 3; q.smooth = true;
  }
  function toggleVecType(s, i) {
    var q = s.pts[i];
    if (q.smooth) { q.smooth = false; q.ix = q.iy = q.ox = q.oy = 0; }
    else { makeVecSmooth(s, i); }
  }
  function newVecPath() {
    return {
      id: 0, kind: "vpath", pts: [], closed: false, fill: vecStyle.fill, stroke: vecStyle.stroke,
      width: vecStyle.width, alpha: vecStyle.opacity / 100, fillCol: brushColor, strokeCol: brushColor,
      cx: 0, cy: 0, w: 1, h: 1, rot: 0, g: 0, blur: 0
    };
  }

  // ---- hit testing shapes (to select them) ----
  function distToSeg(px, py, a, b) {
    var vx = b.x - a.x, vy = b.y - a.y, len2 = vx * vx + vy * vy;
    var t = len2 ? ((px - a.x) * vx + (py - a.y) * vy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    var qx = a.x + vx * t, qy = a.y + vy * t;
    return Math.sqrt((px - qx) * (px - qx) + (py - qy) * (py - qy));
  }
  function pointInPoly(px, py, pts) {
    var inside = false, n = pts.length;
    for (var i = 0, j = n - 1; i < n; j = i++) {
      if (((pts[i].y > py) !== (pts[j].y > py)) &&
          (px < (pts[j].x - pts[i].x) * (py - pts[i].y) / (pts[j].y - pts[i].y) + pts[i].x)) {
        inside = !inside;
      }
    }
    return inside;
  }
  function snap90(ax, ay, p) {
    var dx = p.x - ax, dy = p.y - ay, len = Math.hypot(dx, dy);
    if (!len) { return p; }
    var a = Math.atan2(dy, dx) * 180 / Math.PI, n = Math.round(a / 90) * 90;
    if (Math.abs(a - n) > 1) { return p; }
    var r = n * Math.PI / 180;
    return { x: ax + Math.cos(r) * len, y: ay + Math.sin(r) * len, p: p.p };
  }
  function pointInShape(s, px, py, pad) {
    var l = toLocal(s, px, py);
    if (s.kind === "rect" || s.kind === "image") {
      return Math.abs(l.x) <= s.w / 2 + pad && Math.abs(l.y) <= s.h / 2 + pad;
    }
    if (s.kind === "ellipse") {
      var rx = s.w / 2 + pad, ry = s.h / 2 + pad;
      return (l.x * l.x) / (rx * rx) + (l.y * l.y) / (ry * ry) <= 1;
    }
    if (s.kind === "vpath") {
      if (s.fill && s.pts.length > 2 && pointInPoly(l.x, l.y, s.pts)) { return true; }
      return vecNearest(s, l.x, l.y).d <= Math.max(pad, (s.stroke ? s.width / 2 : 0) + pad);
    }
    if (pointInPoly(l.x, l.y, s.pts)) { return true; }
    for (var i = 0; i < s.pts.length; i++) {
      if (distToSeg(l.x, l.y, s.pts[i], s.pts[(i + 1) % s.pts.length]) <= pad) { return true; }
    }
    return false;
  }

  // ---- several shapes at once (a selection or a merged group) ----
  function worldPts(s) {
    var out = [], i, hw = s.w / 2, hh = s.h / 2;
    if (s.kind === "rect" || s.kind === "image") {
      var c = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
      for (i = 0; i < 4; i++) { out.push(toWorld(s, c[i][0], c[i][1])); }
    } else if (s.kind === "ellipse") {
      for (i = 0; i < 24; i++) {
        var a = i * 2 * Math.PI / 24;
        out.push(toWorld(s, Math.cos(a) * hw, Math.sin(a) * hh));
      }
    } else {
      for (i = 0; i < s.pts.length; i++) { out.push(toWorld(s, s.pts[i].x, s.pts[i].y)); }
    }
    return out;
  }
  function bboxOf(list) {
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (var i = 0; i < list.length; i++) {
      var pts = worldPts(list[i]);
      for (var j = 0; j < pts.length; j++) {
        x0 = Math.min(x0, pts[j].x); x1 = Math.max(x1, pts[j].x);
        y0 = Math.min(y0, pts[j].y); y1 = Math.max(y1, pts[j].y);
      }
    }
    return { x0: x0, y0: y0, x1: x1, y1: y1 };
  }
  // The box around several shapes: rotate dot above the top middle, 4 corners scale evenly, inside moves.
  function hitMulti(b, px, py, hr, rotOff) {
    var rx = (b.x0 + b.x1) / 2, ry = b.y0 - rotOff;
    if ((px - rx) * (px - rx) + (py - ry) * (py - ry) <= hr * hr) { return { kind: "rotate" }; }
    var corners = [[b.x0, b.y0, b.x1, b.y1], [b.x1, b.y0, b.x0, b.y1],
                   [b.x1, b.y1, b.x0, b.y0], [b.x0, b.y1, b.x1, b.y0]];
    for (var i = 0; i < 4; i++) {
      var c = corners[i];
      if ((px - c[0]) * (px - c[0]) + (py - c[1]) * (py - c[1]) <= hr * hr) {
        return { kind: "scale", cx: c[0], cy: c[1], ax: c[2], ay: c[3] };
      }
    }
    if (px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1) { return { kind: "move" }; }
    return null;
  }
  function scaleFactor(ax, ay, cx, cy, px, py) {
    var vx = cx - ax, vy = cy - ay, len2 = vx * vx + vy * vy;
    if (!len2) { return 1; }
    return Math.max(0.05, ((px - ax) * vx + (py - ay) * vy) / len2);
  }
  // These three always start from the saved copies (orig) so nothing drifts while dragging.
  function applyMove(orig, targets, dx, dy) {
    for (var i = 0; i < targets.length; i++) {
      targets[i].cx = orig[i].cx + dx; targets[i].cy = orig[i].cy + dy;
    }
  }
  function applyScale(orig, targets, ax, ay, k) {
    for (var i = 0; i < targets.length; i++) {
      var o = orig[i], t = targets[i];
      t.cx = ax + (o.cx - ax) * k; t.cy = ay + (o.cy - ay) * k;
      t.w = o.w * k; t.h = o.h * k;
      if (o.pts) {
        t.pts = [];
        for (var j = 0; j < o.pts.length; j++) { t.pts.push({ x: o.pts[j].x * k, y: o.pts[j].y * k }); }
      }
    }
  }
  function applyRotate(orig, targets, px, py, da) {
    for (var i = 0; i < targets.length; i++) {
      var o = orig[i], t = targets[i];
      var d = rotatePoint(o.cx - px, o.cy - py, da);
      t.cx = px + d.x; t.cy = py + d.y; t.rot = o.rot + da;
    }
  }
  // ---- END PURE MATH ----

  // ---- LINE MATH (added for the line shape; builds on the PURE MATH above, no DOM) ----
  // A line is a "poly" with two points that is never closed: pts are local, cx/cy is the middle.
  function lineRefit(s) {
    var k = s.kind;
    s.kind = "poly";
    refit(s);
    s.kind = k;
  }
  function newLine(x0, y0, x1, y1) {
    var mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    return { kind: "line", cx: mx, cy: my, rot: 0,
      w: Math.max(1, Math.abs(x1 - x0)), h: Math.max(1, Math.abs(y1 - y0)),
      pts: [{ x: x0 - mx, y: y0 - my }, { x: x1 - mx, y: y1 - my }] };
  }
  function lineEnd(s, idx) { return toWorld(s, s.pts[idx].x, s.pts[idx].y); }
  function lineLength(s) { return dist(s.pts[0], s.pts[1]); }
  function moveLineEnd(s, idx, px, py) {
    var l = toLocal(s, px, py);
    s.pts[idx] = { x: l.x, y: l.y };
    lineRefit(s);
  }
  // ---- END LINE MATH ----

  // ---- app side: state, drawing, selection overlay, input, options bar ----
  var MAX_SIZE = 120;

  function $(id) { return document.getElementById(id); }
  var layer = $("shapeLayer"), sctx = layer.getContext("2d");
  var ovx = pctx;                                   // selection handles are drawn on the preview overlay canvas
  var bar = $("shapeBar");
  var W = cv.width, H = cv.height, scale = 1;
  var ovDirty = false, ovRaf = 0;
  var tmpA = document.createElement("canvas"), tmpB = document.createElement("canvas");
  var ta = tmpA.getContext("2d"), tb = tmpB.getContext("2d");

  var st = { mode: "outline", alpha: 1 };           // last used look for new shapes (colour + size follow the brush)
  var shapes = [], nextId = 1, nextG = 1;
  var sel = [], selNode = null, draft = null, drag = null, activeId = null;
  var pointsMode = false, multiMode = false, hadSel = false;
  var showBar = false, tappedShape = false;

  function isShapeTool() { return SHAPE_TOOLS.indexOf(currentTool) >= 0; }
  function sync() {                                  // the project canvas size is fixed; only the screen scale changes
    W = cv.width; H = cv.height;
    if (layer.width !== W || layer.height !== H) { layer.width = W; layer.height = H; }
    if (tmpA.width !== W || tmpA.height !== H) { tmpA.width = tmpB.width = W; tmpA.height = tmpB.height = H; }
    scale = unit();
  }

  // ---- state helpers (history lives in the app's own undo stack: every frame snapshot carries its shapes) ----
  function serialize() { return JSON.stringify({ shapes: shapes, nextId: nextId, nextG: nextG }); }
  function parse(img) { return (img && img._sh) ? JSON.parse(img._sh) : null; }
  function tag(img) { img._sh = serialize(); img._shn = shapes.length; }
  function copyTag(from, to) { to._sh = from._sh; to._shn = from._shn; }
  function byId(id) {
    for (var i = 0; i < shapes.length; i++) { if (shapes[i].id === id) { return shapes[i]; } }
    return null;
  }
  function selShapes() {
    return shapes.filter(function (s) { return sel.indexOf(s.id) >= 0 && mine(s); });
  }
  function clone(list) { return JSON.parse(JSON.stringify(list)); }
  // Imported images live in shapes as data URLs; one decoded element per URL is shared by every frame / snapshot.
  var imgCache = {};
  function imageEl(s) {
    var im = imgCache[s.src];
    if (!im) {
      im = new Image();
      im.onload = function () {                       // first decode: repaint the canvas and refresh cached thumbnails
        try {
          frames.forEach(function (f) { if (f) { f._thumb = null; } });
          render();
          renderTimeline();
        } catch (err) {}
      };
      im.src = s.src;
      imgCache[s.src] = im;
    }
    return im;
  }
  // ---- image objects: placed as shapes; crop is a source rect, so the file is never rewritten or baked ----
  var cropMode = false;
  function cropTarget() {
    var t = selShapes();
    return (t.length === 1 && t[0].kind === "image") ? t[0] : null;
  }
  function toggleCrop() {
    if (cropMode) { cropMode = false; render(); return; }
    if (!cropTarget()) { return; }
    cropMode = true; pointsMode = false; multiMode = false;
    render();
  }
  function cropHit(s, l, hr) {
    var hw = s.w / 2, hh = s.h / 2, c = s.crop || { x: 0, y: 0, w: 1, h: 1 };
    var L = -hw + c.x * s.w, T = -hh + c.y * s.h, R = L + c.w * s.w, B = T + c.h * s.h;
    var sx = 0, sy = 0;
    if (l.y >= T - hr && l.y <= B + hr) {
      if (Math.abs(l.x - L) <= hr) { sx = -1; } else if (Math.abs(l.x - R) <= hr) { sx = 1; }
    }
    if (l.x >= L - hr && l.x <= R + hr) {
      if (Math.abs(l.y - T) <= hr) { sy = -1; } else if (Math.abs(l.y - B) <= hr) { sy = 1; }
    }
    return (sx || sy) ? { sx: sx, sy: sy } : null;
  }
  function cropMove(d, px, py) {
    var o = d.orig, c0 = o.crop, s = byId(d.id);
    if (!s) { return; }
    var l = rotatePoint(px - o.cx, py - o.cy, -(o.rot || 0));
    var fx = c0.w / o.w, fy = c0.h / o.h, minF = 0.03;
    var nL = c0.x, nR = c0.x + c0.w, nT = c0.y, nB = c0.y + c0.h;
    if (d.sx < 0) { nL = Math.min(nR - minF, Math.max(0, c0.x + (l.x - d.startL.x) * fx)); }
    if (d.sx > 0) { nR = Math.max(nL + minF, Math.min(1, c0.x + c0.w + (l.x - d.startL.x) * fx)); }
    if (d.sy < 0) { nT = Math.min(nB - minF, Math.max(0, c0.y + (l.y - d.startL.y) * fy)); }
    if (d.sy > 0) { nB = Math.max(nT + minF, Math.min(1, c0.y + c0.h + (l.y - d.startL.y) * fy)); }
    var sL = (nL - c0.x) * o.w / c0.w, sR = (nR - (c0.x + c0.w)) * o.w / c0.w;
    var sT = (nT - c0.y) * o.h / c0.h, sB = (nB - (c0.y + c0.h)) * o.h / c0.h;
    s.crop = { x: nL, y: nT, w: nR - nL, h: nB - nT };
    s.w = Math.max(1, o.w - sL + sR);
    s.h = Math.max(1, o.h - sT + sB);
    var sh = rotatePoint((sL + sR) / 2, (sT + sB) / 2, o.rot || 0);
    s.cx = o.cx + sh.x; s.cy = o.cy + sh.y;
    d.changed = true;
  }
  function addImage(src, x, y, w, h) {
    var s = { id: nextId++, kind: "image", src: src, cx: x, cy: y, w: w, h: h, rot: 0, one: false,
              mode: "fill", color: "#000000", size: 1, alpha: 1, blur: 0, g: 0, crop: { x: 0, y: 0, w: 1, h: 1 } };
    shapes.push(s); sel = [s.id]; selNode = null; draft = null;
    render(); commit();
    return s;
  }
  function idsOfGroupOf(s) {
    if (!s.g) { return [s.id]; }
    return shapes.filter(function (m) { return m.g === s.g; }).map(function (m) { return m.id; });
  }
  function pickShape(x, y) {
    var pad = 8 * scale;
    for (var i = shapes.length - 1; i >= 0; i--) {
      if (!mine(shapes[i])) { continue; } if (isVec(shapes[i]) && currentTool !== "vpen" && currentTool !== "vedit") { continue; }
      if (pointInShape(shapes[i], x, y, pad)) { return shapes[i]; }
    }
    return null;
  }
  function selectShape(s, additive) {
    var ids = idsOfGroupOf(s);
    if (additive) {
      var all = ids.every(function (id) { return sel.indexOf(id) >= 0; });
      if (all) { sel = sel.filter(function (id) { return ids.indexOf(id) < 0; }); }
      else { ids.forEach(function (id) { if (sel.indexOf(id) < 0) { sel.push(id); } }); }
    } else {
      sel = ids;
    }
    selNode = null;
  }
  function ensurePolys() {                           // rectangles / ellipses become editable polygons; lines stay lines
    var need = selShapes().filter(function (s) { return s.kind !== "poly" && s.kind !== "line" && s.kind !== "image"; });
    need.forEach(toPoly);
    return need.length > 0;
  }

  // ---- drawing shapes ----
  function pathShape(g, s) {
    if (s.kind === "vpath") { traceVPath(g, s); return; }
    g.beginPath();
    if (s.kind === "ellipse") {
      g.ellipse(0, 0, Math.max(0.5, s.w / 2), Math.max(0.5, s.h / 2), 0, 0, Math.PI * 2);
    } else if (s.kind === "line") {
      g.moveTo(s.pts[0].x, s.pts[0].y);
      g.lineTo(s.pts[1].x, s.pts[1].y);
    } else if (s.kind === "poly") {
      var n = s.pts.length, i;
      g.moveTo(s.pts[0].x, s.pts[0].y);
      if (s.smooth) {
        for (i = 0; i < n; i++) {
          var b = catmull(s.pts, i);
          g.bezierCurveTo(b[1].x, b[1].y, b[2].x, b[2].y, b[3].x, b[3].y);
        }
      } else {
        for (i = 1; i < n; i++) { g.lineTo(s.pts[i].x, s.pts[i].y); }
      }
      g.closePath();
    } else {
      g.rect(-s.w / 2, -s.h / 2, s.w, s.h);
    }
  }
  // alpha1 = true draws at full opacity (used inside a merged group, which applies opacity once)
  var pixLevel = 0, pixC = document.createElement("canvas"), pixX = pixC.getContext("2d", { willReadFrequently: true });
  function drawPix(g, s) {
    g.translate(s.cx, s.cy); g.rotate(s.rot || 0);
    g.beginPath();
    var inner = [], i, j;
    if (s.kind === "line") {
      var a = s.pts[0], b = s.pts[1], dx = b.x - a.x, dy = b.y - a.y;
      var steep = Math.abs(dy) > Math.abs(dx), maj = Math.max(Math.abs(dx), Math.abs(dy), 1);
      var n = Math.max(1, Math.min(s.px, Math.round(maj))), c = maj / n;
      var k = Math.max(1, Math.round(s.size / c));
      for (i = 0; i < n; i++) {
        var t = (i + 0.5) / n, x = a.x + dx * t, y = a.y + dy * t;
        if (steep) { x = Math.round(x / c - k / 2) * c; g.rect(x, y - c / 2, k * c, c); }
        else { y = Math.round(y / c - k / 2) * c; g.rect(x - c / 2, y, c, k * c); }
      }
      g.fillStyle = s.color; g.fill(); return;
    }
    var filled = s.mode === "fill", pad = filled ? 0 : s.size;
    var OW = s.w + pad, OH = s.h + pad, cell = Math.max(OW, OH, 1) / s.px;
    var cols = Math.max(1, Math.round(OW / cell)), rows = Math.max(1, Math.round(OH / cell));
    var cw = OW / cols, ch = OH / rows, m = new Uint8Array(cols * rows);
    pixX.setTransform(1, 0, 0, 1, 0, 0);
    pathShape(pixX, s);
    for (j = 0; j < rows; j++) for (i = 0; i < cols; i++) {
      if (pixX.isPointInPath(((i + 0.5) * cw - OW / 2) * s.w / OW, ((j + 0.5) * ch - OH / 2) * s.h / OH)) { m[j * cols + i] = 1; }
    }
    var th = Math.max(1, Math.round(s.size / cell));
    var d = new Uint16Array(cols * rows);
    function at(x, y) { return x < 0 || y < 0 || x >= cols || y >= rows ? 0 : d[y * cols + x]; }
    for (j = 0; j < rows; j++) for (i = 0; i < cols; i++) {
      if (m[j * cols + i]) { d[j * cols + i] = Math.min(at(i - 1, j), at(i, j - 1)) + 1; }
    }
    for (j = rows - 1; j >= 0; j--) for (i = cols - 1; i >= 0; i--) {
      if (m[j * cols + i]) { d[j * cols + i] = Math.min(d[j * cols + i], at(i + 1, j) + 1, at(i, j + 1) + 1); }
    }
    for (j = 0; j < rows; j++) for (i = 0; i < cols; i++) {
      var v = d[j * cols + i]; if (!v) { continue; }
      if (filled || v <= th) { g.rect(i * cw - OW / 2, j * ch - OH / 2, cw, ch); }
      else if (s.inner) { inner.push(i, j); }
    }
    g.fillStyle = s.color; g.fill();
    if (inner.length) {
      g.beginPath();
      for (i = 0; i < inner.length; i += 2) { g.rect(inner[i] * cw - OW / 2, inner[i + 1] * ch - OH / 2, cw, ch); }
      g.fillStyle = s.inner; g.fill();
    }
  }
  function drawShape(g, s, alpha1) {
    g.save();
    g.globalAlpha = alpha1 ? 1 : s.alpha * lyA(s);
    if (s.kind === "vpath") {
      g.translate(s.cx, s.cy);
      g.rotate(s.rot || 0);
      traceVPath(g, s);
      if (s.fill && s.pts.length > 2) {
        g.fillStyle = s.fillCol;
        g.fill();
      }
      if (s.stroke || s.pts.length < 3) {
        g.lineWidth = s.width;
        g.lineJoin = "round";
        g.lineCap = "round";
        g.strokeStyle = s.strokeCol;
        g.stroke();
      }
      g.restore();
      return;
    }
    if (s.kind === "image") {                        // imported images stay editable objects: never baked into the frame
      const im = imageEl(s);
      if (!im.complete || !im.naturalWidth) { g.restore(); return; }   // not decoded yet: onload re-renders
      const c = s.crop || { x: 0, y: 0, w: 1, h: 1 };
      const sw = im.naturalWidth, sh = im.naturalHeight;
      g.translate(s.cx, s.cy);
      g.rotate(s.rot || 0);
      g.drawImage(im, c.x * sw, c.y * sh, Math.max(1, c.w * sw), Math.max(1, c.h * sh),
                      -s.w / 2, -s.h / 2, s.w, s.h);
      g.restore();
      return;
    }
    if (s.px > 0) { drawPix(g, s); g.restore(); return; } if (s.blur > 0) {                                  // blurred shape: soft edges that blend, like an airbrush
      var filled = s.mode === "fill" && s.kind !== "line";
      var sig = filled ? Math.max(4, 0.15 * Math.min(s.w || 40, s.h || 40)) : Math.max(1, s.size * 1.2);
      g.filter = "blur(" + Math.max(0.4, s.blur / 100 * sig) + "px)";
    }
    g.translate(s.cx, s.cy);
    g.rotate(s.rot);
    pathShape(g, s);
    if (s.inner && s.mode !== "fill" && s.kind !== "line") { g.fillStyle = s.inner; g.fill(); }
    if (s.mode === "fill" && s.kind !== "line") {
      g.fillStyle = s.color;
      g.fill();
    } else {
      g.lineWidth = s.size;
      g.lineJoin = "round";
      g.lineCap = "round";
      g.strokeStyle = s.color;
      g.stroke();
    }
    g.restore();
  }
  function eraseInside(g, s) {
    if (s.kind === "line") { return; }               // a line has no inside
    if (s.kind === "image") { return; }              // an image is never cut by its group neighbours
    g.save();
    g.globalCompositeOperation = "destination-out";
    g.translate(s.cx, s.cy);
    g.rotate(s.rot);
    pathShape(g, s);
    g.fillStyle = "#000";
    g.fill();
    g.restore();
  }
  // Merged shapes look like ONE shape: each outline loses the part that sits inside another member.
  function drawGroup(g, members) {
    ta.clearRect(0, 0, W, H);
    for (var i = 0; i < members.length; i++) {
      tb.clearRect(0, 0, W, H);
      drawShape(tb, members[i], true);
      if (members[i].mode !== "fill" && members[i].kind !== "line") {
        for (var j = 0; j < members.length; j++) {
          if (j !== i) { eraseInside(tb, members[j]); }
        }
      }
      ta.drawImage(tmpB, 0, 0);
    }
    g.save();
    g.globalAlpha = members[0].alpha * lyA(members[0]);
    g.drawImage(tmpA, 0, 0);
    g.restore();
  }
  function paintList(g, list, extra) {
    var done = {};
    list.forEach(function (s) {
      if (!s.g) { drawShape(g, s, false); return; }
      if (done[s.g]) { return; }
      done[s.g] = true;
      drawGroup(g, list.filter(function (m) { return m.g === s.g; }));
    });
    if (extra) { drawShape(g, extra, false); }
  }
  // Paint the shapes of ANY frame snapshot onto a 2d context (thumbnails + onion skin use this).
  function paint(g, img) {
    var o = parse(img);
    if (!o || !o.shapes.length) { return; }
    sync();
    paintList(g, o.shapes, null);
  }
  function renderScene() {
    sync();
    sctx.clearRect(0, 0, W, H);
    var rest = shapes.filter(function (s) { return !isVec(s); });
    var d = draft && !isVec(draft) ? draft : null;
    var any = rest.length > 0 || !!d;
    if (any) { paintList(sctx, rest, d); }
    setCanvasVisible(layer, any);
    if (any !== (shapes.length > 0 || !!draft)) { scheduleOverlay(); }
  }

  // ---- selection overlay ----
  // Screen coordinates of a canvas point, including the current zoom/pan (CSS transform on sheetWrap),
  // relative to the overlay canvas that covers the stage viewport.
  function screenOf(cx, cy) {
    var r = cv.getBoundingClientRect(), st = stageEl.getBoundingClientRect();
    return { x: r.left + (cx / PROJECT.w) * r.width - st.left,
             y: r.top + (cy / PROJECT.h) * r.height - st.top };
  }
  function rotOffset() { return 34; }                       // screen px, constant at every zoom
  function dashed(on) {
    ovx.setLineDash(on ? [6, 4] : []);
  }
  function flushOverlay() { ovRaf = 0; if (ovDirty) { ovDirty = false; drawOverlay(); } }
  function scheduleOverlay() { ovDirty = true; if (!ovRaf) ovRaf = requestAnimationFrame(flushOverlay); }
  function drawOrientedBox(s, faint) {
    var r = cv.getBoundingClientRect(), m = r.width / PROJECT.w;
    var c = screenOf(s.cx, s.cy);
    var hw = s.w / 2 * m, hh = s.h / 2 * m, i;
    ovx.save();
    ovx.translate(c.x, c.y);
    ovx.rotate(s.rot);
    ovx.lineWidth = (faint ? 1 : 1.5);
    ovx.strokeStyle = faint ? "#ff6e6c" : "#1f1235";
    dashed(true);
    ovx.strokeRect(-hw, -hh, s.w * m, s.h * m);
    dashed(false);
    if (!faint) {
      ovx.beginPath();
      ovx.moveTo(0, -hh);
      ovx.lineTo(0, -hh - rotOffset());
      ovx.stroke();
      for (i = 0; i < HANDLES.length; i++) {
        var hx = HANDLES[i].sx * hw, hy = HANDLES[i].sy * hh;
        ovx.fillStyle = "#ffffff";
        ovx.fillRect(hx - 7, hy - 7, 14, 14);
        ovx.strokeRect(hx - 7, hy - 7, 14, 14);
      }
      ovx.beginPath();
      ovx.arc(0, -hh - rotOffset(), 9, 0, Math.PI * 2);
      ovx.fillStyle = "#ff6e6c";
      ovx.fill();
      ovx.stroke();
    }
    ovx.restore();
  }
  function drawMultiBox(b) {
    var r = cv.getBoundingClientRect(), m = r.width / PROJECT.w;
    var cx = (b.x0 + b.x1) / 2, cy = b.y0;
    var c = screenOf(cx, cy);
    var hw = (b.x1 - b.x0) / 2 * m, hh = (b.y1 - b.y0) / 2 * m, i;
    ovx.save();
    ovx.lineWidth = 1.5;
    ovx.strokeStyle = "#1f1235";
    dashed(true);
    ovx.strokeRect(c.x - hw, c.y - hh, (b.x1 - b.x0) * m, (b.y1 - b.y0) * m);
    dashed(false);
    ovx.beginPath();
    ovx.moveTo(c.x, c.y - hh);
    ovx.lineTo(c.x, c.y - hh - rotOffset());
    ovx.stroke();
    var cs = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];
    for (i = 0; i < 4; i++) {
      var p = screenOf(cs[i][0], cs[i][1]);
      ovx.fillStyle = "#ffffff";
      ovx.fillRect(p.x - 7, p.y - 7, 14, 14);
      ovx.strokeRect(p.x - 7, p.y - 7, 14, 14);
    }
    ovx.beginPath();
    ovx.arc(c.x, c.y - hh - rotOffset(), 9, 0, Math.PI * 2);
    ovx.fillStyle = "#ff6e6c";
    ovx.fill();
    ovx.stroke();
    ovx.restore();
  }
  function drawPoints(s) {
    var i;
    ovx.save();
    ovx.lineWidth = 1.5;
    ovx.strokeStyle = "#ff6e6c";
    dashed(true);
    ovx.beginPath();
    var w0 = toWorld(s, s.pts[0].x, s.pts[0].y);
    var p0 = screenOf(w0.x, w0.y);
    ovx.moveTo(p0.x, p0.y);
    for (i = 1; i < s.pts.length; i++) {
      var w = toWorld(s, s.pts[i].x, s.pts[i].y);
      var p = screenOf(w.x, w.y);
      ovx.lineTo(p.x, p.y);
    }
    ovx.closePath();
    ovx.stroke();
    dashed(false);
    ovx.strokeStyle = "#1f1235";
    for (i = 0; i < s.pts.length; i++) {
      var on = selNode && selNode.id === s.id && selNode.idx === i;
      var w = toWorld(s, s.pts[i].x, s.pts[i].y);
      var p = screenOf(w.x, w.y);
      ovx.beginPath();
      ovx.arc(p.x, p.y, 8, 0, Math.PI * 2);
      ovx.fillStyle = on ? "#ff6e6c" : "#ffffff";
      ovx.fill();
      ovx.stroke();
    }
    ovx.restore();
  }
  function drawLineHandles(s) {                       // a line: two round end handles
    var i, a = lineEnd(s, 0), b = lineEnd(s, 1), pa = screenOf(a.x, a.y), pb = screenOf(b.x, b.y);
    ovx.save();
    ovx.lineWidth = 1.5;
    ovx.strokeStyle = "#ff6e6c";
    dashed(true);
    ovx.beginPath();
    ovx.moveTo(pa.x, pa.y);
    ovx.lineTo(pb.x, pb.y);
    ovx.stroke();
    dashed(false);
    ovx.strokeStyle = "#1f1235";
    for (i = 0; i < 2; i++) {
      var e = i ? pb : pa;
      ovx.beginPath();
      ovx.arc(e.x, e.y, 9, 0, Math.PI * 2);
      ovx.fillStyle = "#ffffff";
      ovx.fill();
      ovx.stroke();
    }
    ovx.restore();
  }
  function drawCropOverlay(s) {
    var r = cv.getBoundingClientRect(), m = r.width / PROJECT.w;
    var c = screenOf(s.cx, s.cy);
    var crop = s.crop || { x: 0, y: 0, w: 1, h: 1 };
    var hw = s.w / 2, hh = s.h / 2;
    var L = -hw + crop.x * s.w, T = -hh + crop.y * s.h, R = L + crop.w * s.w, B = T + crop.h * s.h;
    ovx.save();
    ovx.translate(c.x, c.y);
    ovx.rotate(s.rot || 0);
    ovx.beginPath();
    ovx.rect(-hw * m, -hh * m, s.w * m, s.h * m);
    ovx.rect(L * m, T * m, (R - L) * m, (B - T) * m);
    ovx.fillStyle = "rgba(10, 8, 20, .45)";
    ovx.fill("evenodd");
    ovx.lineWidth = 1.5;
    ovx.strokeStyle = "#ffffff";
    ovx.strokeRect(L * m, T * m, (R - L) * m, (B - T) * m);
    var hs = 8;
    ovx.fillStyle = "#ffffff";
    [[L, T], [R, T], [R, B], [L, B]].forEach(function (q) {
      ovx.fillRect(q[0] * m - hs / 2, q[1] * m - hs / 2, hs, hs);
    });
    ovx.restore();
  }
  function drawVecScreen(list) {
    var r = cv.getBoundingClientRect(), m = r.width / PROJECT.w, o = screenOf(0, 0);
    list.forEach(function (s) {
      if (s.pts.length < 2) { return; }
      ovx.save();
      ovx.translate(o.x + s.cx * m, o.y + s.cy * m);
      ovx.scale(m, m);
      traceVPath(ovx, s);
      ovx.globalAlpha = s.alpha * lyA(s);
      if (s.fill && s.pts.length > 2 && s !== draft) {
        ovx.fillStyle = s.fillCol;
        ovx.fill();
      }
      if (s.stroke || s === draft || s.pts.length < 3) {
        ovx.lineWidth = (s.stroke || s.pts.length < 3) ? s.width : 2 / m;
        ovx.lineJoin = "round";
        ovx.lineCap = "round";
        ovx.strokeStyle = s.strokeCol;
        ovx.stroke();
      }
      ovx.restore();
    });
  }
  function drawVecHandles() {
    var list = draft ? [draft] : selShapes().filter(isVec);
    if (!list.length) { return; }
    ovx.save();
    list.forEach(function (s) {
      var i, q, w, p;
      if (s === draft) {
        if (s.pts.length) {
          q = s.pts[s.pts.length - 1];
          w = toWorld(s, q.x + q.ox, q.y + q.oy);
          var aw = toWorld(s, q.x, q.y), ap = screenOf(aw.x, aw.y), hp = screenOf(w.x, w.y);
          if (Math.abs(q.ox) + Math.abs(q.oy) > 0.01) {
            ovx.beginPath(); ovx.moveTo(ap.x, ap.y); ovx.lineTo(hp.x, hp.y);
            ovx.lineWidth = 1.5; ovx.strokeStyle = "#e0457b"; ovx.stroke();
            ovx.beginPath(); ovx.arc(hp.x, hp.y, 5.5, 0, Math.PI * 2);
            ovx.fillStyle = "#fff"; ovx.fill(); ovx.lineWidth = 2; ovx.stroke();
          }
        }
      } else if (selNode && selNode.id === s.id && s.pts[selNode.idx]) {
        q = s.pts[selNode.idx];
        var anchors = [[q.ix, q.iy], [q.ox, q.oy]];
        var wq = toWorld(s, q.x, q.y), pq = screenOf(wq.x, wq.y);
        for (i = 0; i < 2; i++) {
          if (Math.abs(anchors[i][0]) + Math.abs(anchors[i][1]) < 0.01) { continue; }
          w = toWorld(s, q.x + anchors[i][0], q.y + anchors[i][1]);
          p = screenOf(w.x, w.y);
          ovx.beginPath(); ovx.moveTo(pq.x, pq.y); ovx.lineTo(p.x, p.y);
          ovx.lineWidth = 1.5; ovx.strokeStyle = "#e0457b"; ovx.stroke();
          ovx.beginPath(); ovx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
          ovx.fillStyle = "#fff"; ovx.fill(); ovx.lineWidth = 2; ovx.stroke();
        }
      }
      for (i = 0; i < s.pts.length; i++) {
        var ww = toWorld(s, s.pts[i].x, s.pts[i].y), pp = screenOf(ww.x, ww.y);
        var on = (s !== draft && selNode && selNode.id === s.id && selNode.idx === i) ||
          (s === draft && i === s.pts.length - 1);
        ovx.beginPath();
        if (s.pts[i].smooth) { ovx.arc(pp.x, pp.y, 6, 0, Math.PI * 2); }
        else { ovx.rect(Math.round(pp.x) - 5, Math.round(pp.y) - 5, 10, 10); }
        ovx.fillStyle = on ? "#1696d2" : "#fff";
        ovx.fill();
        ovx.lineWidth = 2; ovx.strokeStyle = "#1696d2"; ovx.stroke();
      }
    });
    ovx.restore();
  }
  var hsId = null; function drawOverlay() {
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    ovx.setTransform(dpr, 0, 0, dpr, 0, 0);                   // draw in CSS pixels; DPR backing store keeps it sharp
    ovx.clearRect(0, 0, previewCv.clientWidth, previewCv.clientHeight);
    var vecs = shapes.filter(isVec);
    if (draft && isVec(draft)) { vecs = vecs.concat([draft]); }
    if (vecs.length) { setCanvasVisible(previewCv, true); drawVecScreen(vecs); }
    if (!isShapeTool()) { if (!vecs.length) { setCanvasVisible(previewCv, false); } return; }
    if (currentTool === "vpen" || currentTool === "vedit") {
      drawVecHandles();
      if (!vecs.length) { setCanvasVisible(previewCv, false); }
      return;
    }
    var t = selShapes();
    if (!t.length) { if (!vecs.length) { setCanvasVisible(previewCv, false); } return; }   // clear the overlay when nothing is selected
    setCanvasVisible(previewCv, true);
    if (cropMode) {
      var cs = cropTarget();
      if (!cs) { cropMode = false; } else { drawCropOverlay(cs); return; }
    }
    if (pointsMode) {
      t.forEach(function (s) {
        if (s.kind === "poly") { drawPoints(s); } else if (s.kind === "line") { drawLineHandles(s); }
      });
      return;
    }
    if (t.length === 1) {
      if (multiMode || hsId === t[0].id) { if (t[0].kind === "line") { drawLineHandles(t[0]); } else { drawOrientedBox(t[0], false); } }
      return;
    }
    if (!multiMode && hsId !== t[0].id) { return; } t.forEach(function (s) { drawOrientedBox(s, true); });
    drawMultiBox(bboxOf(t));
  }

  function render() {
    shapes.forEach(function (x) { if (x.ly == null) { x.ly = LY.list[LY.active].id; } }); if (ovRaf) { cancelAnimationFrame(ovRaf); ovRaf = 0; ovDirty = false; }
    renderScene();
    drawOverlay();
    updateUi();
    syncVecUI();
    if (!playing && frames[cur]) { queueLiveThumb(); }
  }

  // ---- pointer input (one finger only) ----
  function pt(e) {
    var r = cv.getBoundingClientRect();
    scale = r.width ? W / r.width : 1;
    return { x: (e.clientX - r.left) * scale, y: (e.clientY - r.top) * (r.height ? H / r.height : 1) };
  }
  function styleOf(o, tool) {                        // look of a NEW shape: brush colour + brush-based width, as before
    if (!o.kind) { o.kind = (tool === "circle") ? "ellipse" : "rect"; }
    o.one = (tool === "square" || tool === "circle");
    o.mode = (o.kind === "line") ? "outline" : st.mode;
    o.color = brushColor;
    o.size = Math.min(MAX_SIZE, Math.max(2, Math.round(Math.max(2, brushSize * 0.5) * unit())));
    o.px = pixLevel; o.alpha = st.alpha; o.rot = o.rot || 0; o.g = 0; o.blur = brushBlur;
    return o;
  }
  function bigEnough(s) {
    if (s.kind === "line") { return lineLength(s) >= MIN_SIZE; }
    return s.w >= MIN_SIZE && s.h >= MIN_SIZE;
  }
  function startTransform(kind, t, p, extra) {
    drag = { kind: kind, start: p, ids: t.map(function (s) { return s.id; }), orig: clone(t), changed: false };
    for (var key in extra) { if (extra.hasOwnProperty(key)) { drag[key] = extra[key]; } }
  }

  // ---- vector pen / edit input ----
  function pickVec(x, y) {
    for (var i = shapes.length - 1; i >= 0; i--) {
      if (isVec(shapes[i]) && mine(shapes[i]) && pointInShape(shapes[i], x, y, 12 * scale)) { return shapes[i]; }
    }
    return null;
  }
  function syncVecUI() {
    var t = selShapes().filter(isVec);
    var s = t.length === 1 ? t[0] : null;
    if (s) {
      vecStyle.fill = s.fill; vecStyle.stroke = s.stroke; vecStyle.width = s.width;
      vecStyle.opacity = Math.round(s.alpha * 100);
      vecStyle.fillCol = s.fillCol; vecStyle.strokeCol = s.strokeCol;
    }
    var vPen = document.getElementById("vPen"), vEdit = document.getElementById("vEdit");
    var vPenActs = document.getElementById("vPenActs"), vEditActs = document.getElementById("vEditActs");
    if (vPen) { vPen.classList.toggle("on", currentTool === "vpen"); }
    if (vEdit) { vEdit.classList.toggle("on", currentTool === "vedit"); }
    if (vPenActs) { vPenActs.hidden = currentTool !== "vpen"; }
    if (vEditActs) { vEditActs.hidden = currentTool !== "vedit"; }
    var vf = document.getElementById("vFill"), vs = document.getElementById("vStroke");
    if (vf) { vf.classList.toggle("on", vecStyle.fill); }
    if (vs) { vs.classList.toggle("on", vecStyle.stroke); }
    var w = document.getElementById("vWidth"), o = document.getElementById("vOpacity");
    if (w) { w.value = vecStyle.width; document.getElementById("vWv").textContent = vecStyle.width; }
    if (o) { o.value = vecStyle.opacity; document.getElementById("vOv").textContent = vecStyle.opacity; }
    var add = document.getElementById("vAdd");
    if (add) { add.classList.toggle("on", vecAdd); add.disabled = !s; }
    var hasPt = !!(s && selNode && s.pts[selNode.idx]);
    ["vDelPt", "vType"].forEach(function (id) {
      var b = document.getElementById(id); if (b) { b.disabled = !hasPt; }
    });
    var del = document.getElementById("vDelPath"); if (del) { del.disabled = !s; }
    var fin = document.getElementById("vFinish"); if (fin) { fin.disabled = !(draft && draft.pts && draft.pts.length >= 2); }
    var can = document.getElementById("vCancel"); if (can) { can.disabled = !draft; }
  }
  function setVecTool(t) {
    if (draft) { finishVec(false); }
    currentTool = t;
    var vb = document.getElementById("vectorBtn");
    if (vb) { vb.classList.add("active"); }
    var bb = document.getElementById("brushBtn");
    if (bb) { bb.classList.remove("active"); }
    document.querySelectorAll("[data-tool]").forEach(function (b) { b.classList.remove("active"); });
    var sb = document.getElementById("shapesBtn"); if (sb) { sb.classList.remove("active"); }
    ["brushes", "shapes", "toolOpts"].forEach(function (id) {
      var el = document.getElementById(id); if (el) { el.classList.remove("open"); }
    });
    toolChanged();
    syncVecUI();
  }
  document.addEventListener("click", function (e) { if (!draft || !isVec(draft) || !e.target.closest("#undoBtn")) { return; } e.stopImmediatePropagation(); draft.pts.pop(); if (!draft.pts.length) { draft = null; } render(); syncVecUI(); }, true); function finishVec(goEdit) {
    if (!draft) { return false; }
    if (!draft.pts || draft.pts.length < 2) { draft = null; render(); return false; }
    var p = draft; if (!p.closed) { p.fill = false; p.stroke = true; }
    draft = null;
    refit(p);
    p.id = nextId++;
    shapes.push(p);
    sel = [p.id]; selNode = null; vecAdd = false;
    render();
    commit();
    if (goEdit) { setVecTool("vedit"); } else { syncVecUI(); }
    return true;
  }
  function vecPenDown(p) {
    if (draft && draft.pts && draft.pts.length >= 3) {
      var f = toWorld(draft, draft.pts[0].x, draft.pts[0].y);
      if (dist(f, p) <= 18 * scale) { draft.closed = true; finishVec(true); return; }
    }
    if (!draft && pickVec(p.x, p.y)) { setVecTool("vedit"); vecEditDown(p); return; }
    if (!draft) { draft = newVecPath(); }
    var l = toLocal(draft, p.x, p.y);
    draft.pts.push(mkVecPt(l.x, l.y, 0, 0, 0, 0, false)); document.getElementById("undoBtn").disabled = false;
    drag = { kind: "vpen", start: p, moved: false };
    render();
    syncVecUI();
  }
  function vecEditDown(p) {
    var t = selShapes().filter(isVec), s = t.length === 1 ? t[0] : null, i;
    if (s && selNode && s.pts[selNode.idx]) {
      var q = s.pts[selNode.idx];
      var hs = [["in", q.ix, q.iy], ["out", q.ox, q.oy]];
      for (i = 0; i < 2; i++) {
        if (Math.abs(hs[i][1]) + Math.abs(hs[i][2]) < 0.01) { continue; }
        var hw = toWorld(s, q.x + hs[i][1], q.y + hs[i][2]);
        if (dist(hw, p) <= 18 * scale) {
          drag = { kind: "vhandle", id: s.id, idx: selNode.idx, which: hs[i][0], start: p, moved: false };
          render();
          return;
        }
      }
    }
    if (s) {
      for (i = s.pts.length - 1; i >= 0; i--) {
        var aw = toWorld(s, s.pts[i].x, s.pts[i].y);
        if (dist(aw, p) <= 18 * scale) {
          var was = !!(selNode && selNode.id === s.id && selNode.idx === i);
          selNode = { id: s.id, idx: i };
          var l = toLocal(s, p.x, p.y);
          drag = { kind: "vpoint", id: s.id, idx: i, offx: l.x - s.pts[i].x, offy: l.y - s.pts[i].y,
            start: p, moved: false, wasSel: was };
          render();
          syncVecUI();
          return;
        }
      }
      if (vecAdd) {
        var ne = nearestEdge(s, p.x, p.y);
        if (ne && ne.d <= 18 * scale) {
          var at = insertPoint(s, ne);
          selNode = { id: s.id, idx: at };
          drag = { kind: "vpoint", id: s.id, idx: at, offx: 0, offy: 0, start: p, moved: true, wasSel: false };
          render();
          syncVecUI();
          return;
        }
      }
    }
    var picked = pickVec(p.x, p.y);
    if (picked) {
      if (picked !== s) { selectShape(picked, false); s = picked; }
      else { selNode = null; }
      drag = { kind: "vpath", id: picked.id, start: p,
        orig: picked.pts.map(function (q) { return { x: q.x, y: q.y, ix: q.ix, iy: q.iy, ox: q.ox, oy: q.oy, smooth: q.smooth }; }),
        moved: false };
      render();
      syncVecUI();
      return;
    }
    sel = []; selNode = null; vecAdd = false;
    render();
    syncVecUI();
    closeToolPanels();
  }
  function vecMove(p) {
    if (!drag) { return; }
    var s = drag.kind === "vpen" ? draft : byId(drag.id);
    if (!s) { return; }
    var w = toLocal(s, p.x, p.y), q, i;
    if (drag.kind === "vpen") {
      if (!drag.moved) { if (dist(p, drag.start) < 5 * scale) { return; } drag.moved = true; }
      q = s.pts[s.pts.length - 1];
      q.smooth = true;
      q.ox = w.x - q.x; q.oy = w.y - q.y; q.ix = -q.ox; q.iy = -q.oy;
    } else if (drag.kind === "vpoint") {
      if (!drag.moved) { if (dist(p, drag.start) < 6 * scale) { return; } drag.moved = true; }
      q = s.pts[drag.idx];
      q.x = w.x - drag.offx; q.y = w.y - drag.offy;
    } else if (drag.kind === "vhandle") {
      if (!drag.moved) { if (dist(p, drag.start) < 3 * scale) { return; } drag.moved = true; }
      q = s.pts[drag.idx];
      setVecHandle(q, drag.which, w.x - q.x, w.y - q.y);
    } else if (drag.kind === "vpath") {
      if (!drag.moved) { if (dist(p, drag.start) < 6 * scale) { return; } drag.moved = true; }
      var dx = w.x - toLocal(s, drag.start.x, drag.start.y).x;
      var dy = w.y - toLocal(s, drag.start.x, drag.start.y).y;
      for (i = 0; i < drag.orig.length; i++) {
        s.pts[i].x = drag.orig[i].x + dx; s.pts[i].y = drag.orig[i].y + dy;
        s.pts[i].ix = drag.orig[i].ix; s.pts[i].iy = drag.orig[i].iy;
        s.pts[i].ox = drag.orig[i].ox; s.pts[i].oy = drag.orig[i].oy;
        s.pts[i].smooth = drag.orig[i].smooth;
      }
    }
    render();
  }
  function vecEnd() {
    if (!drag) { return; }
    var s = drag.kind === "vpen" ? draft : byId(drag.id);
    var changed = false;
    var pointTap = drag.kind === "vpoint" && !drag.moved;
    if (drag.kind === "vpoint") {
      if (drag.moved) { refit(s); changed = true; }
      else if (drag.wasSel) { toggleVecType(s, drag.idx); refit(s); changed = true; }
    } else if (drag.kind === "vhandle") {
      if (drag.moved) { refit(s); changed = true; }
    } else if (drag.kind === "vpath") {
      if (drag.moved) { refit(s); changed = true; }
    }
    drag = null;
    render();
    syncVecUI();
    if (changed) { commit(); }
    if (pointTap) {
      panelTapGuard = true;
      setTimeout(function () { panelTapGuard = false; }, 400);
      openToolPanel(vPanel);
    }
  }

  cv.addEventListener("pointerdown", function (e) {
    if (!isShapeTool() || playing || LY.list[LY.active].locked) { return; }
    if (activeId !== null) { return; }                // ignore a second finger / palm
    tappedShape = false;
    if (e.button === 2) { if (currentTool === "vpen") { finishVec(true); } return; } var p = pt(e), hr = 22 * scale, ro = rotOffset();
    activeId = e.pointerId;
    try { cv.setPointerCapture(e.pointerId); } catch (err) {}
    if (currentTool === "vpen") { vecPenDown(p); return; }
    if (currentTool === "vedit") { vecEditDown(p); return; }
    if (cropMode) {                                   // crop handles: drag an edge or corner inward
      var cs = cropTarget();
      if (!cs) { cropMode = false; }
      else {
        var lc = toLocal(cs, p.x, p.y), ch = cropHit(cs, lc, hr);
        if (ch) {
          drag = { kind: "crop", id: cs.id, sx: ch.sx, sy: ch.sy, startL: lc, orig: clone([cs])[0], changed: false };
        } else {
          drag = { kind: "none" };
        }
        render();
        return;
      }
    }
    var t = selShapes(), i, j, s, hit;

    if (t.length === 1 && t[0].kind === "line") {     // 0) a selected line: grab one of its two ends
      for (j = 0; j < 2; j++) {
        if (hsId === t[0].id && dist(lineEnd(t[0], j), p) <= hr) {
          drag = { kind: "lend", id: t[0].id, idx: j, changed: false };
          render();
          return;
        }
      }
    }

    if (pointsMode && t.length) {
      for (i = t.length - 1; i >= 0; i--) {                       // 1) grab an existing point
        s = t[i];
        if (s.kind !== "poly") { continue; }
        for (j = 0; j < s.pts.length; j++) {
          var w = toWorld(s, s.pts[j].x, s.pts[j].y);
          if (dist(w, p) <= hr) {
            selNode = { id: s.id, idx: j };
            drag = { kind: "node", id: s.id, idx: j, changed: false };
            render();
            return;
          }
        }
      }
      for (i = t.length - 1; i >= 0; i--) {                       // 2) tap a line: add a point there
        s = t[i];
        var ne = nearestEdge(s, p.x, p.y);
        if (ne && ne.d <= hr * 0.7) {
          var at = insertPoint(s, ne);
          selNode = { id: s.id, idx: at };
          drag = { kind: "node", id: s.id, idx: at, changed: true };
          render();
          return;
        }
      }
    }

    if (!pointsMode && t.length && hsId === t[0].id) {                                // 3) handles of the selection
      if (t.length === 1 && t[0].kind === "line") {
        if (pointInShape(t[0], p.x, p.y, 8 * scale)) { tappedShape = true; startTransform("move", t, p, {}); return; }
      } else if (t.length === 1) {
        hit = hitTest(t[0], p.x, p.y, hr, ro);
        if (hit && hit.kind === "resize" && Math.max(t[0].w, t[0].h) < 2 * hr && pointInShape(t[0], p.x, p.y, 0)) {
          tappedShape = true; startTransform("move", t, p, {}); return;
        }
        if (hit) { tappedShape = true; startTransform(hit.kind, t, p, { sx: hit.sx, sy: hit.sy }); return; }
      } else {
        var bb = bboxOf(t);
        hit = hitMulti(bb, p.x, p.y, hr, ro);
        if (hit) {
          startTransform("m" + hit.kind, t, p, { ax: hit.ax, ay: hit.ay, cx: hit.cx, cy: hit.cy,
            px: (bb.x0 + bb.x1) / 2, py: (bb.y0 + bb.y1) / 2 });
          return;
        }
      }
    }

    var picked = pickShape(p.x, p.y);                             // 4) tap another shape
    if (picked) {
      tappedShape = true;
      if (picked.kind === "image") { pointsMode = false; }        // images have no editable points
      hsId = null; showBar = multiMode; selectShape(picked, multiMode);
      var converted = pointsMode && ensurePolys();
      if (!multiMode && !pointsMode) { startTransform("mmove", selShapes(), p, {}); }
      else { drag = { kind: "none" }; }
      render();
      if (converted) { commit(); }
      return;
    }

    if (multiMode) { drag = { kind: "none" }; return; }           // 5) empty space (Several is on: ignore)
    sel = []; selNode = null;
    hsId = null; drag = { kind: "new", start: p };
    render();
  });

  cv.addEventListener("pointermove", function (e) {
    if (!drag || e.pointerId !== activeId || drag.kind === "none") { return; }
    var p = pt(e), t, o, r;
    if (drag.kind === "vpen" || drag.kind === "vpoint" || drag.kind === "vhandle" || drag.kind === "vpath") {
      vecMove(p);
      return;
    }
    if (drag.kind === "crop") { cropMove(drag, p.x, p.y); render(); return; }
    if (drag.kind === "new") {
      if (dist(p, drag.start) < 4 * scale) { return; }
      if (currentTool === "line") {
        var sp = snap90(drag.start.x, drag.start.y, p);
        draft = styleOf(newLine(drag.start.x, drag.start.y, sp.x, sp.y), "line");
      } else {
        var b = newBox(drag.start.x, drag.start.y, p.x, p.y, currentTool === "square" || currentTool === "circle");
        draft = styleOf({ cx: b.cx, cy: b.cy, w: b.w, h: b.h }, currentTool);
      }
      render();
      return;
    }
    if (drag.kind === "node") {
      t = byId(drag.id);
      if (!t) { return; }
      var l = toLocal(t, p.x, p.y);
      t.pts[drag.idx] = { x: l.x, y: l.y };
      drag.changed = true;
      render();
      return;
    }
    if (drag.kind === "lend") {
      t = byId(drag.id);
      if (!t) { return; }
      var oe = lineEnd(t, 1 - drag.idx), q = snap90(oe.x, oe.y, p);
      moveLineEnd(t, drag.idx, q.x, q.y);
      drag.changed = true;
      render();
      return;
    }
    if (!drag.changed && dist(p, drag.start) < 4 * scale) { return; }   // a tap is not a move
    drag.changed = true;
    t = drag.ids.map(byId);
    o = drag.orig;
    if (drag.kind === "move" || drag.kind === "mmove") {
      applyMove(o, t, p.x - drag.start.x, p.y - drag.start.y);
    } else if (drag.kind === "resize") {
      r = resizeShape(o[0], drag.sx, drag.sy, p.x, p.y, !!o[0].one && o[0].kind !== "poly");
      if (o[0].kind === "poly") {
        var kx = r.w / o[0].w, ky = r.h / o[0].h;
        t[0].pts = o[0].pts.map(function (q) { return { x: q.x * kx, y: q.y * ky }; });
      }
      t[0].cx = r.cx; t[0].cy = r.cy; t[0].w = r.w; t[0].h = r.h;
    } else if (drag.kind === "rotate") {
      t[0].rot = rotationFor(o[0], p.x, p.y);
    } else if (drag.kind === "mscale") {
      applyScale(o, t, drag.ax, drag.ay, scaleFactor(drag.ax, drag.ay, drag.cx, drag.cy, p.x, p.y));
    } else if (drag.kind === "mrotate") {
      var a1 = Math.atan2(drag.start.y - drag.py, drag.start.x - drag.px);
      var a2 = Math.atan2(p.y - drag.py, p.x - drag.px);
      applyRotate(o, t, drag.px, drag.py, a2 - a1);
    }
    render();
  });

  function endDrag(e) {
    if (e.pointerId !== activeId) { return; }
    if (drag && drag.kind && drag.kind.charAt(0) === "v") {
      vecEnd();
      activeId = null;
      return;
    }
    var changed = false;
    var wasTap = tappedShape && drag && !drag.changed && e.type === "pointerup"; if (drag && (drag.kind === "move" || drag.kind === "mmove") && !multiMode) { hsId = null; showBar = false; }
    if (drag) {
      if (drag.kind === "new") {
        if (draft && bigEnough(draft)) {
          draft.id = nextId++;
          shapes.push(draft);
          sel = [draft.id];
          changed = true;
        }
        draft = null;
        showBar = false;
      } else if (drag.changed) {
        if (drag.kind === "node" && byId(drag.id)) { refit(byId(drag.id)); }
        changed = true;
        showBar = false;
      }
    }
    if (wasTap && multiMode) { showBar = true; }
    tappedShape = false;
    drag = null;
    activeId = null;
    render();
    if (changed) { commit(); }                       // one undo step per finished edit (after render, so thumbs match)
  }
  document.addEventListener("click", function (e) { var b = e.target.closest("button"); if (b && /^\s*(merge|split)/i.test(b.textContent)) { setTimeout(function () { multiMode = false; hsId = null; showBar = false; render(); }, 0); } }); cv.addEventListener("dblclick", function (e) { if (!isShapeTool() || multiMode) { return; } var p = pt(e), r = 22 * scale, t = selShapes(); if (t.length && hsId === t[0].id) { var c; if (t.length > 1) { var b = bboxOf(t); c = [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }]; } else if (t[0].kind === "line") { c = [lineEnd(t[0], 0), lineEnd(t[0], 1)]; } else { var w = t[0].w / 2, h = t[0].h / 2; c = [[-w, -h], [w, -h], [w, h], [-w, h]].map(function (q) { return toWorld(t[0], q[0], q[1]); }); } if (c.some(function (q) { return dist(q, p) <= r; })) { showBar = true; render(); return; } } for (var i = shapes.length - 1; i >= 0; i--) { var s = shapes[i]; if (isVec(s) || !mine(s)) { continue; } var on; if (s.kind === "line") { on = pointInShape(s, p.x, p.y, r); } else { var l = toLocal(s, p.x, p.y); on = Math.abs(l.x) <= s.w / 2 + r / 2 && Math.abs(l.y) <= s.h / 2 + r / 2; } if (on) { selectShape(s, false); hsId = selShapes()[0].id; showBar = false; render(); return; } } }); cv.addEventListener("pointerup", endDrag); cv.addEventListener("dblclick_old", function (e) { var d = selShapes(); if (!isShapeTool() || !d.length) { return; } var p = pt(e); var onJoint = d.some(function (s) { if (s.kind === "line") { return dist(lineEnd(s, 0), p) <= 22 * scale || dist(lineEnd(s, 1), p) <= 22 * scale; } var w = s.w / 2, h = s.h / 2; var l = s.kind === "poly" ? s.pts : /ellipse|circle/.test(s.kind) ? [{ x: 0, y: -h }, { x: w, y: 0 }, { x: 0, y: h }, { x: -w, y: 0 }] : [{ x: -w, y: -h }, { x: w, y: -h }, { x: w, y: h }, { x: -w, y: h }]; return l.some(function (q) { return dist(toWorld(s, q.x, q.y), p) <= 22 * scale; }); }); if (onJoint) { hsId = d[0].id; showBar = true; render(); } });
  cv.addEventListener("pointercancel", endDrag); cv.addEventListener("contextmenu", function (e) { if (isShapeTool()) { e.preventDefault(); } }); document.addEventListener("keydown", function (e) { if (!e.ctrlKey || (!e.shiftKey && !e.altKey) || e.key.toLowerCase() !== "d" || !isShapeTool() || !sel.length) { return; } e.preventDefault(); var c = clone(selShapes()), gs = {}; c.forEach(function (s) { s.id = nextId++; if (s.g) { s.g = gs[s.g] || (gs[s.g] = nextG++); } s.cx += 20; s.cy += 20; shapes.push(s); }); sel = c.map(function (s) { return s.id; }); render(); commit(); });
  cv.addEventListener("lostpointercapture", function (e) { if (e.pointerId === activeId) { endDrag(e); } });

  // ---- options bar buttons ----
  function applyStyle(patch) {
    selShapes().forEach(function (s) {
      if (patch.mode !== undefined && s.kind !== "line") { s.mode = patch.mode; }
      if (patch.color !== undefined) { s.color = patch.color; }
      if (patch.size !== undefined) { s.size = patch.size; }
      if (patch.alpha !== undefined) { s.alpha = patch.alpha; }
      if (patch.blur !== undefined) { s.blur = patch.blur; }
    });
    render();
  }
  $("sbOut").onclick = function () { st.mode = "outline"; applyStyle({ mode: "outline" }); commit(); };
  $("sbFill").onclick = function () { st.mode = "fill"; applyStyle({ mode: "fill" }); commit(); };
  $("sbSize").oninput = function () { $("sbSizeV").textContent = this.value; applyStyle({ size: +this.value }); };
  $("sbAlpha").oninput = function () {
    $("sbAlphaV").textContent = this.value;
    st.alpha = +this.value / 100;
    applyStyle({ alpha: st.alpha });
  };
  $("sbBlur").oninput = function () { setBrushBlur(+this.value); applyStyle({ blur: brushBlur }); };
  $("sbSize").onchange = $("sbAlpha").onchange = $("sbBlur").onchange = function () { commit(); };   // one undo step per slider drag

  (function () {
    var p = $("shapes"); if (!p) { return; }
    var L = [0, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48];
    var d = document.createElement("div");
    d.style.cssText = "flex-basis:100%;width:100%;min-width:150px;display:flex;flex-direction:column;gap:4px;padding:6px 8px;box-sizing:border-box;font:600 11px system-ui";
    d.innerHTML = '<span>Pixel: Off</span><input type="range" min="0" max="10" value="0" aria-label="Pixel fineness">';
    ["pointerdown", "click"].forEach(function (ev) { d.addEventListener(ev, function (e) { e.stopPropagation(); }); });
    var inp = d.querySelector("input"), lab = d.querySelector("span");
    inp.oninput = function () {
      pixLevel = L[+this.value];
      lab.textContent = "Pixel: " + (pixLevel ? pixLevel + " x " + pixLevel : "Off");
      selShapes().forEach(function (s) { if (s.kind !== "image" && !isVec(s)) { s.px = pixLevel; } });
      render();
    };
    inp.onchange = function () { if (selShapes().length) { commit(); } };
    p.style.flexWrap = "wrap";
    p.appendChild(d);
  })();
  // ---- vector panel ----
  var vPanel = document.getElementById("vectorPanel");
  document.getElementById("vectorBtn").addEventListener("click", function (e) {
    e.stopPropagation();
    closeToolPanels();
    if (currentTool !== "vpen" && currentTool !== "vedit") { setVecTool("vpen"); }
    else { syncVecUI(); }
  });
  $("vPen").onclick = function () { setVecTool("vpen"); };
  $("vEdit").onclick = function () { setVecTool("vedit"); };
  $("vUndo").onclick = function () { document.getElementById("undoBtn").click(); };
  $("vFit").onclick = function () { if (typeof resetView === "function") { resetView(); } };
  $("vFinish").onclick = function () { finishVec(true); };
  $("vCancel").onclick = function () { draft = null; render(); syncVecUI(); };
  $("vAdd").onclick = function () { vecAdd = !vecAdd; syncVecUI(); };
  $("vDelPt").onclick = function () {
    if (!selNode) { return; }
    var s = byId(selNode.id);
    if (!isVec(s)) { return; }
    removePoint(s, selNode.idx);
    selNode = null;
    render();
    syncVecUI();
    commit();
  };
  $("vDelPath").onclick = function () {
    var t = selShapes().filter(isVec);
    if (!t.length) { return; }
    shapes = shapes.filter(function (s) { return t.indexOf(s) < 0; });
    sel = []; selNode = null; vecAdd = false;
    render();
    syncVecUI();
    commit();
  };
  $("vType").onclick = function () {
    if (!selNode) { return; }
    var s = byId(selNode.id);
    if (!isVec(s) || !s.pts[selNode.idx]) { return; }
    toggleVecType(s, selNode.idx);
    refit(s);
    render();
    commit();
  };
  $("vFill").onclick = function () {
    vecStyle.fill = !vecStyle.fill;
    selShapes().filter(isVec).forEach(function (s) { s.fill = vecStyle.fill; });
    render();
    syncVecUI();
    commit();
  };
  $("vStroke").onclick = function () {
    vecStyle.stroke = !vecStyle.stroke;
    selShapes().filter(isVec).forEach(function (s) { s.stroke = vecStyle.stroke; });
    render();
    syncVecUI();
    commit();
  };
  $("vWidth").oninput = function () {
    vecStyle.width = +this.value;
    document.getElementById("vWv").textContent = vecStyle.width;
    selShapes().filter(isVec).forEach(function (s) { s.width = vecStyle.width; });
    render();
  };
  $("vWidth").onchange = function () { commit(); };
  $("vOpacity").oninput = function () {
    vecStyle.opacity = +this.value;
    document.getElementById("vOv").textContent = vecStyle.opacity;
    selShapes().filter(isVec).forEach(function (s) { s.alpha = vecStyle.opacity / 100; });
    render();
  };
  $("vOpacity").onchange = function () { commit(); };

  // expand / shrink + exit
  var barOpen = true;
  $("sbToggle").onclick = function () {
    barOpen = !barOpen;
    bar.classList.toggle("open", barOpen);
    this.setAttribute("aria-expanded", barOpen ? "true" : "false");
  };
  $("sbExit").onclick = function () {                // back to the brush; the selection clears and the bar slides away
    var b = document.querySelector('.bf-tile[data-tool="brush"][data-brush="' + brushType + '"]') || document.querySelector('[data-tool="brush"]');
    if (b) { b.click(); }
  };

  // shapes follow the current colour: changing it in the picker recolours the selected shapes
  var colorDirty = false;
  function syncColor() {
    if (!isShapeTool() || !selShapes().length) { return; }
    selShapes().filter(isVec).forEach(function (s) { s.fillCol = brushColor; s.strokeCol = brushColor; }); applyStyle({ color: brushColor });
    colorDirty = true;
  }
  function flushColor() { if (colorDirty) { colorDirty = false; commit(); } }

  $("sbPoints").onclick = function () {
    pointsMode = !pointsMode;
    if (pointsMode) { multiMode = false; }
    selNode = null;
    var changed = pointsMode && ensurePolys();
    render();
    if (changed) { commit(); }
  };
  $("sbDelPt").onclick = function () {
    if (!selNode) { return; }
    var s = byId(selNode.id);
    if (!s || s.kind !== "poly" || s.pts.length <= 3) { return; }
    removePoint(s, selNode.idx);
    selNode = null;
    render();
    commit();
  };
  $("sbSeveral").onclick = function () {
    multiMode = !multiMode;
    if (multiMode) { pointsMode = false; selNode = null; }
    render();
  };
  $("sbMerge").onclick = function () {
    var t = selShapes();
    if (t.length < 2) { return; }
    var g = nextG++, first = t[0], i;
    for (i = 0; i < t.length; i++) { if (t[i].kind !== "line") { first = t[i]; break; } }
    t.forEach(function (s) {
      s.g = g; s.mode = first.mode; s.color = first.color; s.size = first.size; s.alpha = first.alpha;
    });
    render();
    commit();
  };
  $("sbSplit").onclick = function () {
    var t = selShapes().filter(function (s) { return s.g; });
    if (!t.length) { return; }
    t.forEach(function (s) { s.g = 0; });
    render();
    commit();
  };
  $("sbCrop").onclick = function () { toggleCrop(); };
  $("sbDelete").onclick = function () {
    if (!sel.length) { return; }
    shapes = shapes.filter(function (s) { return sel.indexOf(s.id) < 0; });
    sel = []; selNode = null;
    cropMode = false;
    render();
    commit();
  };

  // ---- bar + status ----
  function updateUi() {
    var t = selShapes(), i, ref = null;
    if (!t.length) { pointsMode = false; multiMode = false; selNode = null; }
    var show = isShapeTool() && t.length > 0 && !playing && showBar;
    var grouped = t.some(function (s) { return s.g; });
    var lines = t.filter(function (s) { return s.kind === "line"; }).length;
    var onlyLines = t.length > 0 && lines === t.length;
    for (i = 0; i < t.length; i++) { if (t[i].kind !== "line") { ref = t[i]; break; } }
    if (!ref) { ref = t[0]; }
    bar.className = (show ? "show" : "") + (barOpen ? " open" : "");
    document.getElementById("app").classList.toggle("shapeEdit", show);
    if (show) {
      var isImg = t.length === 1 && t[0].kind === "image";
      $("sbOut").className = "sb-btn" + (!onlyLines && ref.mode !== "fill" ? " on" : "");
      $("sbFill").className = "sb-btn" + (!onlyLines && ref.mode === "fill" ? " on" : "");
      $("sbOut").disabled = $("sbFill").disabled = onlyLines;
      $("sbSize").value = ref.size; $("sbSizeV").textContent = ref.size;
      var pct = Math.round(ref.alpha * 100);
      $("sbAlpha").value = pct; $("sbAlphaV").textContent = pct;
      $("sbBlur").value = ref.blur || 0; $("sbBlurV").textContent = ref.blur || 0;
      $("sbSizeBox").className = "sb-sl" + (!lines && t.every(function (s) { return s.mode === "fill"; }) ? " off" : "");
      $("sbPoints").className = "sb-btn tog" + (pointsMode ? " on" : "");
      $("sbPoints").disabled = onlyLines || isImg;
      $("sbCrop").style.display = isImg ? "" : "none";
      $("sbCrop").className = "sb-btn" + (cropMode && isImg ? " on" : "");
      var np = selNode ? byId(selNode.id) : null;
      $("sbDelPt").disabled = !(np && np.kind === "poly" && np.pts.length > 3);
      $("sbSeveral").className = "sb-btn tog" + (multiMode ? " on" : "");
      $("sbMerge").disabled = t.length < 2 || t.some(function (s) { return s.kind === "image"; }) ||
        (grouped && t.every(function (s) { return s.g === t[0].g; }));
      $("sbSplit").disabled = !grouped;
    }
    if (playing) { return; }
    if (!t.length) {
      hadSel = false;
      return;
    }
    hadSel = true;
  }

  // ---- hooks used by the rest of the app ----
  // load: show the shapes saved in a frame snapshot (frame change, undo, redo)
  function load(img, keepSel) {
    var o = parse(img);
    if (o) { shapes = o.shapes; nextId = o.nextId; nextG = o.nextG; } else { shapes = []; } shapes.forEach(function (x) { if (x.ly == null) { x.ly = LY.list[LY.list.length - 1].id; } });
    if (keepSel) {
      var ids = {};
      shapes.forEach(function (s) { ids[s.id] = true; });
      sel = sel.filter(function (id) { return ids[id]; });
    } else {
      sel = [];
    }
    selNode = null; draft = null; drag = null; activeId = null; cropMode = false; showBar = false;
    render();
  }
  function toolChanged() { if (draft && isVec(draft) && currentTool !== "vpen") { finishVec(false); } cv.style.cursor = isShapeTool() ? "crosshair" : "";
    cropMode = false;
    showBar = false;
    if (!isShapeTool()) {
      sel = []; selNode = null; draft = null; drag = null; activeId = null;
      pointsMode = false; multiMode = false;
    }
    render();
  }
  var toolEls = document.querySelectorAll("[data-tool]");
  for (var ti = 0; ti < toolEls.length; ti++) { toolEls[ti].addEventListener("click", toolChanged); }
  window.addEventListener("resize", function () { render(); });

  // Draw the shapes as they are right now onto any 2d context (used for colour picking / fill boundaries).
  function colorAt(x, y, col) {
    sync();
    for (var i = shapes.length - 1; i >= 0; i--) {
      var s = shapes[i];
      if (s.kind === "image" || s.kind === "line" || !mine(s)) { continue; }
      tcx.save();
      tcx.translate(s.cx, s.cy);
      tcx.rotate(s.rot || 0);
      pathShape(tcx, s);
      var inside = tcx.isPointInPath(x, y);
      tcx.restore();
      if (!inside) { continue; }
      if (s.kind === "vpath") { s.fill = true; s.fillCol = col; }
      else if (s.mode === "fill") { s.color = col; }
      else { s.inner = col; }
      render();
      commit();
      return true;
    }
    return false;
  }
  function paintLive(g) { sync(); paintList(g, shapes, null); }
  // Turn every shape that touches the box (x0,y0)-(x1,y1) [and passes `inside`, if given] into ink on context g.
  // Those shapes stop being editable objects and become pixels of that layer, so the eraser / lasso can cut them.
  var tmpC = document.createElement("canvas"), tcx = tmpC.getContext("2d");
  function bakeRect(x0, y0, x1, y1, g, inside) {
    if (!shapes.length) { return 0; }
    sync();
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(W, Math.ceil(x1)); y1 = Math.min(H, Math.ceil(y1));
    var w = x1 - x0, h = y1 - y0;
    if (w <= 0 || h <= 0) { return 0; }
    if (tmpC.width !== W || tmpC.height !== H) { tmpC.width = W; tmpC.height = H; }
    var hitId = {}, hitG = {}, any = false;
    shapes.forEach(function (s) {
      if (s.kind === "image") { return; }            // images are never turned into ink
      tcx.clearRect(0, 0, W, H);
      if (!mine(s)) { return; } noLy = true; paintList(tcx, [s], null); noLy = false;
      var d = tcx.getImageData(x0, y0, w, h).data, x, y, hit = false;
      for (y = 0; y < h && !hit; y++) {
        for (x = 0; x < w; x++) {
          if (d[(y * w + x) * 4 + 3] > 12 && (!inside || inside(x0 + x, y0 + y))) { hit = true; break; }
        }
      }
      if (hit) { hitId[s.id] = true; if (s.g) { hitG[s.g] = true; } any = true; }
    });
    if (!any) { return 0; }
    function isHit(s) { return !!hitId[s.id] || (s.g && !!hitG[s.g]); }
    var out = shapes.filter(isHit);
    g.save();
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    noLy = true; paintList(g, out, null); noLy = false;
    g.restore();
    shapes = shapes.filter(function (s) { return !isHit(s); });
    sel = sel.filter(function (id) { return !!byId(id); });
    selNode = null; draft = null;
    render();
    return out.length;
  }

  return {
    bake: bakeRect, paintLive: paintLive, colorAt: colorAt,
    addImage: addImage, toggleCrop: toggleCrop,
    layer: layer, tag: tag, copyTag: copyTag, load: load, paint: paint, render: render,
    redrawOverlay: scheduleOverlay,                  // overlay-only redraw (dirty flag + rAF) for zoom / pan / viewport
    syncColor: syncColor, flushColor: flushColor,
    toolChanged: toolChanged,
    // test hook for the browser/Node tests (no effect in the app)
    test: {
      shapes: function () { return shapes; }, sel: function () { return sel; },
      math: { newBox: newBox, resizeShape: resizeShape, rotationFor: rotationFor, hitTest: hitTest,
        toPoly: toPoly, refit: refit, nearestEdge: nearestEdge, insertPoint: insertPoint,
        removePoint: removePoint, pointInShape: pointInShape, worldPts: worldPts, bboxOf: bboxOf,
        hitMulti: hitMulti, scaleFactor: scaleFactor, applyMove: applyMove, applyScale: applyScale,
        applyRotate: applyRotate, toLocal: toLocal, toWorld: toWorld, catmull: catmull, bezierMid: bezierMid,
        newLine: newLine, lineEnd: lineEnd, lineLength: lineLength, moveLineEnd: moveLineEnd }
    }
  };
  })();