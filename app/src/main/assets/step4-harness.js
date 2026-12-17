// ==========================================
// ROTOSTUDIO STEP 4 TIMELINE HARNESS
// Dev page only. Drives RotoTimeline against the shipping Step 3 engine: the
// controls are the timeline's whole public surface, nothing else. index.html
// still runs step 2 and index-step3.html still runs the step 3 harness.
//
// Classic scripts on purpose: ES modules are blocked over file:// in a WebView,
// so everything hangs off globals.
// ==========================================

(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };

  if (typeof RotoProject !== "function" || typeof RotoCanvasEngine !== "function" ||
      typeof RotoInputController !== "function" || typeof RotoTimeline !== "function") {
    console.error("Step 4 page: step1-data.js, step3-*.js or step4-timeline.js did not load.");
    return;
  }

  var project = new RotoProject(1080, 1920, 24);

  var engine = new RotoCanvasEngine($("view"), project, {
    background: "#14141a",
    dpr: 1,
    cacheBudgetMB: 48,
    cacheMaxEntries: 48
  });

  // The timeline reads nothing but isDrawing, so the controller's job here is
  // only to be the thing that reports a finger on the glass.
  var input = new RotoInputController($("view"), project, engine);

  var timeline = new RotoTimeline(project, engine, input, {
    fps: 24,
    loop: false,
    lockFrameCount: false,
    onChange: function (frame, count, playing) {
      $("frameNum").textContent = frame;
      $("frameCount").textContent = count;
      var scrub = $("scrub");
      // max has to follow the count: appendFrame() is the only edit, and it
      // makes a frame the slider could otherwise never reach.
      if (Number(scrub.max) !== count - 1) scrub.max = count - 1;
      scrub.value = frame;
      $("play").className = playing ? "on" : "off";
    }
  });

  // --- CONTROLS ---

  $("framePrev").onclick = function () { timeline.prevFrame(); };
  $("frameNext").onclick = function () { timeline.nextFrame(); };
  $("play").onclick = function () { timeline.togglePlay(); };

  $("loop").onclick = function () {
    this.className = timeline.setLoop(!timeline.loop) ? "on" : "off";
  };

  $("scrub").oninput = function () { timeline.setFrame(Number(this.value)); };

  $("fps").oninput = function () { timeline.setFps(Number(this.value)); };

  $("frameAdd").onclick = function () {
    // Refused when lockFrameCount is set; the count simply does not move.
    timeline.appendFrame();
  };

  // Prime the readout and the slider range.
  timeline.setFrame(project.currentFrameIndex);
}());
