  function openEditor(mode) {
    homeEl.classList.add("hidden");
    const appEl = document.getElementById("app");
    appEl.dataset.mode = mode;
    rtMode(mode);
    layoutSheet();                          // Sketch has no timeline / frame bar, so the sheet gets more room
    appEl.classList.remove("enter");
    void appEl.offsetWidth;                 // restart the sequence every time
    appEl.classList.add("enter");
    clearTimeout(openEditor.t);
    openEditor.t = setTimeout(() => appEl.classList.remove("enter"), 1900);
  }
  function showHome() {
    settingsMenu.classList.remove("open");
    closeFlyouts();
    sheetClose();
    document.getElementById("picker").classList.remove("open");
    setPlaying(false);
    saveWS();                               // keep the project you were in, so it shows up on home
    hmRefresh();
    if (typeof window.hpSyncProfile === "function") window.hpSyncProfile();
    homeEl.classList.remove("hidden");
    homeEl.scrollTop = 0;
  }
  function ago(t) {
    const m = Math.floor((Date.now() - t) / 60000);
    if (m < 1) return "Just now"; if (m < 60) return m + " min ago";
    const h = Math.floor(m / 60); if (h < 24) return h + " h ago";
    return Math.floor(h / 24) + " d ago";
  }
  function thumbStyle(p) { return p.thumb ? ' style="background-image:url(' + p.thumb + ')"' : ""; }
  function openProject(id) {
    const p = LIB.filter(x => x.id === id)[0];
    if (!p) return;
    saveWS();                               // park whatever is open (it goes into its own entry first)
    var imported = window.RotoImported;
    if (p.pendingMeta && !(imported && imported.adopt(p))) return;
    if (!p.ws) return;
    WS[p.mode] = p.ws; CURID[p.mode] = p.id;
    loadWS(p.mode);
    if (p.mode === "Rotoscope" && p.meta && p.storage && window.rtAttachMeta) {
      window.rtAttachMeta(p.meta, p.storage);   // bind the reference video that belongs to THIS project
    }
    homeEl.querySelectorAll(".hm-sheet").forEach(x => x.classList.remove("open"));
    openEditor(p.mode);
  }
  function hmRefresh() {
    const list = document.getElementById("hmRecentList");
    const rec = LIB.filter(p => p.ws || p.pendingMeta).sort((a, b) => b.t - a.t).slice(0, 8);
    document.getElementById("hmRecentEmpty").style.display = rec.length ? "none" : "";
    list.innerHTML = rec.map(p => '<button class="hm-rc" type="button" data-ref="' + p.id + '"><i class="hm-th"' + thumbStyle(p) + '></i><span>' + p.name + '</span><small>' + ago(p.t) + '</small></button>').join("");
    const pcList = document.getElementById("pcRecentList");
    const pcEmpty = document.getElementById("pcRecentEmpty");
    if (pcList && pcEmpty) {
      pcEmpty.style.display = rec.length ? "none" : "";
      pcList.innerHTML = rec.map(p => '<button class="pc-recent-card" type="button" data-ref="' + p.id + '"><i class="hm-th"' + thumbStyle(p) + '></i><span>' + p.name + '</span><small>' + ago(p.t) + '</small></button>').join("");
    }
  }
  function bindProjectCards(root) {
    if (!root) return;
    var timer = 0;
    function stop() { if (timer) { clearTimeout(timer); timer = 0; } }
    root.addEventListener("pointerdown", function (e) {
      var b = e.target.closest("[data-ref]");
      if (!b) return;
      stop();
      timer = setTimeout(function () {
        var p = LIB.filter(function (x) { return x.id === +b.dataset.ref; })[0];
        var api = window.RotoImported;
        if (!p || !(p.meta || p.pendingMeta) || !api) return;
        api.armed[p.id] = Date.now();
        b.classList.add("del-armed");
        var s = b.querySelector("small");
        if (s) s.textContent = "Tap to delete";
      }, 550);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach(function (n) { root.addEventListener(n, stop); });
    root.addEventListener("click", function (e) {
      var b = e.target.closest("[data-ref]");
      if (!b) return;
      var api = window.RotoImported;
      if (!api) return;
      var id = +b.dataset.ref;
      if (api.armed[id] && Date.now() - api.armed[id] < 4000) {
        e.preventDefault(); e.stopPropagation();
        api.del(id);
      }
    }, true);
  }
  bindProjectCards(document.getElementById("hmRecentList"));
  bindProjectCards(document.getElementById("pcRecentList"));
  bindProjectCards(document.getElementById("grpList"));
  document.getElementById("hmRecentList").addEventListener("click", e => {
    const b = e.target.closest(".hm-rc"); if (b) openProject(+b.dataset.ref);
  });
  const grpSheet = document.getElementById("grpSheet");
  let grpMode = "Animate";
  function openFolder(mode) {
    grpMode = mode;
    saveWS();
    document.getElementById("grpTitle").textContent = mode;
    const mine = LIB.filter(p => p.mode === mode && (p.ws || p.pendingMeta)).sort((a, b) => b.t - a.t);
    document.getElementById("grpList").innerHTML =
      '<button class="hm-prow hm-pnew" type="button" data-new="1"><b>+ New ' + mode.toLowerCase() + '</b></button>' +
      (mine.length ? mine.map(p => '<button class="hm-prow" type="button" data-ref="' + p.id + '"><i class="hm-th"' + thumbStyle(p) + '"></i><span><b>' + p.name +
        '</b><small>' + (p.ws ? p.ws.frames.length : p.pendingMeta.frameCount) + ((p.ws ? p.ws.frames.length : p.pendingMeta.frameCount) === 1 ? ' frame' : ' frames') + ' &middot; ' + ago(p.t) + '</small></span></button>').join("")
        : '<div class="hm-pempty">Your ' + mode.toLowerCase() + ' projects are saved here.</div>');
    grpSheet.classList.add("open");
  }
  grpSheet.addEventListener("click", e => {
    if (e.target === grpSheet) { grpSheet.classList.remove("open"); return; }
    const r = e.target.closest(".hm-prow"); if (!r) return;
    if (r.dataset.new) { grpSheet.classList.remove("open"); openOrient(grpMode); }
    else openProject(+r.dataset.ref);
  });
  document.getElementById("grpClose").addEventListener("click", () => grpSheet.classList.remove("open"));
  document.querySelectorAll("#home .card").forEach(c => c.addEventListener("click", e => {
    e.preventDefault();
    if (ungroupOn) openOrient(c.dataset.mode); else openFolder(c.dataset.mode);
  }));

  // ---- PC home shell ----
  const pcShell = document.querySelector("#home .pc-shell");
  function pcNav(name) {
    if (name === "settings") { document.getElementById("homeSettingsBtn").click(); return; }
    pcShell.querySelectorAll(".pc-nav-item").forEach(b => b.classList.toggle("active", b.dataset.pcNav === name));
    pcShell.querySelectorAll("[data-pc-view]").forEach(v => v.classList.toggle("active", v.dataset.pcView === name));
    homeEl.scrollTop = 0;
  }
  pcShell.addEventListener("click", e => {
    const nav = e.target.closest("[data-pc-nav]");
    if (nav) { e.preventDefault(); pcNav(nav.dataset.pcNav); return; }
    const card = e.target.closest(".pc-card");
    if (card) { e.preventDefault(); if (ungroupOn) openOrient(card.dataset.mode); else openFolder(card.dataset.mode); }
  });
  document.getElementById("pcRecentList").addEventListener("click", e => {
    const b = e.target.closest(".pc-recent-card"); if (b) openProject(+b.dataset.ref);
  });

  document.getElementById("homeBtn").addEventListener("click", showHome);

  // ---- app themes (settings on the home screen) ----