(function () {
  var box = document.getElementById("tlCells");
  if (!box) return;
  try { var sEl = document.getElementById("status"); if (sEl) Object.defineProperty(sEl, "textContent", { set: function () {}, get: function () { return ""; } }); } catch (e) {}

  var BH = 24, selId = null, seq = 0, els = {}, VERT = false, ds = null, drag = null, make = null, lane = 0;
  var st = document.createElement("style");
  st.textContent = [
    "#tlCells{position:relative;isolation:isolate}",
    "#status{display:none!important}",
    ".fg-bg{position:absolute;z-index:-1;box-sizing:border-box;border-radius:14px;background:var(--gt);pointer-events:none}",
    ".fg-bg.on{background:var(--gs);box-shadow:0 0 0 2px var(--gc)}",
    ".tl-cell.fg-in:not(.sel){background:transparent!important;border-color:transparent!important;box-shadow:none!important}",
    ".fg-bar{position:absolute;z-index:6;box-sizing:border-box;height:24px;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:0 4px 0 6px;pointer-events:none;user-select:none;color:var(--hl-ink,#3b2a73);font:700 15px system-ui}",
    ".fg-bar:hover{z-index:40}.fg-bar.on{z-index:50}",
    ".fg-name,.fg-tools{pointer-events:auto;cursor:pointer;height:22px;border-radius:9px;background:var(--gl);touch-action:none}",
    ".fg-name{flex:0 1 auto;min-width:0;padding:0 10px;line-height:22px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".fg-tools{flex:none;display:flex;align-items:center;padding:0 2px}",
    ".fg-bar.locked .fg-name{color:#7a1f1b}",
    ".fg-bar.on .fg-name{background:var(--gc);color:#fff}",
    ".fg-tools button{display:grid;place-items:center;min-width:20px;height:20px;border:0;background:transparent;color:inherit;padding:0;cursor:pointer}",
    ".fg-tools button.fg-txt{padding:0 7px;font:700 13px system-ui}",
    ".fg-tools button svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}",
    ".fg-tools .fg-more{display:none}.fg-bar.on .fg-more,.fg-bar:hover .fg-more{display:grid}",
    ".fg-hd{position:absolute;display:none;z-index:900;box-sizing:border-box;border-radius:6px;background:var(--gc);touch-action:none}",
    ".fg-hd.on{display:block}.fg-hd.h{cursor:ew-resize}.fg-hd.v{cursor:ns-resize}",
    ".fg-lane{flex:none;display:grid;place-items:center;width:30px;height:46px;padding:0;border:0;border-radius:12px;background:rgba(var(--t3,167,139,250),.28);color:var(--hl-ink,#5b3fb8);cursor:pointer}",
    ".fg-lane.v{width:100%;height:26px}.fg-lane:disabled{opacity:.3;cursor:default}",
    ".fg-lane svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}",
    ".fg-edit{position:fixed;z-index:4002;box-sizing:border-box;border:2px solid var(--hl-ink,#5b3fb8);border-radius:8px;padding:0 8px;font:700 15px system-ui;color:#1f1235;background:#fff;outline:0}",
    ".fg-rect{position:fixed;z-index:4000;pointer-events:none;background:rgba(0,120,215,.22);border:1px solid #0078d7}",
    ".tl-cell.fg-void{visibility:hidden!important}", ".tl-cell.fg-hit{outline:2px solid #0078d7;outline-offset:1px}",
    ".fg-make{position:fixed;z-index:4001;border:0;border-radius:10px;padding:8px 16px;background:#1f1235;color:#fff;font:600 13px system-ui;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25)}"
  ].join("");
  document.head.appendChild(st);

  // ---- model: f._grp is a list of {id,name,locked,lane,hue}; a frame can sit in several groups ----
  function newId() { return "g" + Date.now().toString(36) + (++seq); }
  function hue() {
    var t = (getComputedStyle(box).getPropertyValue("--t3") || "167,139,250").split(",").map(Number);
    var R = t[0], G = t[1], B = t[2], M = Math.max(R, G, B), D = M - Math.min(R, G, B) || 1;
    var used = [0, ((M === R ? (G - B) / D + 6 : M === G ? (B - R) / D + 2 : (R - G) / D + 4) * 60) % 360];
    info().forEach(function (r) { if (r.g.hue != null) used.push(r.g.hue); });
    var best = 0, far = -1;
    for (var h = 0; h < 360; h += 3) {
      var d = Math.min.apply(null, used.map(function (u) { var x = Math.abs(h - u) % 360; return Math.min(x, 360 - x); }));
      if (d > far) { far = d; best = h; }
    }
    return best;
  }
  function laneOf(g) { return g.lane | 0; }
  function gl(f) { var g = f && f._grp; return !g ? [] : Array.isArray(g) ? g : [g]; }
  function put(f, l) { f._grp = l.length ? l : null; }
  function has(f, id) { return gl(f).some(function (g) { return g.id === id; }); }
  function info() {
    var m = {}, out = [];
    frames.forEach(function (f, i) {
      gl(f).forEach(function (g) {
        var r = m[g.id];
        if (!r) { r = m[g.id] = { g: g, a: i, b: i }; out.push(r); } else { r.b = i; r.g = g; }
      });
    });
    return out;
  }
  function find(id) { return info().filter(function (r) { return r.g.id === id; })[0]; }
  function maxLane(runs) { return (runs || info()).reduce(function (m, r) { return Math.max(m, laneOf(r.g)); }, 0); }
  function free(L, a, b, id) { return !info().some(function (r) { return r.g.id !== id && laneOf(r.g) === L && r.a <= b && r.b >= a; }); }
  function freeLane(from, a, b, id, dir) {
    for (var L = Math.max(0, from); L >= 0 && L <= maxLane() + 1; L += dir) if (free(L, a, b, id)) return L;
    return null;
  }
  function limits(r) {
    var lo = 0, hi = frames.length - 1, L = laneOf(r.g);
    info().forEach(function (o) {
      if (o.g.id === r.g.id || laneOf(o.g) !== L) return;
      if (o.b < r.a) lo = Math.max(lo, o.b + 1); else if (o.a > r.b) hi = Math.min(hi, o.a - 1);
    });
    return [lo, hi];
  }
  function setRange(g, a, b) {
    frames.forEach(function (f, i) {
      var l = gl(f).filter(function (x) { return x.id !== g.id; });
      if (i >= a && i <= b) l.push(g);
      put(f, l);
    });
  }
  function change(id, patch) {
    var made = null;
    frames.forEach(function (f) {
      var out = [], hit = false;
      gl(f).forEach(function (g) {
        if (g.id !== id) { out.push(g); return; }
        hit = true;
        if (patch) { if (!made) made = Object.assign({}, g, patch); out.push(made); }
      });
      if (hit) put(f, out);
    });
    pushSnap(); renderTimeline();
  }
  function overlap(id) {
    var r = find(id); if (!r) return;
    var L = freeLane(laneOf(r.g) + 1, r.a, r.b, id, 1), p = { lane: L };
    if (r.g.hue == null) p.hue = hue();
    lane = L; selId = id;
    change(id, p);
  }
  function lift(id) {
    var r = find(id); if (!r) return;
    var L = freeLane(laneOf(r.g) - 1, r.a, r.b, id, -1);
    if (L == null) return;
    lane = L; selId = id;
    change(id, { lane: L });
  }

  // ---- ui bits ----
  function mark() {
    box.querySelectorAll(".fg-bar,.fg-bg,.fg-hd").forEach(function (b) { b.classList.toggle("on", b.dataset.g === selId); });
  }
  function select(id) { selId = id; mark(); }
  function tint(g) {
    if (g.locked) return ["#e0645f", "rgba(224,100,95,.4)", "rgba(224,100,95,.65)", "#f4b9b5"];
    if (g.hue == null) return ["rgb(var(--t3,167,139,250))", "rgba(var(--t3,167,139,250),.4)", "rgba(var(--t3,167,139,250),.65)", "#ddd3fb"];
    var h = g.hue;
    return ["hsl(" + h + ",65%,58%)", "hsla(" + h + ",70%,60%,.4)", "hsla(" + h + ",70%,55%,.65)", "hsl(" + h + ",75%,90%)"];
  }
  function paint(el, t) {
    ["--gc", "--gt", "--gs", "--gl"].forEach(function (k, i) { el.style.setProperty(k, t[i]); });
  }
  var S = function (p) { return '<svg viewBox="0 0 24 24">' + p + '</svg>'; };
  var BODY = '<rect width="18" height="11" x="3" y="11" rx="2"/>';
  var IC = {
    pen: S('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
    copy: '<svg viewBox="0 0 24 24"><use href="#i-copy"/></svg>',
    up: '<svg viewBox="0 0 24 24" style="transform:rotate(180deg)"><use href="#i-chevron-down"/></svg>',
    lock: S(BODY + '<path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
    unlock: S(BODY + '<path d="M7 11V7a5 5 0 0 1 9.9-1"/>'),
    x: S('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>')
  };
  function btn(html, title, fn) {
    var b = document.createElement("button");
    b.type = "button"; b.innerHTML = html; b.title = title;
    b.addEventListener("click", function (e) { e.stopPropagation(); fn(); });
    b.addEventListener("dblclick", function (e) { e.stopPropagation(); });
    return b;
  }
  function rename(anchor, g) {
    document.querySelectorAll(".fg-edit").forEach(function (n) { n.remove(); });
    var q = anchor.getBoundingClientRect(), done = false, inp = document.createElement("input");
    inp.className = "fg-edit"; inp.value = g.name;
    inp.style.left = q.left + "px"; inp.style.top = q.top + "px";
    inp.style.width = Math.max(170, q.width) + "px"; inp.style.height = Math.max(30, q.height) + "px";
    document.body.appendChild(inp);
    setTimeout(function () { inp.focus(); inp.select(); }, 0);
    function end(save) {
      if (done) return; done = true;
      var v = inp.value.trim();
      inp.remove();
      if (save && v && v !== g.name) change(g.id, { name: v });
    }
    inp.addEventListener("keydown", function (e) { e.stopPropagation(); if (e.key === "Enter") end(true); if (e.key === "Escape") end(false); });
    inp.addEventListener("blur", function () { end(true); });
    var wd = setInterval(function () { if (done) { clearInterval(wd); return; } if (document.activeElement !== inp) end(true); }, 250);
  }

  // ---- lane buttons at both ends of the timeline ----
  var par = box.parentNode, upB = document.createElement("button"), dnB = document.createElement("button");
  upB.type = dnB.type = "button"; upB.className = dnB.className = "fg-lane";
  upB.title = "Group layer above"; dnB.title = "Group layer below";
  upB.innerHTML = IC.up; dnB.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-chevron-down"/></svg>';
  par.insertBefore(upB, box); par.insertBefore(dnB, box.nextSibling);
  function go(d) { lane = Math.max(0, Math.min(maxLane(), lane + d)); selId = null; renderTimeline(); }
  upB.addEventListener("click", function () { go(-1); });
  dnB.addEventListener("click", function () { go(1); });

  // ---- drawing (only the active lane is shown) ----
  function setBox(el, l, t, w, h) { var s = el.style; s.left = l + "px"; s.top = t + "px"; s.width = w + "px"; s.height = h + "px"; }
  function place(id, a, b) {
    var e = els[id], cells = box.querySelectorAll(".tl-cell"), A = cells[a], B = cells[b];
    if (!e || !A || !B) return;
    var L = A.offsetLeft, T = A.offsetTop;
    var W = VERT ? A.offsetWidth : B.offsetLeft + B.offsetWidth - L, H = B.offsetTop + B.offsetHeight - T;
    setBox(e.bg, L, T, W, H);
    setBox(e.bar, L, T + H - BH, W, BH);
    if (VERT) { setBox(e.ha, L, Math.max(0, T - 6), W, 8); setBox(e.hb, L, T + H - 2, W, 8); }
    else { var hh = Math.max(12, A.offsetHeight - BH); setBox(e.ha, Math.max(0, L - 6), T, 8, hh); setBox(e.hb, L + W - 2, T, 8, hh); }
  }
  function build(run, cells) {
    var g = run.g, id = g.id;
    if (!cells[run.a] || !cells[run.b]) return;
    var sel = id === selId ? " on" : "", lk = g.locked ? " locked" : "", t = tint(g);
    var bg = document.createElement("div"), bar = document.createElement("div"), nm = document.createElement("span"), tools = document.createElement("span");
    var ha = document.createElement("div"), hb = document.createElement("div");
    bg.className = "fg-bg" + sel;
    bar.className = "fg-bar" + lk + sel;
    ha.className = hb.className = "fg-hd " + (VERT ? "v" : "h") + sel;
    [bg, bar, ha, hb].forEach(function (n) { n.dataset.g = id; paint(n, t); });
    nm.className = "fg-name"; nm.textContent = g.name;
    tools.className = "fg-tools";
    var ob = btn("Overlap", "Send this group to the layer below", function () { overlap(id); });
    ob.className = "fg-more fg-txt"; tools.appendChild(ob);
    if (laneOf(g) > 0) { var ub = btn(IC.up, "Move up a layer", function () { lift(id); }); ub.className = "fg-more"; tools.appendChild(ub); }
    var pb = btn(IC.pen, "Rename", function () { rename(nm, g); }), cb = btn(IC.copy, "Duplicate group", function () { duplicate(id); });
    pb.className = cb.className = "fg-more"; tools.appendChild(pb); tools.appendChild(cb);
    tools.appendChild(btn(g.locked ? IC.lock : IC.unlock, g.locked ? "Unlock group" : "Lock group", function () { change(id, { locked: !g.locked }); }));
    tools.appendChild(btn(IC.x, "Ungroup (frames stay)", function () { if (selId === id) selId = null; change(id, null); }));
    nm.addEventListener("pointerdown", function (e) { if (e.button) return; select(id); startDrag(e, id, "mv"); });
    nm.addEventListener("dblclick", function (e) { e.stopPropagation(); rename(nm, g); });
    tools.addEventListener("pointerdown", function () { select(id); });
    [[ha, "a"], [hb, "b"]].forEach(function (p) {
      p[0].addEventListener("pointerdown", function (e) { if (e.button) return; e.preventDefault(); select(id); startDrag(e, id, p[1]); });
    });
    bar.appendChild(nm); bar.appendChild(tools);
    box.appendChild(bg); box.appendChild(bar); box.appendChild(ha); box.appendChild(hb);
    els[id] = { bg: bg, bar: bar, ha: ha, hb: hb };
    place(id, run.a, run.b);
  }
  function draw() {
    box.querySelectorAll(".fg-bar,.fg-bg,.fg-hd").forEach(function (n) { n.remove(); });
    box.querySelectorAll(".fg-in").forEach(function (c) { c.classList.remove("fg-in"); });
    els = {};
    VERT = getComputedStyle(box).flexDirection === "column";
    var cells = box.querySelectorAll(".tl-cell"), runs = info();
    runs.forEach(function (r) {
      for (var i = r.a; i <= r.b; i++) if (!has(frames[i], r.g.id)) put(frames[i], gl(frames[i]).concat([r.g]));
    });
    var mx = maxLane(runs); if (lane > mx) lane = mx;
    var act = runs.filter(function (r) { return laneOf(r.g) === lane; });
    act.forEach(function (run) { build(run, cells); });
    act.forEach(function (run) { for (var i = run.a; i <= run.b; i++) if (cells[i]) cells[i].classList.add("fg-in"); });
    cells.forEach(function (c, i) { var l = gl(frames[i]); c.classList.toggle("fg-void", !l.some(function (g) { return laneOf(g) === lane; }) && (l.length > 0 || (lane > 0 && i !== cur))); }); upB.disabled = lane <= 0; dnB.disabled = lane >= mx;
    upB.classList.toggle("v", VERT); dnB.classList.toggle("v", VERT);
  }
  var base = renderTimeline;
  renderTimeline = function () {
    var out = base.apply(this, arguments);
    if (document.getElementById("app").dataset.mode !== "Sketch") draw();
    return out;
  };

  // ---- resize (drag either end) and move (drag the name), never crossing a neighbour in the same layer ----
  function idxAt(x, y) {
    var q = box.getBoundingClientRect(), p = VERT ? y - q.top + box.scrollTop : x - q.left + box.scrollLeft, best = 0, bd = 1e9, cs = ds.cs;
    for (var i = 0; i < cs.length; i++) { var d = Math.abs(cs[i] - p); if (d < bd) { bd = d; best = i; } }
    return best;
  }
  function startDrag(e, id, mode) {
    var r = find(id);
    if (!r || r.g.locked) return;
    var cs = [], lim = limits(r);
    box.querySelectorAll(".tl-cell").forEach(function (c) { cs.push(VERT ? c.offsetTop + c.offsetHeight / 2 : c.offsetLeft + c.offsetWidth / 2); });
    ds = { id: id, mode: mode, a0: r.a, b0: r.b, a: r.a, b: r.b, lo: lim[0], hi: lim[1], cs: cs, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: mode !== "mv", off: 0 };
    ds.off = idxAt(e.clientX, e.clientY) - r.a;
    ds.raf = requestAnimationFrame(tickDrag);
  }
  function dragUpdate() {
    var i = idxAt(ds.x, ds.y), len = ds.b0 - ds.a0, a = ds.a0, b = ds.b0;
    if (ds.mode === "a") a = Math.max(ds.lo, Math.min(i, ds.b0));
    else if (ds.mode === "b") b = Math.min(ds.hi, Math.max(i, ds.a0));
    else { a = Math.max(ds.lo, Math.min(ds.hi - len, i - ds.off)); b = a + len; }
    ds.a = a; ds.b = b;
    place(ds.id, a, b);
  }
  function tickDrag() {
    if (!ds) return;
    if (ds.moved) {
      var q = box.getBoundingClientRect();
      if (VERT) box.scrollTop += speed(ds.y, q.top, q.bottom); else box.scrollLeft += speed(ds.x, q.left, q.right);
      dragUpdate();
    }
    ds.raf = requestAnimationFrame(tickDrag);
  }
  function endDrag(commit) {
    var d = ds; if (!d) return;
    cancelAnimationFrame(d.raf); ds = null;
    var r = find(d.id);
    if (commit && d.moved && r && (d.a !== d.a0 || d.b !== d.b0)) { setRange(r.g, d.a, d.b); pushSnap(); renderTimeline(); }
    else place(d.id, d.a0, d.b0);
  }
  window.addEventListener("pointermove", function (e) {
    if (!ds) return;
    ds.x = e.clientX; ds.y = e.clientY;
    if (!ds.moved && Math.abs(e.clientX - ds.sx) + Math.abs(e.clientY - ds.sy) > 5) ds.moved = true;
    if (ds.moved) dragUpdate();
  }, true);
  window.addEventListener("pointerup", function () { endDrag(true); }, true);
  window.addEventListener("pointercancel", function () { endDrag(false); }, true);

  // ---- duplicate a whole group (button or Ctrl+D) ----
  function duplicate(id) {
    var r = find(id);
    if (!r) return;
    setPlaying(false);
    var g = Object.assign({}, r.g, { id: newId(), locked: false }), made = [];
    for (var i = r.a; i <= r.b; i++) {
      var f = frames[i], c = makeFrame(f.width, f.height, Object.assign({}, f._ly));
      ShapeEd.copyTag(f, c);
      c._ly = Object.assign({}, f._ly);
      if (f._key) c._key = true;
      if (f._ease) c._ease = f._ease;
      c._grp = [g];
      made.push(c);
    }
    var at = r.b + 1;
    for (var moved = true; moved;) {
      moved = false;
      info().forEach(function (o) {
        if (o.g.id !== id && (o.g.locked || laneOf(o.g) === laneOf(r.g)) && o.a < at && o.b >= at) { at = o.b + 1; moved = true; }
      });
    }
    Array.prototype.splice.apply(frames, [at, 0].concat(made));
    selId = g.id;
    showFrame(at);
    pushSnap();
  }
  window.addEventListener("keydown", function (e) {
    if (!selId || !e.ctrlKey || e.altKey || e.shiftKey || String(e.key).toLowerCase() !== "d") return;
    if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (!find(selId)) { selId = null; return; }
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat) duplicate(selId);
  }, true);
  window.addEventListener("pointerdown", function (e) {
    if (selId && !(e.target.closest && e.target.closest(".fg-bar,.fg-hd,.fg-edit"))) { selId = null; mark(); }
  }, true);

  // ---- locked groups block erase / fill / cut on their frames ----
  function guard(e) {
    var f = frames[cur];
    if (!f || !gl(f).some(function (g) { return g.locked; })) return;
    if (["eraser", "bucket", "cut"].indexOf(currentTool) < 0) return;
    if (!e.target.closest || !e.target.closest("#sheetWrap")) return;
    e.stopImmediatePropagation(); e.preventDefault();
  }
  ["pointerdown", "mousedown", "touchstart", "click"].forEach(function (t) {
    window.addEventListener(t, guard, { capture: true, passive: false });
  });

  // ---- right-drag marquee to make a group ----
  function closeMake() {
    if (make) { make.remove(); make = null; }
    box.querySelectorAll(".fg-hit").forEach(function (c) { c.classList.remove("fg-hit"); });
  }
  function update() {
    var ax = drag.ax - box.scrollLeft, ay = drag.ay - box.scrollTop;
    var l = Math.min(ax, drag.x), r = Math.max(ax, drag.x), t = Math.min(ay, drag.y), b = Math.max(ay, drag.y);
    var vl = Math.max(0, l), vt = Math.max(0, t);
    var s = drag.el.style;
    s.left = vl + "px"; s.top = vt + "px";
    s.width = Math.max(0, Math.min(innerWidth, r) - vl) + "px";
    s.height = Math.max(0, Math.min(innerHeight, b) - vt) + "px";
    var cells = box.querySelectorAll(".tl-cell"), a = -1, z = -1;
    cells.forEach(function (c, i) {
      var q = c.getBoundingClientRect();
      if (q.right > l && q.left < r && q.bottom > t && q.top < b) { if (a < 0) a = i; z = i; }
    });
    drag.a = a; drag.b = z;
    cells.forEach(function (c, i) { c.classList.toggle("fg-hit", a >= 0 && i >= a && i <= z); });
  }
  function speed(p, lo, hi) {
    if (p < lo + 50) return -Math.min(28, (lo + 50 - p) / 3);
    if (p > hi - 50) return Math.min(28, (p - hi + 50) / 3);
    return 0;
  }
  function tick() {
    if (!drag) return;
    if (drag.moved) {
      var q = box.getBoundingClientRect();
      if (drag.y > q.top - 40) {
        if (box.scrollWidth > box.clientWidth + 1) box.scrollLeft += speed(drag.x, q.left, q.right);
        if (box.scrollHeight > box.clientHeight + 1 && drag.x > q.left - 40 && drag.x < q.right + 40) box.scrollTop += speed(drag.y, q.top, q.bottom);
      }
      update();
    }
    drag.raf = requestAnimationFrame(tick);
  }
  function stop() { cancelAnimationFrame(drag.raf); drag.el.remove(); drag = null; }
  window.addEventListener("pointerdown", function (e) {
    if (make && e.target !== make) closeMake();
    if (e.button !== 2 || e.pointerType === "touch" || drag) return;
    if (document.getElementById("app").dataset.mode === "Sketch") return;
    if (!box.getClientRects().length) return;
    if (e.target.closest && e.target.closest("#sheetWrap, input, textarea, .fg-bar, .fg-hd, .fg-board, #dupBtn")) return;
    e.stopPropagation();
    var el = document.createElement("div");
    el.className = "fg-rect";
    document.body.appendChild(el);
    drag = { ax: e.clientX + box.scrollLeft, ay: e.clientY + box.scrollTop, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, el: el, a: -1, b: -1, moved: false };
    drag.raf = requestAnimationFrame(tick);
  }, true);
  window.addEventListener("pointermove", function (e) {
    if (!drag) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 5) drag.moved = true;
    if (drag.moved) update();
  }, true);
  window.addEventListener("pointerup", function (e) {
    if (!drag || e.button !== 2) return;
    if (drag.moved) update();
    var a = drag.a, b = drag.b, ok = drag.moved && a >= 0;
    stop();
    if (!ok) { closeMake(); return; }
    make = document.createElement("button");
    make.type = "button"; make.className = "fg-make";
    make.textContent = "Group " + (b - a + 1) + (b > a ? " frames" : " frame");
    make.style.left = Math.max(8, Math.min(innerWidth - 160, e.clientX)) + "px";
    make.style.top = Math.max(8, e.clientY - 48) + "px";
    make.addEventListener("click", function () {
      closeMake();
      var b2 = Math.min(b, frames.length - 1), L = freeLane(lane, a, b2, null, 1);
      var g = { id: newId(), name: "Group " + (info().length + 1), locked: false, lane: L };
      g.hue = hue();
      setRange(g, a, b2);
      lane = L; selId = g.id;
      pushSnap(); renderTimeline();
    });
    document.body.appendChild(make);
  }, true);
  window.addEventListener("blur", function () { if (drag) stop(); endDrag(false); });
  window.addEventListener("contextmenu", function (e) {
    if (e.target.closest && e.target.closest("input, textarea, #sheetWrap")) return;
    if (box.getClientRects().length) e.preventDefault();
  }, true);
  window.addEventListener("resize", function () { setTimeout(draw, 500); });

  var bst = document.createElement("style");
  bst.textContent = [
    ".fg-board{position:fixed;z-index:3500;box-sizing:border-box;overflow:auto;border-radius:16px;background:#f4effc;border:2px solid #e2daeb;box-shadow:0 10px 30px rgba(31,18,53,.18);user-select:none}",
    ".fg-grid{position:relative}",
    ".fg-num,.fg-lab{position:absolute;text-align:center;color:#67568c;font:700 12px system-ui}",
    ".fg-row{position:absolute;left:44px;height:44px;border-radius:12px;background:#e9e3f3}",
    ".fg-blk{position:absolute;box-sizing:border-box;height:44px;border-radius:14px;background:var(--gt);display:flex;align-items:flex-end;padding:3px;cursor:grab;touch-action:none}",
    ".fg-blk.on{background:var(--gs);box-shadow:0 0 0 2px var(--gc)}",
    ".fg-blk.bad{box-shadow:0 0 0 3px #e0645f;opacity:.6}",
    ".fg-blk span{max-width:100%;box-sizing:border-box;padding:0 8px;line-height:22px;border-radius:9px;background:var(--gl);color:#3b2a73;font:700 13px system-ui;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none}"
  ].join("");
  document.head.appendChild(bst);

  var board = null, bd = null, exB = document.createElement("button");
  exB.type = "button"; exB.className = "fg-lane"; exB.title = "All group layers";
  exB.innerHTML = S('<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/>');
  par.insertBefore(exB, upB);

  function el(cls, parent, l, t, w, h) {
    var d = document.createElement("div");
    d.className = cls;
    d.style.left = l + "px"; d.style.top = t + "px";
    if (w != null) d.style.width = w + "px";
    if (h != null) d.style.height = h + "px";
    parent.appendChild(d);
    return d;
  }
  function fill() {
    var x = board.scrollLeft, y = board.scrollTop, runs = info(), n = frames.length, rows = maxLane(runs) + 2;
    var CW = Math.max(30, Math.min(80, Math.floor((board.clientWidth - 56) / n)));
    board.innerHTML = "";
    var grid = el("fg-grid", board, 0, 0, 52 + n * CW, 30 + rows * 50);
    for (var i = 0; i < n; i++) el("fg-num", grid, 44 + i * CW, 8, CW).textContent = i + 1;
    for (var L = 0; L < rows; L++) {
      el("fg-lab", grid, 0, 45 + L * 50, 44).textContent = "L" + (L + 1);
      el("fg-row", grid, 44, 30 + L * 50, n * CW);
    }
    runs.forEach(function (r) {
      var g = r.g, k = el("fg-blk" + (g.id === selId ? " on" : ""), grid, 44 + r.a * CW + 2, 30 + laneOf(g) * 50, (r.b - r.a + 1) * CW - 4);
      paint(k, tint(g));
      var s = document.createElement("span"); s.textContent = g.name; k.appendChild(s);
      k.addEventListener("dblclick", function () { rename(k, g); });
      k.addEventListener("pointerdown", function (e) {
        if (e.button) return;
        e.preventDefault();
        selId = g.id; lane = laneOf(g);
        board.querySelectorAll(".fg-blk").forEach(function (o) { o.classList.toggle("on", o === k); });
        if (g.locked) return;
        bd = { k: k, g: g, a: r.a, len: r.b - r.a, L: laneOf(g), na: r.a, nL: laneOf(g), x: e.clientX, y: e.clientY, sx: board.scrollLeft, sy: board.scrollTop, CW: CW, n: n, rows: rows, ok: true };
      });
    });
    board.scrollLeft = x; board.scrollTop = y;
  }
  function openBoard() {
    setPlaying(false);
    var r = document.getElementById("sheetWrap").getBoundingClientRect(), q = box.getBoundingClientRect();
    var w = Math.min(innerWidth - 16, Math.max(320, r.width)), top = Math.max(8, r.top);
    var bottom = Math.min(innerHeight - 8, VERT ? r.bottom : q.top - 10);
    board = document.createElement("div");
    board.className = "fg-board";
    board.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + "px";
    board.style.top = top + "px";
    board.style.width = w + "px";
    board.style.height = Math.max(180, bottom - top) + "px";
    document.body.appendChild(board);
    fill();
  }
  function closeBoard() {
    if (!board) return;
    board.remove(); board = null; bd = null;
    renderTimeline();
  }
  exB.addEventListener("click", function () { if (board) closeBoard(); else openBoard(); });

  window.addEventListener("pointermove", function (e) {
    if (!bd) return;
    var q = board.getBoundingClientRect();
    if (e.clientX > q.right - 40) board.scrollLeft += 14; else if (e.clientX < q.left + 60) board.scrollLeft -= 14;
    if (e.clientY > q.bottom - 30) board.scrollTop += 10; else if (e.clientY < q.top + 30) board.scrollTop -= 10;
    var da = Math.round((e.clientX - bd.x + board.scrollLeft - bd.sx) / bd.CW), dl = Math.round((e.clientY - bd.y + board.scrollTop - bd.sy) / 50);
    bd.na = Math.max(0, Math.min(bd.n - 1 - bd.len, bd.a + da));
    bd.nL = Math.max(0, Math.min(bd.rows - 1, bd.L + dl));
    bd.ok = free(bd.nL, bd.na, bd.na + bd.len, bd.g.id);
    bd.k.style.left = (44 + bd.na * bd.CW + 2) + "px";
    bd.k.style.top = (30 + bd.nL * 50) + "px";
    bd.k.classList.toggle("bad", !bd.ok);
  }, true);
  window.addEventListener("pointerup", function () {
    var d = bd; if (!d) return;
    bd = null;
    if (d.na === d.a && d.nL === d.L) return;
    if (d.ok) {
      var g = Object.assign({}, d.g, { lane: d.nL });
      if (d.nL > 0 && g.hue == null) g.hue = hue();
      setRange(g, d.na, d.na + d.len);
      lane = d.nL; selId = g.id;
      pushSnap();
    }
    renderTimeline();
  }, true);
  window.addEventListener("pointercancel", function () { if (bd) { bd = null; fill(); } }, true);
  window.addEventListener("pointerdown", function (e) {
    if (board && !(e.target.closest && e.target.closest(".fg-board,.fg-edit")) && !exB.contains(e.target)) closeBoard();
  }, true);
  window.addEventListener("keydown", function (e) {
    if (board && e.key === "Escape" && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) { e.stopImmediatePropagation(); closeBoard(); }
  }, true);

  var prevRender = renderTimeline;
  renderTimeline = function () {
    var out = prevRender.apply(this, arguments);
    exB.classList.toggle("v", VERT); exB.style.display = ungroupOn ? "none" : "";
    if (board && !bd) fill();
    return out;
  };
})();