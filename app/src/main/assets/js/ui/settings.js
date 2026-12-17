  (function () {
    const root = document.getElementById("settings");
    const T = window.rotoThemes;
    const STORE = "rotostudio-settings";
    const DEFAULTS = {
      themeMode: "Light", palette: "Violet", accent: null, bg: null, paper: false,
      reduceMotion: false, haptics: true, autosave: true, ungroup: false, autosaveMin: 2, language: "English",
      resolution: "1080p (1920x1080)", fps: "10", grid: false, gridType: "Lines", gridSize: 24,
      brushSize: 12, brushColor: "#A855F7", brushType: "Normal", eraserSize: 30, pressure: true, smooth: true,
      onionEnable: true, onionShow: "Both", onionOpacity: 40, onionOffset: 1, onionColor: "#8a2be2",
      audioVideo: true, audioMusic: true, audioVolume: 80, audioMode: "Original", audioOffset: 0,
      exFormat: "MP4", exResolution: "1080p (1920x1080)", exFps: "30", exQuality: 85, exAudio: true, exKeepSound: true
    };
    // remembered between launches (brush / onion / grid-on follow the editor instead)
    const OWN = ["palette", "bg", "paper", "reduceMotion", "haptics", "autosave", "ungroup", "autosaveMin", "language", "resolution", "fps",
      "gridType", "gridSize", "eraserSize", "pressure", "smooth", "onionOffset", "audioVideo", "audioMusic", "audioVolume", "audioMode",
      "audioOffset", "exFormat", "exResolution", "exFps", "exQuality", "exAudio", "exKeepSound"];
    let S = Object.assign({}, DEFAULTS);
    let hapticsOn = true;
    let stack = ["menu"];
    let toastTimer = null;

    // ---- small helpers ----
    const scratch = document.createElement("canvas").getContext("2d");
    function toHex(col) { scratch.fillStyle = "#000"; scratch.fillStyle = col; return scratch.fillStyle; }
    function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
    function themeById(id) { return T.list.filter(function (x) { return x.id === id; })[0] || T.list[0]; }
    function toast() {}

    // ---- paint a value into a control ----
    function fmt(el, v) {
      if (el.dataset.map) {
        const m = el.dataset.map.split("|");
        const t = (v - el.min) / (el.max - el.min + 1e-9);
        return m[Math.min(m.length - 1, Math.floor(t * m.length))];
      }
      return (+v).toFixed(+(el.dataset.dec || 0)) + (el.dataset.unit || "");
    }
    function shown(key) {      // accent / background show the colour currently in use until you change them
      if (key === "accent" && !S.accent) return toHex(cssVar("--accent"));
      if (key === "bg" && !S.bg) return toHex(cssVar("--sheet"));
      return S[key];
    }
    function paint(el, v) {
      if (el.classList.contains("theme-grid")) el.querySelectorAll(".tile").forEach(function (tl) {
        const on = tl.dataset.name === v; tl.classList.toggle("is-active", on); tl.setAttribute("aria-checked", on);
      });
      else if (el.classList.contains("toggle")) el.classList.toggle("on", !!v);
      else if (el.classList.contains("pills")) el.querySelectorAll(".pill").forEach(function (p) { p.classList.toggle("is-active", p.textContent.trim() === v); });
      else if (el.type === "range") {
        el.value = v;
        el.style.setProperty("--p", ((el.value - el.min) / (el.max - el.min) * 100) + "%");
        const n = el.parentNode.querySelector(".num");
        if (n) n.textContent = fmt(el, el.value);
      } else if (el.type === "color") {
        el.value = v;
        const d = el.parentNode.querySelector(".cdot");
        if (d) d.style.background = v;
      } else if (el.dataset.cycle !== undefined) el.querySelector(".val-tx").textContent = v;
    }
    function render() { root.querySelectorAll("[data-key]").forEach(function (el) { paint(el, shown(el.dataset.key)); }); }
    function paintKeys(keys) {
      keys.forEach(function (k) { root.querySelectorAll('[data-key="' + k + '"]').forEach(function (el) { paint(el, shown(k)); }); });
    }

    // ---- what each setting does in the app ----
    function applyGrid() {}
    function applyOnion() {
      const en = !!S.onionEnable, m = S.onionShow;
      onion.prev = en && (m === "Previous" || m === "Both");
      onion.next = en && (m === "Next" || m === "Both");
      [["prevToggle", onion.prev], ["nextToggle", onion.next]].forEach(function (a) {
        const b = document.getElementById(a[0]);
        b.classList.toggle("on", a[1]);
        b.setAttribute("aria-checked", a[1]);
      });
      applyOnionUI();
    }
    const A = {
      palette: function (v) { T.apply(T.list.filter(function (x) { return x.name === v; })[0] ? T.list.filter(function (x) { return x.name === v; })[0].id : "default"); },
      bg: function (v) { T.setOverride("bg", v); },
      paper: function (v) { document.getElementById("sheetWrap").classList.toggle("paper", !!v); },
      reduceMotion: function (v) { document.documentElement.classList.toggle("reduce-motion", !!v); },
      haptics: function (v) { hapticsOn = !!v; },
      ungroup: function (v) { ungroupOn = !!v; },
      fps: function (v) { projectFps = Math.max(1, Math.min(40, Math.round(+v) || 10)); },
      grid: applyGrid, gridType: applyGrid, gridSize: applyGrid,
      brushSize: function (v) { setBrushSize(+v); },
      brushColor: function (v) { setHex(v); },
      brushType: function (v) {
        const type = { Normal: "pen", Soft: "airbrush", Pixel: "pixel" }[v];
        const tile = document.querySelector('.bf-tile[data-brush="' + type + '"]');
        if (tile) tile.click();
      },
      eraserSize: function (v) { eraserSize = +v; },
      pressure: function (v) { usePressure = !!v; },
      smooth: function (v) { smoothOn = !!v; },
      onionEnable: applyOnion, onionShow: applyOnion,
      onionOpacity: function (v) { onionSlOpacity.set(+v); },
      onionOffset: function (v) { onion.offset = +v; applyOnionUI(); },
      onionColor: function (v) { onion.custom = v; applyOnionUI(); }
    };

    function persist() {
      const o = {};
      OWN.forEach(function (k) { o[k] = S[k]; });
      try {
        const old = JSON.parse(localStorage.getItem(STORE) || "{}") || {};
        Object.keys(old).forEach(function (k) { if (!(k in o)) o[k] = old[k]; });
        localStorage.setItem(STORE, JSON.stringify(o));
      } catch (e) {}
    }
    function set(key, v) {
      S[key] = v;
      paintKeys([key]);
      if (A[key]) A[key](v);
      if (OWN.indexOf(key) >= 0) persist();
    }

    window.rotoSetFps = function (v) { set("fps", String(v)); };

    // ---- pull the live state of the editor into the screen when it opens ----
    function refresh() {
      S.brushSize = brushSize;
      S.eraserSize = eraserSize;
      S.brushColor = brushColor.toLowerCase();
      S.brushType = { pen: "Normal", airbrush: "Soft", pixel: "Pixel" }[brushType] || null;
      if (S.gridType !== "None") S.grid = document.getElementById("gridOverlay").classList.contains("on");
      S.onionEnable = onion.prev || onion.next;
      if (onion.prev || onion.next) S.onionShow = onion.prev && onion.next ? "Both" : onion.prev ? "Previous" : "Next";
      S.onionOpacity = Math.round(onion.alpha * 100);
      S.onionOffset = onion.offset;
      S.onionColor = toHex(onionColor());
      render();
    }

    // ---- navigation ----
    function show(name) { root.querySelectorAll(".screen").forEach(function (s) { s.classList.toggle("active", s.id === "s-" + name); }); }
    function open() { stack = ["general"]; show("general"); refresh(); root.classList.add("open"); }
    function close() { root.classList.remove("open"); }
    function reset() {
      var keep = {};
      try {
        var old = JSON.parse(localStorage.getItem(STORE) || "{}") || {};
        ["profileName", "profileAvatar"].forEach(function (k) { if (k in old) keep[k] = old[k]; });
      } catch (e) {}
      T.setOverride("accent", null); T.setOverride("bg", null);
      S = Object.assign({}, DEFAULTS);
      try { localStorage.setItem(STORE, JSON.stringify(keep)); } catch (e) {}
      T.apply("default");
      Object.keys(S).forEach(function (k) { if (A[k]) A[k](S[k]); });
      render();
      toast("Settings reset");
    }
    function action(a) {
      if (a === "newProject") { close(); showHome(); openOrient(wsMode || "Animate"); }
      if (a === "layers") { close(); document.getElementById("home").classList.add("hidden"); renderLayers(); sheetOpen("layersPanel"); }
    }

    root.addEventListener("click", function (e) {
      const t = e.target;
      let el;
      if ((el = t.closest("[data-goto]"))) {
        if (el.dataset.goto === "home") close(); else { stack.push(el.dataset.goto); show(el.dataset.goto); }
        return;
      }
      if (t.closest("[data-back]")) { if (stack.length > 1) stack.pop(); show(stack[stack.length - 1]); return; }
      if ((el = t.closest(".toggle[data-key]"))) { set(el.dataset.key, !S[el.dataset.key]); return; }
      if ((el = t.closest(".pill")) && el.parentNode.dataset.key) { set(el.parentNode.dataset.key, el.textContent.trim()); return; }
      if ((el = t.closest(".tile[data-name]"))) { set("palette", el.dataset.name); return; }
      if ((el = t.closest("[data-cycle]")) && el.dataset.key) {
        const list = el.dataset.cycle.split("|");
        set(el.dataset.key, list[(list.indexOf(String(S[el.dataset.key])) + 1) % list.length]);
        return;
      }
      if (t.closest("[data-reset]")) { reset(); return; }
      if ((el = t.closest("[data-action]"))) { action(el.dataset.action); return; }
      if ((el = t.closest("[data-toast]"))) { toast(el.dataset.toast); return; }
    });
    root.addEventListener("input", function (e) {
      const el = e.target;
      if (!el.dataset || !el.dataset.key) return;
      if (el.type === "range") set(el.dataset.key, +el.value);
      else if (el.type === "color") set(el.dataset.key, el.value.toLowerCase());
    });
    document.addEventListener("click", function (e) {       // haptic tick on taps, if the phone supports it
      if (hapticsOn && navigator.vibrate && e.target.closest && e.target.closest("button, .tl-cell, .toggle, .pill")) navigator.vibrate(8);
    });
    document.getElementById("homeSettingsBtn").addEventListener("click", open);

    // ---- theme tiles: swatches + name, one tap applies ----
    (function () {
      const grid = document.getElementById("themeGrid");
      T.list.forEach(function (th) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "tile"; b.dataset.name = th.name; b.setAttribute("role", "radio");
        const sw = document.createElement("span"); sw.className = "sw";
        th.colors.forEach(function (c) { const i = document.createElement("i"); i.style.background = c; sw.appendChild(i); });
        const nm = document.createElement("span"); nm.className = "nm"; nm.textContent = th.name;
        b.appendChild(sw); b.appendChild(nm); grid.appendChild(b);
      });
    })();

    // ---- boot: restore what was saved ----
    try { Object.assign(S, JSON.parse(localStorage.getItem(STORE) || "{}") || {}); } catch (e) {}
    Object.keys(S).forEach(function (k) {
      if (A[k] && OWN.indexOf(k) >= 0 && S[k] !== DEFAULTS[k]) A[k](S[k]);
    });
    render();
  })();