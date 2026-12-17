
(function(){
  var p=document.getElementById("perfPanel");
  var drawAvg=0, drawWorst=0, drawOver=0, drawCount=0;
  var playTargetFps=10, playActualFps=0, playAcc=0, playSteps=0, playLate=0, playSkipped=0;
  var canvasW, canvasH, screenW, screenH, layerCount=0, frameCount=0;

  function updatePerfPanel(){
    p.style.display="none";
    p.style.display="block";
    p.querySelectorAll("div:nth-child(2)")[0].textContent="Draw: "+Math.round(drawAvg)+"/"+Math.round(drawWorst)+" ms";
    p.querySelectorAll("div:nth-child(3)")[0].textContent="Over 16.6ms: "+drawOver;
    p.querySelectorAll("div:nth-child(4)")[0].textContent="Play: "+Math.round(playTargetFps)+"/"+Math.round(playActualFps)+" fps";
    p.querySelectorAll("div:nth-child(5)")[0].textContent="Avg frame: "+Math.round(playAcc/ Math.max(1,playSteps))+" ms";
    p.querySelectorAll("div:nth-child(6)")[0].textContent="Late: "+playLate+" / Skipped: "+playSkipped;
    p.querySelectorAll("div:nth-child(7)")[0].textContent="Canvas: "+canvasW+"x"+canvasH+" px";
    p.querySelectorAll("div:nth-child(8)")[0].textContent="Screen: "+screenW+"x"+screenH+" px";
    p.querySelectorAll("div:last-child")[0].textContent="Layers: "+layerCount+" / Frames: "+frameCount;
    p.style.display="none";
  }

  function resetDraw(){
    drawAvg=0; drawWorst=0; drawOver=0; drawCount=0;
  }
  function recordDraw(ms){
    drawCount++; drawAvg=(drawAvg*(drawCount-1)+ms)/drawCount; drawWorst=Math.max(drawWorst,ms); if(ms>16.6) drawOver++;
  }

  function resetPlay(){
    playTargetFps=10; playActualFps=0; playAcc=0; playSteps=0; playLate=0; playSkipped=0;
  }
  function recordPlayFrame(ms, targetMs){
    playSteps++; playAcc+=ms;
    playActualFps=Math.round(1000/Math.max(0.1,playAcc/playSteps));
    if(ms>targetMs) playLate++; else playSkipped++;
  }

  function resetCanvas(){
    var cv=document.getElementById("sheet"); canvasW=cv.width; canvasH=cv.height;
    var r=cv.getBoundingClientRect(); screenW=r.width; screenH=r.height;
    var LY=window.ROTO_LAYER_LIST||{list:[]}; layerCount=LY.list?LY.list.length:0;
    frameCount=frames.length;
    updatePerfPanel();
  }

  // stroke end: show drawing stats
  document.addEventListener("pointerup",function(e){
    if(!e.target.ownerDocument.getElementById("sheetWrap")) return;
    resetDraw();
    if(p.classList) p.classList.toggle("open");
    updatePerfPanel();
  });

  // tap anywhere to toggle panel visibility (non-blocking: pointer-events:none on panel)
  p.addEventListener("click",function(e){ e.stopPropagation(); });

  resetCanvas();
})();
