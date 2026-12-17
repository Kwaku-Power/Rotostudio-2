// ==========================================
// STAGE B: ROTOSTUDIO VIDEO IMPORTER (RotoVideoImporter.js)
// Pure Classic JS (Chrome 64+ compatible)
// Pure logic separated for Node.js unit testing + Browser media extraction pipeline
// ==========================================

function RotoVideoImporter(storage, options) {
  this.storage = storage;
  this.options = options || {};
  // Long side is an experiment knob on the import page. 1920 is kept for the
  // existing callers; the page offers 1280 (default), 960 and 720.
  this.longSide = [720, 960, 1280, 1920].indexOf(this.options.longSide) !== -1
    ? this.options.longSide
    : 1280;
  // JPEG quality is an experiment knob too: the page offers 0.6, 0.7 (default)
  // and 0.8. Anything the caller names is KEPT and then rejected by
  // validateQuality() at import time if it is outside that range -- silently
  // substituting a number the caller did not ask for would leave a report
  // claiming a quality that was never used.
  this.jpegQuality = (typeof this.options.jpegQuality === "number" &&
    !isNaN(this.options.jpegQuality))
    ? this.options.jpegQuality
    : 0.7;
  this.seekTimeoutMs = (typeof this.options.seekTimeoutMs === "number" && this.options.seekTimeoutMs > 0)
    ? this.options.seekTimeoutMs
    : 3000;
  // Build 6: five seconds with no new frame. A knob only so the watchdog can be
  // driven in milliseconds inside a Node test; the phone gets the 5000 default.
  this.stallTimeoutMs = (typeof this.options.stallTimeoutMs === "number" && this.options.stallTimeoutMs > 0)
    ? this.options.stallTimeoutMs
    : 5000;

  // "seek" is the original path and the fallback; "play" only ever runs when
  // requestVideoFrameCallback exists, otherwise it falls back and says so.
  this.importMode = (this.options.importMode === "play") ? "play" : "seek";
  this.playbackRate = (typeof this.options.playbackRate === "number" &&
    this.options.playbackRate >= 1 && this.options.playbackRate <= 2)
    ? this.options.playbackRate
    : 1;
  // Passed to getContext so the encode canvas can opt into the fast readback
  // path. Off by default: the default matches the canvas as it was before.
  this.willReadFrequently = (this.options.willReadFrequently === true);

  // Build 9: the pipeline experiment, off unless the page turns it on. Only the
  // seek path has a pipeline; play mode walks requestVideoFrameCallback and has
  // no loop to overlap. Off means the build 8 loop runs exactly as it did.
  this.pipeline = (this.options.pipeline === true);

  // Build 12: the crop window. Zero until processMetadata resolves it against
  // this video's real duration, and everything that indexes into the clip --
  // frameTime, the play slots, the audio slice -- reads it from there, so a
  // stale readout on the page cannot reach the capture loop.
  this.windowStart = 0;
  this.windowEnd = 0;
  this.sourceDuration = 0;

  this.state = "idle"; // idle, probing, audio, frames, finalizing, done, cancelled, failed
  this.cancelRequested = false;
  this.cleanupDone = false;
  this.cleanupPromise = null;
  this.pendingWrites = 0;
  this.drainResolve = null;
  this.projectId = null;
  // Build 9: 12 and 15 only. 20 and 25 were accepted and then missed their
  // deadline every frame; a number the capture loop cannot hold is worse than
  // no number, so the importer refuses it instead of trying.
  this.allowedFps = [12, 15];

  // Where the import's time actually went, in milliseconds. Additive: nothing
  // here changes what the importer does, only what it reports afterwards.
  // encodeMs stays the draw-plus-blob total it always was; rafWaitMs, drawMs
  // and blobMs are the split of that total plus the wait for the frame that
  // precedes it, so a caller reading encodeMs alone is unaffected.
  // seekRetries and touchResumed are COUNTS, not durations: how many times a
  // seek had to be re-issued, and how often a frame that had been stuck then
  // landed within two seconds of a touch on the page.
  this.timings = {
    seekMs: 0, encodeMs: 0, writeMs: 0, audioMs: 0, frames: 0,
    rafWaitMs: 0, drawMs: 0, blobMs: 0,
    seekRetries: 0, touchResumed: 0
  };

  // Injectable clock, so the breakdown above can be tested with fake numbers
  // instead of real ones.
  this.nowMs = (typeof this.options.nowMs === "function") ? this.options.nowMs : function () {
    return Date.now();
  };

  // The split spans a single frame's draw and encode, which are frequently
  // under a millisecond, so they are measured on performance.now() rather than
  // Date.now()'s 1-4ms step. Separate injection keeps the fake clock above
  // exact: adding calls to it would move seekMs, encodeMs and writeMs.
  this.perfNow = (typeof this.options.perfNow === "function") ? this.options.perfNow : function () {
    return (typeof performance !== "undefined" && performance && typeof performance.now === "function")
      ? performance.now()
      : Date.now();
  };

  // Build 6: pause/resume and stall reporting. currentFrame is the index the
  // capture loop is on, stallCount is how many times it has stalled this
  // import, and the two hooks are installed by importVideo() for exactly as
  // long as a capture loop exists -- with none installed there is nothing to
  // pause or resume and both methods say so rather than pretending.
  this.currentFrame = 0;
  this.stallCount = 0;
  this.stallFrame = -1;
  this.stallStreak = 0;
  this.paused = false;
  this.pauseHook = null;
  this.resumeHook = null;
}

// ==========================================
// PURE LOGIC FUNCTIONS (TESTABLE IN NODE)
// ==========================================

RotoVideoImporter.prototype.validateFps = function(fps) {
  if (this.allowedFps.indexOf(fps) === -1) {
    throw new Error("Invalid FPS: " + fps + ". Must be one of " +
      this.allowedFps.join(", ") + " (maximum 15).");
  }
  return true;
};

// Build 9: the JPEG quality the page offers is 0.6, 0.7 and 0.8. A quality
// outside that range is a NUMBER THE REPORT CANNOT TRUST, so it is rejected
// with the range spelled out rather than rounded to the nearest offer.
RotoVideoImporter.prototype.validateQuality = function(q) {
  if (typeof q !== "number" || isNaN(q) || q < 0.6 || q > 0.8) {
    throw new Error("Invalid JPEG quality: " + q + ". Must be between 0.6 and 0.8.");
  }
  return true;
};

RotoVideoImporter.prototype.computeFrameCount = function(duration, fps) {
  this.validateFps(fps);
  if (typeof duration !== "number" || isNaN(duration) || duration <= 0) {
    throw new Error("Invalid duration: " + duration);
  }
  return Math.floor(duration * fps);
};

// ==========================================
// THE CROP WINDOW
// ==========================================
// A video of any length is imported as a WINDOW (minimum 0.5 s) chosen on the
// film strip. The arithmetic itself lives in roto-crop.js so the slider and
// this file cannot hold two different answers; everything here is loading it,
// naming the window and checking it.

// The shared arithmetic. The page loads roto-crop.js as a script, so the
// browser has it as a global; a Node test requires it from disk. Loading is
// lazy -- the first call, not module load -- because a browser script has no
// `require` and a test may set globals up in either order.
RotoVideoImporter.prototype.cropMath = function() {
  if (typeof RotoCropMath !== "undefined" && RotoCropMath &&
      typeof RotoCropMath.clampWindow === "function") {
    return RotoCropMath;
  }
  if (typeof require === "function") {
    return require("./roto-crop.js");
  }
  throw new Error("RotoCropMath is not loaded: roto-crop.js must come before RotoVideoImporter.js");
};

// The window the page asked for, checked against the video it was asked
// about. The slider already clamps every drag through the same arithmetic,
// so this is the SECOND lock: anything that reaches here by another road (a
// hand-built option, a window built for a different duration) gets a message
// naming the three numbers rather than an import that quietly extracts
// something else. There is no maximum length; only the video's own duration
// bounds the window.
RotoVideoImporter.prototype.validateWindow = function(duration, start, end) {
  if (typeof duration !== "number" || isNaN(duration) || duration <= 0) {
    throw new Error("Invalid duration: " + duration);
  }
  var tol = 0.05;
  if (typeof start !== "number" || isNaN(start) ||
      typeof end !== "number" || isNaN(end)) {
    throw new Error("Crop window (" + start + " to " + end +
      "s) must be two numbers inside the video (0 to " + duration.toFixed(2) + "s).");
  }
  if (start < -tol || end < 0 || end <= start ||
      start > duration + tol || end > duration + tol) {
    throw new Error("Crop window (" + start.toFixed(2) + "s to " + end.toFixed(2) +
      "s) must be inside the video (0 to " + duration.toFixed(2) + "s).");
  }
  var len = end - start;
  // A clip shorter than the minimum cannot offer it: 0.4 s is the whole
  // video, and refusing it here would put the old rejection back in place.
  if (duration >= 0.5 - tol && len < 0.5 - tol) {
    throw new Error("Crop window (" + len.toFixed(2) +
      "s) must be at least 0.5 seconds.");
  }
  return true;
};

// The window for THIS video: what the page named, corrected by the shared
// rules and then checked. With no window named -- an older caller, or a probe
// that had not finished when Import was tapped -- the window is the whole
// video.
RotoVideoImporter.prototype.resolveWindow = function(duration) {
  var math = this.cropMath();
  var opts = this.options || {};
  var start = (typeof opts.cropStart === "number" && opts.cropStart === opts.cropStart &&
    opts.cropStart > 0) ? opts.cropStart : 0;
  var end;
  if (typeof opts.cropEnd === "number" && opts.cropEnd === opts.cropEnd && opts.cropEnd > 0) {
    end = opts.cropEnd;
  } else {
    end = duration;
  }
  var w = math.clampWindow(start, end, duration, math.MAX_LEN, math.MIN_LEN);
  this.validateWindow(duration, w.start, w.end);
  return w;
};

// Frame i of the WINDOW: the middle of slot i counted from the window's own
// start, clamped just inside the source's end as before. Without a start the
// expression is the one it has always been, so a caller that passes three
// arguments seeks where it always did.
RotoVideoImporter.prototype.frameTime = function(i, fps, duration, start) {
  var from = (typeof start === "number" && start === start && start > 0) ? start : 0;
  var t = from + (i + 0.5) / fps;
  var maxTime = Math.max(0, duration - 0.001);
  return Math.min(t, maxTime);
};

// ==========================================
// PLAY CAPTURE: PURE PARTS (TESTABLE IN NODE)
// ==========================================
// Play mode walks requestVideoFrameCallback and maps each callback's mediaTime
// onto the frame slot it stands for. Both halves are pure so the mapping and
// the fill plan can be tested without a <video>.

// mediaTime x fps, floored: a frame that spans [i/fps, (i+1)/fps) belongs to
// slot i, and frameTime()'s (i + 0.5)/fps lands in the middle of slot i.
// Returns -1 for a time the clip does not have a slot for.
//
// The 1e-9 absorbs double rounding on a mediaTime that IS an exact slot
// boundary, which is what a demuxer's PTS normally is: (29/25)*25 evaluates to
// 28.999999999999996 in IEEE754, and flooring that would assign frame 29 to
// slot 28, where the monotonic rule then rejects it and slot 29 is filled with
// a duplicate of frame 28. The offset is 4e-11 of a second at 25 fps -- ten
// orders of magnitude below anything a decoder can present.
//
// Build 12: start is the window's own start, so slot numbers count FROM it.
// Without it the mapping is the one it always was -- a time below 0 has no
// slot, and the slot is floor(mediaTime x fps).
RotoVideoImporter.prototype.slotForMediaTime = function(mediaTime, fps, frameCount, start) {
  var from = (typeof start === "number" && start === start && start > 0) ? start : 0;
  if (typeof mediaTime !== "number" || mediaTime < from || mediaTime !== mediaTime) return -1;
  if (typeof fps !== "number" || fps <= 0) return -1;
  var slot = Math.floor((mediaTime - from) * fps + 1e-9);
  if (slot < 0) return -1;
  if (typeof frameCount === "number" && slot >= frameCount) return -1;
  return slot;
};

// The capture rule in one place: the slot must be in range AND ahead of the
// last one taken, so a duplicate callback for a slot already captured, or an
// out-of-order one, is ignored rather than written twice. The window's start
// rides along as a fifth argument and is 0 for every caller that has none.
RotoVideoImporter.prototype.playCaptureSlot = function(mediaTime, fps, frameCount, lastCapturedSlot, start) {
  var slot = this.slotForMediaTime(mediaTime, fps, frameCount, start);
  if (slot < 0) return -1;
  if (slot <= (typeof lastCapturedSlot === "number" ? lastCapturedSlot : -1)) return -1;
  return slot;
};

// Which slots never produced a callback, and the earlier captured slot that
// stands in for each. Walked in ascending order so "nearest earlier" is simply
// the last captured slot seen so far. A missing slot with nothing earlier
// (frame 0 itself never arrived) falls back to the FIRST captured slot,
// because storage must hold one blob per index or the page's scrub cannot read
// that frame back at all.
RotoVideoImporter.prototype.fillPlan = function(capturedSlots, frameCount) {
  var plan = [];
  var last = -1;
  var first = -1;
  var i;
  var k;
  var seen;
  // The first captured slot has to be known BEFORE the walk: a gap in front of
  // it (the clip's opening frames never arrived) has nothing earlier to copy,
  // and while the walk is standing there first is still -1. Picking it up later
  // is what used to make an opening gap produce "from -1" and abort the import.
  for (k = 0; k < capturedSlots.length; k++) {
    if (capturedSlots[k] < 0) continue;
    if (first === -1 || capturedSlots[k] < first) first = capturedSlots[k];
  }
  for (i = 0; i < frameCount; i++) {
    seen = false;
    for (k = 0; k < capturedSlots.length; k++) {
      if (capturedSlots[k] === i) { seen = true; break; }
    }
    if (seen) {
      last = i;
    } else {
      plan.push({ slot: i, from: last !== -1 ? last : first });
    }
  }
  return plan;
};

// The hint goes to getContext as an options object only when it is on, so an
// unchanged caller asks for the context exactly as it did before.
RotoVideoImporter.prototype.getContext2d = function(canvas) {
  return (this.willReadFrequently && canvas && typeof canvas.getContext === "function")
    ? canvas.getContext("2d", { willReadFrequently: true })
    : canvas.getContext("2d");
};

// ==========================================
// PAUSE / RESUME AND THE STALL WATCHDOG (BUILD 6)
// ==========================================
// Leaving the app used to cancel the import outright, and a WebView that stops
// delivering frames left the page showing nothing at all. Both are handled by
// one piece of state -- this.paused -- plus two hooks the capture loop installs.

// Halt the capture loop where it is. Returns what happened and the frame the
// loop was on, so the page can say either "Paused" or nothing at all. Calling
// it twice is a no-op: the second call reports the same pause and does not run
// the hook again.
RotoVideoImporter.prototype.pauseImport = function() {
  if (this.paused) {
    return { paused: true, frame: this.currentFrame };
  }
  if (typeof this.pauseHook !== "function") {
    return { paused: false, frame: this.currentFrame };
  }
  this.paused = true;
  this.pauseHook();
  return { paused: true, frame: this.currentFrame };
};

// Continue from the frame the pause stopped on. resumed is false only when
// there is no capture loop to resume -- the import already finished, failed or
// was never running -- which is what the page turns into "Cannot resume".
// A pause that never landed reports resumed: true, because the loop is running
// and there is nothing to complain about.
RotoVideoImporter.prototype.resumeImport = function() {
  var frame = this.currentFrame;
  if (typeof this.resumeHook !== "function") {
    return { resumed: false, frame: frame };
  }
  if (!this.paused) {
    return { resumed: true, frame: frame };
  }
  this.paused = false;
  this.resumeHook();
  return { resumed: true, frame: frame };
};

// Five seconds with no new frame. Builds the report, bumps the stall count the
// page shows, and makes EXACTLY one attempt to continue -- re-seeking the frame
// in seek mode, calling play() again in play mode. The caller passes the retry
// in, so "one attempt" is testable without a <video>.
//
// It also decides when a stall has stopped being a stall. Three stalls on the
// SAME frame is a dead loop, not a slow one, and the third one is reported as
// fatal and gets no retry -- the caller stops the import instead. `streak` is
// how many stalls in a row have been on this frame; it resets as soon as a
// different frame stalls, so a long import that stalls once every few hundred
// frames never reaches it.
//
// hidden / readyState / paused are a snapshot of the page and the element at
// the moment the watchdog fired, passed in by the caller because they are the
// three facts that decide whether this is a decoder that stopped or a WebView
// that went to sleep. They are copied, not measured, so stallTick stays pure.
RotoVideoImporter.prototype.stallTick = function(info, retryFn) {
  info = info || {};
  var frame = (typeof info.frame === "number" && info.frame === info.frame) ? info.frame : 0;
  var stage = info.stage || "seek";
  this.stallCount++;
  if (frame === this.stallFrame) {
    this.stallStreak++;
  } else {
    this.stallFrame = frame;
    this.stallStreak = 1;
  }
  var step = {
    frame: frame,
    stage: stage,
    count: this.stallCount,
    streak: this.stallStreak,
    fatal: this.stallStreak >= 3,
    hidden: info.hidden === true,
    readyState: (typeof info.readyState === "number") ? info.readyState : -1,
    paused: info.paused === true,
    message: "Stalled at frame " + frame + " (stage: " + stage + ")"
  };
  // The third stall on one frame is the stop, not one more attempt: retrying
  // it can only produce a fourth. Everything before that gets its one try.
  if (typeof retryFn === "function" && !step.fatal) retryFn();
  return step;
};

RotoVideoImporter.prototype.fitSize = function(w, h, longSide) {
  var maxLong = longSide || this.longSide || 1280;
  if (!w || !h || w <= 0 || h <= 0) {
    return { width: maxLong, height: maxLong };
  }
  var currentLong = Math.max(w, h);
  var scale = currentLong > maxLong ? maxLong / currentLong : 1.0;

  var targetW = Math.round(w * scale);
  var targetH = Math.round(h * scale);

  // Round down to even integers for canvas and video alignment
  if (targetW % 2 !== 0) targetW -= 1;
  if (targetH % 2 !== 0) targetH -= 1;

  return {
    width: Math.max(2, targetW),
    height: Math.max(2, targetH)
  };
};

// BUILD 12: the audio that belongs to the WINDOW. The decoder hands back the
// whole source while the frames only cover the chosen seconds, so the WAV is
// cut to the same seconds first or the clip drifts against its own sound.
// Samples in, samples out, no clock and no state: a pure cut, so a test can
// pin the exact range and the exact values it keeps.
//
// Returns Float32Array channels whatever came in, because fitAudio() copies
// with subarray() and a plain array has none.
RotoVideoImporter.prototype.sliceAudio = function(channels, sampleRate, start, end) {
  var sr = (typeof sampleRate === "number" && sampleRate > 0 && sampleRate === sampleRate)
    ? sampleRate : 0;
  var s = Math.max(0, Math.round(((typeof start === "number" && start === start) ? start : 0) * sr));
  var e = Math.max(s, Math.round(((typeof end === "number" && end === end) ? end : 0) * sr));
  var out = [];
  for (var c = 0; c < channels.length; c++) {
    var src = channels[c] || [];
    var last = Math.min(e, src.length);
    var n = Math.max(0, last - s);
    var dst = new Float32Array(n);
    for (var i = 0; i < n; i++) dst[i] = src[s + i];
    out.push(dst);
  }
  return out;
};

// Whether the window is a real cut of this source. A whole-video import
// takes the old path untouched, byte for byte; only a window that leaves
// seconds behind (or in front) has anything to cut.
RotoVideoImporter.prototype.windowCutsAudio = function() {
  if (!this.sourceDuration) return false;
  return this.windowStart > 0.001 || (this.sourceDuration - this.windowEnd) > 0.001;
};

RotoVideoImporter.prototype.fitAudio = function(channels, sampleRate, frameCount, fps) {
  var targetSamples = Math.round((frameCount / fps) * sampleRate);
  var fittedChannels = [];

  for (var c = 0; c < channels.length; c++) {
    var src = channels[c];
    var dst = new Float32Array(targetSamples);
    if (src) {
      var copyLength = Math.min(src.length, targetSamples);
      dst.set(src.subarray(0, copyLength));
    }
    fittedChannels.push(dst);
  }

  return fittedChannels;
};

RotoVideoImporter.prototype.encodeWavBuffer = function(channels, sampleRate) {
  var numChannels = channels.length;
  var numSamples = channels[0] ? channels[0].length : 0;
  var bytesPerSample = 2; // 16-bit PCM
  var blockAlign = numChannels * bytesPerSample;
  var byteRate = sampleRate * blockAlign;
  var dataSize = numSamples * blockAlign;
  var buffer = new ArrayBuffer(44 + dataSize);
  var view = new DataView(buffer);

  function writeString(offset, string) {
    for (var i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  }

  /* RIFF header */
  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");

  /* fmt chunk */
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);            // Subchunk1Size
  view.setUint16(20, 1, true);             // AudioFormat (PCM)
  view.setUint16(22, numChannels, true);   // NumChannels
  view.setUint32(24, sampleRate, true);    // SampleRate
  view.setUint32(28, byteRate, true);      // ByteRate
  view.setUint16(32, blockAlign, true);    // BlockAlign
  view.setUint16(34, 16, true);            // BitsPerSample

  /* data chunk */
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  /* Write 16-bit PCM samples */
  var offset = 44;
  for (var i = 0; i < numSamples; i++) {
    for (var c = 0; c < numChannels; c++) {
      var sample = channels[c][i];
      sample = Math.max(-1, Math.min(1, sample));
      var s = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
      view.setInt16(offset, s, true);
      offset += 2;
    }
  }

  return buffer;
};

// ==========================================
// STATE MACHINE & CANCELLATION
// ==========================================

RotoVideoImporter.prototype.transitionTo = function(newState) {
  var validStates = ["idle", "probing", "audio", "frames", "finalizing", "done", "cancelled", "failed"];
  if (validStates.indexOf(newState) === -1) {
    throw new Error("Invalid state transition to: " + newState);
  }
  this.state = newState;
};

RotoVideoImporter.prototype.cancel = function(projectId) {
  var targetId = projectId || this.projectId;
  if (this.cancelRequested || this.state === "done" || this.state === "cancelled") {
    return Promise.resolve();
  }
  this.cancelRequested = true;
  this.transitionTo("cancelled");

  var cancelError = new Error("Import cancelled by user");
  cancelError.cancelled = true;

  return this.runCleanup(targetId).then(function() {
    throw cancelError;
  });
};

// ==========================================
// IN-FLIGHT STORAGE WRITE TRACKING
// ==========================================
// A cancel or a failure must not delete project data while a storage write is
// still in flight: the write would land AFTER deleteProjectData and be orphaned
// (cleanupDone would already be true, so the second runCleanup is a no-op).
// Every storage write goes through storageWrite(), and runCleanup() drains them
// first, so the delete is always the last thing that happens.

RotoVideoImporter.prototype.storageWrite = function(fn) {
  var self = this;
  this.pendingWrites++;
  var writeStartedAt = this.nowMs();
  var result;
  try {
    result = Promise.resolve(fn());
  } catch (e) {
    this.pendingWrites--;
    self.timings.writeMs += self.nowMs() - writeStartedAt;
    self.checkWritesDrained();
    return Promise.reject(e);
  }
  function onSettled() {
    self.pendingWrites--;
    self.timings.writeMs += self.nowMs() - writeStartedAt;
    self.checkWritesDrained();
  }
  return result.then(function(value) {
    onSettled();
    return value;
  }, function(err) {
    onSettled();
    throw err;
  });
};

RotoVideoImporter.prototype.checkWritesDrained = function() {
  if (this.pendingWrites > 0 || !this.drainResolve) return;
  var resolve = this.drainResolve;
  this.drainResolve = null;
  resolve();
};

RotoVideoImporter.prototype.drainWrites = function() {
  var self = this;
  if (this.pendingWrites <= 0) return Promise.resolve();
  return new Promise(function(resolve) {
    self.drainResolve = resolve;
  });
};

// cancel() and fail() await the SAME cleanup promise, so the rejection is only
// reported once the delete has actually happened. deleteProjectData still runs
// exactly once.
RotoVideoImporter.prototype.runCleanup = function(projectId) {
  var self = this;
  var targetId = projectId || this.projectId;
  if (!this.cleanupPromise) {
    this.cleanupDone = true;
    this.cleanupPromise = this.drainWrites().then(function() {
      if (self.storage && targetId) {
        return self.storage.deleteProjectData(targetId).catch(function(err) {
          console.warn("Cleanup error during cancellation/failure:", err);
        });
      }
      return undefined;
    });
  }
  return this.cleanupPromise;
};

// ==========================================
// BROWSER-ONLY MEDIA PIPELINE (importVideo)
// ==========================================

RotoVideoImporter.prototype.importVideo = function(file, fps, progressCallback) {
  var self = this;
  // Both limits are checked before anything is touched: a caller handed an
  // fps or a quality this build cannot deliver gets a message, not an import
  // that runs to completion at the wrong settings.
  this.validateFps(fps);
  this.validateQuality(this.jpegQuality);
  this.cancelRequested = false;
  this.cleanupDone = false;
  this.cleanupPromise = null;
  // Each import starts unpaused, at frame 0, with no stalls on its record and
  // no stall streak carried over from the previous import.
  this.paused = false;
  this.stallCount = 0;
  this.stallFrame = -1;
  this.stallStreak = 0;
  this.currentFrame = 0;
  this.transitionTo("probing");

  this.projectId = "proj_" + Date.now() + "_" + Math.random().toString(36).substr(2, 5);
  var projectId = this.projectId;

  var videoUrl = (typeof URL !== "undefined" && URL.createObjectURL && file instanceof Blob)
    ? URL.createObjectURL(file)
    : "";

  var video = (typeof document !== "undefined" && document.createElement)
    ? document.createElement("video")
    : { playsInline: true, muted: true, preload: "" };

  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  if (videoUrl) video.src = videoUrl;
  // Build 16: the page restyles THIS element into the full-screen importing
  // backdrop. One reference, no behaviour -- the overlay reads it, the
  // capture loop never learns the overlay exists.
  this.videoElement = video;

  // Build 6: leaving the app used to cancel the import here, which is why
  // backgrounding threw work away. It pauses instead, and resumes when the page
  // comes back. The page is the side that says either of those things out loud;
  // this only moves the loop.
  var onVisibilityChange = function() {
    if (typeof document === "undefined") return;
    if (self.state === "done" || self.state === "cancelled" || self.state === "failed") return;
    if (document.hidden) self.pauseImport();
    else self.resumeImport();
  };
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  // Build 10: remember the last touch on the page for the whole import, so a
  // frame that later lands within two seconds of one can be counted.
  installTouchHooks();

  function reportProgress(stage, percent) {
    if (typeof progressCallback === "function") {
      progressCallback({ stage: stage, percent: percent, state: self.state });
    }
  }

  // Set only while play capture is running. releaseVideo() is the one place
  // called on every exit (success, fail, cancel, visibility change), so going
  // through it guarantees the play element is stopped and removed and no orphan
  // data survives.
  var playCleanup = null;

  // Build 6: the capture loop's bookkeeping, all of it at importVideo scope so
  // releaseVideo() and the pause hook can stop every timer and every callback
  // from one place.
  //   capturing     - the frame loop is running (not the fill or finalize step)
  //   framesStarted - processFrames has run, so there is a loop to re-enter
  //   awaitingFrame - a frame is genuinely in flight at this instant
  //   captureResume - re-enters the loop when it is parked on a pause
  //   seekAbandon   - drops the in-flight seek's timeout while paused
  //   stallRetryFn  - the one retry the stall watchdog is allowed to make
  //   stallStage    - what the loop was doing when the watchdog was armed
  //   playWatchdogArm - re-arms play mode's 2 s watchdog after a resume
  var capturing = false;
  var framesStarted = false;
  var awaitingFrame = false;
  var captureResume = null;
  var seekAbandon = null;
  var stallRetryFn = null;
  var stallStage = "seek";
  var stallTimer = null;
  var playWatchdogArm = null;
  var playModeActive = false;
  // The import's own fail(), handed in from inside the Promise so the stall
  // watchdog can stop the import from out here. Null outside a live import.
  var stallStopFn = null;

  // Build 10: why a seek on the phone used to need a touch. The element is
  // attached and VISIBLE for the whole capture, a rAF loop keeps invalidating
  // a 4 px square so the page has a reason to draw, and the two counters say
  // how often a retry -- or a touch -- is what got the frame moving.
  var keepAliveRunning = false;
  var keepAliveRaf = null;
  var keepAliveMarker = null;
  var keepAliveOn = false;
  var lastTouchAt = 0;
  var touchHooksInstalled = false;

  function stopStallWatchdog() {
    if (stallTimer) {
      clearTimeout(stallTimer);
      stallTimer = null;
    }
  }

  // Five seconds from the last captured frame. Armed only while frames are
  // being captured, so audio, fill and finalize cannot raise a stall.
  function armStallWatchdog() {
    if (!capturing) return;
    stopStallWatchdog();
    stallTimer = setTimeout(onStall, self.stallTimeoutMs);
  }

  function reportStall(step) {
    if (typeof progressCallback !== "function") return;
    progressCallback({
      stage: "stalled",
      state: self.state,
      stall: step
    });
  }

  // The retry the watchdog offers, wrapped so that a retry which throws cannot
  // take the watchdog with it. video.play() is the usual thrower: with user
  // gesture required, a play() issued from this timer has no activation behind
  // it and some WebView builds raise rather than reject. The throw is the
  // attempt failing, which is already what this function is for.
  function stallRetrySafe() {
    try {
      if (stallRetryFn) stallRetryFn();
    } catch (retryErr) {
      self.stallRetryError = (retryErr && retryErr.message)
        ? retryErr.message
        : String(retryErr);
    }
  }

  // A pause is not a stall: while paused the watchdog is stopped and this
  // function does nothing. Otherwise it reports the frame and the stage the
  // loop was stuck in, makes one attempt to continue, and starts the window
  // again so a second stall is counted too.
  function onStall() {
    stallTimer = null;
    if (self.paused || !capturing || self.cancelRequested) return;
    if (self.state !== "frames") return;
    // Re-arm FIRST, before anything that can throw. stallTimer was just nulled
    // above, so until armStallWatchdog() has run the import has no timer at
    // all, and both the retry and the page's own progress callback sit between
    // here and the old last-line re-arm. A throw there used to leave the import
    // permanently silent: no message, no retry, no re-arm, capturing still true
    // -- which is the "froze at frame 12 and never said anything again" the
    // phone saw. Arming first makes the next window independent of what the
    // retry and the report do.
    armStallWatchdog();
    var step = self.stallTick({
      frame: self.currentFrame,
      stage: stallStage,
      hidden: (typeof document !== "undefined") ? !!document.hidden : false,
      readyState: (video && typeof video.readyState === "number") ? video.readyState : -1,
      paused: !!(video && video.paused)
    }, stallRetrySafe);
    reportStall(step);
    if (step.fatal && stallStopFn) {
      var err = new Error("Import stalled at frame " + step.frame +
        " (stage: " + step.stage + ") after " + step.streak + " stalls");
      var mediaErr = videoErrorOf(video);
      err.stallStop = {
        streak: step.streak,
        frame: step.frame,
        stage: step.stage,
        videoErrorCode: mediaErr ? (mediaErr.code || 0) : 0
      };
      stallStopFn(err);
    }
  }

  // Build 10: the video element, in the page and VISIBLE, for as long as frames
  // are being captured -- seek mode and play mode alike. A detached or hidden
  // element gives the WebView no reason to decode and present a new frame, which
  // is what "Timeout seeking frame N, but touching the screen continues" looked
  // like: the touch forced a redraw. 160 px wide, opacity 1, muted, playsinline,
  // pointer-events none so it cannot swallow the very controls being tapped.
  // Called on every entry to the loop because play mode's stopCapture() detaches
  // the element when it falls back to seeking.
  function ensureVideoVisible() {
    if (typeof document === "undefined" || !document.body || !video || !video.style) return;
    if (video.parentNode === document.body && video.style.width === "160px") return;
    video.style.position = "fixed";
    video.style.left = "0px";
    video.style.top = "0px";
    video.style.width = "160px";
    video.style.height = "90px";
    video.style.opacity = "1";
    video.style.zIndex = "50";
    video.style.pointerEvents = "none";
    video.muted = true;
    video.playsInline = true;
    if (video.parentNode !== document.body) document.body.appendChild(video);
  }

  function removeVideoFromPage() {
    if (video && video.parentNode && video.parentNode.removeChild) {
      video.parentNode.removeChild(video);
    }
  }

  // Build 10: a requestAnimationFrame loop that moves a 4 px square while frames
  // are being captured. It exists to give the compositor a reason to run every
  // frame whether or not anything else on the page is changing. It stops on
  // pause, and releaseVideo() stops it on end, failure and cancel.
  function ensureKeepAliveMarker() {
    if (keepAliveMarker) return keepAliveMarker;
    if (typeof document === "undefined" || !document.createElement) return null;
    var marker = document.createElement("div");
    // Test fakes hand back a bare object; without a style there is nothing to
    // move, and the loop still runs so the draw itself can be observed.
    if (!marker || !marker.style) return null;
    marker.style.position = "fixed";
    marker.style.right = "0px";
    marker.style.top = "0px";
    marker.style.width = "4px";
    marker.style.height = "4px";
    marker.style.background = "#00c853";
    marker.style.zIndex = "60";
    marker.style.pointerEvents = "none";
    marker.style.transform = "translateX(0px)";
    var host = (document.getElementById && document.getElementById("importSettings")) || document.body;
    if (host && host.appendChild) host.appendChild(marker);
    keepAliveMarker = marker;
    return marker;
  }

  function keepAliveStep() {
    if (!keepAliveRunning) return;
    keepAliveOn = !keepAliveOn;
    var marker = keepAliveMarker;
    if (marker && marker.style) {
      marker.style.transform = keepAliveOn ? "translateX(2px)" : "translateX(0px)";
    }
    if (typeof requestAnimationFrame === "function") {
      keepAliveRaf = requestAnimationFrame(keepAliveStep);
    } else {
      keepAliveRunning = false;
    }
  }

  function startKeepAlive() {
    if (keepAliveRunning) return;
    if (typeof requestAnimationFrame !== "function") return;
    ensureKeepAliveMarker();
    keepAliveRunning = true;
    keepAliveStep();
  }

  function stopKeepAlive() {
    keepAliveRunning = false;
    if (keepAliveRaf && typeof cancelAnimationFrame === "function") {
      try { cancelAnimationFrame(keepAliveRaf); } catch (e) {}
    }
    keepAliveRaf = null;
    keepAliveOn = false;
  }

  function removeKeepAliveMarker() {
    if (keepAliveMarker && keepAliveMarker.parentNode && keepAliveMarker.parentNode.removeChild) {
      keepAliveMarker.parentNode.removeChild(keepAliveMarker);
    }
    keepAliveMarker = null;
  }

  // Build 10: when the last touch or click landed on the page. The counter this
  // feeds only moves for a frame that had ALREADY stalled or timed out, so a
  // normal import that someone pokes at records nothing.
  function onTouchStart() { lastTouchAt = Date.now(); }

  function installTouchHooks() {
    if (touchHooksInstalled) return;
    if (typeof document === "undefined" || !document.addEventListener) return;
    document.addEventListener("touchstart", onTouchStart, false);
    document.addEventListener("pointerdown", onTouchStart, false);
    touchHooksInstalled = true;
  }

  function removeTouchHooks() {
    if (!touchHooksInstalled) return;
    touchHooksInstalled = false;
    if (typeof document === "undefined" || !document.removeEventListener) return;
    document.removeEventListener("touchstart", onTouchStart, false);
    document.removeEventListener("pointerdown", onTouchStart, false);
  }

  function releaseVideo() {
    stopStallWatchdog();
    stopKeepAlive();
    removeKeepAliveMarker();
    removeVideoFromPage();
    removeTouchHooks();
    capturing = false;
    framesStarted = false;
    awaitingFrame = false;
    captureResume = null;
    seekAbandon = null;
    stallRetryFn = null;
    stallStopFn = null;
    playWatchdogArm = null;
    self.pauseHook = null;
    self.resumeHook = null;
    if (playCleanup) {
      var stop = playCleanup;
      playCleanup = null;
      stop();
    }
    if (typeof document !== "undefined" && document.removeEventListener) {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
    if (videoUrl && typeof URL !== "undefined" && URL.revokeObjectURL) {
      URL.revokeObjectURL(videoUrl);
    }
    if (video && video.removeAttribute) {
      video.removeAttribute("src");
      if (typeof video.load === "function") video.load();
    }
  }

  // Build 6: why the import died. Everything here is read BEFORE releaseVideo()
  // tears the element down, because once src is removed the duration and the
  // MediaError are gone with it. The page turns this into a report; without it
  // a video that never loaded produced a bare "failed: <nothing useful>".
  function videoErrorOf(v) {
    var e = (v && v.error) ? v.error : null;
    if (!e) return null;
    return { code: e.code || 0, message: e.message || "" };
  }

  function failureContext(err) {
    if (!err || typeof err !== "object" || err.rotoContext) return err;
    var info = {
      stage: self.state,
      frame: self.currentFrame,
      duration: 0,
      width: 0,
      height: 0,
      error: videoErrorOf(video)
    };
    try {
      if (video) {
        var d = video.duration;
        if (typeof d === "number" && d > 0 && d !== Infinity) info.duration = d;
        info.width = video.videoWidth || 0;
        info.height = video.videoHeight || 0;
      }
    } catch (e) {}
    err.rotoContext = info;
    return err;
  }

  return new Promise(function(resolve, reject) {
    function fail(err) {
      failureContext(err);
      releaseVideo();
      if (err && err.cancelled) {
        self.transitionTo("cancelled");
        self.runCleanup(projectId).then(function() {
          reject(err);
        });
      } else {
        self.transitionTo("failed");
        self.runCleanup(projectId).then(function() {
          reject(err);
        });
      }
    }

    // The watchdog lives outside this Promise, so hand it the way out: three
    // stalls on one frame stops the import instead of hanging it.
    stallStopFn = fail;

    function checkCancelled() {
      if (self.cancelRequested) {
        var err = new Error("Import cancelled by user");
        err.cancelled = true;
        throw err;
      }
    }

    // Build 6: the two hooks that pauseImport()/resumeImport() drive. They are
    // installed for the WHOLE import -- probing and audio included -- so a
    // backgrounding at any point halts the loop instead of cancelling it, and
    // they are torn down by releaseVideo() on every exit path.
    self.pauseHook = function() {
      stopStallWatchdog();
      // Build 10: nothing is being captured while paused, so the marker stops
      // moving; the resume hook starts it again.
      stopKeepAlive();
      // A seek whose timeout is still armed would fail the import while the
      // WebView is hidden and delivering nothing. Drop it; the resume path or
      // the stall watchdog puts it back.
      if (seekAbandon) seekAbandon();
      if (playModeActive && video && typeof video.pause === "function") {
        try { video.pause(); } catch (e) {}
      }
    };

    self.resumeHook = function() {
      if (playWatchdogArm && capturing) playWatchdogArm();
      if (!capturing || !framesStarted) return;
      // Build 10: the draw loop starts again with the capture loop, whichever
      // way the resume finds it (parked or waiting on a frame).
      startKeepAlive();
      // A frame is still in flight: let it land, and restart the window so a
      // frame that never lands is reported five seconds after the resume.
      if (awaitingFrame) {
        armStallWatchdog();
        return;
      }
      // Parked on the pause: continue from the same frame.
      if (captureResume) captureResume();
      else armStallWatchdog();
    };

    // Helper: Read File as ArrayBuffer
    function readFileAsArrayBuffer(f) {
      return new Promise(function(res, rej) {
        var reader = new FileReader();
        reader.onload = function(e) { res(e.target.result); };
        reader.onerror = function() { rej(new Error("Failed to read video file for audio extraction")); };
        reader.readAsArrayBuffer(f);
      });
    }

    // Helper: Decode Audio Data
    function decodeAudio(audioCtx, arrayBuffer) {
      return new Promise(function(res, rej) {
        audioCtx.decodeAudioData(arrayBuffer, function(decoded) {
          res(decoded);
        }, function(err) {
          rej(err || new Error("Audio decoding failed"));
        });
      });
    }

    function processMetadata() {
      try {
        checkCancelled();
        var duration = video.duration;
        if (!isFinite(duration) || duration <= 0) {
          fail(new Error("Invalid video duration"));
          return;
        }
        // The window this import extracts. The video's own length is not a
        // limit; the WINDOW is what gets checked, and a clip that fits is its
        // own window.
        var win = self.resolveWindow(duration);
        self.windowStart = win.start;
        self.windowEnd = win.end;
        self.sourceDuration = duration;
        // The count on the film strip and the count extracted are one number:
        // window length x fps, from roto-crop.js.
        var frameCount = self.cropMath().frameCount(win.end - win.start, fps);
        self.timings.frames = frameCount;
        var dims = self.fitSize(video.videoWidth, video.videoHeight, self.longSide);
        if (!isFinite(dims.width) || !isFinite(dims.height) || dims.width <= 0 || dims.height <= 0) {
          fail(new Error("Invalid video dimensions"));
          return;
        }

        var meta = {
          id: projectId,
          mode: "rotoscope",
          fps: fps,
          frameCount: frameCount,
          width: dims.width,
          height: dims.height,
          hasAudio: false,
          status: "importing",
          createdAt: Date.now(),
          // What the caller ASKED for. meta.captureMode says what actually ran;
          // they differ when play mode fell back to seek.
          importMode: self.importMode,
          captureMode: self.importMode
        };

        // The breakdown lives on the meta object so the caller reads it off the
        // result. Same reference as self.timings, so the accumulations below are
        // already visible here.
        meta.timings = self.timings;

        self.storageWrite(function() {
          return self.storage.saveProjectMetadata(meta);
        }).then(function() {
          return processAudio(meta);
        }).catch(fail);
      } catch (e) {
        fail(e);
      }
    }

    // AUDIO STEP PROMISE CHAIN
    function processAudio(meta) {
      var audioStartedAt = self.nowMs();
      // Additive: records why audio is or is not present, and how long the
      // audio step took. Nothing here changes what the import does.
      function audioDone() {
        self.timings.audioMs += self.nowMs() - audioStartedAt;
      }

      try {
        checkCancelled();
      } catch (e) {
        fail(e);
        return;
      }

      self.transitionTo("audio");
      reportProgress("audio", 10);

      var AudioCtxClass = (typeof window !== "undefined")
        ? (window.AudioContext || window.webkitAudioContext)
        : global.AudioContext;

      if (!AudioCtxClass || !file) {
        meta.audioNote = !AudioCtxClass ? "no AudioContext" : "no file";
        audioDone();
        processFrames(meta);
        return;
      }

      var audioCtx = new AudioCtxClass();

      readFileAsArrayBuffer(file)
        .then(function(arrayBuffer) {
          checkCancelled();
          return decodeAudio(audioCtx, arrayBuffer);
        })
        .then(function(decodedBuffer) {
          checkCancelled();
          if (!decodedBuffer.numberOfChannels) {
            meta.audioNote = "decoded 0 channels";
            audioDone();
            processFrames(meta);
            return;
          }
          var rawChannels = [];
          for (var c = 0; c < decodedBuffer.numberOfChannels; c++) {
            rawChannels.push(decodedBuffer.getChannelData(c));
          }
          // Build 12: the frames cover the window, so the sound is cut to the
          // same seconds before it is fitted. A whole-video import is handed
          // the decoder's channels untouched, exactly as before.
          var channels = self.windowCutsAudio()
            ? self.sliceAudio(rawChannels, decodedBuffer.sampleRate,
                self.windowStart, self.windowEnd)
            : rawChannels;
          var fittedChannels = self.fitAudio(channels, decodedBuffer.sampleRate, meta.frameCount, meta.fps);
          var wavBuf = self.encodeWavBuffer(fittedChannels, decodedBuffer.sampleRate);
          var wavBlob = (typeof Blob !== "undefined") ? new Blob([wavBuf], { type: "audio/wav" }) : wavBuf;

          meta.hasAudio = true;
          meta.audioNote = "ok";
          return self.storageWrite(function() {
            return self.storage.saveAudioData(projectId, wavBlob);
          })
            .catch(function(err) {
              throw new Error("Failed to save project audio: " + (err.message || err));
            })
            .then(function() {
              checkCancelled();
              return self.storageWrite(function() {
                return self.storage.saveProjectMetadata(meta);
              });
            });
        })
        .then(function() {
          if (audioCtx && typeof audioCtx.close === "function") audioCtx.close();
          audioDone();
          processFrames(meta);
        })
        .catch(function(err) {
          if (audioCtx && typeof audioCtx.close === "function") audioCtx.close();

          if (err && err.cancelled) {
            fail(err);
          } else if (err && err.message && err.message.indexOf("Failed to save project audio") !== -1) {
            fail(err);
          } else {
            // Non-critical audio problem: fall back to an audio-less import and
            // say why, so the page can show it instead of just hasAudio=false.
            meta.hasAudio = false;
            if (err && err.message && err.message.indexOf("Failed to read video file") !== -1) {
              meta.audioNote = "file read error";
            } else {
              meta.audioNote = "decode failed: " + ((err && err.name) || "unknown");
            }
            audioDone();
            processFrames(meta);
          }
        });
    }

    // FRAME EXTRACTION STEP
    function processFrames(meta) {
      try {
        checkCancelled();
      } catch (e) {
        fail(e);
        return;
      }

      self.transitionTo("frames");

      // Build 6: from here until fill/finalize the loop owns the frame index,
      // so the stall watchdog may run and a pause has somewhere to return to.
      framesStarted = true;
      capturing = true;

      // Build 10: the element goes into the page and the draw loop starts,
      // before either capture mode takes a single frame. Both are torn down by
      // releaseVideo() when the import ends, fails or is cancelled.
      ensureVideoVisible();
      startKeepAlive();

      var canvas = (typeof document !== "undefined" && document.createElement)
        ? document.createElement("canvas")
        : { width: 0, height: 0, getContext: function() { return { drawImage: function() {} }; }, toBlob: function(cb) { cb(new Blob()); } };

      canvas.width = meta.width;
      canvas.height = meta.height;
      var ctx = self.getContext2d(canvas);

      var frameIdx = 0;

      // ---- PLAY CAPTURE (additive: the seek path below stays the fallback) --
      //
      // Plays the muted clip and takes each frame from a
      // requestVideoFrameCallback, mapping it to a slot by mediaTime * fps.
      // Three canvases are the entire encode pool: when all three are busy the
      // video is paused until one comes back, so what is held in memory is
      // bounded by the pool rather than by how fast the decoder runs.

      function captureByPlay(meta) {
        var POOL = 3;
        var lastCaptured = -1;
        var capturedSlots = [];
        var capturedCount = 0;
        var free = [];
        var busy = 0;
        var writesPending = 0;
        var pendingSlot = -1;
        var frameRequest = null;
        var watchdogTimer = null;
        var endedTimer = null;
        var stopped = false;
        var ending = false;
        var phase = "capture";
        var fillQueue = [];

        // Build 6: while play capture runs, the stall watchdog is told "play"
        // between frames and "encode" during draw+toBlob, and a pause knows to
        // stop the element. resumePlay is the loop's parked state: it is what a
        // resume or a stall retry calls to get moving again.
        playModeActive = true;
        stallStage = "play";
        playWatchdogArm = armWatchdog;

        function resumePlay() {
          stallStage = "play";
          if (stopped || phase !== "capture") return;
          var played = video.play();
          if (played && typeof played.catch === "function") played.catch(function () {});
          armWatchdog();
          armStallWatchdog();
          requestFrame();
        }
        captureResume = resumePlay;

        // The one attempt a stall is allowed to make in play mode: play() again
        // and, if no callback is outstanding, ask for one. Deliberately a no-op
        // while the pool is holding the video paused for backpressure -- playing
        // then would present frames with nowhere to encode them.
        function retryPlay() {
          if (stopped || phase !== "capture") return;
          if (pendingSlot >= 0) return;
          if (video && typeof video.play === "function") {
            var played = video.play();
            if (played && typeof played.catch === "function") played.catch(function () {});
          }
          if (frameRequest === null) requestFrame();
        }
        stallRetryFn = retryPlay;

        // Arm the stall window HERE, not on the first frame write. Before this
        // line play mode was capturing with only its own 2 s watchdog armed,
        // and the 5 s stall window was not created until encodeSlot's first
        // successful storage write -- so a play capture that never completed a
        // frame had no stall timer at all, which is how "play mode stalled at
        // frame 5" got no stall line.
        armStallWatchdog();

        function newSurface() {
          var c = (typeof document !== "undefined" && document.createElement)
            ? document.createElement("canvas")
            : { width: 0, height: 0,
                getContext: function() { return { drawImage: function() {} }; },
                toBlob: function(cb) { cb(new Blob()); } };
          c.width = meta.width;
          c.height = meta.height;
          return { canvas: c, ctx: self.getContext2d(c) };
        }

        for (var p = 0; p < POOL; p++) free.push(newSurface());

        function failCancelled() {
          var err = new Error("Import cancelled by user");
          err.cancelled = true;
          fail(err);
        }

        // Stops the watchdog, the callbacks and the element. Safe to call more
        // than once: releaseVideo() nulls playCleanup before it calls in.
        function stopCapture() {
          stopped = true;
          playModeActive = false;
          playWatchdogArm = null;
          stallRetryFn = null;
          if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
          if (endedTimer) { clearTimeout(endedTimer); endedTimer = null; }
          if (frameRequest !== null && typeof video.cancelVideoFrameCallback === "function") {
            try { video.cancelVideoFrameCallback(frameRequest); } catch (e) {}
          }
          frameRequest = null;
          try { video.pause(); } catch (e) {}
          if (video.parentNode && video.parentNode.removeChild) {
            video.parentNode.removeChild(video);
          }
          playCleanup = null;
        }

        function armWatchdog() {
          if (watchdogTimer) clearTimeout(watchdogTimer);
          watchdogTimer = setTimeout(onWatchdog, 2000);
        }

        // Two seconds with no callback. The case the spec names is the first
        // one -- no frame ever arrived -- where play mode is abandoned and the
        // seek path takes over. A stall AFTER frames arrived is treated as the
        // end of the clip instead of hanging the import forever.
        function onWatchdog() {
          watchdogTimer = null;
          if (self.paused) return;          // paused is not a stall: resume re-arms it
          if (stopped || phase !== "capture") return;
          if (self.cancelRequested) { failCancelled(); return; }
          if (capturedCount === 0) {
            meta.captureNote = "play mode produced no frames";
            meta.captureMode = "seek";
            stopCapture();
            captureNextFrame();
            return;
          }
          endCapture();
        }

        function requestFrame() {
          if (stopped || ending || phase !== "capture") return;
          if (typeof video.requestVideoFrameCallback !== "function") return;
          // One frame is outstanding from here until it is written, which is
          // what lets a resume tell "still in flight" from "parked".
          awaitingFrame = true;
          frameRequest = video.requestVideoFrameCallback(onFrame);
        }

        function onFrame(now, info) {
          frameRequest = null;
          if (stopped || phase !== "capture") return;
          if (self.cancelRequested) { failCancelled(); return; }
          armWatchdog();

          var mediaTime = (info && typeof info.mediaTime === "number")
            ? info.mediaTime
            : (video.currentTime || 0);
          var slot = self.playCaptureSlot(mediaTime, meta.fps, meta.frameCount, lastCaptured, self.windowStart);
          if (slot < 0) {
            // Build 12: played past the end of the WINDOW. Stopping here is
            // the same finish the last slot would have reached a moment
            // later -- whatever the decoder skipped is filled from an earlier
            // frame -- and it saves playing out the rest of the source to
            // reach it. Before the window's start this test is false and the
            // callback is simply asked for again.
            if (mediaTime >= self.windowEnd) {
              endCapture();
              return;
            }
            // Out of range, or a duplicate/out-of-order callback for a slot
            // that has already been taken: ignored, never written twice.
            requestFrame();
            return;
          }

          lastCaptured = slot;
          capturedSlots.push(slot);
          capturedCount++;
          self.currentFrame = slot;
          stallStage = "encode";

          if (free.length === 0) {
            // Backpressure: hold the video on this frame until a canvas frees,
            // then encode it and let the clip run again.
            pendingSlot = slot;
            try { video.pause(); } catch (e) {}
            return;
          }

          encodeSlot(slot, free.pop());

          if (lastCaptured >= meta.frameCount - 1) {
            endCapture();
            return;
          }
          if (self.paused) {
            // Parked on a pause: the frame is already with the encoder and
            // resumePlay is the re-entry point, so the element is left alone.
            awaitingFrame = false;
            return;
          }
          requestFrame();
        }

        function encodeSlot(slot, surface) {
          busy++;
          var drawStartedAt = self.perfNow();
          surface.ctx.drawImage(video, 0, 0, meta.width, meta.height);
          var drawDoneAt = self.perfNow();
          self.timings.drawMs += drawDoneAt - drawStartedAt;
          var encodeStartedAt = self.nowMs();

          var onBlob = function(blob) {
            self.timings.encodeMs += self.nowMs() - encodeStartedAt;
            self.timings.blobMs += self.perfNow() - drawDoneAt;
            busy--;
            free.push(surface);

            if (stopped) { checkEnd(); return; }

            if (pendingSlot >= 0) {
              // A canvas came back: encode the frame the video was held on,
              // then let it play again.
              var held = pendingSlot;
              pendingSlot = -1;
              encodeSlot(held, free.pop());
              var resumed = video.play();
              if (resumed && typeof resumed.catch === "function") resumed.catch(function() {});
              requestFrame();
            }

            try {
              checkCancelled();
            } catch (e) {
              fail(e);
              return;
            }
            if (!blob) {
              fail(new Error("Canvas toBlob failed on frame " + slot));
              return;
            }

            writesPending++;
            self.storageWrite(function() {
              return self.storage.saveFrameBlob(meta.id, slot, blob);
            }).then(function() {
              writesPending--;
              var p = 20 + Math.round(((slot + 1) / meta.frameCount) * 75);
              reportProgress("frames", p);
              // A frame landed: the five second window starts again and the
              // loop is waiting on the element rather than on the encoder.
              stallStage = "play";
              armStallWatchdog();
              checkEnd();
            }, function(err) {
              writesPending--;
              fail(err);
            });
          };

          if (typeof surface.canvas.toBlob === "function") {
            surface.canvas.toBlob(onBlob, "image/jpeg", self.jpegQuality);
          } else {
            onBlob(new Blob());
          }
        }

        function endCapture() {
          if (stopped || phase !== "capture") return;
          ending = true;
          if (watchdogTimer) { clearTimeout(watchdogTimer); watchdogTimer = null; }
          checkEnd();
        }

        // The capture phase is over only when every encode and every storage
        // write has landed, because the fill step reads those frames back.
        function checkEnd() {
          if (stopped || !ending || phase !== "capture") return;
          if (busy > 0 || writesPending > 0) return;
          phase = "fill";
          // Capture is over. The stall watchdog belongs to the frame loop, so
          // it goes with it: a fill that hangs is not a frame stall.
          capturing = false;
          stallRetryFn = null;
          stopStallWatchdog();
          startFill();
        }

        function startFill() {
          var plan = self.fillPlan(capturedSlots, meta.frameCount);
          meta.filledFrames = plan.length;
          if (!meta.captureNote && plan.length * 10 > meta.frameCount) {
            meta.captureNote = "filled " + plan.length + " of " + meta.frameCount +
              " frames (>10% of the clip)";
          }
          fillQueue = plan;
          nextFill();
        }

        function nextFill() {
          if (stopped) return;
          if (!fillQueue.length) { finishPlay(); return; }
          var item = fillQueue.shift();
          if (item.from < 0) {
            fail(new Error("play capture stored no frame to fill slot " + item.slot));
            return;
          }
          try {
            checkCancelled();
          } catch (e) {
            fail(e);
            return;
          }
          self.storage.getFrameBlob(meta.id, item.from).then(function(blob) {
            if (stopped) return undefined;
            try {
              checkCancelled();
            } catch (e) {
              fail(e);
              return undefined;
            }
            if (!blob) throw new Error("no stored frame " + item.from + " for slot " + item.slot);
            return self.storageWrite(function() {
              return self.storage.saveFrameBlob(meta.id, item.slot, blob);
            });
          }).then(function() {
            nextFill();
          }, function(err) {
            fail(err);
          });
        }

        function finishPlay() {
          if (stopped) return;
          phase = "done";
          stopCapture();
          finalizeProject(meta);
        }

        video.onended = function() {
          if (stopped || phase !== "capture" || ending) return;
          // The last callback can land just after 'ended'; give it a moment so
          // the tail slot is captured rather than filled from an earlier one.
          if (endedTimer) return;
          endedTimer = setTimeout(function() {
            endedTimer = null;
            endCapture();
          }, 100);
        };

        // Build 10: element in the page, visible, and moving with the draw
        // loop. ensureVideoVisible() is idempotent, and is what puts the
        // element back after a play capture that fell back to seeking had
        // stopped and detached it.
        ensureVideoVisible();

        // Attach inside the viewport: an off-screen element may present no
        // frames at all. ensureVideoVisible() owns the size, position and
        // opacity now -- 160 px, opacity 1 -- and this keeps only what play
        // mode itself needs: a rate and a start from the top.
        try { video.playbackRate = self.playbackRate; } catch (rateErr) {}
        // Build 12: play starts at the TOP OF THE WINDOW rather than at 0, so
        // the first callback already carries a time inside it. A callback from
        // before the window is dropped by slotForMediaTime either way; skipping
        // a seek that is already where it should be costs no wait.
        try {
          if (Math.abs((video.currentTime || 0) - self.windowStart) > 0.01) {
            video.currentTime = self.windowStart;
          }
        } catch (timeErr) {}

        playCleanup = function() { stopCapture(); };

        armWatchdog();
        var played = video.play();
        if (played && typeof played.catch === "function") {
          played.catch(function() {
            // Autoplay refused: no callback will ever arrive, so this is the
            // same case as the watchdog -- fall back to seeking.
            if (stopped || phase !== "capture" || capturedCount > 0) return;
            meta.captureNote = "play mode produced no frames";
            meta.captureMode = "seek";
            stopCapture();
            captureNextFrame();
          });
        }
        requestFrame();
      }

      if (self.importMode === "play" && typeof video.requestVideoFrameCallback === "function") {
        meta.captureMode = "play";
        meta.filledFrames = 0;
        captureByPlay(meta);
        return;
      }
      meta.captureMode = "seek";
      meta.filledFrames = 0;
      if (self.importMode === "play") {
        meta.captureNote = "requestVideoFrameCallback unavailable, used seek mode";
      }

      // ---- BUILD 9: THE PIPELINE (seek mode only) -------------------------
      //
      // Off, the loop is the build 8 one and runs untouched: seek, draw,
      // encode, write, then the next seek. On, the seek for frame N+1 starts
      // the moment frame N has been drawn, and frame N's toBlob plus its
      // storage write run beside that seek.
      //
      // Two frames in flight is the cap. A third would hold a third decoded
      // frame and its pixels on a phone that already runs out of memory here,
      // and it could not write any sooner anyway: the writes are issued in
      // ascending index order, so frame 3's write could not start until frame
      // 0's had finished.
      //
      // Each in-flight frame draws on its OWN canvas of the pair (index
      // parity), so frame N's toBlob can never see frame N+1's drawImage land
      // underneath it.
      var pipeOn = (self.pipeline === true);
      var PIPE_MAX = 2;
      var pipeInFlight = 0;    // drawn, storage write not finished
      var pipeWaiting = false; // parked at the cap, waiting for a write
      var pipeBlobs = {};      // index -> encoded blob, waiting its turn
      var pipeNextWrite = 0;   // lowest index whose write has not started
      var pipeWriting = false; // a storage write is running
      var pipeCanvases = [canvas];
      var pipeCtxs = [ctx];
      meta.pipeline = pipeOn;

      function pipeSlot(idx) {
        var slot = idx % PIPE_MAX;
        if (!pipeCtxs[slot]) {
          var c = (typeof document !== "undefined" && document.createElement)
            ? document.createElement("canvas")
            : { width: 0, height: 0, getContext: function() { return { drawImage: function() {} }; }, toBlob: function(cb) { cb(new Blob()); } };
          c.width = meta.width;
          c.height = meta.height;
          pipeCanvases[slot] = c;
          pipeCtxs[slot] = self.getContext2d(c);
        }
        return slot;
      }

      // The ordered write pump. Blobs land in whatever order toBlob finishes;
      // storage is only ever handed ONE index at a time, ascending, so the
      // frames on disk are 0, 1, 2 ... even though the encodes raced.
      function pipeFlush() {
        if (!pipeOn || !capturing || pipeWriting) return;
        var idx = pipeNextWrite;
        var blob = pipeBlobs[idx];
        if (!blob) return;   // still encoding; that callback comes back here
        pipeWriting = true;
        self.storageWrite(function() {
          return self.storage.saveFrameBlob(projectId, idx, blob);
        }).then(function() {
          pipeWriting = false;
          if (!capturing) return;
          delete pipeBlobs[idx];
          pipeNextWrite++;
          pipeInFlight--;
          var p = 20 + Math.round((pipeNextWrite / meta.frameCount) * 75);
          reportProgress("frames", p);
          pipeFlush();
          pipeContinue();
        }).catch(function(err) {
          pipeWriting = false;
          if (!capturing) return;
          // The frame number is the whole point of the message: without it a
          // failed write is indistinguishable from a failed import at frame 0.
          fail(new Error("Write failed on frame " + idx + ": " +
            ((err && err.message) || err)));
        });
      }

      // What every completed write does: open the door for the frame parked at
      // the cap, or walk into the finish once the last write of the last frame
      // has landed.
      function pipeContinue() {
        if (!pipeOn || !capturing) return;
        if (frameIdx >= meta.frameCount) {
          // Drain: captureNextFrame finishes when nothing is left in flight,
          // and re-arms the watchdog while something still is.
          captureNextFrame();
          return;
        }
        if (pipeWaiting && pipeInFlight < PIPE_MAX && !self.paused) {
          pipeWaiting = false;
          captureNextFrame();
        }
      }

      function captureNextFrame() {
        // Always the re-entry point, even when it immediately parks: a resume
        // with nothing in flight comes straight back here.
        captureResume = captureNextFrame;
        // Build 10: the element is re-checked on every entry rather than once,
        // because play mode's stopCapture() detaches it when it falls back to
        // seeking and the seek loop is entered from there.
        ensureVideoVisible();
        // Entering the loop is a fresh decision about capacity, so a previous
        // park at the cap does not carry over.
        pipeWaiting = false;

        if (self.paused) {
          // Parked. frameIdx has not advanced, so resuming continues from the
          // frame the pause stopped on rather than skipping one.
          awaitingFrame = false;
          return;
        }
        if (frameIdx >= meta.frameCount) {
          // Pipeline: every frame is drawn, but the last writes may still be
          // running. Finishing now would write the metadata before the frames
          // it describes, so the writes call back into this same function.
          if (pipeOn && pipeInFlight > 0) {
            awaitingFrame = false;
            stallStage = "write";
            stallRetryFn = function() {
              if (self.paused) return;
              if (pipeInFlight === 0) captureNextFrame();
            };
            armStallWatchdog();
            return;
          }
          awaitingFrame = false;
          captureResume = null;
          stallRetryFn = null;
          seekAbandon = null;
          capturing = false;
          stopStallWatchdog();
          return finalizeProject(meta);
        }
        // Pipeline: at the cap. A write finishing is what opens the door, and
        // the stall watchdog covers the case where one never does.
        if (pipeOn && pipeInFlight >= PIPE_MAX) {
          pipeWaiting = true;
          awaitingFrame = false;
          stallStage = "write";
          stallRetryFn = function() {
            if (self.paused) return;
            if (pipeInFlight < PIPE_MAX) {
              pipeWaiting = false;
              captureNextFrame();
            }
          };
          armStallWatchdog();
          return;
        }
        try {
          checkCancelled();
        } catch (e) {
          fail(e);
          return;
        }

        self.currentFrame = frameIdx;
        awaitingFrame = true;
        stallStage = "seek";
        armStallWatchdog();

        // Build 12: counted from the window's own start, so frame 0 of a
        // window that begins at 12 s seeks to 12 s and not to 0.
        var targetTime = self.frameTime(frameIdx, meta.fps, video.duration, self.windowStart);
        var seekTimeout = null;
        var seekAttempts = 0;
        var seekStartedAt = 0;
        // Build 10: had THIS frame to be re-issued before it landed. That, and
        // only that, is what lets a landing within two seconds of a touch be
        // counted as "touch resumed".
        var seekTroubled = false;
        // Attempt 2 sets currentTime twice, so "seeked" can arrive more than
        // once for one frame. Only the first one may move the loop on: the
        // second would draw and write the same frame a second time.
        var seekSettled = false;

        // Build 6: while paused, a seek whose timeout is still armed could fail
        // the import from a backgrounded WebView that is delivering nothing.
        // Dropping the timeout costs nothing -- the resume re-enters this frame
        // and arms it again, and the stall watchdog covers the wait.
        seekAbandon = function() {
          if (seekTimeout) {
            clearTimeout(seekTimeout);
            seekTimeout = null;
          }
        };

        // The stall watchdog's single attempt to continue: the SAME frame,
        // re-seeked, with a fresh timeout. The previous timeout is cleared
        // first so the two cannot race each other.
        stallRetryFn = function() {
          if (self.paused) return;
          if (seekTimeout) { clearTimeout(seekTimeout); seekTimeout = null; }
          stallStage = "seek";
          seekTroubled = true;
          self.timings.seekRetries++;
          doSeek();
          armSeekTimeout();
        };

        function doSeek() {
          stallStage = "seek";
          seekStartedAt = self.nowMs();
          seekSettled = false;
          video.currentTime = targetTime;
        }

        function armSeekTimeout() {
          seekTimeout = setTimeout(onSeekTimeout, self.seekTimeoutMs);
        }

        // Build 10: a timeout is no longer the end of the import. Each of the
        // three attempts asks for the SAME frame in a DIFFERENT way, because
        // the failure the phone saw was a decoder that had gone quiet, not a
        // time that was wrong:
        //   1. set currentTime to the same time again,
        //   2. pause, step off the time by a thousandth and step back,
        //   3. play() then pause() then seek again.
        // Each attempt is counted, and each one re-arms the timeout, so the
        // fourth silence is the one that fails.
        function runSeekAttempt(attempt) {
          stallStage = "seek";
          seekTroubled = true;
          self.timings.seekRetries++;
          if (attempt === 1) {
            doSeek();
            return;
          }
          if (attempt === 2) {
            try { if (video && typeof video.pause === "function") video.pause(); } catch (e) {}
            seekSettled = true;
            try { video.currentTime = targetTime + 0.001; } catch (e) {}
            seekStartedAt = self.nowMs();
            seekSettled = false;
            try { video.currentTime = targetTime; } catch (e) {}
            return;
          }
          try {
            if (video && typeof video.play === "function") {
              var played = video.play();
              if (played && typeof played.catch === "function") played.catch(function () {});
            }
          } catch (e) {}
          try { if (video && typeof video.pause === "function") video.pause(); } catch (e) {}
          doSeek();
        }

        // The whole answer to "why did this frame not arrive": which frame,
        // how many attempts it took, and what the page and the element looked
        // like when the last one gave up.
        function seekTimeoutError() {
          var readyState = (video && typeof video.readyState === "number") ? video.readyState : -1;
          var isPaused = !!(video && video.paused);
          var isSeeking = !!(video && video.seeking);
          var hidden = (typeof document !== "undefined") ? !!document.hidden : false;
          return new Error("Timeout seeking frame " + frameIdx + " after " + seekAttempts +
            " attempts (readyState " + readyState + ", paused " + isPaused +
            ", seeking " + isSeeking + ", document.hidden " + hidden +
            ") at time " + targetTime);
        }

        function onSeekTimeout() {
          if (seekAttempts < 3) {
            seekAttempts++;
            runSeekAttempt(seekAttempts);
            armSeekTimeout();
          } else {
            fail(seekTimeoutError());
          }
        }

        video.onseeked = function() {
          if (seekSettled) return;
          seekSettled = true;
          if (seekTimeout) clearTimeout(seekTimeout);
          seekTimeout = null;
          stallStage = "encode";
          self.timings.seekMs += self.nowMs() - seekStartedAt;
          // Build 10: the evidence for the guess. A frame that had stalled or
          // timed out, then finished within two seconds of a touch on the page,
          // is a frame the touch is what woke up.
          if (seekTroubled && lastTouchAt > 0) {
            var sinceTouch = Date.now() - lastTouchAt;
            if (sinceTouch >= 0 && sinceTouch <= 2000) self.timings.touchResumed++;
          }

          // rafWait is everything between the seek settling and the frame
          // being drawn: on device this is where a display refresh shows up.
          var rafQueuedAt = self.perfNow();
          var raf = (typeof requestAnimationFrame !== "undefined") ? requestAnimationFrame : function(cb) { setTimeout(cb, 0); };
          raf(function() {
            var rafStartedAt = self.perfNow();
            self.timings.rafWaitMs += rafStartedAt - rafQueuedAt;
            try {
              checkCancelled();
              if (video.error) { fail(new Error("Video has error frame " + frameIdx)); return; }
              var encodeStartedAt = self.nowMs();
              var drawStartedAt = self.perfNow();
              // Build 9: the index this frame is drawn AS. In pipeline mode the
              // loop moves on before the encode has finished, so every step
              // after the draw has to remember which frame it belongs to.
              var drawnIdx = frameIdx;
              var slot = pipeOn ? pipeSlot(drawnIdx) : -1;
              var drawCtx = pipeOn ? pipeCtxs[slot] : ctx;
              var drawCanvas = pipeOn ? pipeCanvases[slot] : canvas;
              if (!video || video.readyState < 2) { fail(new Error("Video not ready for frame " + frameIdx)); return; }
              drawCtx.drawImage(video, 0, 0, meta.width, meta.height);
              var drawDoneAt = self.perfNow();
              self.timings.drawMs += drawDoneAt - drawStartedAt;

              var handleBlob = function(blob) {
                self.timings.encodeMs += self.nowMs() - encodeStartedAt;
                // blob spans draw-done to encode-done, i.e. toBlob itself.
                self.timings.blobMs += self.perfNow() - drawDoneAt;
                try {
                  // toBlob is async, so this can land after cancel() landed.
                  // No storage write may start once cancel has been requested.
                  checkCancelled();
                } catch (e) {
                  fail(e);
                  return;
                }
                if (!blob) {
                  fail(new Error("Canvas toBlob failed on frame " + drawnIdx));
                  return;
                }
                if (pipeOn) {
                  if (!capturing) return;
                  // Handed to the ordered pump, which writes it under the index
                  // it was DRAWN with, in ascending order, so the frames reach
                  // storage as 0, 1, 2 ... however the encodes landed.
                  pipeBlobs[drawnIdx] = blob;
                  pipeFlush();
                  return;
                }
                self.storageWrite(function() {
                  return self.storage.saveFrameBlob(projectId, frameIdx, blob);
                }).then(function() {
                  frameIdx++;
                  var p = 20 + Math.round((frameIdx / meta.frameCount) * 75);
                  reportProgress("frames", p);
                  setTimeout(captureNextFrame, 15);
                }).catch(fail);
              };

              if (pipeOn) {
                // The frame is on its own canvas now: the loop owns the next
                // frame from here, so frame N's encode and write below run
                // beside frame N+1's seek.
                frameIdx++;
                pipeInFlight++;
              }

              if (typeof drawCanvas.toBlob === "function") {
                drawCanvas.toBlob(handleBlob, "image/jpeg", self.jpegQuality);
              } else {
                handleBlob(new Blob());
              }

              if (pipeOn) {
                captureNextFrame();
              }
            } catch (err) {
              fail(err);
            }
          });
        };

        armSeekTimeout();

        doSeek();
      }

      captureNextFrame();
    }

    // FINALIZE PROJECT
    function finalizeProject(meta) {
      // Capture is over whichever path got here; nothing may raise a stall
      // while the project metadata is being written.
      capturing = false;
      stallRetryFn = null;
      captureResume = null;
      stopStallWatchdog();

      try {
        checkCancelled();
      } catch (e) {
        fail(e);
        return;
      }

      self.transitionTo("finalizing");
      reportProgress("finalizing", 98);

      meta.status = "ready";
      self.storageWrite(function() {
        return self.storage.saveProjectMetadata(meta);
      }).then(function() {
        self.transitionTo("done");
        reportProgress("done", 100);
        releaseVideo();
        resolve(meta);
      }).catch(fail);
    }

    if (video.onloadedmetadata !== undefined) {
      video.onloadedmetadata = processMetadata;
      video.onerror = function() {
        fail(new Error("Video element loading failed"));
      };
    } else {
      processMetadata();
    }
  });
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = RotoVideoImporter;
}
