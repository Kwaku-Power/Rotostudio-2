// ==========================================
// ROTOSTUDIO PNG EXPORT (build 18)
// ==========================================
// Exports every frame of the editor's project as PNGs in one store-only ZIP
// (plain JS: a CRC32 and three record types, no libraries), either as the
// drawing alone (transparent PNGs) or with the imported reference frame
// composited underneath at full opacity, exactly the pixels the editor's
// offscreen composite holds for that frame. The ZIP lands in the phone's
// Download folder through the page's RotoDownloads bridge (MainActivity).
// Cancel or failure aborts any partial save, so no half-written file is left
// behind.
//
// Classic script on purpose: ES modules are blocked over file:// in a
// WebView, and the whole file stays inside the Chrome 55 syntax floor.
// ==========================================

(function (root) {
  "use strict";

  // Step A: wall-clock stage timings for the export readout. performance.now()
  // is preferred (it is monotonic and high-resolution); Date.now() is the
  // fallback for the bare-Node harness and old WebViews.
  function nowMs() {
    if (typeof performance !== "undefined" && performance &&
        typeof performance.now === "function") {
      return performance.now();
    }
    return Date.now();
  }

  // --- CRC32 (the IEEE polynomial, table built once) ---

  var crcTable = null;

  function crcTableOnce() {
    if (crcTable) return crcTable;
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[n] = c >>> 0;
    }
    crcTable = table;
    return table;
  }

  function RotoZipCrc32(bytes) {
    var table = crcTableOnce();
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) {
      c = table[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  // ASCII is enough for every name this file ever makes (frame_0001.png,
  // rotostudio_export.zip), but a small UTF-8 encoder keeps the ZIP honest
  // if a name ever carries more.
  function utf8Bytes(s) {
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
      } else {
        out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
      }
    }
    return new Uint8Array(out);
  }

  function concatBytes(parts) {
    var total = 0;
    var i;
    for (i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total);
    var at = 0;
    for (i = 0; i < parts.length; i++) {
      out.set(parts[i], at);
      at += parts[i].length;
    }
    return out;
  }

  // --- The ZIP itself: store-only (method 0), one local header per file,
  // one central directory, one end-of-central-directory record. ---
  function RotoZipStoreBuild(entries) {
    var localParts = [];
    var centralParts = [];
    var offset = 0;
    var i;
    for (i = 0; i < entries.length; i++) {
      var nameBytes = utf8Bytes(entries[i].name);
      var data = entries[i].data;
      var crc = RotoZipCrc32(data);

      var lh = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);   // version needed
      lv.setUint16(6, 0, true);    // flags
      lv.setUint16(8, 0, true);    // method: store
      lv.setUint16(10, 0, true);   // mod time
      lv.setUint16(12, 0, true);   // mod date
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);   // extra length
      lh.set(nameBytes, 30);
      localParts.push(lh);
      localParts.push(data);

      var ch = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);   // version made by
      cv.setUint16(6, 20, true);   // version needed
      cv.setUint16(8, 0, true);    // flags
      cv.setUint16(10, 0, true);   // method
      cv.setUint16(12, 0, true);   // mod time
      cv.setUint16(14, 0, true);   // mod date
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);   // extra
      cv.setUint16(32, 0, true);   // comment
      cv.setUint16(34, 0, true);   // disk start
      cv.setUint16(36, 0, true);   // internal attributes
      cv.setUint32(38, 0, true);   // external attributes
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centralParts.push(ch);

      offset += lh.length + data.length;
    }

    var centralSize = 0;
    for (i = 0; i < centralParts.length; i++) centralSize += centralParts[i].length;

    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);                        // this disk
    ev.setUint16(6, 0, true);                        // disk with cd
    ev.setUint16(8, entries.length, true);           // entries on this disk
    ev.setUint16(10, entries.length, true);          // entries total
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);                  // cd offset
    ev.setUint16(20, 0, true);                       // comment length

    return concatBytes(localParts.concat(centralParts, [eocd]));
  }

  // --- Fast PNG encoding (Step B) ---
  // A minimal PNG writer: one IDAT, filter 0 rows, RGB when every pixel is
  // opaque and RGBA otherwise. CompressionStream("deflate") is used when the
  // WebView has it; otherwise the same zlib stream is written with stored
  // (uncompressed) deflate blocks, which is larger but valid.

  var PNG_CRC = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[n] = c >>> 0;
    }
    return t;
  })();

  function pngChunk(type, data) {
    var out = new Uint8Array(12 + data.length);
    var dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (var i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    var c = 0xFFFFFFFF;
    for (var j = 4; j < 8 + data.length; j++) {
      c = PNG_CRC[(c ^ out[j]) & 255] ^ (c >>> 8);
    }
    dv.setUint32(8 + data.length, (c ^ 0xFFFFFFFF) >>> 0);
    return out;
  }

  function zlibStored(raw) {
    var nb = Math.ceil(raw.length / 65535) || 1;
    var out = new Uint8Array(2 + raw.length + nb * 5 + 4);
    out[0] = 0x78;
    out[1] = 0x01;
    var o = 2;
    var a = 1;
    var b = 0;
    for (var p = 0; p < raw.length || p === 0; p += 65535) {
      var n = Math.min(65535, raw.length - p);
      var last = (p + n >= raw.length) ? 1 : 0;
      out[o++] = last;
      out[o++] = n & 255;
      out[o++] = n >> 8;
      out[o++] = ~n & 255;
      out[o++] = (~n >> 8) & 255;
      out.set(raw.subarray(p, p + n), o);
      o += n;
      if (last) break;
    }
    for (var i = 0; i < raw.length; i++) {
      a = (a + raw[i]) % 65521;
      b = (b + a) % 65521;
    }
    out[o++] = b >> 8;
    out[o++] = b & 255;
    out[o++] = a >> 8;
    out[o++] = a & 255;
    return out.subarray(0, o);
  }

  function readStreamAll(readable) {
    var reader = readable.getReader();
    var parts = [];
    var len = 0;
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) {
          var out = new Uint8Array(len);
          var o = 0;
          for (var i = 0; i < parts.length; i++) {
            out.set(parts[i], o);
            o += parts[i].length;
          }
          return out;
        }
        parts.push(r.value);
        len += r.value.length;
        return pump();
      });
    }
    return pump();
  }

  function zlibDeflate(raw) {
    if (typeof CompressionStream === "function") {
      try {
        var cs = new CompressionStream("deflate");
        var writer = cs.writable.getWriter();
        var readPromise = readStreamAll(cs.readable);
        var writePromise = writer.write(raw).then(function () {
          return writer.close();
        });
        return Promise.all([writePromise, readPromise]).then(function (results) {
          return results[1];
        }, function () {
          return zlibStored(raw);
        });
      } catch (e) {
        // Fall through to the stored-block zlib stream.
      }
    }
    return Promise.resolve(zlibStored(raw));
  }

  function encodePngFast(imgData) {
    var w = imgData.width;
    var h = imgData.height;
    var px = imgData.data;
    var rgb = true;
    var i;
    for (i = 3; i < px.length; i += 4) {
      if (px[i] !== 255) {
        rgb = false;
        break;
      }
    }
    var bpp = rgb ? 3 : 4;
    var row = 1 + w * bpp;
    var raw = new Uint8Array(row * h);
    for (var y = 0; y < h; y++) {
      var o = y * row + 1;
      var s = y * w * 4;
      if (rgb) {
        for (var x = 0; x < w; x++, s += 4) {
          raw[o++] = px[s];
          raw[o++] = px[s + 1];
          raw[o++] = px[s + 2];
        }
      } else {
        raw.set(px.subarray(s, s + w * 4), o);
      }
    }
    return zlibDeflate(raw).then(function (idat) {
      var ihdr = new Uint8Array(13);
      var dv = new DataView(ihdr.buffer);
      dv.setUint32(0, w);
      dv.setUint32(4, h);
      ihdr[8] = 8;
      ihdr[9] = rgb ? 2 : 6;
      var parts = [
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk("IHDR", ihdr),
        pngChunk("IDAT", idat),
        pngChunk("IEND", new Uint8Array(0))
      ];
      var total = 0;
      for (var j = 0; j < parts.length; j++) total += parts[j].length;
      var out = new Uint8Array(total);
      var at = 0;
      for (var k = 0; k < parts.length; k++) {
        out.set(parts[k], at);
        at += parts[k].length;
      }
      return out;
    });
  }

  // --- Frame naming: frame_0001.png for project frame 0, one-based, 4 digits.
  function RotoExportFrameName(frameIndex) {
    var n = Math.floor(Number(frameIndex));
    if (!(n >= 0)) n = 0;
    var s = String(n + 1);
    while (s.length < 4) s = "0" + s;
    return "frame_" + s + ".png";
  }

  // --- Percent, the same shape the import overlay shows ("33% (8/24)").
  function RotoExportPercent(done, total) {
    var d = (typeof done === "number" && done === done && done > 0) ? Math.floor(done) : 0;
    var t = (typeof total === "number" && total === total && total > 0) ? Math.floor(total) : 0;
    if (t <= 0) return 0;
    var p = Math.round((d / t) * 100);
    if (p > 100) return 100;
    return p;
  }

  function RotoExportPercentLine(done, total) {
    var p = RotoExportPercent(done, total);
    var d = (typeof done === "number" && done === done && done > 0) ? Math.floor(done) : 0;
    var t = (typeof total === "number" && total === total && total > 0) ? Math.floor(total) : 0;
    if (t <= 0) return p + "%";
    return p + "% (" + d + "/" + t + ")";
  }

  // A project name is used as the export filename. Keep it readable but stop
  // path separators, control characters and the characters Android/Windows
  // reject from ever reaching the Downloads bridge.
  function RotoExportSafeName(name) {
    var s = String(name == null ? "" : name)
      .replace(/[\\/:*?"<>|\u0000-\u001F]/g, "-")
      .replace(/\s+/g, " ")
      .trim();
    s = s.replace(/[. ]+$/g, "");
    if (s.length > 64) s = s.slice(0, 64).replace(/[. ]+$/g, "");
    return s;
  }

  // --- The reference frames: the import page remembers the ids of the
  // projects it created in localStorage, newest last. The editor reads the
  // last one for "with video"; with no import, with-video simply exports the
  // drawing (the reference blob comes back null per frame). ---
  var PROJECT_KEY = "rotoImportTest.projects";

  function lastImportedProjectId() {
    try {
      if (typeof localStorage === "undefined" || !localStorage) return null;
      var raw = localStorage.getItem(PROJECT_KEY);
      if (!raw) return null;
      var v = JSON.parse(raw);
      if (Object.prototype.toString.call(v) !== "[object Array]" || !v.length) return null;
      return String(v[v.length - 1]);
    } catch (e) {
      return null;
    }
  }

  // --- Defaults that the browser provides and the tests inject. ---

  function defaultEncodePng(canvas, timing) {
    return new Promise(function (resolve, reject) {
      if (!canvas || typeof canvas.toBlob !== "function") {
        reject(new Error("no canvas.toBlob for PNG encoding"));
        return;
      }
      var toBlobStart = nowMs();
      canvas.toBlob(function (blob) {
        if (timing) {
          timing.splitEncode = true;
          timing.toBlobMs += nowMs() - toBlobStart;
        }
        if (!blob) {
          reject(new Error("toBlob returned no PNG"));
          return;
        }
        var arrayBufferStart = nowMs();
        blobToBytes(blob).then(function (bytes) {
          if (timing) timing.arrayBufferMs += nowMs() - arrayBufferStart;
          resolve(bytes);
        }, function (err) {
          if (timing) timing.arrayBufferMs += nowMs() - arrayBufferStart;
          reject(err);
        });
      }, "image/png");
    });
  }

  function blobToBytes(blob) {
    if (blob.arrayBuffer) return blob.arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(new Uint8Array(fr.result)); };
      fr.onerror = function () { reject(fr.error || new Error("read failed")); };
      fr.readAsArrayBuffer(blob);
    });
  }

  function loadRefImage(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try { URL.revokeObjectURL(url); } catch (e) {}
        resolve(img);
      };
      img.onerror = function () {
        try { URL.revokeObjectURL(url); } catch (e) {}
        reject(new Error("reference frame image failed"));
      };
      img.src = url;
    });
  }

  function defaultRefLoader(projectId, frameIndex) {
    if (!projectId) return Promise.resolve(null);
    var storage = root.RotoStorage ? new root.RotoStorage() : null;
    if (!storage) return Promise.resolve(null);
    return storage.init().then(function () {
      return storage.getFrameBlob(projectId, frameIndex);
    }).then(function (blob) {
      if (!blob) return null;
      return loadRefImage(blob);
    });
  }

  function bytesToBase64(bytes) {
    var bin = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      var sub = bytes.subarray(i, Math.min(i + chunk, bytes.length));
      for (var j = 0; j < sub.length; j++) bin += String.fromCharCode(sub[j]);
    }
    return btoa(bin);
  }

  function defaultSave(bytes, filename, timing) {
    var bridge = root.RotoDownloads;
    if (!bridge || typeof bridge.saveToDownloads !== "function") {
      return Promise.resolve(false);
    }
    try {
      var base64Start = nowMs();
      var b64 = bytesToBase64(bytes);
      if (timing) {
        timing.splitSave = true;
        timing.base64Ms += nowMs() - base64Start;
      }
      var bridgeStart = nowMs();
      var ok = bridge.saveToDownloads(filename, b64) === true;
      if (timing) timing.bridgeMs += nowMs() - bridgeStart;
      return Promise.resolve(ok);
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  // Video blobs go through the same RotoDownloads bridge, but as base64
  // chunks so a multi-megabyte MP4 never becomes one giant JS string plus one
  // giant Kotlin byte array. FileReader.readAsDataURL runs once; the native
  // side writes each chunk through a BufferedOutputStream. Older bridges that
  // only expose saveToDownloads still work through the fallback.
  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var FR = root.FileReader;
      if (!FR) {
        reject(new Error("FileReader is not available"));
        return;
      }
      var fr = new FR();
      fr.onload = function () {
        var s = String(fr.result || "");
        var comma = s.indexOf(",");
        resolve(comma >= 0 ? s.slice(comma + 1) : s);
      };
      fr.onerror = function () { reject(fr.error || new Error("read failed")); };
      fr.readAsDataURL(blob);
    });
  }

  function saveBase64Chunked(bridge, filename, b64, control) {
    if (!bridge ||
        typeof bridge.beginDownload !== "function" ||
        typeof bridge.writeDownload !== "function" ||
        typeof bridge.endDownload !== "function") {
      return null;
    }
    var token;
    try {
      token = bridge.beginDownload(filename);
    } catch (e) {
      return false;
    }
    if (!token) return false;
    if (control) control.token = token;
    function abort() {
      if (control && control.token !== token) return;
      if (typeof bridge.abortDownload === "function") {
        try { bridge.abortDownload(token); } catch (e) {}
      }
      if (control) control.token = null;
    }
    var chunk = 0x40000;                 // multiple of 4, so every slice decodes alone
    for (var i = 0; i < b64.length; i += chunk) {
      if (control && control.aborted) {
        abort();
        return false;
      }
      try {
        if (bridge.writeDownload(token, b64.slice(i, Math.min(i + chunk, b64.length))) !== true) {
          abort();
          return false;
        }
      } catch (e) {
        abort();
        return false;
      }
    }
    if (control && control.aborted) {
      abort();
      return false;
    }
    try {
      var ok = bridge.endDownload(token) === true;
      if (control) control.token = null;
      return ok;
    } catch (e) {
      abort();
      return false;
    }
  }

  function defaultSaveBlob(blob, filename, timing, control) {
    var bridge = root.RotoDownloads;
    if (!bridge) return Promise.resolve(false);
    if (control && control.aborted) return Promise.resolve(false);
    var canChunk = typeof bridge.beginDownload === "function" &&
      typeof bridge.writeDownload === "function" &&
      typeof bridge.endDownload === "function";
    if (!canChunk && typeof bridge.saveToDownloads !== "function") {
      return Promise.resolve(false);
    }
    var base64Start = nowMs();
    return blobToBase64(blob).then(function (b64) {
      if (control && control.aborted) return false;
      if (timing) {
        timing.splitSave = true;
        timing.base64Ms += nowMs() - base64Start;
      }
      var bridgeStart = nowMs();
      var ok = saveBase64Chunked(bridge, filename, b64, control);
      if (ok === null) {
        if (control && control.aborted) ok = false;
        else ok = bridge.saveToDownloads(filename, b64) === true;
      }
      if (timing) timing.bridgeMs += nowMs() - bridgeStart;
      return ok;
    }, function () {
      return false;
    });
  }

  function encodePngFastFromContext(ctx, w, h) {
    return new Promise(function (resolve, reject) {
      var getStart = nowMs();
      var imgData;
      try {
        imgData = ctx.getImageData(0, 0, w, h);
      } catch (e) {
        reject(e);
        return;
      }
      var getMs = nowMs() - getStart;
      var encodeStart = nowMs();
      var encoded;
      try {
        encoded = encodePngFast(imgData);
      } catch (e) {
        reject(e);
        return;
      }
      encoded.then(function (bytes) {
        var encodeMs = nowMs() - encodeStart;
        resolve({
          bytes: bytes,
          getMs: getMs,
          encodeMs: encodeMs,
          totalMs: getMs + encodeMs
        });
      }, reject);
    });
  }

  function encodePngBlobFromCanvas(canvas) {
    var timing = { toBlobMs: 0, arrayBufferMs: 0, splitEncode: false };
    var started = nowMs();
    return defaultEncodePng(canvas, timing).then(function (bytes) {
      return {
        bytes: bytes,
        totalMs: nowMs() - started,
        toBlobMs: timing.toBlobMs,
        arrayBufferMs: timing.arrayBufferMs
      };
    });
  }

  function autotunePng(ctx, canvas, w, h) {
    return encodePngFastFromContext(ctx, w, h).then(function (fast) {
      return encodePngBlobFromCanvas(canvas).then(function (blob) {
        var useFast = fast.totalMs <= blob.totalMs;
        return {
          path: useFast ? "pngFast" : "toBlob",
          bytes: useFast ? fast.bytes : blob.bytes,
          fastMs: fast.totalMs,
          blobMs: blob.totalMs,
          getMs: fast.getMs,
          encodeMs: fast.encodeMs,
          toBlobMs: blob.toBlobMs,
          arrayBufferMs: blob.arrayBufferMs
        };
      }, function () {
        return {
          path: "pngFast",
          bytes: fast.bytes,
          fastMs: fast.totalMs,
          blobMs: null,
          getMs: fast.getMs,
          encodeMs: fast.encodeMs,
          toBlobMs: 0,
          arrayBufferMs: 0
        };
      });
    }, function () {
      return encodePngBlobFromCanvas(canvas).then(function (blob) {
        return {
          path: "toBlob",
          bytes: blob.bytes,
          fastMs: null,
          blobMs: blob.totalMs,
          getMs: 0,
          encodeMs: 0,
          toBlobMs: blob.toBlobMs,
          arrayBufferMs: blob.arrayBufferMs
        };
      }, function () {
        throw new Error("PNG encoding failed");
      });
    });
  }

  // One message, three places (show, reset after success, reset after
  // failure): a single constant so a wording change is one edit.
  var EXPORT_MESSAGE = "exporting, please don't close the app";

  // --- The overlay: same look as the import overlay (the stylesheet carries
  // it), driven straight from the markup's ids. ---
  function $(id) {
    return (typeof document !== "undefined" && document.getElementById)
      ? document.getElementById(id) : null;
  }

  function overlayShow() {
    var box = $("exportOverlay");
    if (box) box.style.display = "flex";
    setPercent(0, 0);
  }

  function overlayHide() {
    var box = $("exportOverlay");
    if (box) box.style.display = "none";
  }

  function setPercent(done, total) {
    var el = $("exportPercent");
    if (el) el.textContent = RotoExportPercentLine(done, total);
  }

  function setMessage(text) {
    var el = $("exportMessage");
    if (el) el.textContent = text;
  }

  // --- The run itself. ---
  // opts:
  //   engine, project   the editor's own (its offscreenCanvas IS the drawing
  //                     composite at project.width x project.height)
  //   mode              "drawing" (default) or "with-video"
  //   encodePng(canvas, timing) -> Promise<Uint8Array>   (tests inject)
  //   refLoader(id, i)  -> Promise<Image|null>           (tests inject)
  //   save(bytes, name, timing) -> Promise<boolean>      (tests inject)
  //   yieldFn()         -> Promise                       (tests inject for speed)
  function RotoExportRun(opts) {
    opts = opts || {};
    var engine = opts.engine;
    var project = opts.project;
    if (!engine || !project) return Promise.reject(new Error("no engine or project"));
    var mode = (opts.mode === "with-video") ? "with-video" : "drawing";
    var customEncode = (typeof opts.encodePng === "function") ? opts.encodePng : null;
    var refLoader = opts.refLoader || defaultRefLoader;
    var save = opts.save || defaultSave;
    var yieldFn = opts.yieldFn || function () {
      return new Promise(function (resolve) { setTimeout(resolve, 0); });
    };

    var cancelled = false;
    var cancelBtn = $("exportCancel");
    function onCancel() { cancelled = true; }
    if (cancelBtn) cancelBtn.onclick = onCancel;

    var w = Math.max(1, Math.floor(project.width));
    var h = Math.max(1, Math.floor(project.height));
    var total = Math.max(0, Math.floor(project.frameCount));
    var projectId = (mode === "with-video") ? lastImportedProjectId() : null;
    var entries = [];
    var timing = {
      format: "PNG-ZIP",
      width: w,
      height: h,
      frames: total,
      totalMs: 0,
      drawMs: 0,
      getImageDataMs: 0,
      pngEncodeMs: 0,
      toBlobMs: 0,
      arrayBufferMs: 0,
      zipMs: 0,
      saveMs: 0,
      base64Ms: 0,
      bridgeMs: 0,
      pngPath: "none",
      autotuneFastMs: null,
      autotuneBlobMs: null,
      autotunePath: null,
      autotuneNote: "",
      splitSave: false
    };
    if (customEncode) {
      timing.pngPath = "custom";
      timing.autotuneNote = "not run (custom encoder)";
    }
    var started = nowMs();

    // Transparent PNGs: the engine's background fill and the onion skins are
    // preview aids, not drawing. Both are put back on the way out either way
    // the run ends.
    var savedBackground = engine.background;
    var savedOnion = engine.onionSkinEnabled;
    engine.background = null;
    engine.onionSkinEnabled = false;

    var tmpCanvas = null;
    var tmpCtx = null;
    if (typeof document !== "undefined" && document.createElement) {
      tmpCanvas = document.createElement("canvas");
      tmpCanvas.width = w;
      tmpCanvas.height = h;
      tmpCtx = tmpCanvas.getContext("2d", { willReadFrequently: true });
    }

    function encodeFrame(frame) {
      if (customEncode) {
        var customStart = nowMs();
        return customEncode(tmpCanvas, timing).then(function (bytes) {
          timing.pngEncodeMs += nowMs() - customStart;
          return bytes;
        }, function (err) {
          timing.pngEncodeMs += nowMs() - customStart;
          throw err;
        });
      }
      if (frame === 0) {
        return autotunePng(tmpCtx, tmpCanvas, w, h).then(function (res) {
          timing.pngPath = res.path;
          timing.autotunePath = res.path;
          timing.autotuneFastMs = res.fastMs;
          timing.autotuneBlobMs = res.blobMs;
          if (res.path === "pngFast") {
            timing.getImageDataMs += res.getMs;
            timing.pngEncodeMs += res.encodeMs;
          } else {
            timing.toBlobMs += res.toBlobMs;
            timing.arrayBufferMs += res.arrayBufferMs;
            timing.pngEncodeMs += res.toBlobMs + res.arrayBufferMs;
          }
          return res.bytes;
        });
      }
      if (timing.pngPath === "pngFast") {
        return encodePngFastFromContext(tmpCtx, w, h).then(function (res) {
          timing.getImageDataMs += res.getMs;
          timing.pngEncodeMs += res.encodeMs;
          return res.bytes;
        });
      }
      return encodePngBlobFromCanvas(tmpCanvas).then(function (res) {
        timing.toBlobMs += res.toBlobMs;
        timing.arrayBufferMs += res.arrayBufferMs;
        timing.pngEncodeMs += res.totalMs;
        return res.bytes;
      });
    }

    function restore() {
      engine.background = savedBackground;
      engine.onionSkinEnabled = savedOnion;
      if (cancelBtn) cancelBtn.onclick = null;
      // Put the editor's own frame back on screen.
      try { engine._render(project.currentFrameIndex); } catch (e) {}
    }

    overlayShow();
    setMessage(EXPORT_MESSAGE);

    var chain = Promise.resolve();
    var i;
    for (i = 0; i < total; i++) {
      (function (frame) {
        chain = chain.then(function () {
          if (cancelled) {
            var err = new Error("export cancelled");
            err.cancelled = true;
            throw err;
          }
          var drawStart = nowMs();
          engine._render(frame);
          if (!tmpCtx) throw new Error("no 2d context for export");
          tmpCtx.setTransform(1, 0, 0, 1, 0, 0);
          tmpCtx.globalCompositeOperation = "source-over";
          tmpCtx.globalAlpha = 1;
          tmpCtx.clearRect(0, 0, w, h);
          var refStep;
          if (mode === "with-video" && projectId) {
            refStep = Promise.resolve(refLoader(projectId, frame)).then(function (img) {
              if (img) tmpCtx.drawImage(img, 0, 0, w, h);
            });
          } else {
            refStep = Promise.resolve();
          }
          return refStep.then(function () {
            if (cancelled) {
              var err = new Error("export cancelled");
              err.cancelled = true;
              throw err;
            }
            tmpCtx.drawImage(engine.offscreenCanvas, 0, 0);
            timing.drawMs += nowMs() - drawStart;
            return encodeFrame(frame).then(function (png) {
              entries.push({ name: RotoExportFrameName(frame), data: png });
              setPercent(frame + 1, total);
              return yieldFn();
            });
          });
        });
      })(i);
    }

    return chain.then(function () {
      if (cancelled) {
        var err = new Error("export cancelled");
        err.cancelled = true;
        throw err;
      }
      var zipStart = nowMs();
      var zip = RotoZipStoreBuild(entries);
      timing.zipMs = nowMs() - zipStart;
      var saveStart = nowMs();
      return save(zip, "rotostudio_export.zip", timing).then(function (saved) {
        timing.saveMs = nowMs() - saveStart;
        if (!timing.splitSave) timing.bridgeMs += timing.saveMs;
        if (!saved) throw new Error("save to Downloads failed");
        timing.frames = entries.length;
        timing.totalMs = nowMs() - started;
        return {
          frames: entries.length,
          bytes: zip.length,
          filename: "rotostudio_export.zip",
          timing: timing
        };
      });
    }).then(function (result) {
      restore();
      overlayHide();
      setMessage(EXPORT_MESSAGE);
      return result;
    }, function (err) {
      // Cancel or failure: the save never ran (or the bridge deleted its own
      // partial file), the engine is put back, the overlay comes down.
      restore();
      overlayHide();
      setMessage(EXPORT_MESSAGE);
      throw err;
    });
  }

  // --- One PNG from the current frame. Sketch projects and one-frame
  // projects always take this path; animation/rotoscope projects can choose
  // it from the export panel. The encoder is the same fast encoder the ZIP
  // path uses (autotune between pngFast and toBlob, with the same timing
  // fields) so a single still is as quick as the first ZIP frame. ---
  function RotoExportPngSingle(opts) {
    opts = opts || {};
    var engine = opts.engine;
    var project = opts.project;
    if (!engine || !project) return Promise.reject(new Error("no engine or project"));
    var total = Math.max(0, Math.floor(project.frameCount));
    if (total < 1) return Promise.reject(new Error("no frames to export"));
    var frameIndex = (opts.frameIndex == null) ? (project.currentFrameIndex || 0) : opts.frameIndex;
    frameIndex = Math.max(0, Math.min(total - 1, Math.floor(frameIndex)));
    var mode = (opts.mode === "with-video") ? "with-video" : "drawing";
    var customEncode = (typeof opts.encodePng === "function") ? opts.encodePng : null;
    var refLoader = opts.refLoader || defaultRefLoader;
    var save = opts.save || defaultSave;
    var projectId = (mode === "with-video") ? lastImportedProjectId() : null;
    var base = RotoExportSafeName(opts.name) || "rotostudio_export";
    var filename = base + ".png";
    var w = Math.max(1, Math.floor(project.width));
    var h = Math.max(1, Math.floor(project.height));

    var cancelled = false;
    var cancelBtn = $("exportCancel");
    function onCancel() { cancelled = true; }
    if (cancelBtn) cancelBtn.onclick = onCancel;

    var timing = {
      format: "PNG",
      width: w,
      height: h,
      frames: 1,
      singleFrame: true,
      totalMs: 0,
      drawMs: 0,
      getImageDataMs: 0,
      pngEncodeMs: 0,
      toBlobMs: 0,
      arrayBufferMs: 0,
      zipMs: 0,
      saveMs: 0,
      base64Ms: 0,
      bridgeMs: 0,
      pngPath: "none",
      autotuneFastMs: null,
      autotuneBlobMs: null,
      autotunePath: null,
      autotuneNote: "",
      splitSave: false
    };
    if (customEncode) {
      timing.pngPath = "custom";
      timing.autotuneNote = "not run (custom encoder)";
    }

    var started = nowMs();
    var savedBackground = engine.background;
    var savedOnion = engine.onionSkinEnabled;
    engine.background = null;
    engine.onionSkinEnabled = false;

    var tmpCanvas = null;
    var tmpCtx = null;
    if (typeof document !== "undefined" && document.createElement) {
      tmpCanvas = document.createElement("canvas");
      tmpCanvas.width = w;
      tmpCanvas.height = h;
      tmpCtx = tmpCanvas.getContext("2d", { willReadFrequently: true });
    }

    function cancelError() {
      var err = new Error("export cancelled");
      err.cancelled = true;
      return err;
    }

    function restore() {
      engine.background = savedBackground;
      engine.onionSkinEnabled = savedOnion;
      if (cancelBtn) cancelBtn.onclick = null;
      try { engine._render(project.currentFrameIndex || 0); } catch (e) {}
    }

    overlayShow();
    setMessage(EXPORT_MESSAGE);

    return Promise.resolve().then(function () {
      if (cancelled) throw cancelError();
      var drawStart = nowMs();
      engine._render(frameIndex);
      if (!tmpCtx) throw new Error("no 2d context for export");
      tmpCtx.setTransform(1, 0, 0, 1, 0, 0);
      tmpCtx.globalCompositeOperation = "source-over";
      tmpCtx.globalAlpha = 1;
      tmpCtx.clearRect(0, 0, w, h);
      var refStep;
      if (mode === "with-video" && projectId) {
        refStep = Promise.resolve(refLoader(projectId, frameIndex)).then(function (img) {
          if (img) tmpCtx.drawImage(img, 0, 0, w, h);
        });
      } else {
        refStep = Promise.resolve();
      }
      return refStep.then(function () {
        if (cancelled) throw cancelError();
        tmpCtx.drawImage(engine.offscreenCanvas, 0, 0);
        timing.drawMs += nowMs() - drawStart;
        if (customEncode) {
          var customStart = nowMs();
          return customEncode(tmpCanvas, timing).then(function (bytes) {
            timing.pngEncodeMs += nowMs() - customStart;
            return bytes;
          }, function (err) {
            timing.pngEncodeMs += nowMs() - customStart;
            throw err;
          });
        }
        return autotunePng(tmpCtx, tmpCanvas, w, h).then(function (res) {
          timing.pngPath = res.path;
          timing.autotunePath = res.path;
          timing.autotuneFastMs = res.fastMs;
          timing.autotuneBlobMs = res.blobMs;
          if (res.path === "pngFast") {
            timing.getImageDataMs += res.getMs;
            timing.pngEncodeMs += res.encodeMs;
          } else {
            timing.toBlobMs += res.toBlobMs;
            timing.arrayBufferMs += res.arrayBufferMs;
            timing.pngEncodeMs += res.toBlobMs + res.arrayBufferMs;
          }
          return res.bytes;
        });
      });
    }).then(function (png) {
      if (cancelled) throw cancelError();
      setPercent(1, 1);
      var saveStart = nowMs();
      return save(png, filename, timing).then(function (saved) {
        timing.saveMs = nowMs() - saveStart;
        if (!timing.splitSave) timing.bridgeMs += timing.saveMs;
        if (!saved) throw new Error("save to Downloads failed");
        timing.totalMs = nowMs() - started;
        return { frames: 1, bytes: png.length, filename: filename, timing: timing };
      });
    }).then(function (result) {
      restore();
      overlayHide();
      setMessage(EXPORT_MESSAGE);
      return result;
    }, function (err) {
      restore();
      overlayHide();
      setMessage(EXPORT_MESSAGE);
      throw err;
    });
  }

  // --- Silent MP4 (or WebM when the WebView cannot encode MP4). The
  // reference implementation records the export canvas in real time, so a
  // ten-second project takes at least ten seconds. Reference frames are
  // decoded into export-size canvases before the recorder starts (or in a
  // ~30-frame sliding window for long projects), so the draw path never
  // waits on RotoStorage. Cancel stops the recorder, aborts any partial
  // bridge file and never reaches the save. ---
  function RotoExportVideo(opts) {
    opts = opts || {};
    var engine = opts.engine;
    var project = opts.project;
    if (!engine || !project) return Promise.reject(new Error("no engine or project"));
    var total = Math.max(0, Math.floor(project.frameCount));
    if (total < 1) return Promise.reject(new Error("no frames to record"));
    var fps = Math.max(1, Math.min(60, Math.round(opts.fps || project.fps || 15)));
    var mode = (opts.mode === "with-video") ? "with-video" : "drawing";
    var refLoader = opts.refLoader || defaultRefLoader;
    var saveBlob = opts.saveBlob || defaultSaveBlob;
    var projectId = (mode === "with-video") ? lastImportedProjectId() : null;
    var base = RotoExportSafeName(opts.name) || "rotostudio_export";

    var w = Math.max(2, Math.floor(project.width));
    var h = Math.max(2, Math.floor(project.height));
    if (w % 2) w++;
    if (h % 2) h++;

    var canvas = null;
    if (typeof document !== "undefined" && document.createElement) {
      canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
    }
    var MR = root.MediaRecorder;
    if (!MR || !canvas || typeof canvas.captureStream !== "function") {
      return Promise.reject(new Error("This device can't record video. Try PNG instead."));
    }
    var mimeChain = [
      "video/mp4;codecs=avc1.42E01E",
      "video/mp4",
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm"
    ];
    var mime = null;
    var mi;
    if (typeof MR.isTypeSupported === "function") {
      for (mi = 0; mi < mimeChain.length; mi++) {
        if (MR.isTypeSupported(mimeChain[mi])) { mime = mimeChain[mi]; break; }
      }
    } else {
      mime = "video/webm";
    }
    if (!mime) {
      return Promise.reject(new Error("This device can't record MP4 or WebM. Try PNG instead."));
    }
    var isMp4 = /mp4/i.test(mime);
    var ext = isMp4 ? ".mp4" : ".webm";
    var filename = base + ext;
    var ctx = canvas.getContext("2d");
    if (!ctx) return Promise.reject(new Error("no 2d context for video"));

    var totalSecs = total / fps;
    var needsRefs = mode === "with-video" && !!projectId;
    var bytesPerFrame = w * h * 4;
    var PREPARE_ALL_LIMIT = 256 * 1024 * 1024;
    var PREPARE_WINDOW = 30;
    var prepareAll = !needsRefs || (total * bytesPerFrame <= PREPARE_ALL_LIMIT);
    var windowSize = prepareAll ? total : Math.min(total, PREPARE_WINDOW);

    var timing = {
      format: isMp4 ? "MP4" : "WebM",
      videoPath: "MediaRecorder",
      width: w,
      height: h,
      frames: total,
      fps: fps,
      totalMs: 0,
      prepareMs: 0,
      recordMs: 0,
      drawMs: 0,
      saveMs: 0,
      base64Ms: 0,
      bridgeMs: 0,
      fileBytes: 0,
      mime: mime,
      splitSave: false
    };

    var cancelled = false;
    var finished = false;
    var recorderError = null;
    var cancelBtn = $("exportCancel");
    var note = $("exportNote");
    var saveControl = {
      aborted: false,
      token: null,
      abort: function () {
        this.aborted = true;
        var bridge = root.RotoDownloads;
        if (this.token && bridge && typeof bridge.abortDownload === "function") {
          try { bridge.abortDownload(this.token); } catch (e) {}
        }
        this.token = null;
      }
    };
    if (cancelBtn) cancelBtn.onclick = onCancel;

    var savedBackground = engine.background;
    var savedOnion = engine.onionSkinEnabled;
    engine.background = null;
    engine.onionSkinEnabled = false;

    var stream = null;
    var rec = null;
    var chunks = [];
    var t0 = 0;
    var started = nowMs();

    var prepFrames = [];
    var prepDone = [];
    var prepWaiters = [];
    var prepReleased = false;
    var prefetchCursor = 0;
    var prefetchBusy = false;

    function cancelError() {
      var err = new Error("export cancelled");
      err.cancelled = true;
      return err;
    }

    function stopTracks() {
      if (!stream) return;
      try {
        stream.getTracks().forEach(function (track) { track.stop(); });
      } catch (e) {}
      stream = null;
    }

    function stopRecorder() {
      if (rec && rec.state !== "inactive") {
        try { rec.stop(); } catch (e) {}
      }
    }

    function onCancel() {
      if (cancelled || finished) return;
      cancelled = true;
      saveControl.abort();
      stopRecorder();
      stopTracks();
    }

    function onVisibility() {
      if (typeof document !== "undefined" && document.hidden) onCancel();
    }

    function releasePrepared() {
      prepReleased = true;
      for (var i = 0; i < prepFrames.length; i++) {
        var c = prepFrames[i];
        if (c) {
          try { c.width = 0; c.height = 0; } catch (e) {}
        }
        prepFrames[i] = null;
      }
      prepFrames = [];
      prepDone = [];
      prepWaiters = [];
    }

    function releaseFrame(frame) {
      var c = prepFrames[frame];
      if (c) {
        try { c.width = 0; c.height = 0; } catch (e) {}
      }
      prepFrames[frame] = null;
    }

    function prepareFrame(frame) {
      if (!needsRefs || prepReleased) return Promise.resolve(null);
      return Promise.resolve().then(function () {
        return refLoader(projectId, frame);
      }).then(function (img) {
        if (!img || prepReleased) return null;
        var c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        var cx = c.getContext("2d");
        if (!cx) return null;
        cx.drawImage(img, 0, 0, w, h);
        return c;
      }).catch(function () { return null; });
    }

    function ensurePrepared(frame) {
      if (prepDone[frame]) return prepWaiters[frame] || Promise.resolve();
      if (prepWaiters[frame]) return prepWaiters[frame];
      var p = prepareFrame(frame).then(function (c) {
        if (prepReleased) {
          if (c) {
            try { c.width = 0; c.height = 0; } catch (e) {}
          }
        } else {
          prepFrames[frame] = c;
        }
        prepDone[frame] = true;
        prepWaiters[frame] = null;
      }, function () {
        prepFrames[frame] = null;
        prepDone[frame] = true;
        prepWaiters[frame] = null;
      });
      prepWaiters[frame] = p;
      return p;
    }

    function prepareRange(start, count) {
      var end = Math.min(total, start + count);
      var i = start;
      function step() {
        if (cancelled) throw cancelError();
        if (i >= end) return Promise.resolve();
        setMessage("Preparing frames " + (i + 1) + " of " + total);
        setPercent(i, total);
        return ensurePrepared(i).then(function () {
          i++;
          return step();
        });
      }
      return step();
    }

    function pumpPrefetch(limit) {
      if (prepareAll || cancelled || prefetchBusy) return;
      if (prefetchCursor >= total || prefetchCursor >= limit) return;
      var frame = prefetchCursor;
      prefetchCursor++;
      prefetchBusy = true;
      ensurePrepared(frame).then(function () {
        prefetchBusy = false;
        pumpPrefetch(limit);
      }, function () {
        prefetchBusy = false;
        pumpPrefetch(limit);
      });
    }

    function restore() {
      engine.background = savedBackground;
      engine.onionSkinEnabled = savedOnion;
      if (cancelBtn) cancelBtn.onclick = null;
      if (typeof document !== "undefined" && document.removeEventListener) {
        document.removeEventListener("visibilitychange", onVisibility);
      }
      if (note) note.style.display = "none";
      try { engine._render(project.currentFrameIndex || 0); } catch (e) {}
    }

    function drawFrame(frame, ref) {
      engine._render(frame);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, w, h);
      if (ref) ctx.drawImage(ref, 0, 0, w, h);
      ctx.drawImage(engine.offscreenCanvas, 0, 0, w, h);
    }

    function wait(ms) {
      return new Promise(function (resolve) { setTimeout(resolve, Math.max(0, ms)); });
    }

    overlayShow();
    if (note) note.style.display = "block";
    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("visibilitychange", onVisibility);
    }
    setMessage(needsRefs ? "Preparing frames 0 of " + total : "Recording... 0.0 s of " + totalSecs.toFixed(1) + " s");
    setPercent(0, total);

    function cleanup(abort) {
      finished = true;
      stopRecorder();
      stopTracks();
      if (abort) saveControl.abort();
      releasePrepared();
      restore();
      overlayHide();
      setMessage(EXPORT_MESSAGE);
    }

    var prepareStarted = nowMs();
    return (needsRefs ? prepareRange(0, windowSize) : Promise.resolve()).then(function () {
      timing.prepareMs = nowMs() - prepareStarted;
      if (cancelled) throw cancelError();
      prefetchCursor = windowSize;
      var ref0 = prepFrames[0] || null;
      drawFrame(0, ref0);
      stream = canvas.captureStream(fps);
      rec = new MR(stream, { mimeType: mime, videoBitsPerSecond: 10e6 });
      rec.ondataavailable = function (e) {
        if (e.data && e.data.size) chunks.push(e.data);
      };
      rec.onerror = function (e) {
        if (!recorderError) recorderError = (e && e.error) || e || new Error("recorder error");
        onCancel();
      };
      rec.start(250);
      t0 = nowMs();
      setMessage("Recording... 0.0 s of " + totalSecs.toFixed(1) + " s");
      setPercent(0, total);
      var dt = 1000 / fps;
      var chain = Promise.resolve();
      var i;
      for (i = 0; i < total; i++) {
        (function (frame) {
          chain = chain.then(function () {
            if (cancelled) return;
            if (needsRefs) pumpPrefetch(frame + PREPARE_WINDOW);
            var refStep = needsRefs ? ensurePrepared(frame) : Promise.resolve();
            return refStep.then(function () {
              if (cancelled) return;
              return wait(t0 + frame * dt - nowMs()).then(function () {
                if (cancelled) return;
                var drawStart = nowMs();
                drawFrame(frame, needsRefs ? (prepFrames[frame] || null) : null);
                timing.drawMs += nowMs() - drawStart;
                if (needsRefs && !prepareAll) releaseFrame(frame);
                setPercent(frame + 1, total);
                var elapsed = Math.min(totalSecs, Math.max(0, (nowMs() - t0) / 1000));
                setMessage("Recording... " + elapsed.toFixed(1) + " s of " + totalSecs.toFixed(1) + " s");
              });
            });
          });
        })(i);
      }
      return chain.then(function () {
        if (cancelled || recorderError) return;
        return wait(t0 + total * dt - nowMs());
      }).then(function () {
        return new Promise(function (resolve) {
          if (!rec || rec.state === "inactive") { resolve(); return; }
          rec.onstop = function () { resolve(); };
          try { rec.stop(); } catch (e) { resolve(); }
        });
      });
    }).then(function () {
      timing.recordMs = t0 ? (nowMs() - t0) : 0;
      stopTracks();
      if (recorderError) throw recorderError;
      if (cancelled) throw cancelError();
      var blob = new Blob(chunks, { type: mime.split(";")[0] });
      timing.fileBytes = blob.size;
      timing.frames = total;
      var saveStart = nowMs();
      return saveBlob(blob, filename, timing, saveControl).then(function (saved) {
        timing.saveMs = nowMs() - saveStart;
        if (!timing.splitSave) timing.bridgeMs += timing.saveMs;
        if (saveControl.aborted) throw cancelError();
        if (!saved) throw new Error("save to Downloads failed");
        timing.totalMs = nowMs() - started;
        return {
          frames: total,
          bytes: blob.size,
          filename: filename,
          mime: mime,
          format: isMp4 ? "MP4" : "WebM",
          mp4: isMp4,
          timing: timing
        };
      });
    }).then(function (result) {
      cleanup(false);
      return result;
    }, function (err) {
      cleanup(true);
      throw err;
    });
  }

  var api = {
    RotoZipCrc32: RotoZipCrc32,
    RotoZipStoreBuild: RotoZipStoreBuild,
    RotoExportFrameName: RotoExportFrameName,
    RotoExportPercent: RotoExportPercent,
    RotoExportPercentLine: RotoExportPercentLine,
    RotoExportSafeName: RotoExportSafeName,
    RotoExportRun: RotoExportRun,
    RotoExportPngSingle: RotoExportPngSingle,
    RotoExportVideo: RotoExportVideo,
    RotoExportLastImportedProjectId: lastImportedProjectId
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.RotoZipCrc32 = api.RotoZipCrc32;
  root.RotoZipStoreBuild = api.RotoZipStoreBuild;
  root.RotoExportFrameName = api.RotoExportFrameName;
  root.RotoExportPercent = api.RotoExportPercent;
  root.RotoExportPercentLine = api.RotoExportPercentLine;
  root.RotoExportSafeName = api.RotoExportSafeName;
  root.RotoExportRun = api.RotoExportRun;
  root.RotoExportPngSingle = api.RotoExportPngSingle;
  root.RotoExportVideo = api.RotoExportVideo;
})(typeof window !== "undefined" ? window : this);
