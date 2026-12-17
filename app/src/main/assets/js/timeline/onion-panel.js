  document.getElementById("addLayer").addEventListener("click", () => {
    LY.seq++; LY.id++;
    LY.list.unshift({ id: LY.id, name: "Layer " + LY.seq, opacity: 100, locked: false });
    LY.active = 0;
    loadActive();
    renderLayers();
    pushSnap();
  });
  renderLayers();

  // onion skin (panel drives the real onion on the canvas)
  const onionViewer = document.getElementById("viewer");
  const onionMenuBtn = document.getElementById("ghostBtn");
  function applyOnionUI() {
    const col = onionColor();
    onionViewer.style.setProperty("--onion-col", col);
    onionViewer.style.setProperty("--onion-fill", col.replace("hsl(", "hsla(").replace(")", ", .16)"));
    onionViewer.style.setProperty("--onion", onion.alpha.toFixed(2));
    onionViewer.classList.toggle("show-prev", onion.prev);
    onionViewer.classList.toggle("show-next", onion.next);
    onionMenuBtn.classList.toggle("active", onion.prev || onion.next);
    if (onion.ready) renderOnion();
  }
  const onionSlOpacity = lyMakeSlider(document.getElementById("opacitySlider"), v => {
    onion.alpha = v / 100;
    document.getElementById("opacityVal").textContent = v + "%";
    applyOnionUI();
  });
  lyMakeSlider(document.getElementById("hueSlider"), v => {
    onion.hue = v; onion.custom = null;
    document.getElementById("hueVal").innerHTML = v + "&deg;";
    applyOnionUI();
  });
  lyMakeSlider(document.getElementById("shadeSlider"), v => {
    onion.shade = v; onion.custom = null;
    document.getElementById("shadeVal").textContent = (v > 0 ? "+" : "") + v;
    applyOnionUI();
  });
  [["prevToggle", "prev"], ["nextToggle", "next"]].forEach(([id, key]) => {
    const btn = document.getElementById(id);
    btn.addEventListener("click", () => {
      onion[key] = !onion[key];
      btn.classList.toggle("on", onion[key]);
      btn.setAttribute("aria-checked", onion[key]);
      applyOnionUI();
    });
  });

  // ---- grid lines ----
  document.getElementById("gridBtn").addEventListener("click", () => window.rtOpenGrid());

  // ---- home screen ----
  const homeEl = document.getElementById("home");