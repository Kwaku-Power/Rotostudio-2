  document.getElementById("ghostBtn").addEventListener("click", () => sheetOpen("onionPanel"));
  document.getElementById("layersBtn").addEventListener("click", () => { renderLayers(); sheetOpen("layersPanel"); });

  function lyMk(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html) e.innerHTML = html;
    return e;
  }
  function lyMakeSlider(el, onChange, onEnd) {
    const min = parseFloat(el.dataset.min), max = parseFloat(el.dataset.max);
    let value = parseFloat(el.dataset.value);
    el.innerHTML = '<div class="track"><div class="fill"></div></div><div class="thumb"></div>';
    function render() {
      el.style.setProperty("--pct", ((value - min) / (max - min)) * 100 + "%");
      el.setAttribute("aria-valuenow", value);
      if (onChange) onChange(value);
    }
    function setFromX(x) {
      const r = el.getBoundingClientRect();
      const t = Math.max(0, Math.min(1, (x - r.left) / r.width));
      value = Math.round(min + t * (max - min));
      render();
    }
    let dragging = false, changed = false, startValue = value;
    el.addEventListener("pointerdown", e => {
      if (el.classList.contains("disabled")) return;
      dragging = true; changed = false; startValue = value; el.classList.add("dragging");
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
      setFromX(e.clientX);
      changed = value !== startValue;
      if (e.preventDefault) e.preventDefault();
    });
    el.addEventListener("pointermove", e => { if (dragging) { setFromX(e.clientX); changed = changed || value !== startValue; } });
    const stop = () => {
      const was = dragging;
      dragging = false; el.classList.remove("dragging");
      if (was && changed && onEnd) onEnd(value);
    };
    el.addEventListener("pointerup", stop);
    el.addEventListener("pointercancel", stop);
    render();
    return { set(v) { value = Math.max(min, Math.min(max, v)); render(); } };
  }

  // layers (panel UI)
  const LY_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">';
  const LY_LOCK = LY_ICON + '<rect x="4.5" y="10.5" width="15" height="9.5" rx="2.4"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>';
  const LY_UNLOCK = LY_ICON + '<rect x="4.5" y="10.5" width="15" height="9.5" rx="2.4"/><path d="M8 10.5V8a4 4 0 0 1 7.4-2"/></svg>';
  const LY_TRASH = LY_ICON + '<path d="M4 7h16M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7"/><path d="M6.5 7l1 12.5A1.5 1.5 0 0 0 9 21h6a1.5 1.5 0 0 0 1.5-1.5L17.5 7"/><path d="M10 11v6M14 11v6"/></svg>';
  function layerThumb(layer) {                          // mini picture of what this layer holds on the current frame
    const k = 40 / Math.max(cv.width, cv.height);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(cv.width * k)); c.height = Math.max(1, Math.round(cv.height * k));
    const f = frames[cur], d = f && f._ly && f._ly[layer.id];
    if (d && d.width === cv.width && d.height === cv.height) {
      lyFit(lyTmp, d.width, d.height);
      lyTmpX.putImageData(d, 0, 0);
      c.getContext("2d").drawImage(lyTmp, 0, 0, c.width, c.height);
    }
    return c;
  }
  function resetHistory() {
    if (!historyStack) return;
    historyStack.reset();
    syncHistoryBtns();
  }
  window.rtHistoryPush = function () { pushSnap(); };
  window.rtHistoryReset = resetHistory;
  window.RotoDebugMem = function () {
    let bytes = 0, dataCount = 0, lyCount = 0;
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i]; if (!f) continue;
      if (f.data && f.data.data) { bytes += f.data.data.byteLength; dataCount++; }
      const ly = f._ly || {};
      for (const k in ly) { if (ly[k] && ly[k].data) { bytes += ly[k].data.byteLength; lyCount++; } }
    }
    return { frameCount: frames.length, dataBuffers: dataCount, layerBuffers: lyCount, mb: +(bytes / 1048576).toFixed(3) };
  };
  function renderLayers() {
    const box = document.getElementById("layerList");
    box.innerHTML = "";
    LY.list.forEach((layer, i) => {
      const row = lyMk("div", "layer" + (i === LY.active ? " active" : ""));
      const th = lyMk("div", "lthumb");
      th.appendChild(layerThumb(layer));
      th.style.opacity = (layer.opacity / 100).toFixed(2);

      const lock = lyMk("button", "icon-btn lock" + (layer.locked ? " on" : ""), layer.locked ? LY_LOCK : LY_UNLOCK);
      lock.type = "button"; lock.title = layer.locked ? "Unlock layer" : "Lock layer";
      const del = lyMk("button", "icon-btn danger del", LY_TRASH);
      del.type = "button"; del.title = "Delete layer";
      const tools = lyMk("div", "layer-tools");
      tools.appendChild(lock); tools.appendChild(del);
      const name = lyMk("span", "layer-name"); name.textContent = layer.name;
      const top = lyMk("div", "layer-top");
      top.appendChild(name); top.appendChild(tools);

      const sl = lyMk("div", "slider" + (layer.locked ? " disabled" : ""));
      sl.tabIndex = 0;
      sl.setAttribute("role", "slider");
      sl.setAttribute("aria-label", layer.name + " opacity");
      sl.dataset.min = "0"; sl.dataset.max = "100"; sl.dataset.value = String(layer.opacity); sl.dataset.unit = "%";
      const pct = lyMk("span", "layer-pct"); pct.textContent = layer.opacity + "%";
      const op = lyMk("div", "layer-op");
      op.appendChild(sl); op.appendChild(pct);

      const body = lyMk("div", "layer-body");
      body.appendChild(top); body.appendChild(op);
      row.appendChild(th); row.appendChild(body);

      row.addEventListener("click", e => {
        if (e.target.closest && e.target.closest(".slider")) return;
        if (LY.active !== i) { LY.active = i; loadActive(); ShapeEd.load(frames[cur], false); }
        renderLayers();
      });
      lock.addEventListener("click", e => { e.stopPropagation(); layer.locked = !layer.locked; renderLayers(); pushSnap(); });
      del.addEventListener("click", e => {
        e.stopPropagation();
        if (LY.list.length === 1) return;
        const wasBottom = i === LY.list.length - 1; const gone = LY.list.splice(i, 1)[0]; frames.forEach(f => { if (!f._sh) return; const S = JSON.parse(f._sh); S.shapes = S.shapes.filter(x => x.ly == null ? !wasBottom : x.ly !== gone.id); f._sh = JSON.stringify(S); f._shn = S.shapes.length; f._thumb = null; });
        frames.forEach(f => { if (f._ly && (gone.id in f._ly)) { const n = Object.assign({}, f._ly); delete n[gone.id]; f._ly = n; } });
        if (LY.active > i) LY.active--; else if (LY.active >= LY.list.length) LY.active = LY.list.length - 1;
        recomposeAll(); pushSnap(); loadActive(); ShapeEd.load(frames[cur], false);
        renderTimeline(); renderOnion(); renderLayers();
      });
      lyMakeSlider(sl, v => {
        pct.textContent = v + "%";
        if (v === layer.opacity) return;               // the slider reports its start value when it is built
        layer.opacity = v; th.style.opacity = (v / 100).toFixed(2);
        refreshStack(); ShapeEd.render();
        clearTimeout(lyMakeSlider.t);
        lyMakeSlider.t = setTimeout(() => { recomposeAll(); if (!playing) renderTimeline(); renderOnion(); }, 160);
      }, () => {
        clearTimeout(lyMakeSlider.t);
        recomposeAll(); if (!playing) renderTimeline(); renderOnion(); pushSnap();
      });
      box.appendChild(row);
    });
  }