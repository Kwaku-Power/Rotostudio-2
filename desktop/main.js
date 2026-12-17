'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, session, protocol, powerSaveBlocker } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SCHEME = 'roto';
const START_PAGE = 'index-app.html';
const WEB_ROOT = path.join(__dirname, 'web');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4'
};

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.setAppUserModelId('com.rotostudio.desktop');

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

let mainWindow = null;
let blockerId = -1;
let saveDir = null;
let autoRotoPath = '';
const saves = new Map();

const hasSingleInstanceLock = app.requestSingleInstanceLock();

function mimeType(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function setKeepScreenOn(on) {
  if (on) {
    if (blockerId === -1 || !powerSaveBlocker.isStarted(blockerId)) {
      blockerId = powerSaveBlocker.start('prevent-display-sleep');
    }
    return;
  }
  if (blockerId !== -1) {
    try {
      powerSaveBlocker.stop(blockerId);
    } catch (error) {
      blockerId = -1;
    }
    blockerId = -1;
  }
}

function ensureSaveDir() {
  if (saveDir) return saveDir;
  let base;
  try {
    base = app.getPath('downloads');
  } catch (error) {
    base = app.getPath('documents');
  }
  const preferred = path.join(base, 'Rotostudio');
  try {
    fs.mkdirSync(preferred, { recursive: true });
    saveDir = preferred;
  } catch (error) {
    fs.mkdirSync(base, { recursive: true });
    saveDir = base;
  }
  return saveDir;
}

function safeFileName(name, fallback) {
  let value = String(name == null ? '' : name).replace(/^.*[\\/]/, '');
  value = value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim();
  value = value.replace(/[. ]+$/g, '');
  if (value.length > 96) value = value.slice(0, 96).replace(/[. ]+$/g, '');
  return value || fallback;
}

function saveFilters(name, mime) {
  const extension = path.extname(String(name == null ? '' : name)).replace('.', '').toLowerCase();
  const filters = [];
  if (extension) {
    filters.push({ name: extension.toUpperCase() + ' file', extensions: [extension] });
  }
  if (mime && mime.indexOf('image/') === 0) {
    filters.push({ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] });
  } else if (mime && mime.indexOf('video/') === 0) {
    filters.push({ name: 'Videos', extensions: ['mp4', 'webm'] });
  } else if (mime && mime.indexOf('zip') !== -1) {
    filters.push({ name: 'ZIP archives', extensions: ['zip'] });
  }
  filters.push({ name: 'All files', extensions: ['*'] });
  return filters;
}

function saveDialogOptions(name, mime) {
  const file = safeFileName(name, 'rotostudio-export');
  return {
    title: 'Save file',
    defaultPath: path.join(ensureSaveDir(), file),
    filters: saveFilters(file, mime)
  };
}

function showSaveDialog(name, mime) {
  const options = saveDialogOptions(name, mime);
  if (mainWindow && !mainWindow.isDestroyed()) {
    return dialog.showSaveDialogSync(mainWindow, options);
  }
  return dialog.showSaveDialogSync(options);
}

async function showSaveDialogAsync(name, mime) {
  const options = saveDialogOptions(name, mime);
  const result = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showSaveDialog(mainWindow, options)
    : await dialog.showSaveDialog(options);
  return result.canceled ? '' : (result.filePath || '');
}

function beginWrite(name, mime) {
  const filePath = showSaveDialog(name, mime);
  if (!filePath) return '';
  let fd;
  try {
    fd = fs.openSync(filePath, 'w');
  } catch (error) {
    return '';
  }
  const id = crypto.randomUUID();
  saves.set(id, { fd: fd, path: filePath });
  return id;
}

function writeBase64(id, base64) {
  const target = saves.get(id);
  if (!target) return false;
  try {
    const bytes = Buffer.from(String(base64 == null ? '' : base64), 'base64');
    if (bytes.length) fs.writeSync(target.fd, bytes);
    return true;
  } catch (error) {
    cancelWrite(id);
    return false;
  }
}

function endWrite(id) {
  const target = saves.get(id);
  if (!target) return false;
  saves.delete(id);
  try {
    fs.closeSync(target.fd);
    return true;
  } catch (error) {
    try {
      fs.unlinkSync(target.path);
    } catch (unlinkError) {}
    return false;
  }
}

function cancelWrite(id) {
  const target = saves.get(id);
  if (!target) return;
  saves.delete(id);
  try {
    fs.closeSync(target.fd);
  } catch (error) {}
  try {
    fs.unlinkSync(target.path);
  } catch (error) {}
}

function saveBase64(name, base64) {
  const filePath = showSaveDialog(name, '');
  if (!filePath) return false;
  try {
    fs.writeFileSync(filePath, Buffer.from(String(base64 == null ? '' : base64), 'base64'));
    return true;
  } catch (error) {
    return false;
  }
}

async function saveBytes(name, bytes) {
  const filePath = await showSaveDialogAsync(name, '');
  if (!filePath) return '';
  try {
    const buffer = Buffer.isBuffer(bytes)
      ? bytes
      : (bytes instanceof ArrayBuffer ? Buffer.from(new Uint8Array(bytes)) : Buffer.from(bytes || []));
    await fs.promises.writeFile(filePath, buffer);
    return filePath;
  } catch (error) {
    return '';
  }
}

function beginAutoRotoLog() {
  const filePath = path.join(app.getPath('userData'), 'auto-roto.log');
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, '');
    autoRotoPath = filePath;
    return filePath;
  } catch (error) {
    autoRotoPath = '';
    return '';
  }
}

function appendAutoRotoLog(line) {
  if (!autoRotoPath) return false;
  try {
    fs.appendFileSync(autoRotoPath, String(line == null ? '' : line) + '\n');
    return true;
  } catch (error) {
    return false;
  }
}

function allowMicrophone(permission, details) {
  if (permission === 'fullscreen') return true;
  if (permission === 'audioCapture') return true;
  if (permission !== 'media') return false;
  const types = details && details.mediaTypes;
  if (!types || !types.length) return true;
  return types.indexOf('audio') !== -1;
}

function setupPermissions() {
  const currentSession = session.defaultSession;
  currentSession.setPermissionRequestHandler(function (webContents, permission, callback, details) {
    callback(allowMicrophone(permission, details));
  });
  currentSession.setPermissionCheckHandler(function (webContents, permission, requestingOrigin, details) {
    return allowMicrophone(permission, details);
  });
}

function setupDownloads() {
  session.defaultSession.on('will-download', function (event, item, webContents) {
    const name = safeFileName(item.getFilename(), 'download');
    const options = {
      title: 'Save download',
      defaultPath: path.join(ensureSaveDir(), name)
    };
    const owner = webContents ? BrowserWindow.fromWebContents(webContents) : mainWindow;
    const filePath = owner && !owner.isDestroyed()
      ? dialog.showSaveDialogSync(owner, options)
      : dialog.showSaveDialogSync(options);
    if (!filePath) {
      event.preventDefault();
      return;
    }
    item.setSavePath(filePath);
  });
}

function registerIpc() {
  ipcMain.on('roto:setKeepScreenOn', function (event, on) {
    setKeepScreenOn(on === true);
    event.returnValue = true;
  });
  ipcMain.on('roto:beginAutoRotoLog', function (event) {
    event.returnValue = beginAutoRotoLog();
  });
  ipcMain.on('roto:appendAutoRotoLog', function (event, line) {
    event.returnValue = appendAutoRotoLog(line);
  });
  ipcMain.on('roto:autoRotoLogPath', function (event) {
    event.returnValue = autoRotoPath;
  });
  ipcMain.on('roto:beginSave', function (event, name, mime) {
    event.returnValue = beginWrite(name, mime);
  });
  ipcMain.on('roto:beginDownload', function (event, name) {
    event.returnValue = beginWrite(name, '');
  });
  ipcMain.on('roto:writeChunk', function (event, id, base64) {
    event.returnValue = writeBase64(id, base64);
  });
  ipcMain.on('roto:endSave', function (event, id) {
    event.returnValue = endWrite(id);
  });
  ipcMain.on('roto:endDownload', function (event, id) {
    event.returnValue = endWrite(id);
  });
  ipcMain.on('roto:cancelSave', function (event, id) {
    cancelWrite(id);
    event.returnValue = true;
  });
  ipcMain.on('roto:saveToDownloads', function (event, name, base64) {
    event.returnValue = saveBase64(name, base64);
  });
  ipcMain.handle('roto:saveFile', async function (event, name, bytes) {
    return saveBytes(name, bytes);
  });
}

function registerProtocol() {
  protocol.handle(SCHEME, async function (request) {
    try {
      const url = new URL(request.url);
      let relative = decodeURIComponent(url.pathname || '/');
      if (relative === '/' || relative === '') relative = '/' + START_PAGE;
      const target = path.resolve(WEB_ROOT, '.' + relative);
      const rootPrefix = WEB_ROOT.endsWith(path.sep) ? WEB_ROOT : WEB_ROOT + path.sep;
      if (target !== WEB_ROOT && !target.startsWith(rootPrefix)) {
        return new Response('Not found', { status: 404 });
      }
      const data = await fs.promises.readFile(target);
      const headers = {
        'Content-Type': mimeType(target),
        'Content-Length': String(data.length),
        'Cache-Control': 'no-cache',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Resource-Policy': 'same-origin'
      };
      return new Response(request.method === 'HEAD' ? null : data, { status: 200, headers: headers });
    } catch (error) {
      return new Response('Not found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
  });
}

function createWindow() {
  if (!fs.existsSync(WEB_ROOT)) {
    dialog.showErrorBox('RotoStudio', 'desktop/web is missing. Run npm run copy-web first.');
    app.quit();
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: '#f4effc',
    show: false,
    autoHideMenuBar: true,
    title: 'RotoStudio',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.setWindowOpenHandler(function () {
    return { action: 'deny' };
  });

  mainWindow.once('ready-to-show', function () {
    mainWindow.show();
  });

  mainWindow.webContents.on('before-input-event', function (event, input) {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      event.preventDefault();
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      return;
    }
    if (!app.isPackaged && (input.control || input.meta) && input.shift && String(input.key).toLowerCase() === 'i') {
      event.preventDefault();
      mainWindow.webContents.toggleDevTools();
    }
  });

  mainWindow.on('closed', function () {
    mainWindow = null;
  });

  mainWindow.loadURL(SCHEME + '://app/' + START_PAGE).catch(function (error) {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
    dialog.showErrorBox('RotoStudio', 'Could not load the app: ' + error.message);
  });
}

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', function () {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(function () {
    Menu.setApplicationMenu(null);
    setupPermissions();
    setupDownloads();
    registerProtocol();
    registerIpc();
    createWindow();

    app.on('activate', function () {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', function () {
    if (process.platform !== 'darwin') app.quit();
  });
}

require("electron").app.on("browser-window-created", (e, w) => {
  w.setMenu(null);
});
