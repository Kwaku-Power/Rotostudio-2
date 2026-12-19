window.addEventListener("load", () => {
  let db = null, timer = 0;
  const rotoSaved = {}, seen = new WeakMap();
  const solid = ly => {
    const out = {};
    for (const k in ly) {
      const d = ly[k];
      if (!seen.has(d)) seen.set(d, d._pk === 1 ? d.tiles.some(t => !!t) : new Uint32Array(d.data.buffer).some(v => v !== 0));
      if (seen.get(d)) out[k] = d;
    }
    return out;
  };
  const open = indexedDB.open("RotoStudioWorks", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("works", { keyPath: "key" });
  open.onsuccess = () => {
    db = open.result;
    const all = db.transaction("works").objectStore("works").getAll();
    all.onsuccess = () => {
      all.result.forEach(r => r.mode === "Rotoscope" ? rotoSaved[r.key] = r : LIB.push({ id: ++libSeq, key: r.key, mode: r.mode, name: r.name, t: r.t, thumb: r.thumb, ws: null, saved: r, pendingMeta: { frameCount: r.ws.frames.length } }));
      hmRefresh();
    };
  };

  function persist() {
    const p = LIB.find(x => x.id === CURID[wsMode]);
    if (!db || !p || !p.ws || (p.mode === "Rotoscope" && !p.meta)) return;
    if (p.mode === "Rotoscope") p.key = "r" + p.meta.id;
    p.key = p.key || "w" + Date.now() + Math.random().toString(36).slice(2, 6);
    const w = p.ws;
    const frames = w.frames.map(f => ({ w: f.width, h: f.height, ly: solid(f._ly || {}), sh: f._sh, shn: f._shn, key: !!f._key, grp: f._grp, ease: f._ease }));
    db.transaction("works", "readwrite").objectStore("works").put({ key: p.key, mode: p.mode, name: p.name, t: p.t, thumb: p.thumb,
      ws: { frames: frames, cur: w.cur, layers: w.layers, project: w.project, fps: w.fps, limit: w.limit } });
  }
  const baseSave = saveWS;
  saveWS = function () { baseSave(); persist(); };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (drawing || playing) later(); else saveWS(); }, 2000);
  };
  const basePush = pushSnap;
  pushSnap = function () { basePush(); later(); };

  const api = window.RotoImported, baseAdopt = api.adopt, baseDel = api.del;
  api.adopt = p => {
    const m = p.pendingMeta;
    if (m && rotoSaved["r" + m.id]) {
      if (!baseAdopt(p)) return false;
      p.saved = rotoSaved["r" + m.id];
    }
    if (!p.saved) return baseAdopt(p);
    const s = p.saved.ws;
    [cv, onionCv, loCv, hiCv].forEach(c => { c.width = s.project.w; c.height = s.project.h; });
    LY.list = s.layers.list.map(l => Object.assign({}, l));
    LY.active = s.layers.active;
    const list = s.frames.map(e => {
      const img = makeFrame(s.project.w, s.project.h, packAll(e.ly));
      img._ly = e.ly;
      if (e.sh) { img._sh = e.sh; img._shn = e.shn; }
      if (e.key) img._key = true; if (e.grp) img._grp = e.grp; if (e.ease) img._ease = e.ease;
      return img;
    });
    p.ws = { frames: list, cur: s.cur, undo: [], redo: [], audio: null, layers: s.layers, project: s.project, fps: s.fps, limit: s.limit };
    p.saved = null;
    p.pendingMeta = null;
    return true;
  };
  api.del = id => {
    const p = LIB.find(x => x.id === id);
    if (!p) return false;
    if (p.mode === "Rotoscope") {
      const m = p.meta || p.pendingMeta;
      if (db && m) db.transaction("works", "readwrite").objectStore("works").delete("r" + m.id);
      return baseDel(id);
    }
    LIB.splice(LIB.indexOf(p), 1);
    if (db && p.key) db.transaction("works", "readwrite").objectStore("works").delete(p.key);
    if (CURID[p.mode] === p.id) {
      CURID[p.mode] = null;
      WS[p.mode] = null;
      if (wsMode === p.mode) wsMode = null;
    }
    hmRefresh();
    return true;
  };

  ["hmRecentList", "pcRecentList", "grpList"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("contextmenu", e => {
      const b = e.target.closest("[data-ref]");
      if (!b) return;
      e.preventDefault();
      const p = LIB.find(x => x.id === +b.dataset.ref);
      if (!p || !confirm("Delete " + p.name + "?")) return;
      api.del(p.id);
      if (grpSheet.classList.contains("open")) openFolder(grpMode);
    });
  });
});