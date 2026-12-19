  (function () {
    var root = document.documentElement;
    var KEY = "rotostudio-theme-id";

    function hex2rgb(h) { h = h.replace("#", ""); var n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
    function rgb2hex(r) { return "#" + r.map(function (v) { return Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0"); }).join(""); }
    function mix(a, b, t) { var x = hex2rgb(a), y = hex2rgb(b); return rgb2hex([0, 1, 2].map(function (i) { return x[i] + (y[i] - x[i]) * t; })); }
    function lum(h) {
      var c = hex2rgb(h).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    }
    function contrast(a, b) { var l1 = lum(a), l2 = lum(b); if (l1 < l2) { var t = l1; l1 = l2; l2 = t; } return (l1 + 0.05) / (l2 + 0.05); }
    function bestOn(bg, cands) { return cands.reduce(function (best, c) { return contrast(bg, c) > contrast(bg, best) ? c : best; }, cands[0]); }

    function minC(c, list) { return Math.min.apply(null, list.map(function (x) { return contrast(c, x); })); }
    // slide a colour toward `to` (keeping its hue) until it reaches `need` contrast on every surface in the list
    function reach(c, to, list, need) {
      for (var t = 0; t <= 1.0001; t += 0.02) { var x = mix(c, to, t); if (minC(x, list) >= need) return x; }
      return to;
    }
    function rgbs(h) { return hex2rgb(h).join(", "); }

    // every palette is three colours: D dominant (~60%: background, cards, chips), S second (~20%: bars, lines, toggles, text),
    // A accent (~20%: active tool, Start button, highlights, headline word). Everything else is a tint or shade of those three.
    function build(sp) {
      var D = sp.D, S = sp.S, A = sp.A, dark = !!sp.dark, W = "#ffffff", K = "#000000";
      var card, chip, chip2, bar, line;
      if (dark) { card = mix(D, S, 0.14); chip = mix(D, S, 0.26); chip2 = mix(D, S, 0.34); bar = mix(D, S, 0.40); line = mix(D, S, 0.80); }
      else {
        card = mix(D, W, 0.5); chip = mix(D, S, 0.10); chip2 = mix(D, S, 0.18); bar = mix(D, S, 0.24); line = mix(D, S, 0.45);
        for (var u = 0.24; u <= 0.6 && contrast(A, bar) < 1.4; u += 0.04) bar = mix(D, S, u);
      }
      var surf = [D, bar, card, chip, chip2], toward = dark ? W : K;
      var ink = reach(S, toward, surf, 4.8), inkHi = reach(ink, toward, surf, 8);
      var toggle = S;
      if (contrast(toggle, bar) < 1.5) toggle = reach(S, toward, [bar], 1.5);
      var cands = [inkHi, D, W, K], onToggle = bestOn(toggle, cands), onAccent = bestOn(A, cands);
      var hlInk = reach(A, toward, dark ? surf.concat([mix(card, W, 0.2)]) : surf, 4.5), hlLit = reach(A, W, [mix(S, K, 0.66), mix(S, K, 0.82)], 3);
      return {
        "--bg": D, "--bar": bar, "--line": line, "--ink": ink, "--ink-hi": inkHi,
        "--accent": A, "--on-accent": onAccent, "--toggle": toggle, "--on-toggle": onToggle, "--sheet": "#ffffff",
        "--card": card, "--chip": chip, "--chip2": chip2, "--hl": A, "--hl2": mix(A, card, 0.5), "--on-hl": onAccent,
        "--hl-ink": hlInk, "--hl-lit": hlLit, "--on-cta": onAccent,
        "--row": dark ? "rgba(255,255,255,.06)" : "rgba(255,255,255,.72)", "--row-active": dark ? "rgba(255,255,255,.14)" : "#ffffff",
        "--theme-color": hlInk,
        "--h0": mix(W, S, 0.10), "--h1": mix(W, S, 0.14), "--h2": mix(S, K, 0.66), "--h3": mix(S, K, 0.82), "--h4": mix(W, D, 0.15),
        "--t0": rgbs(dark ? mix(D, K, 0.6) : mix(ink, K, 0.4)), "--t1": rgbs(A), "--t2": rgbs(mix(A, inkHi, 0.5)), "--t3": rgbs(A),
        "--t4": rgbs(mix(A, S, 0.4)), "--t5": rgbs(mix(S, K, 0.4)), "--t6": rgbs(S), "--t7": rgbs(mix(A, W, 0.3)), "--t8": rgbs(ink),
        "--t9": rgbs(hlInk), "--t10": rgbs(mix(S, K, 0.5)), "--t11": rgbs(mix(D, K, 0.8))
      };
    }
    // name, tile swatches (the palette's own colours), then D / S / A
    var SPECS = [];
    var THEMES = [
      { id: "default", name: "Violet", note: "Default", colors: ["#ff6e6c", "#fbdd74", "#a78bfa", "#e2daeb", "#f4effc"], tokens: {
          "--bg": "#f4effc", "--bar": "#e2daeb", "--line": "#cfc4e0", "--ink": "#67568c", "--ink-hi": "#1f1235",
          "--accent": "#ff6e6c", "--on-accent": "#1f1235", "--toggle": "#fbdd74", "--on-toggle": "#1f1235", "--sheet": "#ffffff",
          "--card": "#f9f6ff", "--chip": "#ece6f7", "--chip2": "#e4def6", "--hl": "#a78bfa", "--hl2": "#c9b8f7", "--on-hl": "#ffffff", "--hl-ink": "#68569b", "--hl-lit": "#a78bfa", "--on-cta": "#ffffff",
          "--row": "rgba(255,255,255,.72)", "--row-active": "#ffffff", "--theme-color": "#8b5cf6",
          "--h0": "#eee8fb", "--h1": "#e9e6f5", "--h2": "#2b2145", "--h3": "#120c24", "--h4": "#efe9ff", "--t0": "31, 18, 53", "--t1": "124, 77, 255", "--t2": "90, 60, 160", "--t3": "167, 139, 250", "--t4": "139, 111, 224", "--t5": "88, 64, 160", "--t6": "120, 100, 200", "--t7": "179, 157, 240", "--t8": "103, 86, 140", "--t9": "139, 92, 246", "--t10": "88, 66, 160", "--t11": "20, 12, 40" } },
    ].concat(SPECS.map(function (p) { return { id: p[0], name: p[1], colors: p[2], dark: !!p[6], spec: { D: p[3], S: p[4], A: p[5], dark: !!p[6] } }; }));

    // turn a palette spec into the full set of UI tokens
    function tokens(t) { return t.tokens || build(t.spec); }

    var currentId = "default";
    var overrides = { accent: null, bg: null };   // set from Settings, kept on top of whichever palette is active

    function apply(id) {
      var t = THEMES.filter(function (x) { return x.id === id; })[0] || THEMES[0];
      var tk = tokens(t);
      Object.keys(tk).forEach(function (k) { root.style.setProperty(k, tk[k]); });
      root.style.colorScheme = t.dark ? "dark" : "light";
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", tk["--bg"]);
      currentId = t.id;
      if (overrides.bg) root.style.setProperty("--sheet", overrides.bg);
      if (overrides.accent) {
        var c = overrides.accent, cc = [tk["--ink-hi"], tk["--bg"], "#ffffff", "#000000"];
        root.style.setProperty("--accent", c);
        root.style.setProperty("--on-accent", bestOn(c, cc));
        root.style.setProperty("--hl", c);
        root.style.setProperty("--hl2", mix(c, tk["--card"], 0.5));
        root.style.setProperty("--on-hl", bestOn(c, cc));
        if (contrast(c, tk["--bg"]) >= 3.2) root.style.setProperty("--theme-color", c);
      }
      return t;
    }
    window.rotoThemes = {
      list: THEMES, tokens: tokens, apply: apply, contrast: contrast,
      current: function () { return currentId; },
      setOverride: function (kind, v) { overrides[kind] = v || null; apply(currentId); }
    };

    try { localStorage.removeItem(KEY); } catch (e) {}   // forget any theme saved by older versions
    apply("default");
  })();

  // keep the canvas matched to its box while the layout animates (1:1, no stretching)
  function animateRefit(ms) {
    const t0 = Date.now();
    (function step() {
      refit();
      if (Date.now() - t0 < ms) setTimeout(step, 16);
    })();
  }

  // ---- movable toolbox: drag the toolbox button; top = horizontal tools, sides = vertical tools ----
  (function () {
    const stage = document.getElementById("stage");
    const rail = document.getElementById("railL");
    const btn = document.getElementById("toolsMenu");
    const hints = document.getElementById("dockHints");
    const KEY = "rotostudio-toolbox-dock";
    try {
      const d = localStorage.getItem(KEY);
      if (d === "left" || d === "right" || d === "top") stage.dataset.dock = d;
    } catch (e) {}

    function pickDock(x, y) {
      const r = stage.getBoundingClientRect();
      const rx = (x - r.left) / r.width, ry = (y - r.top) / r.height;
      if (ry < 0.22) return "top";
      return rx < 0.5 ? "left" : "right";
    }
    let down = null;
    btn.addEventListener("pointerdown", e => { down = { x: e.clientX, y: e.clientY, drag: false, id: e.pointerId }; });
    btn.addEventListener("pointermove", e => {
      if (!down) return;
      if (!down.drag) {
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 10) return;
        down.drag = true;
        tbDrag.moved = true;
        try { btn.setPointerCapture(down.id); } catch (_) {}
        closeFlyouts();
        rail.classList.add("dragging");
        stage.classList.add("docking");
      }
      const r = stage.getBoundingClientRect();
      rail.style.left = (e.clientX - r.left - 27) + "px";
      rail.style.top = (e.clientY - r.top - 27) + "px";
      const d = pickDock(e.clientX, e.clientY);
      Array.from(hints.children).forEach(i => i.classList.toggle("on", i.dataset.d === d));
    });
    function release(e, keep) {
      if (!down) return;
      const wasDrag = down.drag;
      down = null;
      if (!wasDrag) return;
      rail.classList.remove("dragging");
      rail.style.left = ""; rail.style.top = "";
      stage.classList.remove("docking");
      Array.from(hints.children).forEach(i => i.classList.remove("on"));
      if (keep) {
        const d = pickDock(e.clientX, e.clientY);
        stage.dataset.dock = d;
        try { localStorage.setItem(KEY, d); } catch (err) {}
      }
      setTimeout(() => { tbDrag.moved = false; }, 0);   // the click that follows a drag must not open the toolbox
    }
    btn.addEventListener("pointerup", e => release(e, true));
    btn.addEventListener("pointercancel", e => release(e, false));
  })();

  // ---- phone sideways: the tools are always out on the right, so the saved toolbox dock is set aside until the phone is upright again ----
  (function () {
    const st = document.getElementById("stage");
    const mq = window.matchMedia("(orientation: landscape) and (max-height: 600px)");
    function sync() {
      if (mq.matches) { if (st.dataset.dock !== "right") { st.dataset.dockWas = st.dataset.dock; st.dataset.dock = "right"; } }
      else if (st.dataset.dockWas) { st.dataset.dock = st.dataset.dockWas; delete st.dataset.dockWas; }
    }
    if (mq.addEventListener) mq.addEventListener("change", sync); else mq.addListener(sync);
    sync();
  })();

  // ---- brushes: pen, airbrush, crayon, pixel, spray ----
  const BRUSH_NAMES = { pen: "Pen", pencil: "Pencil", sketch: "Sketch Pencil", airbrush: "Airbrush", crayon: "Crayon", pixel: "Pixel", spray: "Spray Paint" };
  function hexRgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function rnd(a, b) { return a + Math.random() * (b - a); }