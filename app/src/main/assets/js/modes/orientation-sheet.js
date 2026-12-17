  (function () {
    const panel = document.getElementById("toolOpts");
    const sz = document.getElementById("toSize"), szV = document.getElementById("toSizeVal");
    const op = document.getElementById("toOp"), opV = document.getElementById("toOpVal");
    function paintVals() { szV.textContent = sz.value; opV.textContent = op.value + "%"; }
    function openFor() {
      sz.min = 1; sz.max = 50;
      sz.value = eraserSize;
      op.value = eraserOpacity;
      paintVals();
      openToolPanel(panel);
      renderEraserPreview();
    }
    sz.addEventListener("input", function () { eraserSize = +sz.value; paintVals(); renderEraserPreview(); });
    op.addEventListener("input", function () { eraserOpacity = +op.value; paintVals(); renderEraserPreview(); });

    let timer = null, startX = 0, startY = 0, skipClick = false, skipTimer = null;
    function cancel() { if (timer) { clearTimeout(timer); timer = null; } }
    function fire(btn) {
      timer = null;
      skipClick = false;
      btn.click();                                                 // select the eraser, same as a tap
      toolbox.classList.add("open"); toolboxBtn.classList.add("active");   // a tap closes the toolbox; keep it open here
      openFor();
      skipClick = true;                                            // the tap that ends this press must not toggle anything
      try { if (navigator.vibrate) navigator.vibrate(15); } catch (err) {}
    }
    toolbox.addEventListener("pointerdown", function (e) {
      const btn = e.target.closest ? e.target.closest("[data-tool=\"eraser\"]") : null;
      if (!btn) return;
      cancel(); skipClick = false;
      startX = e.clientX; startY = e.clientY;
      timer = setTimeout(function () { fire(btn); }, 450);
    });
    toolbox.addEventListener("pointermove", function (e) {
      if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) cancel();
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (t) {
      toolbox.addEventListener(t, function () {
        cancel();
        if (skipClick) { clearTimeout(skipTimer); skipTimer = setTimeout(function () { skipClick = false; }, 300); }
      });
    });
    toolbox.addEventListener("click", function (e) {              // capture: runs before the button's own tap handler
      if (!skipClick) return;
      skipClick = false;
      e.stopPropagation(); e.preventDefault();
    }, true);
    toolbox.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  })();

  // ---- long-press the VECTOR PEN: a tap selects it, a hold opens its controls ----
  (function () {
    const btn = document.getElementById("vectorBtn");
    let timer = null, startX = 0, startY = 0, skipClick = false, skipTimer = null;
    function cancel() { if (timer) { clearTimeout(timer); timer = null; } }
    function fire() {
      timer = null;
      skipClick = false;
      btn.click();
      toolbox.classList.add("open"); toolboxBtn.classList.add("active");
      openToolPanel(document.getElementById("vectorPanel"));
      skipClick = true;
      try { if (navigator.vibrate) navigator.vibrate(15); } catch (err) {}
    }
    toolbox.addEventListener("pointerdown", function (e) {
      const hit = e.target.closest ? e.target.closest("#vectorBtn") : null;
      if (!hit) return;
      cancel(); skipClick = false;
      startX = e.clientX; startY = e.clientY;
      timer = setTimeout(fire, 450);
    });
    toolbox.addEventListener("pointermove", function (e) {
      if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) cancel();
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (t) {
      toolbox.addEventListener(t, function () {
        cancel();
        if (skipClick) { clearTimeout(skipTimer); skipTimer = setTimeout(function () { skipClick = false; }, 300); }
      });
    });
    toolbox.addEventListener("click", function (e) {
      if (!skipClick) return;
      skipClick = false;
      e.stopPropagation(); e.preventDefault();
    }, true);
  })();

  // ---- long-press the SHAPES button: a tap picks the current shape, a hold lists them ----
  (function () {
    let timer = null, startX = 0, startY = 0, skipClick = false, skipTimer = null;
    function cancel() { if (timer) { clearTimeout(timer); timer = null; } }
    function fire() {
      timer = null;
      skipClick = false;
      toolbox.classList.add("open"); toolboxBtn.classList.add("active");
      toolBtns.forEach(function (b) { if (b.closest("#shapes")) { b.classList.toggle("active", b.dataset.tool === currentShape); } });
      openToolPanel(shapesPill);
      skipClick = true;
      try { if (navigator.vibrate) navigator.vibrate(15); } catch (err) {}
    }
    toolbox.addEventListener("pointerdown", function (e) {
      const hit = e.target.closest ? e.target.closest("#shapesBtn") : null;
      if (!hit) return;
      cancel(); skipClick = false;
      startX = e.clientX; startY = e.clientY;
      timer = setTimeout(fire, 450);
    });
    toolbox.addEventListener("pointermove", function (e) {
      if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) cancel();
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (t) {
      toolbox.addEventListener(t, function () {
        cancel();
        if (skipClick) { clearTimeout(skipTimer); skipTimer = setTimeout(function () { skipClick = false; }, 300); }
      });
    });
    toolbox.addEventListener("click", function (e) {
      if (!skipClick) return;
      skipClick = false;
      e.stopPropagation(); e.preventDefault();
    }, true);
  })();

  // ---- long-press the BRUSH button: a tap selects it, a hold opens its panel ----
  (function () {
    const btn = document.getElementById("brushBtn");
    let timer = null, startX = 0, startY = 0, skipClick = false, skipTimer = null;
    function cancel() { if (timer) { clearTimeout(timer); timer = null; } }
    function fire() {
      timer = null;
      skipClick = false;
      btn.click();
      toolbox.classList.add("open"); toolboxBtn.classList.add("active");
      openToolPanel(brushPanel);
      renderBrushPreview();
      skipClick = true;
      try { if (navigator.vibrate) navigator.vibrate(15); } catch (err) {}
    }
    toolbox.addEventListener("pointerdown", function (e) {
      const hit = e.target.closest ? e.target.closest("#brushBtn") : null;
      if (!hit) return;
      cancel(); skipClick = false;
      startX = e.clientX; startY = e.clientY;
      timer = setTimeout(fire, 450);
    });
    toolbox.addEventListener("pointermove", function (e) {
      if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) cancel();
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (t) {
      toolbox.addEventListener(t, function () {
        cancel();
        if (skipClick) { clearTimeout(skipTimer); skipTimer = setTimeout(function () { skipClick = false; }, 300); }
      });
    });
    toolbox.addEventListener("click", function (e) {
      if (!skipClick) return;
      skipClick = false;
      e.stopPropagation(); e.preventDefault();
    }, true);
  })();

  // ---- new animation: landscape or portrait ----
  const orientSheet = document.getElementById("orientSheet");
  let sizeQ = 1080;
  const chip4k = document.getElementById("chip4k");
  const smallScreen = Math.min(screen.width, screen.height) < 700;
  let sheetMode = "Animate";
  function paintSizes() {
    orientSheet.querySelectorAll(".hm-chip").forEach(c => c.classList.toggle("active", +c.dataset.q === sizeQ));
    ["landscape", "portrait"].forEach(o => {
      const d = sizeFor(o, sizeQ);
      orientSheet.querySelector('[data-sz="' + o + '"]').innerHTML = d.w + " &times; " + d.h;
    });
  }
  orientSheet.querySelectorAll(".hm-chip").forEach(c => c.addEventListener("click", () => { sizeQ = +c.dataset.q; paintSizes(); }));
  const hmFps = document.getElementById("hmFps");
  const readFps = () => Math.max(1, Math.min(40, Math.round(+hmFps.value) || projectFps || 10));
  hmFps.addEventListener("input", () => { if (+hmFps.value > 40) hmFps.value = 40; });
  hmFps.addEventListener("change", () => { hmFps.value = readFps(); });
  function openOrient(mode) {
    sheetMode = mode || "Animate";
    const sk = sheetMode === "Sketch";
    saveWS();                                           // so "continue" can bring back what was on screen
    document.getElementById("orientTitle").textContent = sk ? "New sketch" : sheetMode === "Rotoscope" ? "New rotoscope" : "New animation";
    document.getElementById("hmFpsSec").style.display = sk ? "none" : "";
    orientSheet.querySelectorAll(".sk-only").forEach(c => { c.style.display = sk ? "" : "none"; });
    orientSheet.querySelectorAll(".an-only").forEach(c => { c.style.display = sk ? "none" : ""; });
    chip4k.style.display = (sk || smallScreen) ? "none" : "";   // animation 4K only on tablets and computers
    const ok = [].slice.call(orientSheet.querySelectorAll(".hm-chip")).some(c => c.style.display !== "none" && +c.dataset.q === sizeQ);
    if (!ok) sizeQ = 1080;
    const cont = document.getElementById("orientContinue");
    cont.style.display = (WS[sheetMode] && ungroupOn) ? "" : "none";
    cont.textContent = "Continue my " + sheetMode.toLowerCase();
    if (!sk) hmFps.value = Math.max(1, Math.min(40, projectFps || 10));
    orientSheet.querySelectorAll("[data-orient]").forEach(t => t.classList.toggle("active", t.dataset.orient === PROJECT.orient));
    paintSizes();
    rtSheetPrep(sheetMode);
    orientSheet.classList.add("open");
  }