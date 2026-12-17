
(function () {
  "use strict";
  var LEFT = 12, ZOOMS = [20, 32, 48, 72, 108], zi = 2, PPS = 200;
  var $ = function (id) { return document.getElementById(id); };
  var AU = window.AU = { ctx: null, clips: [], sel: null, nextId: 1, recN: 0, srcs: [], base: 0, previewing: false, t: 0, rec: null, open: false, storedFor: null };
  var body = $("auBody"), inner = $("auInner"), strip = $("auStrip"), lanes = $("auLanes"), beyond = $("auBeyond"), ph = $("auPh");
  var drag = null, noteTimer = 0, viewFrame = -1;

  function fps() { return Math.max(1, Math.min(40, projectFps)); }
  function px() { return ZOOMS[zi]; }
  function pps() { return px() * fps(); }
  function xOf(t) { return LEFT + t * pps(); }
  function snap(t) { return Math.round(t * fps()) / fps(); }
  function clipById(id) { for (var i = 0; i < AU.clips.length; i++) if (AU.clips[i].id === id) return AU.clips[i]; return null; }
  function clipEnd(c) { return c.start + (c.out - c.in); }
  function lastEnd() { var m = 0; AU.clips.forEach(function (c) { m = Math.max(m, clipEnd(c)); }); return m; }
  function note(msg) {
    var n = $("auNote"); n.textContent = msg; n.classList.add("show");
    clearTimeout(noteTimer); noteTimer = setTimeout(function () { n.classList.remove("show"); }, 3200);
  }

  // ---------- audio engine ----------
  function ensureCtx() {
    if (!AU.ctx) { var C = window.AudioContext || window.webkitAudioContext; AU.ctx = new C(); }
    if (AU.ctx.state === "suspended") AU.ctx.resume();
    return AU.ctx;
  }
  function stopAudio() {
    AU.srcs.forEach(function (s) { try { s.stop(); } catch (e) {} try { s.disconnect(); } catch (e) {} });
    AU.srcs = [];
  }
  function startAudioAt(t) {
    stopAudio();
    var ctx = ensureCtx(), now = ctx.currentTime + 0.05;
    AU.base = now - t;
    AU.clips.forEach(function (c) {
      var len = c.out - c.in;
      if (c.start + len <= t) return;
      var off = Math.max(0, t - c.start), when = now + Math.max(0, c.start - t);
      var src = ctx.createBufferSource();
      src.buffer = c.buf; src.connect(ctx.destination);
      try { src.start(when, c.in + off, len - off); } catch (e) {}
      AU.srcs.push(src);
    });
  }
  // the editor's own Play button: audio follows it
  AU.onEditorPlay = function (on, t) {
    if (!on) { stopAudio(); return; }
    if (!AU.clips.length) return;
    startAudioAt(t != null ? t : cur / fps());
  };

  // ---- undo / redo state: clips are copied, their decoded buffers stay shared ----
  AU.historyState = function () {
    return {
      clips: AU.clips.map(function (c) {
        return { id: c.id, name: c.name, buf: c.buf, in: c.in, out: c.out, start: c.start, peaks: c.peaks, gain: c.gain };
      }),
      sel: AU.sel, nextId: AU.nextId, storedFor: AU.storedFor
    };
  };
  AU.applyHistory = function (state) {
    if (AU.previewing) stopPreview(false);
    stopAudio();
    AU.clips = state && state.clips ? state.clips.map(function (c) {
      return { id: c.id, name: c.name, buf: c.buf, in: c.in, out: c.out, start: c.start, peaks: c.peaks, gain: c.gain };
    }) : [];
    AU.sel = state ? state.sel : null;
    AU.nextId = state ? state.nextId : 1;
    AU.storedFor = state ? state.storedFor : null;
    render(true);
  };

  function computePeaks(buf) {
    var n = Math.max(1, Math.ceil(buf.duration * PPS)), pk = new Uint8Array(n), step = buf.sampleRate / PPS;
    for (var ch = 0; ch < Math.min(2, buf.numberOfChannels); ch++) {
      var d = buf.getChannelData(ch);
      for (var i = 0; i < n; i++) {
        var a = Math.floor(i * step), b = Math.min(d.length, Math.floor((i + 1) * step)), m = 0;
        for (var k = a; k < b; k += 2) { var v = d[k] < 0 ? -d[k] : d[k]; if (v > m) m = v; }
        var q = Math.min(255, Math.round(m * 255));
        if (q > pk[i]) pk[i] = q;
      }
    }
    return pk;
  }
  function addClip(name, buf, start, record) {
    var pk = computePeaks(buf), mx = 0;
    for (var q = 0; q < pk.length; q++) if (pk[q] > mx) mx = pk[q];
    var c = { id: AU.nextId++, name: name, buf: buf, in: 0, out: buf.duration, start: Math.max(0, start), peaks: pk, gain: 255 / Math.max(mx, 40) };
    AU.clips.push(c); AU.sel = c.id;
    render(true);
    var vx = xOf(c.start) - body.scrollLeft;
    if (vx < 0 || vx > body.clientWidth - 60) body.scrollLeft = Math.max(0, xOf(c.start) - 40);
    if (record !== false && window.rtHistoryPush) window.rtHistoryPush();
  }

  // ---------- drawing ----------
  function waveColor() { return getComputedStyle(document.documentElement).getPropertyValue("--on-hl").trim() || "#fff"; }
  function drawWave(c, cv) {
    var W = cv.width, H = cv.height, x = cv.getContext("2d");
    x.clearRect(0, 0, W, H); x.fillStyle = waveColor(); x.globalAlpha = .85;
    var cols = Math.floor(W / 3), len = c.out - c.in, mid = H / 2;
    for (var i = 0; i < cols; i++) {
      var a = Math.floor((c.in + len * i / cols) * PPS), b = Math.max(a + 1, Math.floor((c.in + len * (i + 1) / cols) * PPS)), m = 0;
      for (var k = a; k < b && k < c.peaks.length; k++) if (c.peaks[k] > m) m = c.peaks[k];
      var h = Math.max(2, Math.min(1, m * c.gain / 255) * (H - 14));
      x.fillRect(i * 3, mid - h / 2 + 5, 2, h);
    }
    x.globalAlpha = 1;
  }
  function layoutClip(c, el) {
    var w = Math.max(14, (c.out - c.in) * pps());
    el.style.left = xOf(c.start) + "px"; el.style.width = w + "px";
    var cv = el.querySelector("canvas");
    cv.width = Math.max(30, Math.min(3000, Math.round(w))); cv.height = 56;
    drawWave(c, cv);
    var need = xOf(c.start) + w + 160;
    if (need > inner.offsetWidth) inner.style.width = need + "px";
  }
  function drawCell(cv, i) {
    var x = cv.getContext("2d"), W = cv.width, H = cv.height;
    x.fillStyle = "#fff"; x.fillRect(0, 0, W, H);
    try {
      var srcs = [];
      if (window.RV && RV.on && RV.thumb) srcs.push(RV.thumb(i));
      srcs.push(thumbFor(i));
      srcs.forEach(function (s) {
        var k = Math.min(W / s.width, H / s.height), w = s.width * k, h = s.height * k;
        x.drawImage(s, (W - w) / 2, (H - h) / 2, w, h);
      });
    } catch (e) {}
  }

  function render(keepStrip) {
    var f = fps(), p = px(), n = frames.length, total = n;
    AU.clips.forEach(function (c) { total = Math.max(total, Math.ceil(clipEnd(c) * f)); });
    if (AU.rec) total = Math.max(total, Math.ceil((AU.rec.t0 + AU.rec.len) * f));
    var width = Math.max(body.clientWidth, LEFT + (total + 6) * p + 40);
    inner.style.width = width + "px";

    if (!keepStrip || strip.children.length !== n) {
      strip.innerHTML = "";
      var showAll = p >= 32;
      for (var i = 0; i < n; i++) {
        var cell = document.createElement("div");
        cell.className = "au-fr" + (i === cur ? " sel" : "");
        cell.style.width = p + "px"; cell.dataset.i = i;
        var cv = document.createElement("canvas"); cv.width = p; cv.height = 58;
        drawCell(cv, i); cell.appendChild(cv);
        if (showAll || i === 0 || (i + 1) % 5 === 0) {
          var num = document.createElement("span"); num.className = "au-n"; num.textContent = i + 1; cell.appendChild(num);
        }
        strip.appendChild(cell);
      }
      viewFrame = cur;
    }

    lanes.innerHTML = "";
    AU.clips.forEach(function (c) {
      var lane = document.createElement("div"); lane.className = "au-lane";
      var el = document.createElement("div");
      el.className = "au-clip" + (c.id === AU.sel ? " sel" : ""); el.dataset.id = c.id;
      el.innerHTML = '<canvas></canvas><span class="au-nm"></span><i class="au-h l"></i><i class="au-h r"></i>';
      el.querySelector(".au-nm").textContent = c.name;
      lane.appendChild(el); lanes.appendChild(lane);
      layoutClip(c, el);
    });
    if (AU.rec) {
      var rl = document.createElement("div"); rl.className = "au-lane";
      var re = document.createElement("div"); re.className = "au-clip live";
      re.innerHTML = '<span class="au-nm">Recording...</span>';
      rl.appendChild(re); lanes.appendChild(rl);
      AU.rec.el = re; sizeLive();
    }

    beyond.style.left = xOf(n / f) + "px";
    $("auEmpty").style.display = (AU.clips.length || AU.rec) ? "none" : "block";
    $("auDel").disabled = AU.sel == null;
    $("auPlayUse").setAttribute("href", AU.previewing ? "#i-pause" : "#i-play");
    $("auRec").classList.toggle("on", !!AU.rec);
    $("auRecTxt").textContent = AU.rec ? "Stop" : "Record";
    $("auImp").disabled = !!AU.rec;
    $("auPlay").disabled = !!AU.rec;
    movePlayhead(curTime(), false);
    info();
  }
  function curTime() {
    if (AU.rec) return AU.rec.t0 + AU.rec.len;
    return AU.previewing ? AU.t : cur / fps();
  }
  function movePlayhead(t, follow) {
    ph.style.left = xOf(t) + "px";
    var f = fps(), i = Math.min(frames.length - 1, Math.max(0, Math.floor(t * f + 1e-6)));
    $("auTime").textContent = "Frame " + (i + 1) + " / " + frames.length + "  \u00b7  " + t.toFixed(1) + " s";
    if (i !== viewFrame) {
      var a = strip.children[viewFrame], b = strip.children[i];
      if (a) a.classList.remove("sel");
      if (b) b.classList.add("sel");
      viewFrame = i;
    }
    if (follow) {
      var vx = xOf(t) - body.scrollLeft;
      if (vx > body.clientWidth * .82 || vx < 0) body.scrollLeft = Math.max(0, xOf(t) - body.clientWidth * .3);
    }
  }
  function sizeLive() {
    if (!AU.rec || !AU.rec.el) return;
    AU.rec.el.style.left = xOf(AU.rec.t0) + "px";
    AU.rec.el.style.width = Math.max(14, AU.rec.len * pps()) + "px";
    AU.rec.el.querySelector(".au-nm").textContent = "Recording  " + AU.rec.len.toFixed(1) + " s";
    var need = xOf(AU.rec.t0 + AU.rec.len) + 200;
    if (need > inner.offsetWidth) inner.style.width = need + "px";
  }
  function info() {
    var c = clipById(AU.sel), t = "";
    if (AU.rec) t = "Recording from frame " + (Math.round(AU.rec.t0 * fps()) + 1);
    else if (c) {
      var f = fps(), a = Math.round(c.start * f) + 1, b = Math.max(a, Math.ceil(clipEnd(c) * f - 1e-6));
      t = c.name + "  \u00b7  " + (c.out - c.in).toFixed(1) + " s  \u00b7  frames " + a + " to " + b;
      if (b > frames.length) t += "  \u00b7  " + (b - frames.length) + " past the end are cut";
    } else if (AU.clips.length) t = "Tap a clip. Drag it to move, drag its ends to crop.";
    $("auInfo").textContent = t;
  }
  function select(id) {
    AU.sel = id;
    Array.prototype.forEach.call(lanes.querySelectorAll(".au-clip"), function (el) { el.classList.toggle("sel", +el.dataset.id === id); });
    $("auDel").disabled = id == null;
    info();
  }

  // ---------- move and crop ----------
  function contentX(cx) { return cx - body.getBoundingClientRect().left + body.scrollLeft; }
  function applyDrag() {
    var d = drag, c = d.c, f = fps(), dt = (contentX(d.cx) - d.x0) / pps(), minLen = 1 / f, len0 = d.out0 - d.in0;
    if (d.mode === "m") {
      c.start = Math.max(0, snap(d.start0 + dt));
    } else if (d.mode === "l") {
      var dd = snap(d.start0 + dt) - d.start0;
      dd = Math.max(dd, -d.in0, -d.start0);
      dd = Math.min(dd, len0 - minLen);
      c.in = d.in0 + dd; c.start = d.start0 + dd;
    } else {
      var len = snap(d.start0 + len0 + dt) - d.start0;
      len = Math.max(minLen, Math.min(len, c.buf.duration - d.in0));
      c.out = d.in0 + len;
    }
    layoutClip(c, d.el);
    if (c.start !== d.start0 || c.in !== d.in0 || c.out !== d.out0) d.changed = true;
    info();
  }
  function autoLoop() {
    if (!drag) return;
    var r = body.getBoundingClientRect(), edge = 44, v = 0;
    if (drag.cx < r.left + edge) v = -Math.min(18, (r.left + edge - drag.cx) / 3);
    else if (drag.cx > r.right - edge) v = Math.min(18, (drag.cx - (r.right - edge)) / 3);
    if (v) { body.scrollLeft += v; applyDrag(); }
    drag.raf = requestAnimationFrame(autoLoop);
  }
  lanes.addEventListener("pointerdown", function (e) {
    var el = e.target.closest(".au-clip");
    if (!el || el.classList.contains("live")) { select(null); return; }
    var c = clipById(+el.dataset.id); if (!c) return;
    select(c.id);
    var mode = e.target.classList.contains("l") ? "l" : e.target.classList.contains("r") ? "r" : "m";
    try { el.setPointerCapture(e.pointerId); } catch (x) {}
    drag = { c: c, el: el, mode: mode, id: e.pointerId, cx: e.clientX, x0: contentX(e.clientX), start0: c.start, in0: c.in, out0: c.out };
    drag.raf = requestAnimationFrame(autoLoop);
    if (AU.previewing) stopPreview(false);
    e.preventDefault();
  });
  lanes.addEventListener("pointermove", function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag.cx = e.clientX; applyDrag();
  });
  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    var moved = drag.changed;
    cancelAnimationFrame(drag.raf); drag = null;
    render(true);
    if (moved && window.rtHistoryPush) window.rtHistoryPush();
  }
  lanes.addEventListener("pointerup", endDrag);
  lanes.addEventListener("pointercancel", endDrag);

  // ---------- timeline strip: tap a frame to put the playhead there ----------
  strip.addEventListener("click", function (e) {
    var cell = e.target.closest(".au-fr"); if (!cell || AU.rec) return;
    if (AU.previewing) stopPreview(false);
    showFrame(+cell.dataset.i);
    AU.t = cur / fps();
    movePlayhead(AU.t, false);
  });

  // ---------- preview play ----------
  var raf = 0;
  function stopPreview(sync, at) {
    if (!AU.previewing) return;
    AU.previewing = false; cancelAnimationFrame(raf); stopAudio();
    $("auPlayUse").setAttribute("href", "#i-play");
    if (sync !== false) {
      var i = Math.min(frames.length - 1, Math.max(0, Math.floor((at != null ? at : AU.t) * fps() + 1e-6)));
      showFrame(i);
    }
    movePlayhead(cur / fps(), false);
  }
  function togglePreview() {
    if (AU.rec) return;
    if (AU.previewing) { stopPreview(true); return; }
    if (!AU.clips.length) { note("Add some audio first."); return; }
    var f = fps(), end = frames.length >= 2 ? frames.length / f : lastEnd(), t0 = cur / f;
    if (t0 >= end - 1 / f) t0 = 0;
    AU.pEnd = end; AU.t = t0; AU.previewing = true;
    startAudioAt(t0);
    $("auPlayUse").setAttribute("href", "#i-pause");
    var tick = function () {
      if (!AU.previewing) return;
      var t = Math.max(t0, AU.ctx.currentTime - AU.base);
      if (t >= AU.pEnd) { stopPreview(true, Math.max(0, AU.pEnd - 1 / fps())); return; }
      AU.t = t; movePlayhead(t, true);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  // ---------- record ----------
  var recRaf = 0;
  function recTick() {
    if (!AU.rec) return;
    AU.rec.len = (performance.now() - AU.rec.began) / 1000;
    sizeLive(); movePlayhead(AU.rec.t0 + AU.rec.len, true);
    recRaf = requestAnimationFrame(recTick);
  }
  function startRec() {
    if (AU.rec) return;
    if (AU.previewing) stopPreview(true);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { note("Recording is not available on this device."); return; }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      var mt = "";
      ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].some(function (m) {
        if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) { mt = m; return true; } return false;
      });
      var mr = mt ? new MediaRecorder(stream, { mimeType: mt }) : new MediaRecorder(stream), chunks = [], t0 = snap(cur / fps());
      mr.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      mr.onstop = function () {
        stream.getTracks().forEach(function (t) { t.stop(); });
        var blob = new Blob(chunks, { type: mr.mimeType || mt || "audio/webm" });
        decodeBlob(blob, "Recording " + (++AU.recN), t0);
      };
      AU.rec = { mr: mr, t0: t0, began: performance.now(), len: 0, el: null, sync: false };
      if (AU.recSync) { AU.rec.sync = playing; if (!playing) setPlaying(true); }
      mr.start(250);
      render(true);
      recRaf = requestAnimationFrame(recTick);
    }).catch(function () {
      note(window.rotoDesktop ? "Microphone blocked. Open Windows Settings > Privacy & security > Microphone, allow desktop apps, then try again." : "Microphone blocked. Open Android Settings > Apps > RotoStudio > Permissions, allow Microphone, then try again.");
    });
  }
  function stopRec() {
    if (!AU.rec) return;
    var r = AU.rec; AU.rec = null; cancelAnimationFrame(recRaf);
    if (r.sync) setPlaying(false);
    try { r.mr.stop(); } catch (e) {}
    render(true);
  }
  function readBlobArrayBuffer(blob) {
    if (blob && typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(fr.error || new Error("read failed")); };
      fr.readAsArrayBuffer(blob);
    });
  }
  function decodeBlob(blob, name, start, record) {
    readBlobArrayBuffer(blob).then(function (ab) { return ensureCtx().decodeAudioData(ab); }).then(function (buf) {
      if (buf.duration > 600) { note("This audio is too long (10 minutes max)."); return; }
      if (buf.duration < 0.05) { note("Nothing was recorded."); return; }
      addClip(name, buf, start, record);
      if (record === false && window.rtHistoryReset) window.rtHistoryReset();
    }).catch(function () { note("Could not read this audio."); });
  }
  // the WAV the import pipeline stored for a project becomes a normal clip
  AU.loadStored = function (meta, storage) {
    if (!meta || !storage || !storage.db) return;
    if (AU.storedFor === meta.id) return;
    if (AU.storedFor && AU.storedFor !== meta.id) {
      stopAudio();
      AU.clips = [];
      AU.sel = null;
      render(true);
    }
    AU.storedFor = meta.id;
    storage.getAudioData(meta.id).then(function (blob) {
      if (!blob) return;
      decodeBlob(blob, "Video audio", 0, false);
    }).catch(function () { note("Could not load the video's audio."); });
  };

  // ---------- buttons ----------
  var inp = document.createElement("input");
  inp.type = "file"; inp.accept = "audio/*"; inp.style.display = "none"; document.body.appendChild(inp);
  $("auImp").addEventListener("click", function () { if (AU.rec) return; inp.value = ""; inp.click(); });
  inp.addEventListener("change", function () {
    var f = inp.files && inp.files[0]; if (!f) return;
    if (AU.previewing) stopPreview(true);
    decodeBlob(f, (f.name || "Audio").replace(/\.[^.]+$/, "").slice(0, 28), snap(cur / fps()));
  });
  $("auRec").addEventListener("click", function () { if (AU.rec) stopRec(); else startRec(); });
  $("auRecSync").addEventListener("click", function () {
    AU.recSync = !AU.recSync;
    $("auRecSync").classList.toggle("on", !!AU.recSync);
  });
  $("auPlay").addEventListener("click", togglePreview);
  $("auDel").addEventListener("click", function () {
    if (AU.sel == null) return;
    if (AU.previewing) stopPreview(true);
    AU.clips = AU.clips.filter(function (c) { return c.id !== AU.sel; });
    AU.sel = null; render(true);
    if (window.rtHistoryPush) window.rtHistoryPush();
  });
  function zoom(d) {
    var nz = Math.max(0, Math.min(ZOOMS.length - 1, zi + d)); if (nz === zi) return;
    var t = curTime(), off = xOf(t) - body.scrollLeft;
    zi = nz; render();
    body.scrollLeft = Math.max(0, xOf(t) - off);
  }
  $("auZoomIn").addEventListener("click", function () { zoom(1); });
  $("auZoomOut").addEventListener("click", function () { zoom(-1); });
  $("auClose").addEventListener("click", function () {
    if (AU.rec) stopRec();
    stopPreview(true);
    $("audioScreen").classList.remove("open"); AU.open = false;
  });
  $("audioBtn").addEventListener("click", function () {
    if (playing) setPlaying(false);
    $("audioScreen").classList.add("open"); AU.open = true;
    render();
    body.scrollLeft = Math.max(0, xOf(cur / fps()) - body.clientWidth * .3);
  });
})();
