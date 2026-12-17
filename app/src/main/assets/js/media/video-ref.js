  (function () {
    const g = id => document.getElementById(id);
    const rvCv = g("refVideo"), rvX = rvCv.getContext("2d");
    const panel = g("videoPanel");
    const TAU = Math.PI * 2;

    function scene(c, w, h, i) {
      const t = i / RV.fps, u = t / RV.secs;
      c.save();
      c.clearRect(0, 0, w, h);
      const sky = c.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, "#b9a4f2"); sky.addColorStop(.65, "#f6d4e4"); sky.addColorStop(1, "#ffe9cf");
      c.fillStyle = sky; c.fillRect(0, 0, w, h);
      c.fillStyle = "#ffd36e"; c.beginPath(); c.arc(w * .82, h * .2, h * .09, 0, TAU); c.fill();
      const gy = h * .76;
      c.fillStyle = "#7cc19a"; c.beginPath(); c.moveTo(0, gy - h * .06);
      c.quadraticCurveTo(w * .3, gy - h * .2, w * .6, gy - h * .05);
      c.quadraticCurveTo(w * .85, gy + h * .02, w, gy - h * .08);
      c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill();
      c.fillStyle = "#5faa83"; c.fillRect(0, gy, w, h - gy);
      const cx = -w * .2 + w * 1.4 * u, cy = h * .16;
      c.fillStyle = "rgba(255,255,255,.92)"; c.beginPath();
      c.arc(cx, cy, h * .05, 0, TAU); c.arc(cx + h * .06, cy - h * .03, h * .06, 0, TAU); c.arc(cx + h * .13, cy, h * .045, 0, TAU); c.fill();
      const s = h * .3, fx = w * (.92 - .6 * u), fy = gy + h * .12, ph = t * TAU * 1.3;
      const hipY = fy - s * .45, shY = fy - s * .8;
      c.strokeStyle = "#3b2f5c"; c.fillStyle = "#3b2f5c"; c.lineWidth = Math.max(2, h * .013); c.lineCap = "round";
      [0, Math.PI].forEach(off => {
        c.beginPath(); c.moveTo(fx, hipY);
        c.lineTo(fx - Math.sin(ph + off) * s * .3, fy - Math.max(0, Math.cos(ph + off)) * s * .06); c.stroke();
        c.beginPath(); c.moveTo(fx, shY + s * .04);
        c.lineTo(fx + Math.sin(ph + off) * s * .18, shY + s * .22); c.stroke();
      });
      c.beginPath(); c.moveTo(fx, hipY); c.lineTo(fx, shY); c.stroke();
      c.beginPath(); c.arc(fx, shY - s * .09, s * .075, 0, TAU); c.fill();
      const P = .75, p = (t % P) / P, ht = 4 * p * (1 - p);
      const r = h * .07, bx = w * (.12 + .62 * u), sq = Math.max(0, 1 - ht * 8);
      const rx = r * (1 + .3 * sq), ry = r * (1 - .3 * sq), by = gy - ry - h * .34 * ht;
      c.fillStyle = "rgba(60,40,100,.28)"; c.beginPath();
      c.ellipse(bx, gy + h * .012, rx * (1 - .35 * ht), r * .22 * (1 - .3 * ht), 0, 0, TAU); c.fill();
      c.fillStyle = "#ff6e6c"; c.beginPath(); c.ellipse(bx, by, rx, ry, 0, 0, TAU); c.fill();
      c.fillStyle = "rgba(255,255,255,.55)"; c.beginPath(); c.ellipse(bx - rx * .3, by - ry * .35, rx * .22, ry * .16, -.5, 0, TAU); c.fill();
      c.restore();
    }
    RV.scene = scene;
    RV.draw = i => scene(rvX, rvCv.width, rvCv.height, i);
    RV.thumb = i => {
      let c = RV.thumbs[i];
      if (!c) {
        c = document.createElement("canvas"); c.className = "tl-vid"; c.height = 96;
        c.width = Math.max(1, Math.round(96 * rvCv.width / rvCv.height));
        scene(c.getContext("2d"), c.width, c.height, i);
        RV.thumbs[i] = c;
      }
      return c;
    };

    const applyOpacity = () => rvCv.style.setProperty("--rv-op", RV.opacity / 100);
    const applySaturation = () => {
      const f = [];
      if (RV.brightness !== 100) f.push("brightness(" + RV.brightness / 100 + ")");
      if (RV.saturation < 100) f.push("saturate(" + RV.saturation / 100 + ")");
      rvCv.style.setProperty("--rv-filter", f.join(" ") || "none");
    };
    const applyShown = () => {
      rvCv.classList.toggle("off", !RV.shown);
      setCanvasVisible(rvCv, (RV.on || RV.image) && RV.shown);
    };
    RV.applyShown = applyShown;
    applyShown();
    function paintInfo() {
      const n = frames.length;
      g("vpInfo").innerHTML = RV.fps + " fps &middot; " + n + " frames &middot; " + (n / RV.fps).toFixed(1) + " s &middot; locked";
    }

    RV.build = function () {
      rvCv.width = PROJECT.w; rvCv.height = PROJECT.h;
      const n = Math.round(RV.fps * RV.secs);
      frames.length = 0;
      for (let i = 0; i < n; i++) frames.push(blank());
      cur = 0; RV.thumbs = []; RV.built = true; RV.on = true;
      applyOpacity(); applySaturation(); applyShown(); paintInfo();
      showFrame(0);
      resetHistory();
    };

    const list = g("rtFpsList"), opts = [].slice.call(list.children), ROW = 44;
    function paintWheel() {
      const i = Math.max(0, Math.min(opts.length - 1, Math.round(list.scrollTop / ROW)));
      RV.fps = 12 + i;
      if (window.rotoCropSetFps) window.rotoCropSetFps(RV.fps);
      opts.forEach((o, k) => o.classList.toggle("on", k === i));
    }
    list.addEventListener("scroll", paintWheel);
    opts.forEach((o, k) => o.addEventListener("click", () => list.scrollTo({ top: k * ROW, behavior: "smooth" })));

    window.rtSheetPrep = function (mode) {
      const rt = mode === "Rotoscope";
      g("rtSetup").style.display = rt ? "" : "none";
      orientSheet.querySelectorAll(".hm-sheet-card > .hm-sec, .hm-sheet-card > .hm-orient, .hm-sheet-card > #hmSizes")
        .forEach(e => { e.style.display = rt ? "none" : ""; });
      if (rt) {
        g("hmFpsSec").style.display = "none";
        g("orientContinue").style.display = "none";
        requestAnimationFrame(() => { list.scrollTop = (RV.fps - 12) * ROW; paintWheel(); });
      }
    };
    window.rtMode = function (mode) {
      const was = RV.on;
      RV.on = mode === "Rotoscope" && RV.built;
      closePanels();
      applyShown();
      if (RV.on) RV.draw(cur);
      if (was !== RV.on) renderTimeline();
    };
    g("rtStart").addEventListener("click", () => {
      // Release 1.0.2: the whole import flow lives in roto-import.js's bridge
      // at the end of this page -- the sheet just delegates so the overlay,
      // progress, cancel and error states stay in one place.
      if (window.rotoStartRotoscope) window.rotoStartRotoscope();
    });

    const imp = g("rtImport"), riCv = g("riCv"), riX = riCv.getContext("2d"), riFrame = g("riFrame"), IMPORT_MS = 5000;
    let impRaf = 0, impStart = 0, impDone = null;
    function fitFrame() {
      const mid = riFrame.parentNode, ar = riCv.width / riCv.height;
      const w = Math.min(mid.clientWidth, mid.clientHeight * ar);
      riFrame.style.width = w + "px";
      riFrame.style.height = (w / ar) + "px";
    }
    function tintBackground() {
      const hex = getComputedStyle(document.documentElement).getPropertyValue("--theme-color").trim();
      if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
      const n = parseInt(hex.slice(1), 16), r = (n >> 16 & 255) / 255, g2 = (n >> 8 & 255) / 255, b = (n & 255) / 255;
      const mx = Math.max(r, g2, b), mn = Math.min(r, g2, b), l = (mx + mn) / 2, d = mx - mn;
      const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
      let h = 0;
      if (d) h = mx === r ? ((g2 - b) / d) % 6 : mx === g2 ? (b - r) / d + 2 : (r - g2) / d + 4;
      imp.style.background = "hsl(" + Math.round(((h * 60) + 360) % 360) + ", " + Math.round(s * 50) + "%, 88%)";
    }
    function importTick(now) {
      const k = Math.min(1, (now - impStart) / IMPORT_MS), n = frames.length, done = Math.min(n, Math.floor(k * n));
      scene(riX, riCv.width, riCv.height, Math.min(n - 1, done));
      g("riBar").style.width = Math.round(k * 100) + "%";
      g("riCount").textContent = done + " / " + n + " frames";
      if (k >= 1) { finishImport(); return; }
      impRaf = requestAnimationFrame(importTick);
    }
    function showImport(onDone) {
      impDone = onDone;
      riCv.width = PROJECT.w; riCv.height = PROJECT.h;
      imp.classList.add("show");
      imp.setAttribute("aria-hidden", "false");
      tintBackground();
      fitFrame();
      requestAnimationFrame(() => imp.classList.add("in"));
      impStart = performance.now();
      impRaf = requestAnimationFrame(importTick);
    }
    function hideImport() {
      cancelAnimationFrame(impRaf);
      imp.classList.remove("in");
      imp.setAttribute("aria-hidden", "true");
      setTimeout(() => imp.classList.remove("show"), 380);
    }
    function finishImport() {
      hideImport();
      if (impDone) impDone();
    }
    window.addEventListener("resize", () => { if (imp.classList.contains("show")) fitFrame(); });
    g("riCancel").addEventListener("click", () => {
      hideImport();
      impDone = null;
      RV.on = false; RV.built = false;
      applyShown();
    });


    const op = g("vpOp"), sat = g("vpSat");
    function setOpacity(v) {
      RV.opacity = Math.max(0, Math.min(100, v));
      op.value = RV.opacity;
      g("vpOpVal").textContent = Math.round(RV.opacity) + "%";
      g("vpQuick").querySelectorAll("button").forEach(b => b.classList.toggle("on", +b.dataset.v === Math.round(RV.opacity)));
      applyOpacity();
    }
    op.addEventListener("input", () => setOpacity(+op.value));
    g("vpQuick").addEventListener("click", e => { const b = e.target.closest("button"); if (b) setOpacity(+b.dataset.v); });
    sat.addEventListener("input", () => {
      RV.saturation = +sat.value;
      g("vpSatVal").textContent = RV.saturation + "%";
      applySaturation();
    });
    g("vpShow").addEventListener("click", () => {
      RV.shown = !RV.shown; applyShown();
      g("vpShow").classList.toggle("on", RV.shown);
      g("vpShow").textContent = kindWord() + (RV.shown ? " shown" : " hidden");
    });
    g("vpClose").addEventListener("click", () => panel.classList.remove("open"));
    g("vidBtn").addEventListener("click", () => {
      const was = panel.classList.contains("open");
      closePanels();
      paintKind();
      panel.classList.toggle("open", !was);
    });

    g("blankBtn").addEventListener("click", () => {
      setPlaying(false);
      const n = frames.length;
      for (let k = 1; k < n; k++) {
        const i = (cur + k) % n;
        if (!hasInk(frames[i])) { showFrame(i); return; }
      }
    });

    const ex = g("exportPanel"), gp = g("gridPanel"), app = document.getElementById("app"), grid = g("gridOverlay");
    function closePanels(except) { [panel, ex, gp].forEach(p => { if (p !== except) p.classList.remove("open"); }); }
    const isVideo = () => app.dataset.mode === "Rotoscope";
    function kindWord() { return isVideo() ? "Video" : "Image"; }
    function paintKind() {
      g("vpTitle").textContent = kindWord();
      g("vpShow").textContent = kindWord() + (RV.shown ? " shown" : " hidden");
      if (isVideo()) paintInfo();
      else g("vpInfo").textContent = "Reference only. It is not part of your drawing.";
    }

    const bri = g("vpBri");
    bri.addEventListener("input", () => {
      RV.brightness = +bri.value;
      g("vpBriVal").textContent = RV.brightness + "%";
      applySaturation();
    });

    const imgIn = document.createElement("input");
    imgIn.type = "file"; imgIn.accept = "image/*"; imgIn.style.display = "none";
    document.body.appendChild(imgIn);
    g("importImage").addEventListener("click", () => { imgIn.value = ""; imgIn.click(); });
    imgIn.addEventListener("change", () => {
      const f = imgIn.files && imgIn.files[0];
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        const data = rd.result, im = new Image();
        im.onload = () => {
          const k = Math.min(1, (cv.width * 0.8) / im.naturalWidth, (cv.height * 0.8) / im.naturalHeight);
          const w = Math.max(1, Math.round(im.naturalWidth * k)), h = Math.max(1, Math.round(im.naturalHeight * k));
          ShapeEd.addImage(data, cv.width / 2, cv.height / 2, w, h);   // an editable object, never baked into the frame
          if (!["line", "rect", "square", "circle"].includes(currentTool)) {
            document.querySelector('[data-tool="rect"]').click();
          }
          closePanels();
          status.textContent = "Image added. Drag, resize or rotate it; Crop trims it without touching the file.";
        };
        im.onerror = () => { status.textContent = "Couldn't read this image"; };
        im.src = data;
      };
      rd.onerror = () => { status.textContent = "Couldn't read this image"; };
      rd.readAsDataURL(f);
    });
    window.rtClearImage = function () {
      if (!RV.image) return;
      RV.image = false;
      app.classList.remove("has-image");
      rvX.clearRect(0, 0, rvCv.width, rvCv.height);
      closePanels();
      applyShown();
    };

    let exFmt = "PNG", exWith = true, exSharpen = true;
    const refKind = () => isVideo() ? "video" : RV.image ? "image" : null;
    function paintExport() {
      const k = refKind(), sketch = app.dataset.mode === "Sketch";
      g("exRef").style.display = k ? "" : "none";
      g("exFmt").querySelectorAll("button").forEach(b => { b.style.display = sketch && b.dataset.f !== "PNG" ? "none" : ""; });
      if (sketch) exFmt = "PNG";
      g("exFmt").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.f === exFmt));
      g("exSharp").classList.toggle("on", exSharpen);
      g("exSharp").textContent = "Sharpen: " + (exSharpen ? "On" : "Off");
      if (!k) return;
      g("exWith").textContent = "With " + k; g("exWithout").textContent = "Without " + k;
      g("exWith").classList.toggle("on", exWith); g("exWithout").classList.toggle("on", !exWith);
      // The export engine composites the reference at full opacity under the
      // drawing; say exactly that rather than promising the panel's sliders.
      g("exHint").textContent = exWith
        ? "The " + k + " frame is included at full opacity under your drawing."
        : "Only your drawing is exported.";
    }
    g("exportBtn").addEventListener("click", () => { closePanels(ex); paintExport(); ex.classList.add("open"); });
    g("exClose").addEventListener("click", () => ex.classList.remove("open"));
    g("exFmt").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { exFmt = b.dataset.f; paintExport(); } });
    g("exChoice").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { exWith = b.id === "exWith"; paintExport(); } });
    g("exSharp").addEventListener("click", () => { exSharpen = !exSharpen; paintExport(); });
    g("exGo").addEventListener("click", () => {
      const k = refKind();
      const opts = { mode: app.dataset.mode, format: exFmt, reference: k, withReference: !!k && exWith,
        opacity: RV.opacity / 100, brightness: RV.brightness / 100, saturation: RV.saturation / 100,
        sharpen: exSharpen };
      ex.classList.remove("open");
      if (typeof window.rotoExport === "function") window.rotoExport(opts);
      else if (typeof window.rtToast === "function") window.rtToast("Export isn't connected yet");
      else status.textContent = "Export isn't connected yet";
    });

    const GKEY = "rotoGrid", clampN = v => Math.max(1, Math.min(60, Math.round(+v) || 1));
    let gc = 8, gr = 6, gdots = false, gop = 40;
    try {
      const s = JSON.parse(localStorage.getItem(GKEY) || "null");
      if (s) { gc = clampN(s.c); gr = clampN(s.r); gdots = !!s.dots; if (s.o) gop = Math.max(5, Math.min(100, +s.o || 40)); }
    } catch (e) {}
    function paintGrid() {
      const on = grid.classList.contains("on");
      grid.style.setProperty("--gc", gc); grid.style.setProperty("--gr", gr);
      grid.classList.toggle("dots", gdots);
      grid.style.setProperty("--go", gop / 100);
      g("gdCols").value = gc; g("gdRows").value = gr;
      g("gdOp").value = gop; g("gdOpVal").textContent = gop + "%";
      g("gdLook").querySelectorAll("button").forEach(b => b.classList.toggle("on", (b.dataset.k === "dots") === gdots));
      g("gdOn").classList.toggle("on", on);
      g("gdOn").textContent = on ? "Grid on" : "Grid off";
      g("gridBtn").classList.toggle("active", on);
      try { localStorage.setItem(GKEY, JSON.stringify({ c: gc, r: gr, dots: gdots, o: gop })); } catch (e) {}
    }
    window.rtOpenGrid = function () {
      const was = gp.classList.contains("open");
      closePanels(gp);
      if (!was) grid.classList.add("on");
      paintGrid();
      gp.classList.toggle("open", !was);
    };
    gp.addEventListener("click", e => {
      const b = e.target.closest("button[data-d]");
      if (!b) return;
      if (b.dataset.t === "c") gc = clampN(gc + +b.dataset.d); else gr = clampN(gr + +b.dataset.d);
      paintGrid();
    });
    ["gdCols", "gdRows"].forEach(id => g(id).addEventListener("change", () => {
      if (id === "gdCols") gc = clampN(g(id).value); else gr = clampN(g(id).value);
      paintGrid();
    }));
    g("gdLook").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { gdots = b.dataset.k === "dots"; paintGrid(); } });
    g("gdOn").addEventListener("click", () => { grid.classList.toggle("on"); paintGrid(); });
    g("gdClose").addEventListener("click", () => gp.classList.remove("open"));
    g("gdOp").addEventListener("input", () => { gop = +g("gdOp").value; paintGrid(); });
    document.addEventListener("pointerdown", e => {
      if (!gp.classList.contains("open")) return;
      if (gp.contains(e.target) || e.target.closest("#settingsBtn, #settingsMenu")) return;
      e.stopPropagation(); e.preventDefault();
      gp.classList.remove("open");
      const eat = ev => { ev.stopPropagation(); ev.preventDefault(); };
      const stop = () => setTimeout(() => document.removeEventListener("click", eat, true), 60);
      document.addEventListener("click", eat, true);
      document.addEventListener("pointerup", stop, { once: true, capture: true });
      document.addEventListener("pointercancel", stop, { once: true, capture: true });
    }, true);
    grid.style.setProperty("--gc", gc); grid.style.setProperty("--gr", gr); grid.style.setProperty("--go", gop / 100); grid.classList.toggle("dots", gdots);
  })();