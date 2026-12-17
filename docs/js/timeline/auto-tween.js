(function () {
  function shapesOf(f) { return f && f._sh ? JSON.parse(f._sh).shapes : []; }
  function find(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function mix(a, b, t) {
    var o = JSON.parse(JSON.stringify(a));
    Object.keys(a).forEach(function (k) {
      if (k !== "id" && k !== "g" && typeof a[k] === "number" && typeof b[k] === "number") o[k] = a[k] + (b[k] - a[k]) * t;
    });
    if (a.pts && b.pts && a.pts.length === b.pts.length) o.pts.forEach(function (p, i) {
      ["x", "y", "ix", "iy", "ox", "oy"].forEach(function (k) {
        if (typeof p[k] === "number" && typeof b.pts[i][k] === "number") p[k] += (b.pts[i][k] - p[k]) * t;
      });
    });
    return o;
  }
  function fill(a, b, fa, fb) {
    var A = shapesOf(fa), B = shapesOf(fb), ease = EASE[fa._ease] || EASE.linear;
    for (var i = a + 1; i < b; i++) {
      var f = frames[i];
      var S = f._sh ? JSON.parse(f._sh) : { shapes: [], nextId: 1, nextG: 1 };
      A.forEach(function (sa) {
        var sb = find(B, sa.id);
        if (!sb || sb.kind !== sa.kind) return;
        var m = mix(sa, sb, ease((i - a) / (b - a))), j = S.shapes.indexOf(find(S.shapes, sa.id));
        if (j < 0) S.shapes.push(m); else S.shapes[j] = m;
        S.nextId = Math.max(S.nextId, sa.id + 1);
      });
      f._sh = JSON.stringify(S); f._shn = S.shapes.length; f._thumb = null;
    }
  }
  function prevKey(i) { for (i--; i >= 0; i--) if (frames[i]._key) return i; return -1; }
  function nextKey(i) { for (i++; i < frames.length; i++) if (frames[i]._key) return i; return -1; }
  window.autoTween = function (old, img) {
    var before = shapesOf(old), after = shapesOf(img);
    var moved = after.filter(function (s) { var o = find(before, s.id); return o && JSON.stringify(o) !== JSON.stringify(s); });
    if (!moved.length) return;
    var a = prevKey(cur), c = nextKey(cur);
    
    if (a >= 0) { img._key = true; fill(a, cur, frames[a], img); }
    if (img._key && c >= 0) fill(cur, c, img, frames[c]);
  };
  function segment() {
    var a = frames[cur]._key ? cur : prevKey(cur);
    if (a >= 0 && nextKey(a) < 0) a = prevKey(a);
    if (a < 0) return null;
    var b = nextKey(a);
    return b < 0 ? null : { a: a, b: b };
  }
  document.getElementById("tweenBtn").addEventListener("click", function () {
    var s = segment(); if (!s) return;
    twApply.disabled = false;
    twNote.textContent = "Keyframe " + (s.a + 1) + " to keyframe " + (s.b + 1);
    twN.textContent = s.b - s.a - 1;
    twEase = frames[s.a]._ease || "linear";
    document.querySelectorAll("#twEase button").forEach(function (x) { x.classList.toggle("on", x.dataset.e === twEase); });
  });
  twApply.addEventListener("click", function (e) {
    e.stopImmediatePropagation();
    var s = segment(); if (!s) return;
    setPlaying(false);
    frames[s.a]._ease = twEase;
    fill(s.a, s.b, frames[s.a], frames[s.b]);
    twPanel.classList.remove("open");
    showFrame(cur); pushSnap();
  }, true);
  twPanel.addEventListener("click", function (e) {
    if (e.target.closest("#twApply") || !segment()) return;
    twApply.disabled = false;
  });
})();