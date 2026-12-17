function RotoStorage(dbName) {
  this.dbName = dbName || "RotoStudioDB";
  this.dbVersion = 1;
  this.db = null;
}
RotoStorage.prototype.init = function() {
  var self = this;
  return new Promise(function(resolve, reject) {
    if (self.db) { resolve(self); return; }
    var request = indexedDB.open(self.dbName, self.dbVersion);
    request.onblocked = function() { console.warn("IndexedDB open blocked: please close other open tabs with this app."); };
    request.onerror = function(event) { reject(new Error("IndexedDB open failed: " + event.target.error)); };
    request.onsuccess = function(event) {
      self.db = event.target.result;
      self.db.onversionchange = function() { self.db.close(); self.db = null; console.warn("IndexedDB closed due to version change in another tab."); };
      resolve(self);
    };
    request.onupgradeneeded = function(event) {
      var db = event.target.result;
      if (!db.objectStoreNames.contains("projects")) db.createObjectStore("projects", { keyPath: "id" });
      if (!db.objectStoreNames.contains("reference_frames")) {
        var frameStore = db.createObjectStore("reference_frames", { keyPath: "frameKey" });
        frameStore.createIndex("projectId", "projectId", { unique: false });
      }
      if (!db.objectStoreNames.contains("project_audio")) db.createObjectStore("project_audio", { keyPath: "projectId" });
    };
  });
};
function wire(tx, resolveFn, reject) {
  tx.oncomplete = resolveFn;
  tx.onerror = function(e) { reject(e.target.error); };
  tx.onabort = function(e) { reject(e.target ? e.target.error : new Error("Transaction aborted")); };
}
RotoStorage.prototype.saveProjectMetadata = function(record) {
  var self = this;
  return new Promise(function(resolve, reject) {
    var tx = self.db.transaction(["projects"], "readwrite");
    tx.objectStore("projects").put(record);
    wire(tx, function() { resolve(record); }, reject);
  });
};
RotoStorage.prototype.getProjectMetadata = function(projectId) {
  var self = this;
  return new Promise(function(resolve, reject) {
    var tx = self.db.transaction(["projects"], "readonly");
    var request = tx.objectStore("projects").get(projectId);
    wire(tx, function() { resolve(request.result || null); }, reject);
  });
};
RotoStorage.prototype.deleteUnfinishedProjects = function() {
  var self = this;
  return new Promise(function(resolve, reject) {
    var tx = self.db.transaction(["projects"], "readwrite");
    var request = tx.objectStore("projects").openCursor();
    var unfinishedIds = [];
    request.onsuccess = function(event) {
      var cursor = event.target.result;
      if (cursor) {
        if (cursor.value.status === "importing") { unfinishedIds.push(cursor.value.id); cursor.delete(); }
        cursor.continue();
      }
    };
    wire(tx, function() {
      Promise.all(unfinishedIds.map(function(id) { return self.deleteProjectData(id); })).then(function() { resolve(unfinishedIds); }).catch(reject);
    }, reject);
  });
};
RotoStorage.prototype.saveFrameBlob = function(projectId, frameIndex, blob) {
  var self = this;
  return new Promise(function(resolve, reject) {
    var tx = self.db.transaction(["reference_frames"], "readwrite");
    tx.objectStore("reference_frames").put({ frameKey: projectId + ":" + frameIndex, projectId: projectId, frameIndex: frameIndex, blob: blob });
    wire(tx, function() { resolve(); }, reject);
  });
};
RotoStorage.prototype.getFrameBlob = function(projectId, frameIndex) {
  var self = this;
  return new Promise(function(resolve, reject) {
    var tx = self.db.transaction(["reference_frames"], "readonly");
    var request = tx.objectStore("reference_frames").get(projectId + ":" + frameIndex);
    wire(tx, function() { resolve(request.result ? request.result.blob : null); }, reject);
  });
};
RotoStorage.prototype.saveAudioData = function(projectId, audioBlob) {
  var self = this;
  return new Promise(function(resolve, reject) {
    var tx = self.db.transaction(["project_audio"], "readwrite");
    tx.objectStore("project_audio").put({ projectId: projectId, audioBlob: audioBlob });
    wire(tx, function() { resolve(); }, reject);
  });
};
RotoStorage.prototype.getAudioData = function(projectId) {
  var self = this;
  return new Promise(function(resolve, reject) {
    var tx = self.db.transaction(["project_audio"], "readonly");
    var request = tx.objectStore("project_audio").get(projectId);
    wire(tx, function() { resolve(request.result ? request.result.audioBlob : null); }, reject);
  });
};
RotoStorage.prototype.deleteProjectData = function(projectId) {
  var self = this;
  return new Promise(function(resolve, reject) {
    var tx = self.db.transaction(["projects", "reference_frames", "project_audio"], "readwrite");
    tx.objectStore("projects").delete(projectId);
    tx.objectStore("project_audio").delete(projectId);
    var frameStore = tx.objectStore("reference_frames");
    var request = frameStore.index("projectId").openKeyCursor(IDBKeyRange.only(projectId));
    request.onsuccess = function(event) {
      var cursor = event.target.result;
      if (cursor) { frameStore.delete(cursor.primaryKey); cursor.continue(); }
    };
    wire(tx, function() { resolve(); }, reject);
  });
};
if (typeof module !== "undefined" && module.exports) module.exports = RotoStorage;
