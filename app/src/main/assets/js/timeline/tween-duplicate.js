  function twRefresh() {
    const pr = keyPair();
    twApply.disabled = !pr;
    if (!pr) { twNote.textContent = "Mark two keyframes with the diamond first."; twMin = 1; }
    else {
      twMin = Math.max(1, pr.b - pr.a - 1);
      if (twCount < twMin) twCount = twMin;
      twNote.textContent = "Keyframe " + (pr.a + 1) + " to keyframe " + (pr.b + 1);
    }
    twN.textContent = twCount;
  }
  function openTween() {
    const pr = keyPair();
    twCount = pr && pr.b - pr.a - 1 > 0 ? pr.b - pr.a - 1 : 5;
    twRefresh();
    twPanel.classList.add("open");
  }
  document.getElementById("keyBtn").addEventListener("click", () => {
    frames[cur]._key = !frames[cur]._key;
    pushSnap();
    renderTimeline();
    if (twPanel.classList.contains("open")) twRefresh();
  });
  document.getElementById("tweenBtn").addEventListener("click", () => {
    setPlaying(false);
    document.getElementById("groupPanel").classList.remove("open");
    if (twPanel.classList.contains("open")) twPanel.classList.remove("open"); else openTween();
  });
  document.getElementById("twClose").addEventListener("click", () => twPanel.classList.remove("open"));
  document.getElementById("twMinus").addEventListener("click", () => { twCount = Math.max(twMin, twCount - 1); twN.textContent = twCount; });
  document.getElementById("twPlus").addEventListener("click", () => { twCount = Math.min(48, twCount + 1); twN.textContent = twCount; });
  document.getElementById("twEase").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    twEase = b.dataset.e;
    document.querySelectorAll("#twEase button").forEach(x => x.classList.toggle("on", x === b));
  });
  function mixShape(sa, sb, t) {
    const o = JSON.parse(JSON.stringify(sa));
    Object.keys(sa).forEach(k => {
      if (k === "id" || k === "g") return;
      if (typeof sa[k] === "number" && typeof sb[k] === "number") o[k] = sa[k] + (sb[k] - sa[k]) * t;
    });
    if (sa.pts && sb.pts && sa.pts.length === sb.pts.length) {
      o.pts = sa.pts.map((p, i) => ({ x: p.x + (sb.pts[i].x - p.x) * t, y: p.y + (sb.pts[i].y - p.y) * t }));
    }
    return o;
  }
  twApply.addEventListener("click", () => {
    const pr = keyPair(); if (!pr) return;
    setPlaying(false);
    const fa = frames[pr.a], fb = frames[pr.b];
    const A = fa._sh ? JSON.parse(fa._sh) : { shapes: [], nextId: 1, nextG: 1 };
    const B = fb._sh ? JSON.parse(fb._sh) : { shapes: [], nextId: 1, nextG: 1 };
    const gap = pr.b - pr.a - 1;
    for (let k = gap; k < twCount; k++) {                  // add frames until there are enough in between (ink copied from the first keyframe)
      const copy = new ImageData(new Uint8ClampedArray(getFlat(fa).data), fa.width, fa.height);
      copy._ly = Object.assign({}, fa._ly);
      frames.splice(pr.b, 0, copy);
    }
    const ease = EASE[twEase] || EASE.linear;
    for (let k = 1; k <= twCount; k++) {
      const te = ease(k / (twCount + 1));
      const list = A.shapes.map(sa => {
        const sb = B.shapes.filter(x => x.id === sa.id)[0];
        return sb ? mixShape(sa, sb, te) : JSON.parse(JSON.stringify(sa));
      });
      const f = frames[pr.a + k];
      f._sh = JSON.stringify({ shapes: list, nextId: Math.max(A.nextId || 1, B.nextId || 1), nextG: Math.max(A.nextG || 1, B.nextG || 1) });
      f._shn = list.length;
      f._thumb = null;
    }
    twPanel.classList.remove("open");
    showFrame(Math.min(cur, frames.length - 1));
    pushSnap();
  });

  // ---- duplicate frame group (long-press the duplicate button) ----
  // Copies the drawing of the CURRENT layer from frame From..To, repeated Times, right after frame To.
  //   Merge: the copies are laid onto the frames that already exist (more frames are added only if it runs past the end).
  //   Add:   new frames are inserted after frame To.
  // Shapes are not tied to a layer, so they travel with the group and are merged into the target frame.
  let dupLong = false, dupLP = null, gpModeSel = "add";
  const dupBtn = document.getElementById("dupBtn");
  const gpPanel = document.getElementById("groupPanel");
  const gpFrom = document.getElementById("gpFrom"), gpTo = document.getElementById("gpTo"), gpTimes = document.getElementById("gpTimes");
  const gpNote = document.getElementById("gpNote"), gpInfo = document.getElementById("gpInfo"), gpApply = document.getElementById("gpApply");
  dupBtn.addEventListener("pointerdown", () => {
    dupLong = false; clearTimeout(dupLP);
    dupLP = setTimeout(() => { dupLong = true; openGroup(); }, 450);
  });
  ["pointerup", "pointerleave", "pointercancel"].forEach(ev => dupBtn.addEventListener(ev, () => clearTimeout(dupLP)));
  dupBtn.addEventListener("contextmenu", e => e.preventDefault());
  function gpRead() {
    const n = frames.length;
    let a = Math.max(1, Math.min(n, parseInt(gpFrom.value, 10) || 1));
    let b = Math.max(a, Math.min(n, parseInt(gpTo.value, 10) || a));
    const L = b - a + 1;
    let t = Math.max(1, Math.min(Math.max(1, Math.floor(300 / L)), parseInt(gpTimes.value, 10) || 1));
    return { a: a, b: b, L: L, t: t };
  }
  function gpRefresh() {
    const r = gpRead();
    gpFrom.value = r.a; gpTo.value = r.b; gpTimes.value = r.t;
    const lay = LY.list[LY.active];
    const total = r.L * r.t;
    if (lay.locked) { gpNote.textContent = lay.name + " is locked."; gpApply.disabled = true; }
    else { gpNote.textContent = "Layer: " + lay.name; gpApply.disabled = false; }
    if (gpModeSel === "add") { gpInfo.textContent = "Adds " + total + " new frame" + (total === 1 ? "" : "s") + " after frame " + r.b + "."; }
    else {
      const extra = Math.max(0, r.b + total - frames.length);
      gpInfo.textContent = "Lays the copies onto frames " + (r.b + 1) + " to " + (r.b + total) +
        (extra ? ". " + extra + " more frame" + (extra === 1 ? "" : "s") + " will be added at the end." : ". No new frames.");
    }
  }
  function openGroup() {
    twPanel.classList.remove("open");
    gpFrom.value = 1; gpTo.value = cur + 1; gpTimes.value = 2;
    gpRefresh();
    gpPanel.classList.add("open");
  }
  [gpFrom, gpTo, gpTimes].forEach(el => el.addEventListener("change", gpRefresh));
  document.getElementById("gpClose").addEventListener("click", () => gpPanel.classList.remove("open"));
  document.getElementById("gpMode").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    gpModeSel = b.dataset.m;
    document.querySelectorAll("#gpMode button").forEach(x => x.classList.toggle("on", x === b));
    gpRefresh();
  });
  const gpA = document.createElement("canvas"), gpAX = gpA.getContext("2d"), gpB = document.createElement("canvas"), gpBX = gpB.getContext("2d");
  function gpLayerOver(base, top) {                    // base layer bitmap with top drawn over it
    const w = cv.width, h = cv.height;
    lyFit(gpA, w, h); lyFit(gpB, w, h);
    gpAX.clearRect(0, 0, w, h);
    if (base && base.width === w && base.height === h) gpAX.putImageData(base, 0, 0);
    gpBX.putImageData(top, 0, 0);
    gpAX.drawImage(gpB, 0, 0);
    return gpAX.getImageData(0, 0, w, h);
  }
  function gpShapes(destF, srcF) {                      // add the source frame's shapes to the target frame (nothing there is replaced)
    const S = srcF._sh ? JSON.parse(srcF._sh) : null;
    if (!S || !S.shapes || !S.shapes.length) return;
    const D = destF._sh ? JSON.parse(destF._sh) : { shapes: [], nextId: 1, nextG: 1 };
    const usedId = {}, usedG = {}, gmap = {};
    let nid = D.nextId || 1, ng = D.nextG || 1;
    D.shapes.forEach(sh => { usedId[sh.id] = 1; if (sh.g) usedG[sh.g] = 1; nid = Math.max(nid, sh.id + 1); ng = Math.max(ng, (sh.g || 0) + 1); });
    const added = S.shapes.map(sh0 => {
      const sh = JSON.parse(JSON.stringify(sh0));
      if (usedId[sh.id]) { while (usedId[nid]) nid++; sh.id = nid; }
      usedId[sh.id] = 1; nid = Math.max(nid, sh.id + 1);
      if (sh.g) {
        if (!(sh.g in gmap)) { if (usedG[sh.g]) { while (usedG[ng]) ng++; gmap[sh.g] = ng; } else gmap[sh.g] = sh.g; usedG[gmap[sh.g]] = 1; ng = Math.max(ng, gmap[sh.g] + 1); }
        sh.g = gmap[sh.g];
      }
      return sh;
    });
    const all = D.shapes.concat(added);
    destF._sh = JSON.stringify({ shapes: all, nextId: nid, nextG: ng });
    destF._shn = all.length; destF._thumb = null;
  }
  gpApply.addEventListener("click", () => {
    const lay = LY.list[LY.active]; if (lay.locked) return;
    const r = gpRead(), lid = lay.id, w = cv.width, h = cv.height;
    setPlaying(false);
    const srcs = frames.slice(r.a - 1, r.b);
    const layerOf = f => { const d = f._ly && f._ly[lid]; return d && d.width === w && d.height === h ? d : null; };
    if (gpModeSel === "add") {
      const made = [];
      for (let t = 0; t < r.t; t++) for (let k = 0; k < r.L; k++) {
        const src = srcs[k], nf = blank();
        nf._ly = {};
        const top = layerOf(src);
        if (top) nf._ly[lid] = top;                      // layer bitmaps are never edited in place, so frames can share one
        gpShapes(nf, src);
        recompose(nf);
        made.push(nf);
      }
      frames.splice(r.b, 0, ...made);
    } else {
      const need = r.b + r.t * r.L - frames.length;
      for (let i = 0; i < need; i++) frames.push(blank());
      for (let t = 0; t < r.t; t++) for (let k = 0; k < r.L; k++) {
        const d = frames[r.b + t * r.L + k], src = srcs[k], top = layerOf(src);
        if (top) { d._ly = Object.assign({}, d._ly); d._ly[lid] = gpLayerOver(d._ly[lid], top); recompose(d); }
        gpShapes(d, src);
      }
    }
    gpPanel.classList.remove("open");
    showFrame(r.b);
    pushSnap();
  });

  // ---- playback ----
  const playUse = document.getElementById("playUse");
  const loopBtn = document.getElementById("loopBtn");
  const ghostBtn = document.getElementById("ghostBtn");
  let loopOn = true, timer = null;