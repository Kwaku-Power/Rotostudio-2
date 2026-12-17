// ==========================================
// ROTOSTUDIO PRODUCTION IMPORT PIPELINE (Release 1.0.2)
//
// The clean importVideo() surface the editor calls. This is the production
// glue EXTRACTED from the import harness page (index-import.html +
// import-harness.js), not a rewrite: the frame extraction, audio slicing,
// storage writes, progress reporting and error handling themselves live in
// RotoVideoImporter.js + RotoStorage.js, which this file drives with the
// app's production defaults. The pieces moved here from the harness page are:
//   - the auto capture-mode decision (RotoWebCaps + RotoChooseMode, Build 15)
//   - the project-id registration the editor's export reads back
//     (rememberProject / rotoImportTest.projects, same key the harness used)
//   - the production defaults the harness exposed as experiment dropdowns:
//     1280 long side, 0.7 JPEG, auto capture, pipeline off
// The harness page stays in the repo until the new flow is verified on
// device; nothing in the app links to it any more.
//
// Classic script on purpose, same as the rest of the shipped JS.
// ==========================================

(function (root) {
  "use strict";

  // Moved verbatim in spirit from import-harness.js: the ids of the projects
  // this app creates, newest last. roto-export.js reads the SAME key for
  // with-video export, so the two files must agree.
  var PROJECT_KEY = "rotoImportTest.projects";

  function lsGet(key) {
    if (typeof localStorage === "undefined" || !localStorage) return null;
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function lsSet(key, value) {
    if (typeof localStorage === "undefined" || !localStorage) return;
    try { localStorage.setItem(key, value); } catch (e) {}
  }

  function loadArray(key) {
    var raw = lsGet(key);
    if (!raw) return [];
    try {
      var v = JSON.parse(raw);
      return Object.prototype.toString.call(v) === "[object Array]" ? v : [];
    } catch (e) { return []; }
  }

  // Moved from import-harness.js (rememberProject): record that this app
  // created a project, newest last, without duplicates.
  function rememberProject(id) {
    var ids = loadArray(PROJECT_KEY);
    for (var i = 0; i < ids.length; i++) {
      if (ids[i] === id) return;
    }
    ids.push(String(id));
    lsSet(PROJECT_KEY, JSON.stringify(ids));
  }

  // Moved from import-harness.js (Build 15): what this WebView can do, read
  // from the page's own probe and nothing else.
  function RotoWebCaps() {
    var rvfc = typeof HTMLVideoElement !== "undefined" && HTMLVideoElement.prototype &&
      "requestVideoFrameCallback" in HTMLVideoElement.prototype;
    return {
      rvfc: rvfc === true,
      createImageBitmap: typeof createImageBitmap === "function"
    };
  }

  // Moved from import-harness.js (Build 15): auto mode's whole decision.
  function RotoChooseMode(caps) {
    if (!caps) return "seek";
    return (caps.rvfc === true && caps.createImageBitmap === true) ? "play" : "seek";
  }

  // The fps the importer accepts is exactly [12, 15] (validateFps). The
  // editor's wheel also offers 13 and 14; rather than rewrite the importer's
  // rule, say so in the app's words.
  function friendlyError(err) {
    var msg = (err && err.message) ? err.message : "Import failed.";
    if (msg.indexOf("Invalid FPS") === 0) {
      return new Error("Rotoscope imports at 12 or 15 fps. Pick one of those and try again.");
    }
    if (msg.indexOf("Invalid JPEG quality") === 0) {
      return new Error("This build cannot import at that quality.");
    }
    return new Error(msg);
  }

  // -----------------------------------------------
  // importVideo(file, { fps, onProgress, cropStart, cropEnd, ... })
  //   Resolves { meta, storage, importer, note } where meta is the
  //   RotoStorage project record (status "ready"). The crop window is passed
  //   through to the importer, which extracts only those seconds and cuts the
  //   audio to the same range. Rejects with a friendly Error; the original
  //   stays on err.cause.
  // -----------------------------------------------
  function RotoImportVideo(file, opts) {
    opts = opts || {};
    if (!file) {
      return Promise.reject(new Error("No video was chosen."));
    }
    if (typeof RotoStorage !== "function" || typeof RotoVideoImporter !== "function") {
      return Promise.reject(new Error("The import pipeline did not load."));
    }

    // Production defaults (the harness page's experiment dropdowns, pinned):
    var fps = (opts.fps === 12 || opts.fps === 15) ? opts.fps : 15;
    var longSide = [720, 960, 1280, 1920].indexOf(opts.longSide) !== -1 ? opts.longSide : 1280;
    var jpegQuality = (typeof opts.jpegQuality === "number") ? opts.jpegQuality : 0.7;
    var importMode = (opts.importMode === "seek" || opts.importMode === "play")
      ? opts.importMode
      : RotoChooseMode(RotoWebCaps());
    var pipeline = opts.pipeline === true;
    var onProgress = (typeof opts.onProgress === "function") ? opts.onProgress : null;
    var onImporter = (typeof opts.onImporter === "function") ? opts.onImporter : null;

    var storage = new RotoStorage();
    var importer = null;

    var options = {
      longSide: longSide,
      jpegQuality: jpegQuality,
      importMode: importMode,
      pipeline: pipeline
    };
    if (typeof opts.cropStart === "number" && isFinite(opts.cropStart)) {
      options.cropStart = opts.cropStart;
    }
    if (typeof opts.cropEnd === "number" && isFinite(opts.cropEnd)) {
      options.cropEnd = opts.cropEnd;
    }

    return storage.init().then(function () {
      importer = new RotoVideoImporter(storage, options);
      if (onImporter) onImporter(importer);
      return importer.importVideo(file, fps, onProgress);
    }).then(function (meta) {
      rememberProject(meta.id);
      return { meta: meta, storage: storage, importer: importer, note: null };
    }, function (err) {
      if (err && err.cancelled) throw err;
      var friendly = friendlyError(err);
      friendly.cause = err;
      throw friendly;
    });
  }

  RotoImportVideo.PROJECT_KEY = PROJECT_KEY;
  RotoImportVideo.RotoWebCaps = RotoWebCaps;
  RotoImportVideo.RotoChooseMode = RotoChooseMode;

  root.RotoImportVideo = RotoImportVideo;
  if (typeof module !== "undefined" && module.exports) module.exports = RotoImportVideo;
})(typeof window !== "undefined" ? window : this);
