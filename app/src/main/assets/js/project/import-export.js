
(function () {
  var g = function (id) { return document.getElementById(id); };

  // --- the Rotoscope setup sheet IS the flow: the menu item opens it too ---
  function openRotoscopeSheet() { if (typeof openOrient === "function") openOrient("Rotoscope"); }
  var vb = g("videoBtn");
  if (vb) vb.addEventListener("click", openRotoscopeSheet);

  // --- a real file picker behind "Choose a video" ---
  var pickInput = document.createElement("input");
  pickInput.type = "file"; pickInput.accept = "video/*";
  pickInput.style.display = "none"; document.body.appendChild(pickInput);
  var pendingFile = null;
  var cropUrl = null;
  var cropProbe = null;
  var pickBtn = g("rtPick");
  var errLine = g("rtErr");
  function showErr(msg) {
    if (!errLine) return;
    errLine.textContent = msg || "";
    errLine.style.display = msg ? "" : "none";
  }
  function pickLabel(text) {
    if (!pickBtn) return;
    var span = pickBtn.querySelector("span");
    if (span) span.textContent = text;
  }
  function releaseCrop() {
    if (cropProbe) {
      cropProbe.onloadedmetadata = null;
      cropProbe.onerror = null;
      try { cropProbe.removeAttribute("src"); } catch (e) {}
      cropProbe = null;
    }
    if (window.rotoCropStopThumbs) window.rotoCropStopThumbs();
    if (window.rotoCropReset) window.rotoCropReset();
    if (cropUrl) {
      try { URL.revokeObjectURL(cropUrl); } catch (e) {}
      cropUrl = null;
    }
    var block = g("cropBlock");
    if (block) block.style.display = "none";
  }
  function loadCrop(file) {
    releaseCrop();
    if (!window.rotoCropInit || typeof URL === "undefined" || !URL.createObjectURL) return;
    cropUrl = URL.createObjectURL(file);
    var probe = document.createElement("video");
    cropProbe = probe;
    probe.preload = "metadata";
    probe.onloadedmetadata = function () {
      if (cropProbe !== probe) return;
      var d = probe.duration;
      cropProbe = null;
      if (!isFinite(d) || d <= 0) { showErr("Could not read this video's length."); return; }
      var block = g("cropBlock");
      if (block) block.style.display = "";
      window.rotoCropInit(d);
      window.rotoCropSetFps(RV.fps);
      window.rotoCropSetVideo(cropUrl);
    };
    probe.onerror = function () {
      if (cropProbe !== probe) return;
      cropProbe = null;
      showErr("Could not read this video's length.");
    };
    probe.src = cropUrl;
  }
  if (pickBtn) pickBtn.addEventListener("click", function () {
    showErr("");
    pickInput.value = "";
    pickInput.click();
  });
  pickInput.addEventListener("change", function () {
    var f = pickInput.files && pickInput.files[0];
    if (!f) return;
    pendingFile = f;
    var name = f.name || "Video";
    if (name.length > 28) name = name.slice(0, 25) + "\u2026";
    pickLabel(name);
    showErr("");
    loadCrop(f);
  });

  // --- the sheet's own import veil, driven by real progress ---
  var importerNow = null;
  function overlayShow() {
    var ov = g("rtImport");
    ov.classList.add("show");
    requestAnimationFrame(function () { ov.classList.add("in"); });
    g("riBar").style.width = "0%";
    g("riCount").textContent = "Preparing\u2026";
  }
  function overlayProgress(p) {
    var pct = Math.max(0, Math.min(100, (p && p.percent) || 0));
    g("riBar").style.width = pct + "%";
    var label = "Working";
    if (p && p.stage === "frames") label = "Importing frames";
    else if (p && p.stage === "audio") label = "Importing audio";
    else if (p && p.stage === "decode" || p && p.stage === "probing") label = "Reading the video";
    if (p && p.stall && p.stall.message) label = "Stalled \u2014 retrying";
    g("riCount").textContent = label + " " + Math.round(pct) + "%";
  }
  function overlayHide() {
    var ov = g("rtImport");
    ov.classList.remove("in");
    setTimeout(function () { ov.classList.remove("show"); }, 600);
  }
  var riCancelBtn = g("riCancel");
  if (riCancelBtn) riCancelBtn.addEventListener("click", function () {
    if (importerNow) importerNow.cancel();
  });

  // --- real frames in place of the placeholder scene ---
  function frameImage(storage, id, i) {
    return storage.getFrameBlob(id, i).then(function (blob) {
      if (!blob) return null;
      return new Promise(function (resolve) {
        var url = URL.createObjectURL(blob);
        var img = new Image();
        img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
        img.src = url;
      });
    }).catch(function () { return null; });
  }
  function coverDraw(ctx, img, w, h) {
    var k = Math.min(w / img.width, h / img.height);
    var dw = img.width * k, dh = img.height * k;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }
  // Keep the video's ratio, long side = PROJECT_LONG_SIDE, both sides even.
  var PROJECT_LONG_SIDE = 1280;
  function dimsFor(vw, vh, longSide) {
    var side = (longSide == null) ? PROJECT_LONG_SIDE : longSide;
    var s = side / Math.max(1, Math.max(vw, vh));
    return { w: Math.max(2, Math.round(vw * s / 2) * 2), h: Math.max(2, Math.round(vh * s / 2) * 2) };
  }
  function attachRealProject(meta, storage) {
    var rvCv = g("refVideo"), rvX = rvCv.getContext("2d");
    var imgs = [];
    RV.real = { id: meta.id, meta: meta };
    RV.realStorage = storage;
    RV.thumbs = RV.thumbs || [];
    RV.built = true;
    RV.fps = meta.fps;
    RV.secs = meta.frameCount / meta.fps;
    RV.draw = function (i) {
      if (i < 0 || i >= meta.frameCount) return;
      var show = function (img) {
        if (cur !== i || !RV.on) return;
        rvX.drawImage(img, 0, 0, PROJECT.w, PROJECT.h);   // fill the canvas: no letterbox
      };
      if (imgs[i]) { show(imgs[i]); return; }
      frameImage(storage, meta.id, i).then(function (img) {
        if (!img) return;
        imgs[i] = img;
        show(img);
      });
    };
    RV.thumb = function (i) {
      var c = RV.thumbs[i];
      if (!c) {
        c = document.createElement("canvas"); c.className = "tl-vid"; c.height = 96;
        c.width = Math.max(1, Math.round(96 * meta.width / meta.height));
        RV.thumbs[i] = c;
        frameImage(storage, meta.id, i).then(function (img) {
          if (img) c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        });
      }
      return c;
    };
  }

  function importedProjectIds() {
    try {
      var raw = localStorage.getItem("rotoImportTest.projects");
      var v = raw ? JSON.parse(raw) : null;
      if (Object.prototype.toString.call(v) !== "[object Array]") return [];
      return v.map(String);
    } catch (e) { return []; }
  }
  function forgetImportedProject(id) {
    try {
      var ids = importedProjectIds().filter(function (x) { return x !== String(id); });
      localStorage.setItem("rotoImportTest.projects", JSON.stringify(ids));
    } catch (e) {}
  }
  function addImportedProject(meta, storage) {
    for (var i = 0; i < LIB.length; i++) {
      var e = LIB[i], m = e.meta || e.pendingMeta;
      if (m && m.id === meta.id) return e;
    }
    var p = {
      id: ++libSeq, mode: "Rotoscope",
      name: "Rotoscope " + (LIB.filter(function (x) { return x.mode === "Rotoscope"; }).length + 1),
      ws: null, thumb: "", t: meta.createdAt || Date.now(),
      pendingMeta: meta, pendingStorage: storage
    };
    LIB.push(p);
    frameImage(storage, meta.id, 0).then(function (img) {
      if (!img) return;
      try {
        var c = document.createElement("canvas");
        var k = Math.min(1, 184 / img.width);
        c.width = Math.max(1, Math.round(img.width * k));
        c.height = Math.max(1, Math.round(img.height * k));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        p.thumb = c.toDataURL("image/jpeg", 0.7);
        hmRefresh();
      } catch (err) {}
    });
    return p;
  }
  function adoptImportedProject(p) {
    var meta = p.pendingMeta, st = p.pendingStorage;
    if (!meta || !st) return false;
    setProject(meta.width >= meta.height ? "landscape" : "portrait", 720, "Rotoscope",
      dimsFor(meta.width, meta.height, PROJECT_LONG_SIDE));
    var n = Math.max(1, meta.frameCount || 0);
    frames.length = 0;
    for (var i = 0; i < n; i++) frames.push(blank());
    cur = 0;
    p.ws = {
      frames: frames.slice(), cur: 0, undo: [], redo: [], audio: null,
      layers: {
        list: LY.list.map(function (l) {
          return { id: l.id, name: l.name, opacity: l.opacity, locked: l.locked };
        }),
        active: LY.active, seq: LY.seq, id: LY.id
      },
      project: {}, fps: meta.fps, limit: undoLimit
    };
    for (var k in PROJECT) p.ws.project[k] = PROJECT[k];
    p.meta = meta; p.storage = st;
    p.pendingMeta = null; p.pendingStorage = null;
    p.t = Date.now();
    return true;
  }
  var armedDelete = {};
  function deleteImportedProject(id) {
    var p = null;
    for (var i = 0; i < LIB.length; i++) if (LIB[i].id === id) { p = LIB[i]; break; }
    if (!p) return false;
    var meta = p.meta || p.pendingMeta;
    var st = p.storage || p.pendingStorage;
    if (!meta || !st) return false;
    LIB.splice(LIB.indexOf(p), 1);
    delete armedDelete[id];
    forgetImportedProject(meta.id);
    if (window.RV && RV.real && RV.real.id === meta.id) {
      RV.real = null; RV.realStorage = null; RV.built = false; RV.on = false;
      RV.draw = function () {};
      var rc = document.getElementById("refVideo");
      if (rc) rc.getContext("2d").clearRect(0, 0, rc.width, rc.height);
      if (CURID.Rotoscope === id) { CURID.Rotoscope = null; WS.Rotoscope = null; }
    }
    if (window.AU && AU.storedFor === meta.id) {
      if (typeof stopAudio === "function") stopAudio();
      AU.clips = []; AU.sel = null; AU.storedFor = null;
    }
    if (st.db) {
      try { st.deleteProjectData(meta.id).catch(function () {}); } catch (err) {}
    }
    hmRefresh();
    return true;
  }

  window.RotoImported = { adopt: adoptImportedProject, del: deleteImportedProject, armed: armedDelete };

  (function bootImported() {
    var ids = importedProjectIds();
    if (!ids.length || typeof RotoStorage !== "function" || !window.RV) return;
    var storage = new RotoStorage();
    storage.init().then(function () {
      var metas = [];
      return ids.reduce(function (chain, id) {
        return chain.then(function () {
          return storage.getProjectMetadata(id).then(function (meta) {
            if (meta && meta.status === "ready" && meta.frameCount > 0) metas.push(meta);
          }).catch(function () {});
        });
      }, Promise.resolve()).then(function () { return metas; });
    }).then(function (metas) {
      metas.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
      metas.forEach(function (meta) { addImportedProject(meta, storage); });
      hmRefresh();
    }).catch(function () {});
  })();

  // --- success: attach the real project and open the editor ---
  function finishToEditor(meta, noteText, storage) {
    var st = storage || RV.realStorage;
    if (st && st.db) attachRealProject(meta, st);
    if (window.AU && AU.loadStored) AU.loadStored(meta, st);
    RV.fps = meta.fps;
    orientSheet.classList.remove("open");
    saveWS();
    projectFps = RV.fps;
    if (window.rotoSetFps) window.rotoSetFps(RV.fps);
    // The canvas takes the video's own shape: long side = PROJECT_LONG_SIDE, ratio kept, both sides even.
    var dims = dimsFor(meta.width, meta.height, PROJECT_LONG_SIDE);
    setProject(meta.width >= meta.height ? "landscape" : "portrait", 720, "Rotoscope", dims);
    wsMode = "Rotoscope"; delete WS.Rotoscope;
    var libP = newLib("Rotoscope");
    libP.metaId = meta.id; libP.meta = meta; libP.storage = st;
    RV.build();
    var refCv = document.getElementById("refVideo");    // reference canvas matches the project exactly
    refCv.width = PROJECT.w; refCv.height = PROJECT.h;
    layoutSheet();
    openEditor("Rotoscope");
  }

  // --- let the home screen re-bind the reference video of a saved rotoscope project ---
  window.rtAttachMeta = function (meta, storage) {
    if (!meta || !storage || !storage.db) return;
    attachRealProject(meta, storage);
    if (window.AU && AU.loadStored) AU.loadStored(meta, storage);
  };

  // --- the flow the Start button runs ---
  var importing = false;
  window.rotoStartRotoscope = function () {
    if (importing) return;
    showErr("");
    if (pendingFile) { runImport(pendingFile); return; }
    if (RV.real && RV.real.meta) { finishToEditor(RV.real.meta, null, RV.realStorage); return; }
    showErr("Choose a video first.");
  };

  function runImport(file) {
    if (typeof RotoImportVideo !== "function") {
      showErr("The import pipeline did not load.");
      return;
    }
    var win = (window.rotoCrop && window.rotoCrop.ready)
      ? { start: window.rotoCrop.start, end: window.rotoCrop.end }
      : null;
    importing = true;
    overlayShow();
    if (window.rotoCropStopThumbs) window.rotoCropStopThumbs();
    if (window.rotoCropSetDisabled) window.rotoCropSetDisabled(true);
    var opts = {
      fps: RV.fps,
      longSide: PROJECT_LONG_SIDE,
      jpegQuality: 0.8, pipeline: true,
      onProgress: overlayProgress,
      onImporter: function (imp) { importerNow = imp; }
    };
    if (win) { opts.cropStart = win.start; opts.cropEnd = win.end; }
    RotoImportVideo(file, opts).then(function (result) {
      importing = false;
      importerNow = null;
      overlayHide();
      pendingFile = null;
      releaseCrop();
      finishToEditor(result.meta, result.note, result.storage);
    }, function (err) {
      importing = false;
      importerNow = null;
      overlayHide();
      if (window.rotoCropSetDisabled) window.rotoCropSetDisabled(false);
      if (err && err.cancelled) {
        showErr("Import cancelled.");
        return;
      }
      showErr((err && err.message) || "Import failed.");
    });
  }

  // --- export: PNG (single or ZIP), GIF, native MP4 ---
  var exCancel = false, exWhere = "";
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, Math.max(0, ms)); }); };

  function rtToast(msg, ms) {
    if (typeof status.show === "function") status.show(msg, ms || 2800);
    else status.textContent = msg;
  }
  function rtBusy(msg, pct, onCancel) {
    var box = g("exportOverlay");
    if (!box) return;
    var m = g("exportMessage"), p = g("exportPercent"), c = g("exportCancel");
    if (m) m.textContent = msg;
    if (p) p.textContent = Math.round((pct || 0) * 100) + "%";
    if (c) {
      c.style.display = onCancel ? "" : "none";
      c.onclick = onCancel ? function () { onCancel(); } : null;
    }
    box.style.display = "flex";
  }
  function rtBusyOff() {
    var box = g("exportOverlay");
    if (box) box.style.display = "none";
    var c = g("exportCancel");
    if (c) c.onclick = null;
  }
  window.rtToast = rtToast;

  async function saveBlob(blob, name) {
    var N = window.RotoNative, D = window.rotoDesktop;
    if (N && typeof N.beginSave === "function") {
      var id = N.beginSave(name, blob.type || "application/octet-stream");
      if (!id) throw new Error("the phone would not create the file");
      var CH = 3 * 65536;
      try {
        for (var o = 0; o < blob.size; o += CH) {
          if (exCancel) { N.cancelSave(id); return ""; }
          var u8 = new Uint8Array(await blob.slice(o, o + CH).arrayBuffer());
          var s = "";
          for (var i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
          if (!N.writeChunk(id, btoa(s))) throw new Error("could not write the file");
          await sleep(0);
        }
        if (!N.endSave(id)) throw new Error("could not finish the file");
      } catch (e) { try { N.cancelSave(id); } catch (_) {} throw e; }
      return "Downloads/Rotostudio";
    }
    if (D && typeof D.saveFile === "function") {
      return (await D.saveFile(name, new Uint8Array(await blob.arrayBuffer()))) || "";
    }
    if (/; wv\)/.test(navigator.userAgent)) throw new Error("this app has no file-saving bridge yet");
    var a = document.createElement("a"), url = URL.createObjectURL(blob);
    a.href = url; a.download = name; a.style.display = "none"; document.body.appendChild(a); a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 60000);
    return "your Downloads folder";
  }

  function exSize(fmt) {
    var sc = 2, m = /(\d+)\D+(\d+)/.exec(PROJECT.label || "");
    if (m && PROJECT.w) sc = Math.max(1, Math.min(4, +m[1] / PROJECT.w));
    if (fmt === "GIF") sc = Math.min(sc, 1);
    var W = Math.round(PROJECT.w * sc), H = Math.round(PROJECT.h * sc);
    if (fmt === "MP4") { W += W % 2; H += H % 2; }
    return { W: W, H: H };
  }

  var exTmp = document.createElement("canvas");
  var exRefCache = new Map();

  var EX_SHARPEN_AMOUNT = 0.35;
  var exSharp = { canvas: null, gl: null, program: null, buf: null, texture: 0, aPos: -1, aTex: -1, uTex: null, uTexel: null, uAmount: null, w: 0, h: 0, bad: false };
  function exSharpInit(W, H) {
    if (exSharp.program && exSharp.w === W && exSharp.h === H) return true;
    if (exSharp.bad) return false;
    var cv = exSharp.canvas || (exSharp.canvas = document.createElement("canvas"));
    cv.width = W; cv.height = H;
    var gl = exSharp.gl || (exSharp.gl = cv.getContext("webgl", { preserveDrawingBuffer: true, premultipliedAlpha: false }));
    if (!gl) { exSharp.bad = true; return false; }
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { gl.deleteShader(s); return null; }
      return s;
    }
    var vs = sh(gl.VERTEX_SHADER, "attribute vec2 aPos;attribute vec2 aTex;varying vec2 vTex;void main(){gl_Position=vec4(aPos,0.0,1.0);vTex=aTex;}");
    var fs = sh(gl.FRAGMENT_SHADER, "precision mediump float;varying vec2 vTex;uniform sampler2D uTex;uniform vec2 uTexel;uniform float uAmount;void main(){vec4 c=texture2D(uTex,vTex);vec4 up=texture2D(uTex,vTex+vec2(0.0,-uTexel.y));vec4 dn=texture2D(uTex,vTex+vec2(0.0,uTexel.y));vec4 lf=texture2D(uTex,vTex+vec2(-uTexel.x,0.0));vec4 rt=texture2D(uTex,vTex+vec2(uTexel.x,0.0));vec3 s=c.rgb*(1.0+4.0*uAmount)-(up.rgb+dn.rgb+lf.rgb+rt.rgb)*uAmount;gl_FragColor=vec4(clamp(s,0.0,1.0),c.a);}");
    if (!vs || !fs) { exSharp.bad = true; return false; }
    var p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { gl.deleteProgram(p); exSharp.bad = true; return false; }
    if (exSharp.program) gl.deleteProgram(exSharp.program);
    exSharp.program = p;
    exSharp.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, exSharp.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 0, 1, -1, 1, 0, -1, 1, 0, 1, 1, 1, 1, 1]), gl.STATIC_DRAW);
    exSharp.aPos = gl.getAttribLocation(p, "aPos");
    exSharp.aTex = gl.getAttribLocation(p, "aTex");
    exSharp.uTex = gl.getUniformLocation(p, "uTex");
    exSharp.uTexel = gl.getUniformLocation(p, "uTexel");
    exSharp.uAmount = gl.getUniformLocation(p, "uAmount");
    if (!exSharp.texture) exSharp.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, exSharp.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    exSharp.w = W; exSharp.h = H;
    return true;
  }
  function exSharpen(x, W, H) {
    if (!exSharpInit(W, H)) return;
    var gl = exSharp.gl, cv = exSharp.canvas;
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(exSharp.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, exSharp.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, x.canvas);
    gl.uniform1i(exSharp.uTex, 0);
    gl.uniform2f(exSharp.uTexel, 1 / W, 1 / H);
    gl.uniform1f(exSharp.uAmount, EX_SHARPEN_AMOUNT);
    gl.bindBuffer(gl.ARRAY_BUFFER, exSharp.buf);
    gl.enableVertexAttribArray(exSharp.aPos);
    gl.vertexAttribPointer(exSharp.aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(exSharp.aTex);
    gl.vertexAttribPointer(exSharp.aTex, 2, gl.FLOAT, false, 16, 8);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disableVertexAttribArray(exSharp.aPos);
    gl.disableVertexAttribArray(exSharp.aTex);
    gl.finish();
    x.save();
    x.globalCompositeOperation = "copy";
    x.drawImage(cv, 0, 0);
    x.restore();
  }
  async function exRefImage(i, o) {
    if (!o.withReference) return null;
    if (o.reference === "image") return g("refVideo");
    if (o.reference === "video") {
      if (RV.real && RV.realStorage) {
        var key = "v" + i;
        if (!exRefCache.has(key)) {
          exRefCache.set(key, frameImage(RV.realStorage, RV.real.id, i).catch(function () { return null; }));
        }
        var img = await exRefCache.get(key);
        if (img) return img;
        if (typeof RV.thumb === "function") return RV.thumb(i);
      }
      if (typeof RV.scene === "function") {
        var sk = "s" + i;
        if (!exRefCache.has(sk)) {
          var c = document.createElement("canvas");
          c.width = PROJECT.w; c.height = PROJECT.h;
          RV.scene(c.getContext("2d"), c.width, c.height, i);
          exRefCache.set(sk, c);
        }
        return exRefCache.get(sk);
      }
    }
    return null;
  }

  async function exFrame(x, i, W, H, o, opaque) {
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.filter = "none"; x.globalCompositeOperation = "source-over";
    x.clearRect(0, 0, W, H);
    if (opaque) { x.fillStyle = "#fff"; x.fillRect(0, 0, W, H); }
    var ref = await exRefImage(i, o);
    if (ref) {
      x.globalAlpha = RV.opacity / 100;
      var f = [];
      if (RV.brightness !== 100) f.push("brightness(" + RV.brightness / 100 + ")");
      if (RV.saturation < 100) f.push("saturate(" + RV.saturation / 100 + ")");
      x.filter = f.join(" ") || "none";
      x.drawImage(ref, 0, 0, W, H);
      x.filter = "none"; x.globalAlpha = 1;
    }
    var sx = W / cv.width, sy = H / cv.height;
    if (i === cur) {
      x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
      x.drawImage(liveComposite(), 0, 0, W, H);
      x.save(); x.scale(sx, sy); ShapeEd.paintLive(x); x.restore();
    } else {
      var d = frames[i];
      if (d) {
        exTmp.width = d.width; exTmp.height = d.height;
        exTmp.getContext("2d").putImageData(getFlat(d), 0, 0);
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
        x.drawImage(exTmp, 0, 0, W, H);
        x.save(); x.scale(sx, sy); ShapeEd.paint(x, d); x.restore();
      }
    }
    if (o && o.sharpen) exSharpen(x, W, H);
  }

  var toBlob = function (c, type) { return new Promise(function (r) { c.toBlob(r, type); }); };
  var crcT = null;
  function crc32(u8) {
    if (!crcT) {
      crcT = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        crcT[n] = c >>> 0;
      }
    }
    var v = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) v = crcT[(v ^ u8[i]) & 255] ^ (v >>> 8);
    return (v ^ 0xFFFFFFFF) >>> 0;
  }
  function zipStore(files) {
    var parts = [], central = [], off = 0, enc = new TextEncoder();
    files.forEach(function (f) {
      var nm = enc.encode(f.name), crc = crc32(f.data);
      var lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, f.data.length, true); lh.setUint32(22, f.data.length, true); lh.setUint16(26, nm.length, true); lh.setUint16(28, 0, true);
      parts.push(lh.buffer, nm, f.data);
      var ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true); ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, f.data.length, true); ch.setUint32(24, f.data.length, true); ch.setUint16(28, nm.length, true);
      ch.setUint32(42, off, true);
      central.push(ch.buffer, nm);
      off += 30 + nm.length + f.data.length;
    });
    var csz = 0;
    central.forEach(function (c) { csz += c.byteLength !== undefined ? c.byteLength : c.length; });
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, csz, true); end.setUint32(16, off, true);
    return new Blob(parts.concat(central, [end.buffer]), { type: "application/zip" });
  }
  function ByteBuf() {
    var a = new Uint8Array(1 << 20), n = 0;
    return {
      push: function (b) { if (n === a.length) { var t = new Uint8Array(a.length * 2); t.set(a); a = t; } a[n++] = b; },
      bytes: function () { return a.subarray(0, n); }
    };
  }
  function lzw(ix, minCode) {
    var raw = ByteBuf(), clear = 1 << minCode, eoi = clear + 1;
    var next = eoi + 1, size = minCode + 1, cur = 0, sh = 0, dict = new Map();
    var emit = function (c) { cur |= c << sh; sh += size; while (sh >= 8) { raw.push(cur & 255); cur >>>= 8; sh -= 8; } };
    emit(clear);
    var ib = ix[0];
    for (var i = 1; i < ix.length; i++) {
      var k = ix[i], key = ib << 8 | k, hit = dict.get(key);
      if (hit === undefined) {
        emit(ib);
        if (next === 4096) { emit(clear); next = eoi + 1; size = minCode + 1; dict = new Map(); }
        else { if (next >= (1 << size)) size++; dict.set(key, next++); }
        ib = k;
      } else ib = hit;
    }
    emit(ib); emit(eoi);
    if (sh > 0) raw.push(cur & 255);
    return raw.bytes();
  }
  async function makeGif(W, H, n, fps, pixels, prog) {
    var c5 = function (v) { return (v << 3) | (v >> 2); }, hist = new Uint32Array(32768), step = Math.max(1, Math.ceil(n / 10));
    for (var s = 0; s < n; s += step) {
      if (exCancel) return null;
      var sp = await pixels(s);
      if (!sp) return null;
      for (var j = 0; j < sp.length; j += 4) hist[(sp[j] >> 3) << 10 | (sp[j + 1] >> 3) << 5 | (sp[j + 2] >> 3)]++;
    }
    var keys = [];
    for (var k = 0; k < 32768; k++) if (hist[k]) keys.push(k);
    keys.sort(function (a, b) { return hist[b] - hist[a]; });
    var pal = keys.slice(0, 256).map(function (k) { return [c5((k >> 10) & 31), c5((k >> 5) & 31), c5(k & 31)]; });
    while (pal.length < 256) pal.push([0, 0, 0]);
    var map = new Int16Array(32768).fill(-1);
    var nearest = function (k) {
      var r = c5((k >> 10) & 31), g2 = c5((k >> 5) & 31), b = c5(k & 31), best = 0, bd = 1e9;
      for (var q = 0; q < 256; q++) {
        var dr = pal[q][0] - r, dg = pal[q][1] - g2, db = pal[q][2] - b, d = dr * dr + dg * dg + db * db;
        if (d < bd) { bd = d; best = q; if (!d) break; }
      }
      return best;
    };
    var out = ByteBuf(), w16 = function (v) { out.push(v & 255); out.push(v >> 8 & 255); };
    "GIF89a".split("").forEach(function (ch) { out.push(ch.charCodeAt(0)); });
    w16(W); w16(H); out.push(0xF7); out.push(0); out.push(0);
    pal.forEach(function (p) { out.push(p[0]); out.push(p[1]); out.push(p[2]); });
    [0x21, 0xFF, 0x0B].forEach(function (b) { out.push(b); });
    "NETSCAPE2.0".split("").forEach(function (ch) { out.push(ch.charCodeAt(0)); });
    [3, 1, 0, 0, 0].forEach(function (b) { out.push(b); });
    var delay = Math.max(2, Math.round(100 / fps)), ix = new Uint8Array(W * H);
    for (var i = 0; i < n; i++) {
      if (exCancel) return null;
      var px = await pixels(i);
      if (!px) return null;
      for (var j = 0, q = 0; j < px.length; j += 4, q++) {
        var key = (px[j] >> 3) << 10 | (px[j + 1] >> 3) << 5 | (px[j + 2] >> 3), v = map[key];
        if (v < 0) { v = nearest(key); map[key] = v; }
        ix[q] = v;
      }
      [0x21, 0xF9, 4, 4].forEach(function (b) { out.push(b); }); w16(delay); out.push(0); out.push(0);
      out.push(0x2C); w16(0); w16(0); w16(W); w16(H); out.push(0);
      out.push(8);
      var data = lzw(ix, 8);
      for (var o = 0; o < data.length; o += 255) {
        var len = Math.min(255, data.length - o);
        out.push(len);
        for (var q2 = 0; q2 < len; q2++) out.push(data[o + q2]);
      }
      out.push(0);
      prog((i + 1) / n);
      await sleep(0);
    }
    out.push(0x3B);
    return new Blob([out.bytes()], { type: "image/gif" });
  }

  // ---- MP4 export (WebCodecs via roto-export-mp4.js, native bridge fallback) ----
  var webMp4Abort = null;

  function exAudioClipsForExport(fps) {
    var clips = window.AU && window.AU.clips;
    if (!clips || !clips.length) return [];
    var out = [];
    for (var ci = 0; ci < clips.length; ci++) {
      var c = clips[ci];
      if (!c || !c.buf) continue;
      var inS = Math.max(0, +c.in || 0);
      var outS = Math.min(+c.buf.duration || 0, +c.out || 0);
      var dur = outS - inS;
      if (dur <= 0) continue;
      out.push({
        buffer: c.buf,
        startTimeSec: Math.max(0, +c.start || 0),
        offsetSec: inS,
        durationSec: dur,
        volume: 1.0
      });
    }
    return out;
  }

  async function exRenderFrameToProject(ctx, frameIndex, o) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = "none";
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, PROJECT.w, PROJECT.h);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PROJECT.w, PROJECT.h);

    var ref = await exRefImage(frameIndex, o);
    if (ref) {
      ctx.globalAlpha = RV.opacity / 100;
      var f = [];
      if (RV.brightness !== 100) f.push("brightness(" + RV.brightness / 100 + ")");
      if (RV.saturation < 100) f.push("saturate(" + RV.saturation / 100 + ")");
      ctx.filter = f.join(" ") || "none";
      ctx.drawImage(ref, 0, 0, PROJECT.w, PROJECT.h);
      ctx.filter = "none";
      ctx.globalAlpha = 1;
    }

      if (frameIndex === cur) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(liveComposite(), 0, 0, PROJECT.w, PROJECT.h);
        ShapeEd.paintLive(ctx);
      } else {
        var d = frames[frameIndex];
        if (d) {
          exTmp.width = d.width; exTmp.height = d.height;
          exTmp.getContext("2d").putImageData(getFlat(d), 0, 0);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(exTmp, 0, 0, PROJECT.w, PROJECT.h);
          ShapeEd.paint(ctx, d);
        }
      }
    if (o && o.sharpen) exSharpen(ctx, PROJECT.w, PROJECT.h);
  }

  async function exportWebCodecsMp4(o, n, fps) {
    if (typeof window.exportAnimationMP4WithAudio !== "function") {
      throw new Error("WebCodecs MP4 exporter not available");
    }
    var realW = PROJECT.w * 2, realH = PROJECT.h * 2, lm = /(\d+)\D+(\d+)/.exec(PROJECT.label || "");
    if (lm) { realW = +lm[1]; realH = +lm[2]; }
    var shortSide = Math.min(realW, realH), longSide = Math.max(realW, realH);
    var quality = "1080p";
    if (longSide >= 3840 || shortSide >= 2160) quality = "4k";
    else quality = "1080p";

    var abort = new AbortController();
    webMp4Abort = abort;
    exCancel = false;
    rtBusy("Encoding MP4...", 0, function () { exCancel = true; try { abort.abort(); } catch (e) {} });

    try {
      var result = await window.exportAnimationMP4WithAudio({
        quality: quality,
        fps: fps,
        totalFrames: n,
        projectWidth: PROJECT.w,
        projectHeight: PROJECT.h,
        isPro: true,
        audioClips: exAudioClipsForExport(fps),
        renderFrameToContext: function (ctx, frameIndex) {
          if (exCancel) { try { abort.abort(); } catch (e) {} }
          return exRenderFrameToProject(ctx, frameIndex, o);
        },
        onProgress: function (pct) {
          var p = Math.max(0, Math.min(100, +pct || 0));
          rtBusy(p >= 90 ? "Adding audio..." : "Encoding MP4...", p / 100, function () { exCancel = true; try { abort.abort(); } catch (e) {} });
        },
        onWarning: function (msg) { if (msg && typeof rtToast === "function") rtToast(String(msg), 4200); },
        signal: abort.signal
      });
      var msg = "Exported " + result.quality;
      if (result.quality !== quality) msg += " (requested " + quality + ")";
      rtToast(msg, 3600);
      return result.filename || ("animation_" + result.quality + "_" + fps + "fps.mp4");
    } finally {
      webMp4Abort = null;
    }
  }

  // Native bridge fallback (older WebViews / no WebCodecs)
  var AUDIO_MIX_RATE = 48000, AUDIO_MIX_CHANNELS = 2, AUDIO_CHUNK_FRAMES = 16384;
  function audioWavHeader(dataBytes, sampleRate, channels) {
    var b = new Uint8Array(44), v = new DataView(b.buffer);
    function w(off, s) { for (var i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); }
    w(0, "RIFF"); v.setUint32(4, 36 + dataBytes, true); w(8, "WAVE");
    w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true);
    v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * channels * 2, true);
    v.setUint16(32, channels * 2, true); v.setUint16(34, 16, true);
    w(36, "data"); v.setUint32(40, dataBytes, true);
    return b;
  }
  function mixAudioChunk(clips, startFrame, frameCount, sampleRate) {
    var n = Math.max(0, Math.floor(frameCount)), out = new Float32Array(n * AUDIO_MIX_CHANNELS);
    if (!n) return out;
    var t0 = startFrame / sampleRate, t1 = (startFrame + n) / sampleRate;
    for (var ci = 0; ci < clips.length; ci++) {
      var c = clips[ci], buf = c && c.buf;
      if (!buf || !buf.length) continue;
      var inS = Math.max(0, +c.in || 0), outS = Math.min(buf.duration, +c.out || 0);
      var cStart = Math.max(0, +c.start || 0), cLen = outS - inS;
      if (cLen <= 0) continue;
      var cEnd = cStart + cLen;
      var ovStart = Math.max(cStart, t0), ovEnd = Math.min(cEnd, t1);
      if (ovEnd <= ovStart) continue;
      var first = Math.max(0, Math.ceil((ovStart - t0) * sampleRate - 1e-7));
      var last = Math.min(n, Math.ceil((ovEnd - t0) * sampleRate - 1e-7));
      var srcRate = buf.sampleRate || sampleRate;
      var ch0 = buf.getChannelData(0);
      var ch1 = (buf.numberOfChannels > 1) ? buf.getChannelData(1) : ch0;
      for (var k = first; k < last; k++) {
        var pos = (inS + ((startFrame + k) / sampleRate - cStart)) * srcRate;
        if (pos < 0 || pos >= ch0.length) continue;
        var i0 = Math.floor(pos), i1 = Math.min(ch0.length - 1, i0 + 1), f = pos - i0;
        out[k * 2] += ch0[i0] + (ch0[i1] - ch0[i0]) * f;
        out[k * 2 + 1] += ch1[i0] + (ch1[i1] - ch1[i0]) * f;
      }
    }
    for (var j = 0; j < out.length; j++) {
      var s = out[j];
      out[j] = s > 1 ? 1 : (s < -1 ? -1 : s);
    }
    return out;
  }
  function audioPcm16(mix) {
    var b = new Uint8Array(mix.length * 2), v = new DataView(b.buffer);
    for (var i = 0; i < mix.length; i++) {
      var s = mix[i] < 0 ? mix[i] * 32768 : mix[i] * 32767;
      v.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(s))), true);
    }
    return b;
  }
  function audioBase64(bytes) {
    var s = "";
    for (var i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return btoa(s);
  }
  async function writeAudioToNative(N, id, duration, onProgress) {
    var clips = window.AU && window.AU.clips;
    if (!clips || !clips.length) return false;
    var sr = AUDIO_MIX_RATE, total = Math.max(0, Math.round(duration * sr));
    if (!total) return false;
    if (!N.beginVideoAudio(id)) throw new Error("the video encoder would not start audio");
    if (!N.writeVideoAudio(id, audioBase64(audioWavHeader(total * AUDIO_MIX_CHANNELS * 2, sr, AUDIO_MIX_CHANNELS)))) {
      throw new Error("the video encoder rejected the audio header");
    }
    for (var start = 0; start < total; start += AUDIO_CHUNK_FRAMES) {
      if (exCancel) throw new Error("export cancelled");
      var n = Math.min(AUDIO_CHUNK_FRAMES, total - start);
      var pcm = audioPcm16(mixAudioChunk(clips, start, n, sr));
      if (!N.writeVideoAudio(id, audioBase64(pcm))) throw new Error("the video encoder rejected the audio");
      if (onProgress) onProgress((start + n) / total);
      await sleep(0);
    }
    if (!N.endVideoAudio(id)) throw new Error("the video encoder could not finish the audio");
    return true;
  }
  async function exportNativeVideo(o, ec, x, W, H, n, fps, base) {
    var N = window.RotoNative;
    if (!N || typeof N.beginVideoExport !== "function") throw new Error("native video export is not available");
    var id = N.beginVideoExport(base + ".mp4", W, H, fps);
    if (!id) throw new Error("the phone would not start the video encoder");
    try {
      for (var i = 0; i < n; i++) {
        if (exCancel) { N.cancelVideoExport(id); return ""; }
        await exFrame(x, i, W, H, o, true);
        var data = ec.toDataURL("image/jpeg", 0.92);
        var b64 = data.slice(data.indexOf(",") + 1);
        if (!N.addVideoFrame(id, b64)) throw new Error("the video encoder rejected frame " + (i + 1));
        rtBusy("Encoding MP4...", (i + 1) / n, function () { exCancel = true; });
        await sleep(0);
      }
      if (exCancel) { N.cancelVideoExport(id); return ""; }
      var hadAudio = await writeAudioToNative(N, id, n / fps, function (p) {
        rtBusy("Adding audio...", p, function () { exCancel = true; });
      });
      if (exCancel) { N.cancelVideoExport(id); return ""; }
      var raw = N.finishVideoExport(id), res = {};
      try { res = JSON.parse(raw || "{}"); } catch (e) {}
      if (!res.ok) throw new Error(res.error || "video export failed");
      if (hadAudio && res.audio === "none" && res.audioError && typeof rtToast === "function") {
        rtToast("Exported without sound: " + res.audioError, 5200);
      }
      return res.path || ("Downloads/Rotostudio/" + base + ".mp4");
    } catch (e) {
      try { N.cancelVideoExport(id); } catch (_) {}
      throw e;
    }
  }

  window.rotoExport = async function (o) {
    lassoFlush();
    ShapeEd.flushColor();
    var fmt = o.format, n = frames.length, fps = Math.max(1, projectFps), still = o.mode === "Sketch" || n === 1;
    var base = "rotostudio-" + String(o.mode || "animation").toLowerCase(), sz = exSize(fmt), W = sz.W, H = sz.H;
    exCancel = false; exWhere = ""; exRefCache.clear();
    rtBusy("Exporting " + (fmt === "PNG" && !still ? "PNG frames" : fmt) + "...", 0, function () { exCancel = true; if (webMp4Abort) { try { webMp4Abort.abort(); } catch (e) {} } });
    try {
      var ec = document.createElement("canvas"); ec.width = W; ec.height = H;
      var x = ec.getContext("2d", { willReadFrequently: fmt === "GIF" });
      if (fmt === "PNG") {
        if (still) {
          await exFrame(x, o.mode === "Sketch" ? 0 : cur, W, H, o, !!o.withReference);
          exWhere = await saveBlob(await toBlob(ec, "image/png"), base + ".png");
        } else {
          var files = [], pad = String(n).length;
          for (var i = 0; i < n; i++) {
            if (exCancel) break;
            await exFrame(x, i, W, H, o, !!o.withReference);
            var b = await toBlob(ec, "image/png");
            files.push({ name: base + "_" + String(i + 1).padStart(Math.max(3, pad), "0") + ".png", data: new Uint8Array(await b.arrayBuffer()) });
            rtBusy("Exporting PNG frames...", (i + 1) / n, function () { exCancel = true; });
            await sleep(0);
          }
          if (!exCancel) exWhere = await saveBlob(zipStore(files), base + "_frames.zip");
        }
      } else if (fmt === "GIF") {
        var blob = await makeGif(W, H, n, fps, async function (i) {
          await exFrame(x, i, W, H, o, true);
          return x.getImageData(0, 0, W, H).data;
        }, function (p) { rtBusy("Exporting GIF...", p, function () { exCancel = true; }); });
        if (blob && !exCancel) exWhere = await saveBlob(blob, base + ".gif");
      } else if (fmt === "MP4") {
        try {
          exWhere = await exportWebCodecsMp4(o, n, fps);
        } catch (we) {
          if (exCancel || (we && (we.name === "AbortError" || /cancel/i.test(String(we.message || we))))) throw we;
          if (window.RotoNative && typeof window.RotoNative.beginVideoExport === "function") {
            rtToast("WebCodecs export unavailable, using native encoder.", 3200);
            exCancel = false; exRefCache.clear();
            exWhere = await exportNativeVideo(o, ec, x, W, H, n, fps, base);
          } else {
            throw we;
          }
        }
      } else {
        throw new Error("unknown export format: " + fmt);
      }
      rtBusyOff();
      if (!exCancel && exWhere && fmt !== "MP4") rtToast("Saved to " + exWhere, 2600);
    } catch (e) {
      rtBusyOff();
      if (exCancel || (e && (e.name === "AbortError" || /cancel/i.test(String(e.message || e))))) {
        rtToast("Export cancelled", 1800);
      } else {
        rtToast("Export failed: " + ((e && e.message) || "unknown error"), 5200);
      }
    } finally {
      webMp4Abort = null;
    }
  };

  // ---- the one Back path for Android, the web UI and in-app arrows ----
  // Returns true when the page handled Back, false only on Home so Android
  // can finish the activity.
  function rotoById(id) { return document.getElementById(id); }
  function rotoHasOpen(id) {
    var el = rotoById(id);
    return !!(el && el.classList.contains("open"));
  }
  function rotoClick(id) {
    var el = rotoById(id);
    if (!el) return false;
    el.click();
    return true;
  }
  function rotoCancelExport() {
    var box = rotoById("exportOverlay");
    if (!box || box.style.display === "none") return false;
    var cancel = rotoById("exportCancel");
    if (cancel && cancel.style.display !== "none") cancel.click();
    return true;
  }
  window.rotoBack = function () {
    if (rotoCancelExport()) return true;

    var imp = rotoById("rtImport");
    if (imp && imp.classList.contains("show")) {
      rotoClick("riCancel");
      return true;
    }

    var profile = rotoById("profileScreen");
    if (profile && profile.classList.contains("pf-open")) {
      if (typeof window.rotoProfileBack === "function") window.rotoProfileBack();
      else profile.classList.remove("pf-open");
      return true;
    }

    var settings = rotoById("settings");
    if (settings && settings.classList.contains("open")) {
      var settingsBack = settings.querySelector('[data-goto="home"]');
      if (settingsBack) settingsBack.click();
      else settings.classList.remove("open");
      return true;
    }

    var audio = rotoById("audioScreen");
    if (audio && audio.classList.contains("open")) {
      rotoClick("auClose");
      return true;
    }

    if (rotoHasOpen("orientSheet")) { rotoById("orientSheet").classList.remove("open"); return true; }
    if (rotoHasOpen("grpSheet")) { rotoById("grpSheet").classList.remove("open"); return true; }

    if (rotoHasOpen("picker")) {
      if (typeof closePicker === "function") closePicker();
      else rotoById("picker").classList.remove("open");
      return true;
    }
    if (rotoHasOpen("layersPanel") || rotoHasOpen("onionPanel")) {
      if (typeof sheetClose === "function") sheetClose();
      else {
        rotoById("layersPanel").classList.remove("open");
        rotoById("onionPanel").classList.remove("open");
      }
      return true;
    }
    var panels = ["toolOpts", "tweenPanel", "groupPanel", "videoPanel", "exportPanel", "gridPanel"];
    for (var i = 0; i < panels.length; i++) {
      if (rotoHasOpen(panels[i])) { rotoById(panels[i]).classList.remove("open"); return true; }
    }
    if (rotoHasOpen("settingsMenu")) { rotoById("settingsMenu").classList.remove("open"); return true; }
    if (rotoHasOpen("toolbox") || rotoHasOpen("shapes") || rotoHasOpen("brushes")) {
      if (typeof closeFlyouts === "function") closeFlyouts();
      else {
        rotoById("toolbox").classList.remove("open");
        rotoById("shapes").classList.remove("open");
        rotoById("brushes").classList.remove("open");
      }
      return true;
    }

    var home = rotoById("home");
    if (home && home.classList.contains("hidden")) {
      if (typeof showHome === "function") showHome();
      return true;
    }

    var pcView = document.querySelector(".pc-view.active");
    if (pcView && pcView.getAttribute("data-pc-view") !== "home") {
      var pcHome = document.querySelector('.pc-nav-item[data-pc-nav="home"]');
      if (pcHome) pcHome.click();
      return true;
    }

    return false;
  };
})();
