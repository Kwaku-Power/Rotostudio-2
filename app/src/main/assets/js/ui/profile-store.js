
(function () {
  var G = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
  var BACK = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  var PENCIL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
  var CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>';
  var PERSON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></svg>';

  var DEFAULT_AVATAR = "logo-fox.png";
  var AVATAR_FILES = ["avatar-1.png", "avatar-2.png", "avatar-3.png", "avatar-4.png", "avatar-5.png", "avatar-6.png", "avatar-7.png", "avatar-8.png"];
  var PF_STORE = "rotostudio-settings";

  var screen = document.getElementById("profileScreen");
  var app = document.getElementById("pf-app");
  var sheetBg = document.getElementById("pf-sheetBg");
  var sheet = document.getElementById("pf-sheet");
  if (!screen || !app || !sheetBg || !sheet) return;

  function pfReadSettings() {
    try { return JSON.parse(localStorage.getItem(PF_STORE) || "{}") || {}; } catch (e) { return {}; }
  }
  function pfSaveField(key, value) {
    var o = pfReadSettings();
    o[key] = value;
    try { localStorage.setItem(PF_STORE, JSON.stringify(o)); } catch (e) {}
  }
  function pfIsExtend(cp) {
    return (cp >= 0x0300 && cp <= 0x036F) || (cp >= 0x1AB0 && cp <= 0x1AFF) ||
      (cp >= 0x1DC0 && cp <= 0x1DFF) || (cp >= 0x20D0 && cp <= 0x20FF) ||
      (cp >= 0xFE00 && cp <= 0xFE0F) || (cp >= 0xFE20 && cp <= 0xFE2F) ||
      (cp >= 0x1F3FB && cp <= 0x1F3FF) || cp === 0x20E3 || (cp >= 0xE0100 && cp <= 0xE01EF);
  }
  function pfVisibleChars(value) {
    var s = String(value == null ? "" : value), out = [], i, ch, cp;
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
      try {
        var seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
        var parts = seg.segment(s);
        parts = Array.from ? Array.from(parts) : [];
        for (i = 0; i < parts.length; i++) out.push(parts[i].segment);
        return out;
      } catch (e) {}
    }
    var cps = Array.from(s);
    for (i = 0; i < cps.length; i++) {
      ch = cps[i]; cp = ch.codePointAt(0);
      if (cp >= 0x1F1E6 && cp <= 0x1F1FF && i + 1 < cps.length) {
        var next = cps[i + 1].codePointAt(0);
        if (next >= 0x1F1E6 && next <= 0x1F1FF) { out.push(ch + cps[++i]); continue; }
      }
      var cluster = ch;
      while (i + 1 < cps.length) {
        var n = cps[i + 1], ncp = n.codePointAt(0);
        if (ncp === 0x200D) {
          cluster += n; i++;
          if (i + 1 < cps.length) cluster += cps[++i];
          continue;
        }
        if (pfIsExtend(ncp)) { cluster += n; i++; continue; }
        break;
      }
      out.push(cluster);
    }
    return out;
  }
  function pfCleanName(value) {
    var s = String(value == null ? "" : value)
      .replace(/[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200C\u200E-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "")
      .replace(/[\r\n\u2028\u2029]/g, "")
      .trim();
    return pfVisibleChars(s).slice(0, 20).join("");
  }
  function pfNameWidth(value) {
    return Math.max(3, Math.min(20, pfVisibleChars(value).length)) + "ch";
  }
  function pfSavedName() {
    var saved = pfReadSettings();
    var name = typeof saved.profileName === "string" ? pfCleanName(saved.profileName) : "";
    return pfVisibleChars(name).length >= 3 ? name : "";
  }
  function pfSavedAvatar() {
    var saved = pfReadSettings();
    return typeof saved.profileAvatar === "string" && saved.profileAvatar ? saved.profileAvatar : DEFAULT_AVATAR;
  }
  function pfSavedEmail() {
    var saved = pfReadSettings();
    return typeof saved.profileEmail === "string" && saved.profileEmail ? saved.profileEmail : "foxdrawer@gmail.com";
  }

  var state = { signedIn: false, name: pfSavedName(), avatar: pfSavedAvatar(), email: pfSavedEmail(), last: "Never", size: "0 MB", auto: true, wifi: true, busy: false, pct: 0, msg: "", editing: false, nameMsg: "" };

  function pfEsc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      if (ch === "&") return "&amp;";
      if (ch === "<") return "&lt;";
      if (ch === ">") return "&gt;";
      if (ch === '"') return "&quot;";
      return "&#39;";
    });
  }

  function pfEl(id) { return document.getElementById(id); }

  function header() {
    return '<div class="pf-top"><button class="pf-back" id="pf-back" type="button" aria-label="Back">' + BACK + '</button><h1>Profile</h1></div>';
  }

  function avatarMarkup() {
    return '<button class="pf-avatar" id="pf-avatarBtn" type="button" aria-label="Change profile picture">' +
      '<img class="pf-avatar-img" id="pf-avatarImg" src="' + pfEsc(state.avatar) + '" alt="">' +
      '<span class="pf-avatar-edit" aria-hidden="true">' + PENCIL + '</span></button>';
  }

  function nameMarkup() {
    var msg = '<p class="pf-name-msg" id="pf-nameMsg"' + (state.nameMsg ? "" : ' style="display:none"') + '>' + pfEsc(state.nameMsg) + '</p>';
    var nameTag = state.editing ? "input" : "button";
    var nameType = state.editing ? "text" : "button";
    var nameLabel = state.editing ? "Username" : "Edit username";
    var nameExtra = state.editing ? ' autocapitalize="none" autocorrect="off" spellcheck="false"' : "";
    var field = '<' + nameTag + ' class="pf-name" id="pf-name" type="' + nameType + '" aria-label="' + nameLabel + '"' + nameExtra + '></' + nameTag + '>';
    var actionIcon = state.editing ? CHECK : PENCIL;
    var actionLabel = state.editing ? "Save username" : "Edit username";
    var action = '<button class="pf-name-edit" id="pf-nameEdit" type="button" aria-label="' + actionLabel + '">' + actionIcon + '</button>';
    return '<div class="pf-name-row" id="pf-nameRow">' + field + action + '</div>' + msg;
  }

  function signedOut() {
    return header() +
      '<div class="pf-hero">' + avatarMarkup() +
      '<div class="pf-lead">Keep your art safe</div>' +
      '<p class="pf-sub">Sign in to back up your projects. On a new phone, sign in again and restore them.</p></div>' +
      '<button class="pf-google" id="pf-signin" type="button">' + G + '<span>Sign in with Google</span></button>' +
      '<p class="pf-fine">Backups go to a private folder in your own Google Drive. Only RotoStudio can open it.</p>';
  }

  function switchRow(id, title, note, on) {
    return '<div class="pf-row"><div><p>' + title + '</p><small>' + note + '</small></div>' +
      '<button class="pf-switch" id="' + id + '" type="button" role="switch" aria-checked="' + (on ? "true" : "false") + '" aria-label="' + title + '"></button></div>';
  }

  function signedInView() {
    var disabled = state.busy ? " disabled" : "";
    return header() +
      '<div class="pf-hero">' + avatarMarkup() +
      nameMarkup() +
      '<div class="pf-email" id="pf-email">' + pfEsc(state.email) + '</div></div>' +
      '<div class="pf-card"><h2>Backup</h2>' +
      '<div class="pf-stat"><div><b>' + pfEsc(state.last) + '</b><span>Last backup</span></div><div><b>' + pfEsc(state.size) + '</b><span>Size</span></div></div>' +
      '<div class="pf-bar" id="pf-bar"><i id="pf-barFill"></i></div>' +
      '<div class="pf-status" id="pf-status">' + pfEsc(state.msg) + '</div>' +
      '<button class="pf-btn pf-fill" id="pf-backup" type="button"' + disabled + '>Back up now</button>' +
      '<button class="pf-btn pf-line" id="pf-restore" type="button"' + disabled + '>Restore from backup</button></div>' +
      '<div class="pf-card"><div class="pf-rows">' +
      switchRow("pf-auto", "Auto-backup", "Back up after you save a project", state.auto) +
      switchRow("pf-wifi", "Wi-Fi only", "Don\u2019t use mobile data", state.wifi) +
      '</div></div>' +
      '<div class="pf-card"><button class="pf-link" id="pf-logout" type="button">Log out</button>' +
      '<button class="pf-link pf-danger" id="pf-delete" type="button">Delete backups</button></div>';
  }

  var hpLast = { name: "Add your name", email: "Add your email", user: "@username", about: "Add a few words about yourself.", avatar: DEFAULT_AVATAR };
  function hpSyncProfile() {
    var nameEl = pfEl("hp-name");
    var emailEl = pfEl("hp-email");
    var userEl = pfEl("hp-user");
    var aboutEl = pfEl("hp-about");
    var avatarEl = pfEl("hp-avatar");
    if (!nameEl && !emailEl && !userEl && !aboutEl && !avatarEl) return;
    var saved = pfReadSettings();
    var name = pfSavedName() || "Add your name";
    var email = typeof saved.profileEmail === "string" ? saved.profileEmail.trim() : "";
    var user = typeof saved.profileUsername === "string" ? saved.profileUsername.trim() : "";
    var about = typeof saved.profileAbout === "string" ? saved.profileAbout.trim() : "";
    var avatar = typeof saved.profileAvatar === "string" ? saved.profileAvatar : "";
    if (user && user.charAt(0) !== "@") user = "@" + user;
    email = email || "Add your email";
    user = user || "@username";
    about = about || "Add a few words about yourself.";
    avatar = avatar || DEFAULT_AVATAR;
    if (name === hpLast.name && email === hpLast.email && user === hpLast.user && about === hpLast.about && avatar === hpLast.avatar) return;
    if (nameEl && name !== hpLast.name) { nameEl.textContent = name; hpLast.name = name; }
    if (emailEl && email !== hpLast.email) { emailEl.textContent = email; hpLast.email = email; }
    if (userEl && user !== hpLast.user) { userEl.textContent = user; hpLast.user = user; }
    if (aboutEl && about !== hpLast.about) { aboutEl.textContent = about; hpLast.about = about; }
    if (avatarEl && avatar !== hpLast.avatar) { avatarEl.src = avatar; hpLast.avatar = avatar; }
  }
  window.hpSyncProfile = hpSyncProfile;

  function syncHomeRow() {
    hpSyncProfile();
    var row = pfEl("hmProfile");
    if (!row) return;
    var avatar = row.querySelector(".hm-avatar");
    var label = row.querySelector("b");
    var saved = pfReadSettings();
    var name = pfSavedName();
    var pic = typeof saved.profileAvatar === "string" ? saved.profileAvatar : "";
    if (pic) {
      if (avatar) avatar.innerHTML = '<img src="' + pfEsc(pic) + '" alt="">';
    } else {
      if (avatar) avatar.innerHTML = PERSON;
    }
    if (label) label.textContent = name || "Profile";
  }

  function pfFitName() {
    var field = pfEl("pf-name");
    if (!field || state.editing || !field.clientWidth) return;
    var size = 28;
    field.style.fontSize = size + "px";
    while (size > 14 && field.scrollWidth > field.clientWidth) {
      size -= 1;
      field.style.fontSize = size + "px";
    }
  }

  function paintName() {
    var field = pfEl("pf-name");
    if (field) {
      if (state.editing) {
        field.value = state.name;
        field.style.width = pfNameWidth(state.name);
      } else {
        field.textContent = state.name;
        field.style.fontSize = "";
        pfFitName();
      }
    }
    var msg = pfEl("pf-nameMsg");
    if (msg) {
      msg.textContent = state.nameMsg || "";
      msg.style.display = state.nameMsg ? "" : "none";
    }
  }

  function render() {
    app.innerHTML = state.signedIn ? signedInView() : signedOut();
    bind();
    paintName();
    syncHomeRow();
    if (state.busy) {
      var bar = pfEl("pf-bar");
      if (bar) bar.style.display = "block";
      var fill = pfEl("pf-barFill");
      if (fill) fill.style.width = state.pct + "%";
    }
  }

  function openSheet(html) {
    sheet.innerHTML = html;
    sheetBg.classList.add("pf-sheet-open");
  }
  function closeSheet() { sheetBg.classList.remove("pf-sheet-open"); }
  sheetBg.addEventListener("click", function (e) { if (e.target === sheetBg) closeSheet(); });
  screen.addEventListener("click", function (e) {
    if (!state.editing || !e.target.closest) return;
    if (e.target.closest("#pf-nameRow") || e.target.closest("#pf-sheetBg")) return;
    var field = pfEl("pf-name");
    if (field) commitName(field);
  });
  window.addEventListener("resize", function () {
    if (screen.classList.contains("pf-open") && !state.editing) pfFitName();
  });

  function runBackup(label, done) {
    state.busy = true; state.pct = 0; state.msg = label;
    render();
    var timer = setInterval(function () {
      state.pct += 5;
      var fill = pfEl("pf-barFill");
      if (fill) fill.style.width = state.pct + "%";
      if (state.pct >= 100) {
        clearInterval(timer);
        state.busy = false;
        done();
        render();
      }
    }, 120);
  }

  function startNameEdit() {
    state.editing = true;
    state.nameMsg = "";
    render();
    var field = pfEl("pf-name");
    if (field) {
      field.focus();
      field.select();
    }
  }

  function cancelNameEdit() {
    state.editing = false;
    state.nameMsg = "";
    render();
  }

  function commitName(input) {
    var v = pfCleanName(input.value);
    if (pfVisibleChars(v).length < 3) {
      state.nameMsg = "Username needs at least 3 characters.";
      input.value = v;
      input.style.width = pfNameWidth(v);
      var msg = pfEl("pf-nameMsg");
      if (msg) {
        msg.textContent = state.nameMsg;
        msg.style.display = "";
      }
      return false;
    }
    state.name = v;
    state.nameMsg = "";
    state.editing = false;
    pfSaveField("profileName", v);
    render();
    syncHomeRow();
    return true;
  }

  function openFirstSignIn() {
    var prefill = pfCleanName((state.email.split("@")[0] || ""));
    openSheet('<h3>Choose a username</h3><p>This is the name on your Profile. You can change it later.</p>' +
      '<div class="pf-name-row">' +
      '<input class="pf-name" id="pf-firstName" type="text" value="' + pfEsc(prefill) + '" style="width:' + pfNameWidth(prefill) + '" aria-label="Username" autocapitalize="none" autocorrect="off" spellcheck="false"></div>' +
      '<p class="pf-name-msg" id="pf-firstHint">3\u201320 characters</p>' +
      '<button class="pf-btn pf-fill" id="pf-firstContinue" type="button"' + (pfVisibleChars(prefill).length < 3 ? " disabled" : "") + '>Continue</button>');
    var input = pfEl("pf-firstName");
    var btn = pfEl("pf-firstContinue");
    input.oninput = function () {
      var v = pfCleanName(this.value);
      if (this.value !== v) this.value = v;
      this.style.width = pfNameWidth(v);
      btn.disabled = pfVisibleChars(v).length < 3;
    };
    input.onkeydown = function (e) {
      if (e.key === "Enter") { e.preventDefault(); if (!btn.disabled) btn.click(); }
    };
    btn.onclick = function () {
      var v = pfCleanName(input.value);
      if (pfVisibleChars(v).length < 3) return;
      state.name = v;
      state.msg = "No backup yet. Tap Back up now.";
      pfSaveField("profileName", v);
      closeSheet();
      render();
    };
    input.focus();
  }

  function findAvatars(done) {
    var found = new Array(AVATAR_FILES.length);
    var left = AVATAR_FILES.length;
    if (!left) { done([]); return; }
    AVATAR_FILES.forEach(function (name, i) {
      var img = new Image();
      img.onload = function () { found[i] = name; if (--left === 0) done(found.filter(Boolean)); };
      img.onerror = function () { if (--left === 0) done(found.filter(Boolean)); };
      img.src = name;
    });
  }

  function openAvatarSheet() {
    findAvatars(function (files) {
      var choices = [{ src: DEFAULT_AVATAR, label: "RotoStudio logo" }];
      files.forEach(function (name) { choices.push({ src: name, label: "Profile picture" }); });
      if (state.avatar.indexOf("data:") === 0) choices.push({ src: state.avatar, label: "Your picture" });
      var html = '<h3>Choose your picture</h3><div class="pf-avatar-grid">';
      choices.forEach(function (choice, i) {
        var selected = state.avatar === choice.src;
        html += '<button class="pf-avatar-choice" type="button" data-pf-avatar="' + i + '" aria-label="' + choice.label + '" aria-pressed="' + (selected ? "true" : "false") + '"><img src="' + pfEsc(choice.src) + '" alt=""></button>';
      });
      html += '<button class="pf-avatar-choice pf-avatar-add" id="pf-avatarAdd" type="button"><span class="pf-avatar-plus" aria-hidden="true">+</span><span>Add picture</span></button>';
      html += '</div><input class="pf-avatar-file" id="pf-avatarFile" type="file" accept="image/*">';
      openSheet(html);
      var picker = pfEl("pf-avatarFile");
      sheet.querySelectorAll("[data-pf-avatar]").forEach(function (btn) {
        btn.onclick = function () {
          var choice = choices[+btn.getAttribute("data-pf-avatar")];
          if (!choice) return;
          state.avatar = choice.src;
          pfSaveField("profileAvatar", choice.src);
          closeSheet();
          render();
        };
      });
      pfEl("pf-avatarAdd").onclick = function () { picker.click(); };
      picker.onchange = function () {
        var file = this.files && this.files[0];
        if (file) readGalleryImage(file);
      };
    });
  }

  function readGalleryImage(file) {
    if (!file || file.type.indexOf("image/") !== 0) return;
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      var size = Math.min(img.width, img.height);
      var canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 256;
      canvas.getContext("2d").drawImage(img, (img.width - size) / 2, (img.height - size) / 2, size, size, 0, 0, 256, 256);
      var data = canvas.toDataURL("image/jpeg", 0.86);
      URL.revokeObjectURL(url);
      state.avatar = data;
      pfSaveField("profileAvatar", data);
      render();
      openAvatarSheet();
    };
    img.onerror = function () { URL.revokeObjectURL(url); };
    img.src = url;
  }

  function bind() {
    if (pfEl("pf-back")) pfEl("pf-back").onclick = function () {
      if (typeof window.rotoBack === "function") window.rotoBack();
      else closeProfile();
    };
    if (pfEl("pf-avatarBtn")) pfEl("pf-avatarBtn").onclick = openAvatarSheet;
    if (pfEl("pf-avatarImg")) pfEl("pf-avatarImg").onerror = function () {
      this.onerror = null;
      this.src = DEFAULT_AVATAR;
    };
    if (pfEl("pf-signin")) pfEl("pf-signin").onclick = function () {
      state.signedIn = true;
      if (!state.name) {
        state.msg = "";
        render();
        openFirstSignIn();
      } else {
        state.msg = "No backup yet. Tap Back up now.";
        render();
      }
    };
    if (pfEl("pf-name")) {
      var input = pfEl("pf-name");
      if (state.editing) {
        input.oninput = function () {
          var v = pfCleanName(this.value);
          if (this.value !== v) this.value = v;
          this.style.width = pfNameWidth(v);
        };
        input.onkeydown = function (e) {
          if (e.key === "Enter") { e.preventDefault(); commitName(this); }
          if (e.key === "Escape") { e.preventDefault(); cancelNameEdit(); }
        };
      } else {
        input.onclick = startNameEdit;
      }
    }
    if (pfEl("pf-nameEdit")) pfEl("pf-nameEdit").onclick = function () {
      if (state.editing) {
        var field = pfEl("pf-name");
        if (field) commitName(field);
      } else {
        startNameEdit();
      }
    };
    if (pfEl("pf-backup")) pfEl("pf-backup").onclick = function () {
      runBackup("Uploading your projects\u2026", function () { state.last = "Today"; state.size = "48 MB"; state.msg = "Backup done."; });
    };
    if (pfEl("pf-restore")) pfEl("pf-restore").onclick = function () {
      openSheet('<h3>Restore from backup?</h3><p>This brings back the projects saved in your Google Drive. Projects with the same name on this phone will be replaced.</p>' +
        '<button class="pf-btn pf-fill" id="pf-yesRestore" type="button">Restore</button><button class="pf-btn pf-line" id="pf-noRestore" type="button">Cancel</button>');
      pfEl("pf-yesRestore").onclick = function () { closeSheet(); runBackup("Restoring your projects\u2026", function () { state.msg = "Restore done."; }); };
      pfEl("pf-noRestore").onclick = closeSheet;
    };
    if (pfEl("pf-auto")) pfEl("pf-auto").onclick = function () { state.auto = !state.auto; this.setAttribute("aria-checked", state.auto ? "true" : "false"); };
    if (pfEl("pf-wifi")) pfEl("pf-wifi").onclick = function () { state.wifi = !state.wifi; this.setAttribute("aria-checked", state.wifi ? "true" : "false"); };
    if (pfEl("pf-logout")) pfEl("pf-logout").onclick = function () {
      openSheet('<h3>Log out?</h3><p>Your projects stay on this phone and in your Google Drive backup.</p>' +
        '<button class="pf-btn pf-fill" id="pf-yesOut" type="button">Log out</button><button class="pf-btn pf-line" id="pf-noOut" type="button">Cancel</button>');
      pfEl("pf-yesOut").onclick = function () { closeSheet(); state.signedIn = false; state.msg = ""; render(); };
      pfEl("pf-noOut").onclick = closeSheet;
    };
    if (pfEl("pf-delete")) pfEl("pf-delete").onclick = function () {
      openSheet('<h3>Delete backups?</h3><p>This erases your backup from Google Drive. Projects on this phone stay. You can\u2019t undo this.</p>' +
        '<button class="pf-btn pf-danger" id="pf-yesDel" type="button">Delete backups</button><button class="pf-btn pf-line" id="pf-noDel" type="button">Cancel</button>');
      pfEl("pf-yesDel").onclick = function () { closeSheet(); state.signedIn = false; state.last = "Never"; state.size = "0 MB"; state.msg = ""; render(); };
      pfEl("pf-noDel").onclick = closeSheet;
    };
  }


  function openProfile() {
    state.editing = false;
    state.nameMsg = "";
    screen.classList.add("pf-open");
    screen.setAttribute("aria-hidden", "false");
    render();
  }
  function closeProfile() {
    state.editing = false;
    state.nameMsg = "";
    closeSheet();
    screen.classList.remove("pf-open");
    screen.setAttribute("aria-hidden", "true");
    syncHomeRow();
    if (typeof window.showHome === "function") window.showHome();
  }

  function rotoProfileBack() {
    if (sheetBg.classList.contains("pf-sheet-open")) { closeSheet(); return true; }
    if (state.editing) { cancelNameEdit(); return true; }
    if (screen.classList.contains("pf-open")) { closeProfile(); return true; }
    return false;
  }
  window.rotoProfileBack = rotoProfileBack;

  var row = document.getElementById("hmProfile");
  if (row) row.addEventListener("click", openProfile);
  var hpEdit = document.getElementById("hp-edit");
  if (hpEdit) hpEdit.addEventListener("click", openProfile);

  syncHomeRow();
  render();
})();
