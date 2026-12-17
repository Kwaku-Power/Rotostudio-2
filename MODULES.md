# RotoStudio Module Map

Source: `app/src/main/assets/index-app.html`, split on 2026-12-11 and renamed on 2026-12-12.
The shell loads classic scripts; one inline module script imports `roto-export-mp4.js`.

## Totals

- JS modules: 26 files, 7167 lines.
- CSS modules: 8 files, 1373 lines.
- Total split assets: 34 files, 8540 lines.
- External scripts still loaded directly by the shell: `history-budget.js`, `RotoStorage.js`, `roto-crop.js`, `RotoVideoImporter.js`, `roto-import.js`, `roto-export.js`, `roto-export-mp4.js`.

## Load Order

Classic JS, in shell order:

1. `js/core/state.js`
2. `js/core/project-model.js`
3. `js/tools/shapes.js`
4. `js/core/opacity-snapshots.js`
5. `js/layers/layer-panel.js`
6. `js/timeline/timeline-render.js`
7. `js/core/history-workspace.js`
8. `js/ui/color-picker-sheet.js`
9. `js/timeline/onion-panel.js`
10. `js/ui/home.js`
11. `js/ui/home-helpers.js`
12. `js/tools/brush-pen.js`
13. `js/modes/orientation-sheet.js`
14. `js/modes/new-project.js`
15. `js/ui/settings.js`
16. `js/timeline/tween-duplicate.js`
17. `js/tools/lasso-playback.js`
18. `js/tools/fill-eyedrop-view.js`
19. `js/core/viewport.js`
20. `js/media/video-ref.js`
21. `js/core/keyboard-bootstrap.js`
22. `js/media/audio.js`
23. `js/project/import-export.js`
24. `js/ui/profile-store.js`
25. `js/ui/error-report.js` (loaded in `<head>`)
26. `js/ui/perf-panel.js`

CSS:

1. `css/fonts.css`
2. `css/base.css`
3. `css/panels-dialogs.css`
4. `css/home-small-tools.css`
5. `css/settings.css`
6. `css/layout-landscape.css`
7. `css/sheets.css`
8. `css/profile.css`

## Shared-State Rules

- Top-level `var`/function declarations and top-level `const`/`let` declarations are shared across classic scripts in load order.
- IIFE files hide internals and publish only their `window.*` entry points.
- The split preserves source order, with one intentional hoisting fix: `layer-panel.js` definitions and `timeline/timeline-render.js` load before `history-workspace.js` so its startup `commit()` can see `resetHistory()` and `renderTimeline()`.
- `timeline/onion-panel.js` keeps the top-level `renderLayers()` call and deferred layer-panel setup at their original position.
- Cross-file references reported below come from static analysis. Some are runtime/callback references, not load-time dependencies.

## JS Modules

### `js/core/state.js` — 193 lines

Core editor state and frame/layer compositing: canvas and context handles, current frame/tool/shape, layers, onion-skin buffers, flat-frame materialization, and the stack refresh helpers used by every editor area.

Top level: `labels`, `currentTool`, `currentShape`, `status`, `toolBtns`, `cv`, `panelTapGuard`, `ctx`, `onionCv`, `octx`, `previewCv`, `pctx`, `frames`, `cur`, `eraserSize`, `stabilizer`, `rawEnd`, `brushOpacity`, `loCv`, `hiCv`, `lyTmp`, `lyOut`, `liveSrc`, `stCv`, `stctx`, `LY`, `lyFit`, `setCanvasVisible`, `composeFrame`, `getFlat`, `materializeFrame`, `releaseFlat`, `recompose`, `recomposeAll`, `stampLayer`, `refreshStack`, `loadActive`, `liveComposite`, `stageTmp`.

Depends on: `core/history-workspace.js`.
Referenced by: `core/project-model.js`, `tools/shapes.js`, `core/opacity-snapshots.js`, `layers/layer-panel.js`, `timeline/timeline-render.js`, `core/history-workspace.js`, `ui/color-picker-sheet.js`, `timeline/onion-panel.js`, `tools/brush-pen.js`, `modes/orientation-sheet.js`, `ui/settings.js`, `timeline/tween-duplicate.js`, `tools/lasso-playback.js`, `tools/fill-eyedrop-view.js`, `core/viewport.js`, `media/video-ref.js`, `core/keyboard-bootstrap.js`, `media/audio.js`, `project/import-export.js`, `ui/perf-panel.js`.

### `js/core/project-model.js` — 116 lines

Stage geometry and project model: project dimensions/orientation, sheet layout, stage patch composition, onion-skin state, sketch-mode drawing state, input coordinates, and the shape-tool list.

Top level: `composeStagePatch`, `blitPatch`, `onion`, `tbDrag`, `onionColor`, `PROJECT`, `sizeFor`, `layoutSheet`, `unit`, `fitOverlay`, `SKETCH_PX`, `undoLimit`, `setProject`, `drawing`, `strokePoints`, `pos`, `SHAPE_TOOLS`.

Depends on: `core/state.js`, `layers/layer-panel.js`, `tools/lasso-playback.js`, `tools/fill-eyedrop-view.js`, `timeline/timeline-render.js`.
Referenced by: `tools/shapes.js`, `core/opacity-snapshots.js`, `timeline/timeline-render.js`, `core/history-workspace.js`, `ui/color-picker-sheet.js`, `timeline/onion-panel.js`, `ui/home.js`, `ui/home-helpers.js`, `tools/brush-pen.js`, `modes/orientation-sheet.js`, `modes/new-project.js`, `ui/settings.js`, `tools/lasso-playback.js`, `tools/fill-eyedrop-view.js`, `core/viewport.js`, `media/video-ref.js`, `core/keyboard-bootstrap.js`, `project/import-export.js`.

### `js/tools/shapes.js` — 1646 lines

Complete shape editor. One top-level `ShapeEd` IIFE owns shape data, hit testing, path drawing, selection handles, transforms, duplicate/delete, and shape undo integration.

Top level: `var ShapeEd`.
Depends on: `core/history-workspace.js`, `core/state.js`, `core/project-model.js`, `tools/brush-pen.js`, `tools/fill-eyedrop-view.js`, `timeline/timeline-render.js`.
Referenced by: `core/opacity-snapshots.js`, `timeline/timeline-render.js`, `core/history-workspace.js`, `ui/color-picker-sheet.js`, `tools/lasso-playback.js`, `tools/fill-eyedrop-view.js`, `core/viewport.js`, `media/video-ref.js`, `core/keyboard-bootstrap.js`, `project/import-export.js`.

Exception: kept whole. Splitting this IIFE would require rewriting and risk behavior changes.

#### ShapeEd Internals

Line ranges are inclusive and refer to `js/tools/shapes.js`. Only named functions are listed; anonymous event handlers are not.

**Requested feature locations**

| Feature | Group and line range |
| --- | --- |
| Bezier vector pen | `Bezier vector paths` 171-269; vector drawing overlay 829-897; vector input 966-1153; vector panel 1375-1453 |
| Bucket fill | not present in `ShapeEd`; implemented in `js/tools/fill-eyedrop-view.js` |
| Select / scale box | `Geometry and transforms` 19-77; `Hit testing and selection geometry` 310-379; selection overlay 692-751; pointer input 1160-1315 |
| Copy / paste / mirror | not present |
| Pivot | not present as a named pivot control; rotation uses the selection centre or supplied anchor |
| Rotate | `Geometry and transforms` 7-54; `applyRotate` 373-379; pointer drag handling 1305-1312 |

#### Geometry and transforms (7-77)

| Function | Start | End |
| --- | ---: | ---: |
| `rotatePoint` | 7 | 10 |
| `toLocal` | 11 | 11 |
| `toWorld` | 12 | 15 |
| `dist` | 16 | 16 |
| `newBox` | 19 | 27 |
| `resizeShape` | 30 | 45 |
| `rotationFor` | 48 | 54 |
| `hitTest` | 63 | 77 |

#### Point and node editing (79-169)

| Function | Start | End |
| --- | ---: | ---: |
| `refit` | 81 | 94 |
| `toPoly` | 95 | 111 |
| `catmull` | 113 | 120 |
| `bezierMid` | 121 | 124 |
| `nearestEdge` | 126 | 143 |
| `insertPoint` | 145 | 151 |
| `removePoint` | 152 | 169 |

#### Bezier vector paths (171-269)

| Function | Start | End |
| --- | ---: | ---: |
| `isVec` | 174 | 174 |
| `clampN` | 175 | 175 |
| `lerpP` | 176 | 176 |
| `mkVecPt` | 177 | 179 |
| `bezPoint` | 180 | 186 |
| `traceVPath` | 187 | 201 |
| `vecSegCount` | 202 | 202 |
| `vecNearest` | 203 | 216 |
| `insertVecPoint` | 217 | 228 |
| `setVecHandle` | 229 | 239 |
| `makeVecSmooth` | 240 | 257 |
| `toggleVecType` | 258 | 262 |
| `newVecPath` | 263 | 269 |

#### Hit testing and selection geometry (272-379)

| Function | Start | End |
| --- | ---: | ---: |
| `distToSeg` | 272 | 278 |
| `pointInPoly` | 279 | 288 |
| `pointInShape` | 289 | 307 |
| `worldPts` | 310 | 324 |
| `bboxOf` | 325 | 335 |
| `hitMulti` | 337 | 350 |
| `scaleFactor` | 351 | 355 |
| `applyMove` | 357 | 361 |
| `applyScale` | 362 | 372 |
| `applyRotate` | 373 | 379 |

#### Line tool math (382-402)

| Function | Start | End |
| --- | ---: | ---: |
| `lineRefit` | 384 | 389 |
| `newLine` | 390 | 395 |
| `lineEnd` | 396 | 396 |
| `lineLength` | 397 | 397 |
| `moveLineEnd` | 398 | 402 |

#### State, images, and crop (405-539)

| Function | Start | End |
| --- | ---: | ---: |
| `$` | 408 | 408 |
| `isShapeTool` | 423 | 423 |
| `sync` | 424 | 429 |
| `serialize` | 432 | 432 |
| `parse` | 433 | 433 |
| `tag` | 434 | 434 |
| `copyTag` | 435 | 435 |
| `byId` | 436 | 439 |
| `selShapes` | 440 | 442 |
| `clone` | 443 | 443 |
| `imageEl` | 446 | 461 |
| `cropTarget` | 464 | 467 |
| `toggleCrop` | 468 | 473 |
| `cropHit` | 474 | 485 |
| `cropMove` | 486 | 504 |
| `addImage` | 505 | 511 |
| `idsOfGroupOf` | 512 | 515 |
| `pickShape` | 516 | 523 |
| `selectShape` | 524 | 534 |
| `ensurePolys` | 535 | 539 |

#### Drawing and painting (541-676)

| Function | Start | End |
| --- | ---: | ---: |
| `pathShape` | 542 | 565 |
| `drawShape` | 567 | 619 |
| `eraseInside` | 620 | 631 |
| `drawGroup` | 633 | 649 |
| `paintList` | 650 | 659 |
| `paint` | 661 | 666 |
| `renderScene` | 667 | 676 |

#### Selection overlay (678-939)

| Function | Start | End |
| --- | ---: | ---: |
| `screenOf` | 681 | 685 |
| `rotOffset` | 686 | 686 |
| `dashed` | 687 | 689 |
| `flushOverlay` | 690 | 690 |
| `scheduleOverlay` | 691 | 691 |
| `drawOrientedBox` | 692 | 722 |
| `drawMultiBox` | 723 | 751 |
| `drawPoints` | 752 | 782 |
| `drawLineHandles` | 783 | 804 |
| `drawCropOverlay` | 805 | 828 |
| `drawVecScreen` | 829 | 851 |
| `drawVecHandles` | 852 | 897 |
| `drawOverlay` | 898 | 930 |
| `render` | 932 | 939 |

#### Pointer input and drag (941-1348)

| Function | Start | End |
| --- | ---: | ---: |
| `pt` | 942 | 946 |
| `styleOf` | 947 | 955 |
| `bigEnough` | 956 | 959 |
| `startTransform` | 960 | 963 |
| `pickVec` | 966 | 971 |
| `syncVecUI` | 972 | 1001 |
| `setVecTool` | 1002 | 1016 |
| `finishVec` | 1017 | 1030 |
| `vecPenDown` | 1031 | 1042 |
| `vecEditDown` | 1043 | 1099 |
| `vecMove` | 1100 | 1130 |
| `vecEnd` | 1131 | 1153 |
| `endDrag` | 1317 | 1348 |

#### Options bar, vector panel, and colour (1353-1557)

| Function | Start | End |
| --- | ---: | ---: |
| `applyStyle` | 1354 | 1363 |
| `syncColor` | 1461 | 1465 |
| `flushColor` | 1466 | 1466 |
| `updateUi` | 1519 | 1557 |

#### Load, bake, and hooks (1559-1626)

| Function | Start | End |
| --- | ---: | ---: |
| `load` | 1561 | 1573 |
| `toolChanged` | 1574 | 1582 |
| `paintLive` | 1588 | 1588 |
| `bakeRect` | 1592 | 1626 |
| `isHit` | 1614 | 1614 |

`isHit` is nested inside `bakeRect`.

### `js/core/opacity-snapshots.js` — 199 lines

Brush opacity/flow overlay, stroke buffering, brush settings, history snapshots, undo/redo button state, and audio hooks for undoable audio actions.

Top level: `opBuf`, `opBase`, `opStroke`, `opStart`, `opShow`, `opShowSeg`, `opEnd`, `brushSt`, `brushOpts`, `stopHold`, `strokeMarkRadius`, `markStrokeDirty`, `markStrokePoint`, `markStrokeSegment`, `takeStrokeDirty`, `startHold`, `bakeShapesNear`, `undoBtn`, `redoBtn`, `syncHistoryBtns`, `audioState`, `snapshot`, `HB`, `historyStack`, `pushSnap`, `restoreSnap`.

Depends on: `core/state.js`, `layers/layer-panel.js`, `core/project-model.js`, `tools/lasso-playback.js`, `tools/brush-pen.js`, `tools/shapes.js`, `ui/home-helpers.js`, `timeline/timeline-render.js`.
Referenced by: `layers/layer-panel.js`, `timeline/timeline-render.js`, `core/history-workspace.js`, `timeline/onion-panel.js`, `timeline/tween-duplicate.js`, `tools/lasso-playback.js`, `core/viewport.js`.

### `js/layers/layer-panel.js` — 139 lines

Layer-panel row/slider construction, layer thumbnails, `resetHistory()`, and `renderLayers()`. The definitions load before `history-workspace.js`; `timeline/onion-panel.js` keeps the top-level call.

Top level: `lyMk`, `lyMakeSlider`, `LY_ICON`, `LY_LOCK`, `LY_UNLOCK`, `LY_TRASH`, `layerThumb`, `resetHistory`, `renderLayers`.
Publishes: `window.rtHistoryPush`, `window.rtHistoryReset`, `window.RotoDebugMem`.
Depends on: `core/state.js`, `core/opacity-snapshots.js`, `timeline/timeline-render.js`, `ui/color-picker-sheet.js`.
Referenced by: `core/project-model.js`, `core/opacity-snapshots.js`, `core/history-workspace.js`, `ui/color-picker-sheet.js`, `timeline/onion-panel.js`, `ui/settings.js`, `media/video-ref.js`.

### `js/timeline/timeline-render.js` — 191 lines

Timeline frame thumbnails, frame navigation, blank-canvas state, onion-skin rendering, and tween-panel helper state.

Top level: `hasInk`, `newThumb`, `paintThumb`, `thumbFor`, `queueLiveThumb`, `renderTimeline`, `tmp`, `tctx`, `tinted`, `renderOnion`, `frameCount`, `blank`, `showFrame`, `twPanel`, `twN`, `EASE`, `twEase`, `keyPair`.

Depends on: `core/state.js`, `core/project-model.js`, `core/opacity-snapshots.js`, `timeline/tween-duplicate.js`, `tools/lasso-playback.js`, `tools/shapes.js`.
Referenced by: `core/project-model.js`, `tools/shapes.js`, `core/opacity-snapshots.js`, `layers/layer-panel.js`, `core/history-workspace.js`, `timeline/onion-panel.js`, `timeline/tween-duplicate.js`, `tools/lasso-playback.js`, `tools/fill-eyedrop-view.js`, `core/viewport.js`, `media/video-ref.js`, `media/audio.js`, `project/import-export.js`, `ui/perf-panel.js`.

### `js/core/history-workspace.js` — 200 lines

Undo/redo commits, project workspace save/load, tool-sheet open/close, settings/toolbox flyouts, shape icon painting, and panel-scrim state. Contains the startup commit/reset sequence.

Top level: `commit`, `WS`, `wsMode`, `LIB`, `CURID`, `libSeq`, `newLib`, `makeThumb`, `saveWS`, `loadWS`, `controlsHidden`, `refit`, `settingsMenu`, `toolbox`, `toolboxBtn`, `shapesPill`, `shapesBtn`, `brushPanel`, `brushBtn`, `paintShapeIcon`, `toolPanelOpenEl`, `syncSheetMin`, `openToolPanel`, `closeToolPanels`, `panelScrim`, `closeFlyouts`.

Depends on: `core/state.js`, `layers/layer-panel.js`, `core/project-model.js`, `core/opacity-snapshots.js`, `tools/lasso-playback.js`, `tools/fill-eyedrop-view.js`, `tools/shapes.js`, `timeline/timeline-render.js`, `ui/color-picker-sheet.js`.
Referenced by: `core/state.js`, `tools/shapes.js`, `ui/color-picker-sheet.js`, `ui/home.js`, `ui/home-helpers.js`, `modes/orientation-sheet.js`, `modes/new-project.js`, `ui/settings.js`, `tools/lasso-playback.js`, `tools/fill-eyedrop-view.js`, `core/keyboard-bootstrap.js`, `project/import-export.js`.

### `js/ui/color-picker-sheet.js` — 200 lines

Color picker sheet: hue ring, saturation/brightness sliders, palette, HSV/RGB conversion, hex entry, and picker open/close behavior.

Top level: `picker`, `ring`, `ringThumb`, `satSl`, `briSl`, `dotsEl`, `hsv2rgb`, `h2`, `rgb2hex`, `hex2hsv`, `palette`, `pk`, `currentHex`, `renderPicker`, `setHex`, `openPicker`, `closePicker`, `ringDown`, `ringPick`, `bindSlider`, `sheetClose`, `sheetOpen`.

Depends on: `core/history-workspace.js`, `core/state.js`, `layers/layer-panel.js`, `core/project-model.js`, `tools/brush-pen.js`, `tools/shapes.js`.
Referenced by: `layers/layer-panel.js`, `core/history-workspace.js`, `ui/home.js`, `ui/settings.js`, `tools/lasso-playback.js`, `tools/fill-eyedrop-view.js`, `project/import-export.js`.

### `js/timeline/onion-panel.js` — 53 lines

Onion-skin panel/menu state and visibility, deferred layer-panel top-level setup (`addLayer`, `renderLayers()`), the grid button, and the home-screen element used by panel transitions.

Top level: `onionViewer`, `onionMenuBtn`, `applyOnionUI`, `onionSlOpacity`, `homeEl`.
Depends on: `core/state.js`, `layers/layer-panel.js`, `core/project-model.js`, `core/opacity-snapshots.js`, `timeline/timeline-render.js`.
Referenced by: `ui/home.js`, `ui/settings.js`, `core/keyboard-bootstrap.js`.

### `js/ui/home.js` — 142 lines

Home screen: project cards, thumbnails, recent-project refresh, open editor/project, folder/project browser, and profile row wiring.

Top level: `openEditor`, `showHome`, `ago`, `thumbStyle`, `openProject`, `hmRefresh`, `bindProjectCards`, `grpSheet`, `grpMode`, `openFolder`, `pcShell`, `pcNav`.
Depends on: `core/history-workspace.js`, `timeline/onion-panel.js`, `core/project-model.js`, `tools/lasso-playback.js`, `modes/orientation-sheet.js`, `ui/color-picker-sheet.js`.
Referenced by: `modes/new-project.js`, `ui/settings.js`, `project/import-export.js`.

### `js/ui/home-helpers.js` — 180 lines

Home/editor transition helpers, brush-name list, color conversion helper, and random color generation.

Top level: `animateRefit`, `BRUSH_NAMES`, `hexRgb`, `rnd`.
Publishes: `window.rotoThemes`.
Depends on: `core/history-workspace.js`, `core/project-model.js`.
Referenced by: `core/opacity-snapshots.js`, `tools/brush-pen.js`, `tools/lasso-playback.js`, `tools/fill-eyedrop-view.js`.

### `js/tools/brush-pen.js` — 180 lines

Brush and pen rendering: dab/segment painting, brush previews, brush size/blur ranges, brush-size conversion, and eraser-preview rendering.

Top level: `dab`, `paintSegment`, `renderBrushPreviews`, `BRUSH_RANGE`, `sizeRangeEl`, `brushRange`, `posToSize`, `sizeToPos`, `fmtSize`, `setBrushSize`, `blurRangeEl`, `setBrushBlur`, `strokeBlur`, `pvTmp`, `pvWave`, `prevSetup`, `renderBrushPreview`, `renderEraserPreview`.
Depends on: `core/state.js`, `core/project-model.js`, `ui/home-helpers.js`.
Referenced by: `tools/shapes.js`, `core/opacity-snapshots.js`, `ui/color-picker-sheet.js`, `modes/orientation-sheet.js`, `ui/settings.js`, `core/keyboard-bootstrap.js`.

### `js/modes/orientation-sheet.js` — 200 lines

Orientation setup sheet, eraser size chips, FPS readout, and small-screen/orientation UI behavior.

Top level: `orientSheet`, `sizeQ`, `chip4k`, `smallScreen`, `sheetMode`, `paintSizes`, `hmFps`, `readFps`, `openOrient`.
Depends on: `core/history-workspace.js`, `core/state.js`, `core/project-model.js`, `tools/brush-pen.js`.
Referenced by: `ui/home.js`, `modes/new-project.js`, `ui/settings.js`, `media/video-ref.js`, `project/import-export.js`.

### `js/modes/new-project.js` — 25 lines

Orientation/new-project sheet event wiring: orientation choice, continue, close, FPS handoff, workspace reset, and editor entry.

Top level: none; top-level event listeners only.
Depends on: `core/history-workspace.js`, `core/project-model.js`, `modes/orientation-sheet.js`, `ui/home.js`.
Referenced by: none.

### `js/ui/settings.js` — 210 lines

Settings screen IIFE: saved defaults, theme/palette application, FPS, grid, brush, onion, audio, and export settings, plus navigation and boot restore.

Publishes: `window.rotoSetFps`.
Depends on: `core/history-workspace.js`, `core/state.js`, `timeline/onion-panel.js`, `layers/layer-panel.js`, `core/project-model.js`, `tools/brush-pen.js`, `modes/orientation-sheet.js`, `ui/home.js`, `ui/color-picker-sheet.js`.
Referenced by: `modes/new-project.js`, `project/import-export.js`.

### `js/timeline/tween-duplicate.js` — 196 lines

Tween panel refresh/open, shape interpolation, duplicate long-press, group panel read/refresh/open, and playback/loop/ghost control state.

Top level: `twRefresh`, `openTween`, `mixShape`, `dupLong`, `dupBtn`, `gpPanel`, `gpFrom`, `gpNote`, `gpRead`, `gpRefresh`, `gpLayerOver`, `gpShapes`, `playUse`, `loopBtn`, `ghostBtn`, `loopOn`.
Depends on: `core/state.js`, `core/opacity-snapshots.js`, `tools/lasso-playback.js`, `timeline/timeline-render.js`.
Referenced by: `timeline/timeline-render.js`, `tools/lasso-playback.js`.

### `js/tools/lasso-playback.js` — 198 lines

Playback state, stabilizer flush, lasso selection/loop/clear, shape baking, region erase/place, and lasso rendering support.

Top level: `setPlaying`, `stabilizeFlush`, `lassoCv`, `lassoPill`, `stageBox`, `LAS`, `activeLocked`, `pathOf`, `polyBox`, `lassoLoop`, `clearLasso`, `bakeShapesIn`, `eraseRegion`, `lassoPlace`, `lassoFlush`, `closeLoop`.
Depends on: `core/history-workspace.js`, `core/state.js`, `core/project-model.js`, `core/opacity-snapshots.js`, `timeline/tween-duplicate.js`, `tools/fill-eyedrop-view.js`, `tools/shapes.js`, `ui/home-helpers.js`, `timeline/timeline-render.js`, `ui/color-picker-sheet.js`.
Referenced by: `core/project-model.js`, `core/opacity-snapshots.js`, `timeline/timeline-render.js`, `core/history-workspace.js`, `ui/home.js`, `timeline/tween-duplicate.js`, `tools/fill-eyedrop-view.js`, `media/video-ref.js`, `media/audio.js`, `project/import-export.js`.

### `js/tools/fill-eyedrop-view.js` — 197 lines

Eyedropper/lasso tooling and shared view transform state: lasso path drawing, flat-image sampling, fill/pick at point, view clamping, `applyView`/`resetView`, and view-around-anchor.

Top level: `thin`, `drawLasso`, `flatCv`, `flatImage`, `fillAt`, `pickBubble`, `bubbleTimer`, `pickAt`, `tap`, `view`, `VIEW_MAX`, `stageEl`, `clampView`, `viewRaf`, `applyView`, `resetView`, `viewAround`.
Depends on: `core/history-workspace.js`, `core/state.js`, `core/project-model.js`, `tools/lasso-playback.js`, `tools/shapes.js`, `ui/home-helpers.js`, `timeline/timeline-render.js`, `ui/color-picker-sheet.js`.
Referenced by: `core/project-model.js`, `tools/shapes.js`, `core/history-workspace.js`, `tools/lasso-playback.js`, `core/viewport.js`, `core/keyboard-bootstrap.js`.

### `js/core/viewport.js` — 69 lines

Viewport touch gestures: zoom anchoring, pinch start/update, canvas touch handling, stroke abort, and touch end.

Top level: `viewAnchor`, `zoomStep`, `touches`, `pinch`, `canvasTouch`, `startPinch`, `abortStroke`, `touchEnd`.
Publishes: `window.RV`.
Depends on: `core/state.js`, `core/project-model.js`, `core/opacity-snapshots.js`, `tools/fill-eyedrop-view.js`, `tools/shapes.js`, `timeline/timeline-render.js`.
Referenced by: `core/keyboard-bootstrap.js`.

### `js/media/video-ref.js` — 355 lines

Reference-video panel and rotoscope preview: synthetic reference scene, sheet prep/mode switching, image clearing, grid opening, and frame fitting.

Publishes: `window.rtSheetPrep`, `window.rtMode`, `window.rtClearImage`, `window.rtOpenGrid`.
Depends on: `core/state.js`, `layers/layer-panel.js`, `core/project-model.js`, `tools/lasso-playback.js`, `modes/orientation-sheet.js`, `tools/shapes.js`, `timeline/timeline-render.js`.
Referenced by: `core/project-model.js`, `timeline/timeline-render.js`, `project/import-export.js`, and the `RV` consumers in `core/viewport.js`/`project/import-export.js`.

Exception: kept whole. The file is an IIFE with interdependent panel state.

### `js/core/keyboard-bootstrap.js` — 185 lines

Editor bootstrap and desktop input: initial onion/project setup, keyboard shortcuts, modal/keyboard gating, canvas keyboard commands, and Alt+mouse panning.

Top level: none; IIFE with startup code and listeners.
Publishes: none.
Depends on: `core/history-workspace.js`, `core/state.js`, `core/viewport.js`, `timeline/onion-panel.js`, `core/project-model.js`, `tools/brush-pen.js`, `tools/fill-eyedrop-view.js`, `tools/shapes.js`.
Referenced by: none.

### `js/media/audio.js` — 443 lines

Audio timeline: recording/import, waveform rendering, clip selection/drag/trim, playback engine, zoom, stored-audio restore, and audio screen lifecycle.

Publishes: `window.AU`.
Depends on: `core/state.js`, `tools/lasso-playback.js`, `timeline/timeline-render.js`.
Referenced by: `project/import-export.js`, `tools/lasso-playback.js`, and modules using `window.AU` for history/audio state.

Exception: kept whole. Audio recording, Web Audio scheduling, and clip UI share one closure.

### `js/project/import-export.js` — 1071 lines

Video import/crop/rotoscope setup, imported-project storage/adoption/deletion, PNG/ZIP/GIF/MP4 export, audio mixing, WebCodecs/native exporter handoff, progress UI, and the shared Back path.

Publishes: `window.RotoImported`, `window.rtAttachMeta`, `window.rotoStartRotoscope`, `window.rtToast`, `window.rotoExport`, `window.rotoBack`.
Depends on: `core/history-workspace.js`, `core/state.js`, `core/project-model.js`, `tools/lasso-playback.js`, `modes/orientation-sheet.js`, `tools/shapes.js`, `ui/home.js`, `timeline/timeline-render.js`, `ui/color-picker-sheet.js`.
Referenced by: `ui/home.js` via imported-project metadata, `media/video-ref.js` via export/toast hooks, `ui/profile-store.js` via Back, and shell export/import entry points.

Exception: kept whole. Import, export, zip/gif encoders, and native/WebCodecs bridges share one closure.

### `js/ui/profile-store.js` — 519 lines

Profile screen and local profile settings: saved name/avatar/email, avatar sheets, name editing, backup hooks, home-row sync, and profile Back handling.

Publishes: `window.hpSyncProfile`, `window.rotoProfileBack`.
Depends on: none at top level.
Referenced by: `ui/home.js` via `hpSyncProfile`, `project/import-export.js` via `rotoProfileBack`.

Exception: kept whole. Profile DOM, persistence, and sign-in shell share one closure.

### `js/ui/error-report.js` — 1 line

Global `window.onerror` handler that creates/appends a fixed red error overlay.

Top level: `window.onerror`.
Referenced by: none.

### `js/ui/perf-panel.js` — 59 lines

Debug performance overlay: draw timing, over-16.6 ms count, playback FPS/late/skipped counts, canvas/screen size, layer count, and frame count.

Top level: none; IIFE.
Referenced by: none.

## CSS Modules

CSS was split into feature-focused files; names follow the content each file contains.

### `css/fonts.css` — 19 lines

Embedded `@font-face` for Quicksand. The leading stylesheet comment was moved here to keep normalized reconstruction exact.

### `css/base.css` — 200 lines

Root theme variables and color scheme, app shell, canvas/stage layout, top bar, status area, and base controls.

### `css/panels-dialogs.css` — 194 lines

Panel/dialog styling beginning with tween and group panels, then shared theme components.

### `css/home-small-tools.css` — 200 lines

Small-width home-screen media rules followed by editor/tool control styling.

### `css/settings.css` — 175 lines

Settings-screen styling (`#settings` layout, headers, rows, transitions).

### `css/layout-landscape.css` — 194 lines

Landscape editor layout: app grid, top bar/status placement, drawing area, tool column, and frames column.

### `css/sheets.css` — 196 lines

Bottom-sheet styling for tool options, vector panel, shapes, brushes, and color picker.

### `css/profile.css` — 195 lines

Profile/home landscape adjustments, profile cards, avatar, name, and about sections.

## Packaging and Audit Notes

- `index.html` is the original 75-line harness, not the app shell. It was restored and sha256-matches `backups/pre-split-2026-12-11/index.html`.
- Only `index-app.html` is the real app shell.
- All JS files pass `node --check`.
- Main chunk reconstruction from original positions equals the original main script; all bodies are present as substrings.
- Shell JS order matches generated order.
- CSS reconstruction matches after normalized whitespace and the moved leading comment.
- Markup is identical after removing stylesheet links and script/style blocks.
- No load-time forward references remain after the targeted hoisting reorder. Remaining static hits are callbacks/runtime references.
- Unavoidable oversized modules: `tools/shapes.js` 1646, `project/import-export.js` 1071, `ui/profile-store.js` 519, `media/audio.js` 443, `media/video-ref.js` 355, `ui/settings.js` 210.
- Missing local shell refs are `manifest.json`, `icons/icon-192.png`, and `icons/icon-180.png`; these are generated site/PWA assets and were also absent from the original app directory.
- No comments were added to split code; original comments were preserved.
