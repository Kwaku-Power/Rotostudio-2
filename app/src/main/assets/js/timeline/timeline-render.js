
  // ---- timeline strip ----
  function hasInk(f) {
    if (f._ink === undefined) {
      const flat = getFlat(f);
      const d = (flat && flat.data) || [];
      let ink = false;
      for (let i = 3; i < d.length; i += 4) { if (d[i]) { ink = true; break; } }
      f._ink = ink;
    }
    return f._ink || f._shn > 0;
  }
  // small cached preview canvas per frame (never rebuilt unless the frame changes)
  function newThumb(w, h) {
    const c = document.createElement("canvas");
    c.className = "tl-thumb";
    c.height = 96;
    c.width = Math.max(1, Math.round(96 * w / h));
    return c;
  }
  function paintThumb(c, src, sw, sh, over) {
    const t = c.getContext("2d");
    t.clearRect(0, 0, c.width, c.height);
    t.drawImage(src, 0, 0, sw, sh, 0, 0, c.width, c.height);
    if (over) t.drawImage(over, 0, 0, sw, sh, 0, 0, c.width, c.height);   // the shapes layer
  }
  function thumbFor(i) {
    const f = frames[i];
    if (!f._thumb) {
      f._thumb = newThumb(f.width, f.height);
      if (i === cur) {
        paintThumb(f._thumb, liveComposite(), cv.width, cv.height, ShapeEd.layer);
      } else {
        const src = thumbFor.src || (thumbFor.src = document.createElement("canvas"));
        src.width = f.width; src.height = f.height;
        src.getContext("2d").putImageData(getFlat(f), 0, 0);
        ShapeEd.paint(src.getContext("2d"), f);
        paintThumb(f._thumb, src, f.width, f.height);
      }
    }
    return f._thumb;
  }
  function queueLiveThumb() {
    if (document.getElementById("app").dataset.mode === "Sketch") return;   // Sketch has no timeline, so no thumbnail to keep fresh
    if (drawing) return;                                                    // pen/eraser update the thumb once, on pointerup
    if (queueLiveThumb.q) return;
    queueLiveThumb.q = true;
    requestAnimationFrame(() => {
      queueLiveThumb.q = false;
      if (drawing) return;
      paintThumb(thumbFor(cur), liveComposite(), cv.width, cv.height, ShapeEd.layer);
    });
  }
  function renderTimeline() {
    if (document.getElementById("app").dataset.mode === "Sketch") return;   // no timeline in Sketch
    const box = document.getElementById("tlCells");
    document.getElementById("timeline").style.setProperty("--n", frames.length);
    box.innerHTML = "";
    let selected = null;
    frames.forEach((f, i) => {
      const b = document.createElement("button");
      b.className = "tl-cell" + (i === cur ? " sel" : "");
      b.dataset.i = i;
      b.style.setProperty("--i", i + 1);
      b.setAttribute("aria-label", "Frame " + (i + 1));
      if (window.RV && RV.on) b.appendChild(RV.thumb(i));
      b.appendChild(thumbFor(i));
      const n = document.createElement("span");
      n.className = "tl-num";
      n.textContent = i + 1;
      b.appendChild(n);
      if (hasInk(f)) {
        const d = document.createElement("span");
        d.className = "tl-dot";
        b.appendChild(d);
      }
      if (f._key) {
        const k = document.createElement("span");
        k.className = "tl-key";
        b.appendChild(k);
      }
      box.appendChild(b);
      if (i === cur) selected = b;
    });
    if (selected) {
      const bx = box.getBoundingClientRect(), sx = selected.getBoundingClientRect();
      box.scrollLeft += (sx.left + sx.width / 2) - (bx.left + bx.width / 2);
      if (sx.top < bx.top) box.scrollTop -= bx.top - sx.top;
      else if (sx.bottom > bx.bottom) box.scrollTop += sx.bottom - bx.bottom;
    }
    const kb = document.getElementById("keyBtn");
    if (kb && frames[cur]) kb.classList.toggle("active", !!frames[cur]._key);
  }
  document.getElementById("tlCells").addEventListener("click", e => {
    const b = e.target.closest(".tl-cell");
    if (!b) return;
    setPlaying(false);
    showFrame(+b.dataset.i);
  });

  (function () {
    const box = document.getElementById("tlCells");
    let d = null, stamp = 0, mark = null;
    const cellAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.closest ? el.closest(".tl-cell") : null; };
    const clear = () => { if (mark) { mark.style.outline = ""; mark = null; } };
    const end = () => { if (d && d.t) clearTimeout(d.t); clear(); d = null; };
    box.addEventListener("pointerdown", e => {
      const b = e.target.closest(".tl-cell");
      if (!b || (e.pointerType === "mouse" && e.button !== 0)) return;
      d = { from: +b.dataset.i, to: +b.dataset.i, x: e.clientX, y: e.clientY, on: false, t: 0, touch: e.pointerType !== "mouse" };
      if (d.touch) d.t = setTimeout(() => { if (d) d.on = true; }, 350);
    });
    box.addEventListener("pointermove", e => {
      if (!d) return;
      const moved = Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y);
      if (!d.on) {
        if (d.touch) { if (moved > 10) end(); return; }
        if (moved < 8) return;
        d.on = true;
      }
      const c = cellAt(e.clientX, e.clientY);
      clear();
      if (c) { d.to = +c.dataset.i; mark = c; c.style.outline = "3px solid #ff6e6c"; }
    });
    box.addEventListener("touchmove", e => { if (d && d.on) e.preventDefault(); }, { passive: false });
    const finish = () => {
      if (!d) return;
      const from = d.from, to = d.to, on = d.on;
      end();
      if (!on) return;
      stamp = Date.now();
      if (to === from) return;
      setPlaying(false);
      frames.splice(to, 0, frames.splice(from, 1)[0]);
      showFrame(to);
      pushSnap();
    };
    box.addEventListener("pointerup", finish);
    box.addEventListener("pointercancel", end);
    box.addEventListener("click", e => { if (Date.now() - stamp < 400) { e.stopPropagation(); e.preventDefault(); } }, true);
  })();
  // ---- onion skin (prev = red, next = blue) ----
  const tmp = document.createElement("canvas");
  const tctx = tmp.getContext("2d");
  function tinted(img, color) {
    tmp.width = img.width; tmp.height = img.height;
    tctx.putImageData(getFlat(img), 0, 0);
    ShapeEd.paint(tctx, img);
    tctx.globalCompositeOperation = "source-in";
    tctx.fillStyle = color;
    tctx.fillRect(0, 0, tmp.width, tmp.height);
    return tmp;
  }
  function renderOnion() {
    octx.clearRect(0, 0, onionCv.width, onionCv.height);
    if (playing || (!onion.prev && !onion.next)) { setCanvasVisible(onionCv, false); return; }
    const col = onionColor();
    let drew = false;
    for (let k = 1; k <= onion.offset; k++) {          // up to "frame offset" frames each side, fading out
      octx.globalAlpha = onion.alpha * (1 - (k - 1) / (onion.offset + 1));
      if (onion.prev && cur - k >= 0 && hasInk(frames[cur - k])) { octx.drawImage(tinted(frames[cur - k], col), 0, 0); drew = true; }
      if (onion.next && cur + k < frames.length && hasInk(frames[cur + k])) { octx.drawImage(tinted(frames[cur + k], col), 0, 0); drew = true; }
    }
    octx.globalAlpha = 1;
    setCanvasVisible(onionCv, drew);
  }

  // ---- frames ----
  const frameCount = document.getElementById("frameCount");
  const blank = () => makeFrame(cv.width, cv.height);
  function showFrame(i) {
    const prev = cur;
    cur = i;
    
    loadActive(frames[cur]);
    ShapeEd.load(frames[cur], false);
    frameCount.textContent = (cur + 1) + " / " + frames.length;
    if (!playing) renderTimeline();
    renderOnion();
    if (window.RV && RV.on) RV.draw(cur);
    if (prev !== i && frames[prev] && frames[prev] !== frames[cur]) releaseFlat(frames[prev]);
  }
  document.getElementById("addBtn").addEventListener("click", () => {
    setPlaying(false);
    frames.splice(cur + 1, 0, blank());
    showFrame(cur + 1);
    pushSnap();
  });
  document.getElementById("dupBtn").addEventListener("click", () => {
    if (dupLong) { dupLong = false; return; }          // a long press opens the group panel instead
    setPlaying(false);
    const f = frames[cur];
    const copy = makeFrame(f.width, f.height, Object.assign({}, f._ly));
    ShapeEd.copyTag(f, copy);
    copy._ly = Object.assign({}, f._ly);
    frames.splice(cur + 1, 0, copy);
    showFrame(cur + 1);
    pushSnap();
  });
  document.getElementById("delBtn").addEventListener("click", () => {
    setPlaying(false);
    if (frames.length === 1) {
      frames[0] = blank(); showFrame(0); pushSnap();
    } else {
      frames.splice(cur, 1);
      showFrame(Math.min(cur, frames.length - 1));
      pushSnap();
    }
  });
  document.getElementById("prevBtn").addEventListener("click", () => {
    setPlaying(false);
    if (cur > 0) showFrame(cur - 1);
  });
  document.getElementById("nextBtn").addEventListener("click", () => {
    setPlaying(false);
    if (cur < frames.length - 1) showFrame(cur + 1);
  });

  // ---- keyframes + tween ----
  // A keyframe is a frame you marked with the diamond. Tween fills the frames between two keyframes by moving,
  // resizing, rotating and fading the shapes that exist in both (matched by id). Ink stays as it is.
  const twPanel = document.getElementById("tweenPanel");
  const twN = document.getElementById("twN"), twNote = document.getElementById("twNote"), twApply = document.getElementById("twApply");
  const EASE = { linear: t => t, in: t => t * t, out: t => t * (2 - t), inout: t => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t) };
  let twEase = "linear", twCount = 5, twMin = 1;
  function keyPair() {
    let a = -1, b = -1;
    for (let i = cur; i >= 0; i--) { if (frames[i]._key) { a = i; break; } }
    if (a < 0) return null;
    for (let i = a + 1; i < frames.length; i++) { if (frames[i]._key) { b = i; break; } }
    return b < 0 ? null : { a: a, b: b };
  }