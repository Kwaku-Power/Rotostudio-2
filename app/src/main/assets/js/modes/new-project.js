  orientSheet.addEventListener("click", e => { if (e.target === orientSheet) orientSheet.classList.remove("open"); });
  document.getElementById("orientClose").addEventListener("click", () => orientSheet.classList.remove("open"));
  orientSheet.querySelectorAll("[data-orient]").forEach(t => t.addEventListener("click", () => {
    orientSheet.classList.remove("open");
    const mode = sheetMode;
    saveWS();
    if (mode !== "Sketch") {
      const chosenFps = readFps();
      projectFps = chosenFps;
      if (window.rotoSetFps) window.rotoSetFps(chosenFps);       // keep the Settings screen in step
    }
    setProject(t.dataset.orient, sizeQ, mode);
    wsMode = mode;
    delete WS[mode];
    newLib(mode);
    openEditor(mode);
  }));
  document.getElementById("orientContinue").addEventListener("click", () => {
    const mode = sheetMode;
    orientSheet.classList.remove("open");
    if (wsMode !== mode) { saveWS(); loadWS(mode); }
    openEditor(mode);
  });

  // ---- settings screen: navigation, controls, and the connections to the app ----