  document.getElementById("settingsBtn").addEventListener("click", e => {
    e.stopPropagation(); closeFlyouts(); settingsMenu.classList.toggle("open");
  });
  toolboxBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (tbDrag.moved) { tbDrag.moved = false; return; }
    const wasOpen = toolbox.classList.contains("open");
    settingsMenu.classList.remove("open");
    closeFlyouts();
    if (!wasOpen) { toolbox.classList.add("open"); toolboxBtn.classList.add("active"); }
  });
  shapesBtn.addEventListener("click", e => {
    e.stopPropagation();
    closeToolPanels();
    currentTool = currentShape;
    toolBtns.forEach(b => b.classList.toggle("active", b.closest("#shapes") && b.dataset.tool === currentShape));
    document.getElementById("brushBtn").classList.remove("active");
    document.getElementById("vectorBtn").classList.remove("active");
    shapesBtn.classList.add("active");
    ShapeEd.toolChanged();
  });
  brushBtn.addEventListener("click", e => {
    e.stopPropagation();
    closeToolPanels();
    currentTool = "brush";
    toolBtns.forEach(b => b.classList.remove("active"));
    var activeBrush = document.querySelector('.bf-tile[data-tool="brush"][data-brush="' + brushType + '"]');
    if (activeBrush) { activeBrush.classList.add("active"); }
    brushBtn.classList.add("active");
    document.getElementById("vectorBtn").classList.remove("active");
    shapesBtn.classList.remove("active");
    ShapeEd.toolChanged();
  });
  toolbox.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (b && b !== shapesBtn && b !== brushBtn && b.id !== "colorBtn") closeFlyouts();
  });
  settingsMenu.addEventListener("click", e => {
    if (e.target.closest(".menu-item")) settingsMenu.classList.remove("open");
  });
  document.addEventListener("click", e => {
    var panel = toolPanelOpenEl();
    if (panel) {
      if (!panel.contains(e.target)) { closeToolPanels(); }
      return;
    }
    if (!settingsMenu.contains(e.target)) settingsMenu.classList.remove("open");
    if (!toolbox.contains(e.target) && !shapesPill.contains(e.target) && !brushPanel.contains(e.target) && !document.getElementById("toolOpts").contains(e.target)) closeFlyouts();
  });

  // ---- colour picker ----
  const picker = document.getElementById("picker");
  const ring = document.getElementById("ring");
  const ringThumb = document.getElementById("ringThumb");
  const satSl = document.getElementById("satSl");
  const briSl = document.getElementById("briSl");
  const dotsEl = document.getElementById("pkDots");

  function hsv2rgb(h, s, v) {
    s /= 100; v /= 100;
    const k = n => (n + h / 60) % 6;
    const f = n => v - v * s * Math.max(0, Math.min(k(n), 4 - k(n), 1));
    return [f(5), f(3), f(1)].map(x => Math.round(x * 255));
  }
  const h2 = n => n.toString(16).padStart(2, "0");
  const rgb2hex = c => ("#" + h2(c[0]) + h2(c[1]) + h2(c[2])).toUpperCase();
  function hex2hsv(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return { h: Math.round(h) % 360, s: Math.round(max ? d / max * 100 : 0), v: Math.round(max * 100) };
  }

  const palette = ["#A855F7", "#FD86C6", "#5B8BFD", "#47D9FE", "#34EF9D", "#FEF027", "#FFA93D"];
  const pk = Object.assign(hex2hsv("#A855F7"), { over: "#A855F7" });   // over = exact hex while untouched

  function currentHex() { return pk.over || rgb2hex(hsv2rgb(pk.h, pk.s, pk.v)); }

  function renderPicker() {
    const hex = currentHex();
    picker.style.setProperty("--cur", hex);
    picker.style.setProperty("--hue", rgb2hex(hsv2rgb(pk.h, 100, 100)));
    const a = pk.h * Math.PI / 180;
    ringThumb.style.left = (50 + 43 * Math.sin(a)) + "%";
    ringThumb.style.top = (50 - 43 * Math.cos(a)) + "%";
    satSl.style.setProperty("--p", pk.s / 100);
    briSl.style.setProperty("--p", pk.v / 100);
    satSl.style.setProperty("--grad", "linear-gradient(90deg," + rgb2hex(hsv2rgb(pk.h, 6, 100)) + "," + rgb2hex(hsv2rgb(pk.h, 100, pk.v)) + ")");
    briSl.style.setProperty("--grad", "linear-gradient(90deg," + rgb2hex(hsv2rgb(pk.h, pk.s, 22)) + "," + rgb2hex(hsv2rgb(pk.h, pk.s, 100)) + ")");
    document.getElementById("satVal").textContent = pk.s + "%";
    document.getElementById("briVal").textContent = pk.v + "%";
    document.getElementById("pkHex").textContent = hex;
    dotsEl.innerHTML = palette.map(c =>
      '<button class="pk-dot-btn' + (c === hex ? " sel" : "") + '" data-c="' + c +
      '" style="background:' + c + '" aria-label="' + c + '"></button>').join("");
    const prevColor = brushColor;
    brushColor = hex;
    if (String(prevColor).toLowerCase() !== hex.toLowerCase()) ShapeEd.syncColor();
    if (typeof renderBrushPreviews === "function" && renderBrushPreviews.ready) renderBrushPreviews();
  }
  function setHex(hex) {
    Object.assign(pk, hex2hsv(hex), { over: hex.toUpperCase() });
    renderPicker();
  }
  function openPicker() {
    settingsMenu.classList.remove("open");
    closeToolPanels();
    sheetClose();
    openToolPanel(picker);
    renderPicker();
  }
  function closePicker() {
    closeToolPanels();
  }

  // hue ring
  let ringDown = false;
  function ringPick(e) {
    const r = ring.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    let h = Math.atan2(dx, -dy) * 180 / Math.PI;
    if (h < 0) h += 360;
    pk.h = Math.round(h) % 360; pk.over = null;
    renderPicker();
  }
  ring.addEventListener("pointerdown", e => {
    const r = ring.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) > r.width / 2) return;
    ringDown = true; ring.setPointerCapture(e.pointerId); ringPick(e);
  });
  ring.addEventListener("pointermove", e => { if (ringDown) ringPick(e); });
  ["pointerup", "pointercancel"].forEach(t => ring.addEventListener(t, () => { ringDown = false; }));

  // saturation + brightness sliders
  function bindSlider(el, key) {
    const KNOB = 24;
    let down = false;
    const set = e => {
      const r = el.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, (e.clientX - r.left - KNOB / 2) / (r.width - KNOB)));
      pk[key] = Math.round(p * 100); pk.over = null;
      renderPicker();
    };
    el.addEventListener("pointerdown", e => { down = true; el.setPointerCapture(e.pointerId); set(e); });
    el.addEventListener("pointermove", e => { if (down) set(e); });
    ["pointerup", "pointercancel"].forEach(t => el.addEventListener(t, () => { down = false; }));
  }
  bindSlider(satSl, "s");
  bindSlider(briSl, "v");

  // swatches, save, back, eyedropper, open
  dotsEl.addEventListener("click", e => {
    const b = e.target.closest(".pk-dot-btn");
    if (b) setHex(b.dataset.c);
  });
  document.getElementById("pkSave").addEventListener("click", () => {
    const hex = currentHex();
    if (palette.includes(hex)) { status.textContent = hex + " is already in the palette"; return; }
    palette.unshift(hex);
    if (palette.length > 15) palette.pop();
    renderPicker();
  });
  document.getElementById("pkBack").addEventListener("click", closePicker);
  document.getElementById("pkEye").addEventListener("click", () => {
    closePicker();
    [...toolBtns].find(b => b.dataset.tool === "pipette").click();
  });

  document.getElementById("colorBtn").addEventListener("click", function (e) {
    e.stopPropagation();
    openPicker();
  });
  renderPicker();

  // ---- layers + onion skin panels ----
  function sheetClose() {
    document.getElementById("layersPanel").classList.remove("open");
    document.getElementById("onionPanel").classList.remove("open");
  }
  function sheetOpen(id) {
    settingsMenu.classList.remove("open");
    closeFlyouts();
    document.getElementById("picker").classList.remove("open");
    sheetClose();
    document.getElementById(id).classList.add("open");
  }
  ["layersPanel", "onionPanel"].forEach(id => {
    const sh = document.getElementById(id);
    sh.addEventListener("click", e => { if (e.target === sh) sheetClose(); });
  });
  document.querySelectorAll("[data-sheet-close]").forEach(b => b.addEventListener("click", sheetClose));
;(function () { var box = document.querySelector("#picker .pk-left"); if (!box) { return; } var wrap = document.createElement("div"); wrap.style.cssText = "width:100%;display:flex;flex-direction:column;gap:12px;"; ["Basics:000000,FFFFFF,6B7280,EF4444,3B82F6","Skin:FFE0BD,F1C27D,E0AC69,C68642,8D5524","Sunset:FF5E5B,FF9966,FFCC5C,B8336A,5D2E8C","Ocean:03045E,0077B6,00B4D8,90E0EF,CAF0F8","Forest:081C15,1B4332,2D6A4F,52B788,B7E4C7","Candy:FF70A6,FF9770,FFD670,E9FF70,70D6FF","Pastel:FFADAD,FFD6A5,FDFFB6,CAFFBF,BDB2FF","Neon:FF006E,FB5607,FFBE0B,3A86FF,8338EC","Earth:582F0E,7F4F24,936639,A68A64,C2C5AA","Autumn:6A040F,9D0208,DC2F02,F48C06,FFBA08","Night:0B132B,1C2541,3A506B,5BC0BE,6FFFE9","Berry:3C096C,7B2CBF,C77DFF,E0AAFF,FF4D8D","Greys:111111,444444,777777,AAAAAA,DDDDDD","Fire:370617,D00000,E85D04,FAA307,FFDD00","Ice:EDF6F9,D7E3FC,ABC4FF,83C5BE,006D77","Retro:264653,2A9D8F,E9C46A,F4A261,E76F51","Hair:0D0A0B,3B1F0F,8B4513,D4A017,B7410E","Sky:5390D9,56CFE1,80FFDB,FFC8DD,FFAFCC","Comic:E63946,F1FAEE,A8DADC,457B9D,1D3557","Royal:10002B,5A189A,A855F7,FFD700,F8F7FF"].forEach(function (g) { var p = g.split(":"), group = document.createElement("div"), name = document.createElement("div"), row = document.createElement("div"); name.textContent = p[0]; name.style.cssText = "font-weight:700;font-size:13px;margin-bottom:6px;"; row.style.cssText = "display:flex;justify-content:space-between;"; p[1].split(",").forEach(function (h) { var c = "#" + h, b = document.createElement("button"); b.type = "button"; b.setAttribute("aria-label", c); b.style.cssText = "width:36px;height:36px;padding:0;flex:none;border-radius:50%;border:2px solid rgba(31,18,53,.15);cursor:pointer;background:" + c; b.addEventListener("click", function () { setHex(c); }); row.appendChild(b); }); group.appendChild(name); group.appendChild(row); wrap.appendChild(group); }); box.appendChild(wrap); })();

;(function () {
  var ring = document.getElementById("ring"), pkUnder = document.createElement("div");
  if (!ring) return;
  pkUnder.style.cssText = "width:100%;display:flex;flex-direction:column;gap:10px;";
  pkUnder.appendChild(document.getElementById("satSl").parentNode);
  pkUnder.appendChild(document.getElementById("briSl").parentNode);
  ring.parentNode.insertBefore(pkUnder, ring.nextSibling);
})();
