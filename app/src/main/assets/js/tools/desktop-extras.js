const curTip = document.createElement("div");
curTip.style.cssText = "position:fixed;pointer-events:none;border-radius:50%;box-sizing:border-box;z-index:99999;display:none;border:1px solid #fff;box-shadow:0 0 0 1px #000";
document.body.appendChild(curTip);
const curStyle = document.createElement("style");
curStyle.textContent = "#stage.cur-plus,#stage.cur-plus *{cursor:crosshair!important}#stage.cur-none #sheetWrap,#stage.cur-none #sheetWrap *{cursor:none!important}";
document.head.appendChild(curStyle);
let pickKey = "";

function curPlace(x, y, d, fill) {
  curTip.style.display = "block";
  curTip.style.width = curTip.style.height = d + "px";
  curTip.style.left = (x - d / 2) + "px";
  curTip.style.top = (y - d / 2) + "px";
  curTip.style.background = fill;
}

window.addEventListener("pointermove", e => {
  const over = e.pointerType !== "touch" && wrapEl.contains(e.target) && !playing;
  stageEl.classList.toggle("cur-plus", ["line", "rect", "square", "circle", "vpen"].indexOf(currentTool) >= 0);
  stageEl.classList.toggle("cur-none", currentTool === "eraser");
  curTip.style.display = "none";
  if (!over) { pickKey = ""; return; }
  if (currentTool === "eraser") {
    curPlace(e.clientX, e.clientY, Math.max(4, eraserSize / (window.devicePixelRatio || 1)), "transparent");
  } else if (currentTool === "pipette") {
    const r = cv.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) * cv.width / r.width), y = Math.floor((e.clientY - r.top) * cv.height / r.height);
    if (x < 0 || y < 0 || x >= cv.width || y >= cv.height) return;
    const key = cur + ":" + LY.active;
    if (pickKey !== key) { flatImage(); pickKey = key; }
    const p = flatX.getImageData(x, y, 1, 1).data;
    curPlace(e.clientX, e.clientY - 34, 28, "rgb(" + p[0] + "," + p[1] + "," + p[2] + ")");
  }
}, true);
["pointerup", "keydown", "wheel"].forEach(n => window.addEventListener(n, () => { pickKey = ""; }, true));

function eraseCurve(a, c, b) {
  const r = eraserSize * unit() * 0.85 + 2;
  const baked = ShapeEd.bake(Math.min(a.x, c.x, b.x) - r, Math.min(a.y, c.y, b.y) - r, Math.max(a.x, c.x, b.x) + r, Math.max(a.y, c.y, b.y) + r, opBuf ? opBaseX : ctx);
  if (baked) {
    if (opBuf) opShow(0, 0, cv.width, cv.height);
    markStrokeDirty(0, 0, cv.width, cv.height);
  }
  const g = opBuf ? opStrokeX : ctx;
  g.save();
  g.globalCompositeOperation = opBuf ? "source-over" : "destination-out";
  g.lineCap = g.lineJoin = "round";
  g.strokeStyle = "#000";
  g.lineWidth = eraserSize * unit() * Math.max(0.3, Math.min(1.6, a.p + b.p));
  g.beginPath();
  g.moveTo(a.x, a.y);
  g.quadraticCurveTo(c.x, c.y, b.x, b.y);
  g.stroke();
  g.restore();
  const lo = { x: Math.min(a.x, c.x, b.x), y: Math.min(a.y, c.y, b.y) };
  const hi = { x: Math.max(a.x, c.x, b.x), y: Math.max(a.y, c.y, b.y) };
  if (opBuf) opShowSeg(lo, hi, eraserSize);
  markStrokeSegment(lo, hi, strokeRadius);
}

document.getElementById("layerList").addEventListener("contextmenu", e => {
  const row = e.target.closest(".layer");
  if (!row) return;
  e.preventDefault();
  const layer = LY.list[Array.from(row.parentNode.children).indexOf(row)];
  const span = row.querySelector(".layer-name");
  if (!layer || !span) return;
  const input = document.createElement("input");
  input.value = layer.name;
  input.maxLength = 40;
  input.style.cssText = "width:100%;min-width:0;font:inherit";
  span.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = save => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    const changed = save && v && v !== layer.name;
    if (changed) layer.name = v;
    renderLayers();
    if (changed) pushSnap();
  };
  ["click", "pointerdown", "contextmenu"].forEach(n => input.addEventListener(n, ev => ev.stopPropagation()));
  input.addEventListener("keydown", ev => {
    ev.stopPropagation();
    if (ev.key === "Enter") finish(true);
    if (ev.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
});
(function () {
  const box = document.getElementById("tlCells");
  box.style.scrollBehavior = "auto";
  box.addEventListener("wheel", e => {
    if (e.ctrlKey) return;
    e.preventDefault();
    const d = (e.deltaY || e.deltaX) * 4;
    box.scrollLeft += d;
    box.scrollTop += d;
  }, { passive: false });

  function onHold(el, step) {
    let wait = 0, timer = 0, held = false, sx = 0, sy = 0;
    const stop = () => { clearTimeout(wait); clearInterval(timer); };
    el.addEventListener("pointerdown", e => {
      stop();
      held = false;
      sx = e.clientX;
      sy = e.clientY;
      wait = setTimeout(() => {
        held = true;
        let n = 0;
        timer = setInterval(() => step(++n, sx, sy), 50);
      }, 350);
    });
    el.addEventListener("pointermove", e => { if (!held && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) stop(); });
    ["pointerup", "pointercancel", "pointerleave"].forEach(n => el.addEventListener(n, stop));
    el.addEventListener("click", e => {
      if (!held) return;
      held = false;
      e.stopImmediatePropagation();
    }, true);
    el.addEventListener("contextmenu", e => e.preventDefault());
  }

  onHold(box, (n, x, y) => {
    const r = box.getBoundingClientRect(), speed = Math.min(80, 20 + n * 3);
    if (box.scrollWidth > box.clientWidth) box.scrollLeft += x > r.left + r.width / 2 ? speed : -speed;
    else box.scrollTop += y > r.top + r.height / 2 ? speed : -speed;
  });
  [["prevBtn", -1], ["nextBtn", 1]].forEach(p => {
    onHold(document.getElementById(p[0]), n => {
      const to = Math.max(0, Math.min(frames.length - 1, cur + p[1] * (n > 20 ? 3 : 1)));
      if (to !== cur) { setPlaying(false); showFrame(to); }
    });
  });
})();
(function () {
  const key = "rotoPenColor";
  let saved = null;
  try { saved = localStorage.getItem(key); } catch (e) {}
  setHex(saved || "#000000");
  const keep = () => setTimeout(() => { try { localStorage.setItem(key, brushColor); } catch (e) {} }, 0);
  ["pointerup", "click", "change"].forEach(n => window.addEventListener(n, keep, true));
})();
if (window.rotoDesktop) {
  document.getElementById("toolbox").appendChild(document.getElementById("vidBtn"));
  const vidCss = document.createElement("style");
  vidCss.textContent = '#toolbox #vidBtn{display:none!important}#app[data-mode="Rotoscope"] #toolbox #vidBtn,#app.has-image #toolbox #vidBtn{display:grid!important}';
  document.head.appendChild(vidCss);
}
if (window.rotoDesktop) {
  const railCss = document.createElement("style");
  railCss.textContent = "#railL,#toolsMenu{display:none!important}";
  document.head.appendChild(railCss);
}
;(function () {
  var sb = document.getElementById("settingsBtn");
  if (!sb || !/Electron/.test(navigator.userAgent)) return;
  var b = sb.cloneNode(false);
  b.id = "fsBtn"; b.type = "button"; b.title = "Full screen (F11)"; b.setAttribute("aria-label", "Full screen");
  b.innerHTML = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H3v5"/><path d="M16 3h5v5"/><path d="M21 16v5h-5"/><path d="M3 16v5h5"/></svg>';
  sb.parentNode.insertBefore(b, sb);
  b.addEventListener("click", function (e) {
    e.stopPropagation();
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  });
})();
