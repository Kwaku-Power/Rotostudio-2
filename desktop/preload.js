'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function sync(channel, fallback, ...args) {
  try {
    const value = ipcRenderer.sendSync(channel, ...args);
    return value === undefined ? fallback : value;
  } catch (error) {
    return fallback;
  }
}

contextBridge.exposeInMainWorld('RotoNative', {
  setKeepScreenOn(on) {
    return sync('roto:setKeepScreenOn', true, on === true);
  },
  beginAutoRotoLog() {
    return sync('roto:beginAutoRotoLog', '');
  },
  appendAutoRotoLog(line) {
    return sync('roto:appendAutoRotoLog', false, String(line == null ? '' : line)) === true;
  },
  autoRotoLogPath() {
    return sync('roto:autoRotoLogPath', '');
  },
  beginSave(name, mime) {
    return sync('roto:beginSave', '', String(name == null ? '' : name), String(mime == null ? '' : mime));
  },
  writeChunk(id, base64) {
    return sync('roto:writeChunk', false, String(id == null ? '' : id), String(base64 == null ? '' : base64)) === true;
  },
  endSave(id) {
    return sync('roto:endSave', false, String(id == null ? '' : id)) === true;
  },
  cancelSave(id) {
    sync('roto:cancelSave', true, String(id == null ? '' : id));
  }
});

contextBridge.exposeInMainWorld('RotoDownloads', {
  saveToDownloads(name, base64) {
    return sync('roto:saveToDownloads', false, String(name == null ? '' : name), String(base64 == null ? '' : base64)) === true;
  },
  beginDownload(name) {
    return sync('roto:beginDownload', '', String(name == null ? '' : name));
  },
  writeDownload(token, base64) {
    return sync('roto:writeChunk', false, String(token == null ? '' : token), String(base64 == null ? '' : base64)) === true;
  },
  endDownload(token) {
    return sync('roto:endDownload', false, String(token == null ? '' : token)) === true;
  },
  abortDownload(token) {
    sync('roto:cancelSave', true, String(token == null ? '' : token));
  }
});

contextBridge.exposeInMainWorld('rotoDesktop', {
  saveFile(name, bytes) {
    return ipcRenderer.invoke('roto:saveFile', String(name == null ? '' : name), bytes).catch(function () {
      return '';
    });
  }
});
