const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('path');
const { startLocalServer } = require('../standalone/local-server.cjs');

function compareSemver(a, b) {
  const pa = String(a).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

async function checkForServerUpdates() {
  const current = app.getVersion();
  const repo = 'sanume474/storyboard-studio-server';
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=5`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `StoryboardStudioServer/${current}`,
      },
    });
    if (!res.ok) return { available: false, currentVersion: current };
    const releases = await res.json();
    if (!Array.isArray(releases) || !releases.length) {
      return { available: false, currentVersion: current };
    }
    const latest = releases.find((r) => !r.draft) || releases[0];
    if (!latest || !latest.tag_name) return { available: false, currentVersion: current };
    const latestVer = String(latest.tag_name).replace(/^v/i, '');
    return {
      available: compareSemver(latestVer, current) > 0,
      currentVersion: current,
      latestVersion: latestVer,
      releaseUrl: latest.html_url || `https://github.com/${repo}/releases`,
      prerelease: Boolean(latest.prerelease),
    };
  } catch {
    return { available: false, currentVersion: current };
  }
}

let mainWindow = null;
let serverHandle = null;
let isShuttingDown = false;
const serverPort = Number(process.env.PORT || 8765);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function stopServerAndQuit() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  if (serverHandle) {
    const h = serverHandle;
    serverHandle = null;
    try {
      await h.close();
    } catch {
      // ignore
    }
  }
  app.quit();
}

ipcMain.handle('win:minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
});
ipcMain.handle('win:toggleMaximize', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.handle('win:close', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
});
ipcMain.handle('server:checkUpdate', () => checkForServerUpdates());
ipcMain.handle('server:openExternal', (_event, targetUrl) => {
  if (typeof targetUrl === 'string' && /^https?:\/\//i.test(targetUrl)) {
    void shell.openExternal(targetUrl);
  }
  return { ok: true };
});
ipcMain.handle('server:shutdown', async () => {
  await stopServerAndQuit();
  return { ok: true };
});
ipcMain.handle('server:restart', async () => {
  if (serverHandle) {
    const old = serverHandle;
    serverHandle = null;
    try {
      await old.close();
    } catch {
      // ignore
    }
  }
  serverHandle = await startLocalServer({ port: serverPort });
  if (mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.loadURL(`${serverHandle.url}/`);
  }
  return { ok: true, url: serverHandle.url };
});

async function boot() {
  try {
    serverHandle = await startLocalServer({ port: serverPort });
  } catch (err) {
    dialog.showErrorBox(
      'Storyboard Studio Server 起動エラー',
      `ポート ${serverPort} でローカルサーバーを起動できませんでした。\n${err instanceof Error ? err.message : String(err)}`
    );
    app.quit();
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1080,
    height: 740,
    minWidth: 860,
    minHeight: 580,
    title: 'Storyboard Studio Server',
    backgroundColor: '#111114',
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  await mainWindow.loadURL(`${serverHandle.url}/`);

  mainWindow.on('closed', () => {
    mainWindow = null;
    void stopServerAndQuit();
  });
}

app.whenReady().then(() => {
  void boot();
});

app.on('before-quit', () => {
  if (serverHandle) {
    const h = serverHandle;
    serverHandle = null;
    void h.close();
  }
});

app.on('window-all-closed', () => {
  void stopServerAndQuit();
});
