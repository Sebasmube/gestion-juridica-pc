// Gestión jurídica PC: la misma app, con los datos guardados en este computador.
const { app, BrowserWindow, protocol, ipcMain, shell, dialog, Notification, net } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const crypto = require('crypto');
const { exec } = require('child_process');
const { pathToFileURL } = require('url');

app.setAppUserModelId('co.gestionjuridica.pc');
if (!app.requestSingleInstanceLock()) { app.quit(); }

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
]);

const DATA = () => path.join(app.getPath('userData'), 'datos');
const DB_FILE = () => path.join(DATA(), 'datos.json');
const BLOBS = () => path.join(DATA(), 'documentos');
const BACKUPS = () => path.join(DATA(), 'copias');

// Primera vez: copia los datos y documentos que traía la app de Claude.
function seedIfNeeded() {
  fs.mkdirSync(BLOBS(), { recursive: true });
  fs.mkdirSync(BACKUPS(), { recursive: true });
  // Si ya hay datos se conservan siempre; la primera vez la app empieza vacía.
  if (!fs.existsSync(DB_FILE())) fs.writeFileSync(DB_FILE(), '{}');
  // Copia de seguridad diaria (se guardan las últimas 30)
  const stamp = new Date().toISOString().slice(0, 10);
  const bk = path.join(BACKUPS(), `datos-${stamp}.json`);
  if (!fs.existsSync(bk)) fs.copyFileSync(DB_FILE(), bk);
  const all = fs.readdirSync(BACKUPS()).filter(f => f.startsWith('datos-')).sort();
  for (const f of all.slice(0, Math.max(0, all.length - 30))) fs.unlinkSync(path.join(BACKUPS(), f));
}

const safeId = id => String(id).replace(/[^A-Za-z0-9_-]/g, '');
let win;

function createWindow() {
  win = new BrowserWindow({
    width: 1366, height: 900, minWidth: 900, minHeight: 600,
    title: 'Gestión jurídica PC', icon: path.join(__dirname, 'icon.png'), show: false,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: false, nodeIntegration: false, sandbox: false, spellcheck: true }
  });
  win.removeMenu();
  win.once('ready-to-show', () => win.show());
  // Los enlaces externos se abren en el navegador
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); } });
  win.loadURL('app://local/index.html');
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  seedIfNeeded();
  setTimeout(checkUpdates, 15000); setInterval(checkUpdates, 6 * 3600e3);
  protocol.handle('app', req => {
    const u = new URL(req.url);
    if (u.pathname.startsWith('/_blob/')) {
      const f = path.join(BLOBS(), safeId(u.pathname.slice(7)));
      if (!fs.existsSync(f)) return new Response('No encontrado', { status: 404 });
      return net.fetch(pathToFileURL(f).toString());
    }
    const name = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
    const f = path.join(__dirname, 'app', path.normalize(name).replace(/^(\.\.[\\/])+/, ''));
    return net.fetch(pathToFileURL(f).toString());
  });
  createWindow();
});
app.on('window-all-closed', () => app.quit());
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });

/* ---------- Datos ---------- */
let writing = Promise.resolve();
ipcMain.handle('db:load', async () => JSON.parse(await fsp.readFile(DB_FILE(), 'utf8')));
ipcMain.handle('db:save', async (_e, json) => {
  writing = writing.then(async () => {
    const tmp = DB_FILE() + '.tmp';
    await fsp.writeFile(tmp, json, 'utf8');
    await fsp.rename(tmp, DB_FILE());
  });
  return writing;
});
ipcMain.handle('blob:put', async (_e, buf) => {
  const id = crypto.randomBytes(16).toString('hex');
  await fsp.writeFile(path.join(BLOBS(), id), Buffer.from(buf));
  return { id, url: '/_blob/' + id, sizeBytes: buf.byteLength };
});
ipcMain.handle('blob:del', async (_e, id) => { try { await fsp.unlink(path.join(BLOBS(), safeId(id))); } catch {} return true; });

/* ---------- Archivos del PC ---------- */
ipcMain.handle('fs:readdir', async (_e, p) => (await fsp.readdir(p, { withFileTypes: true })).map(d => ({ name: d.name, isDirectory: d.isDirectory(), isFile: d.isFile() })));
ipcMain.handle('fs:exists', async (_e, p) => { try { await fsp.access(p); return true; } catch { return false; } });
ipcMain.handle('fs:mkdir', async (_e, p, o) => { await fsp.mkdir(p, { recursive: !!(o && o.recursive) }); return true; });
ipcMain.handle('fs:writeFile', async (_e, p, data) => { await fsp.writeFile(p, Buffer.from(data), { flag: 'w' }); return true; });
ipcMain.handle('fs:rename', async (_e, a, b) => { if (fs.existsSync(b) && a.toLowerCase() !== b.toLowerCase()) throw new Error('EEXIST: ya existe ' + b); await fsp.rename(a, b); return true; });
ipcMain.handle('fs:stat', async (_e, p) => { const s = await fsp.stat(p); return { size: s.size, mtimeMs: s.mtimeMs, isDirectory: s.isDirectory(), isFile: s.isFile() }; });
ipcMain.handle('shell:openPath', async (_e, p) => { const err = await shell.openPath(p); if (err) throw new Error(err); return true; });
ipcMain.handle('os:info', async () => ({ platform: process.platform, tmpdir: os.tmpdir() }));
ipcMain.handle('notify', async (_e, o) => { if (Notification.isSupported()) { const n = new Notification({ title: o.title || 'Gestión jurídica', body: o.body || '', icon: path.join(__dirname, 'icon.png') }); n.on('click', () => { if (win) { win.show(); win.focus(); } }); n.show(); } return true; });
ipcMain.handle('badge', async (_e, t) => { if (win) win.setTitle(t ? `Gestión jurídica PC (${t})` : 'Gestión jurídica PC'); return true; });
ipcMain.handle('print', async () => new Promise(r => win.webContents.print({}, () => r(true))));
ipcMain.handle('exec', async (_e, cmd, o) => new Promise((res, rej) => exec(cmd, { timeout: (o && o.timeout) || 30000, windowsHide: true }, (err, stdout, stderr) => err && err.killed ? rej(new Error('Tiempo agotado')) : res({ stdout, stderr, code: err ? err.code : 0 }))));
ipcMain.handle('save', async (_e, name, data) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), name) });
  if (r.canceled || !r.filePath) return { declined: true };
  await fsp.writeFile(r.filePath, Buffer.from(data));
  return { path: r.filePath };
});

/* Solo para pruebas automáticas (no se usa en el PC del usuario) */
if (process.env.GJ_TEST) {
  app.setPath('userData', process.env.GJ_TEST);
  app.whenReady().then(() => setTimeout(async () => {
    win.webContents.on('console-message', (e) => console.log('[page]', e.message, e.sourceId||'', e.lineNumber||''));
    const r = await win.webContents.executeJavaScript(process.env.GJ_JS || 'document.title');
    console.log('RESULT', JSON.stringify(r));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(process.env.GJ_TEST, 'shot.png'), img.toPNG());
    app.quit();
  }, +(process.env.GJ_WAIT || 6000)));
}

/* ---------- Elegir carpeta ---------- */
ipcMain.handle('pickFolder', async () => { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? '' : r.filePaths[0]; });

/* ---------- Actualización automática ----------
   Busca la última versión publicada (GitHub Releases), la descarga, comprueba su huella SHA-256
   y la instala: al pulsar "Actualizar ahora" o, si no, al cerrar la app. Antes guarda una copia de los datos. */
const UPD = require('./package.json').gjUpdate || {};
let pending = null; // { file, version }
const newer = (a, b) => { const p = v => String(v).replace(/^v/, '').split(/[.-]/).map(x => parseInt(x, 10) || 0); const x = p(a), y = p(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function getJSON(url) { const r = await net.fetch(url, { headers: { 'User-Agent': 'GestionJuridicaPC', Accept: 'application/vnd.github+json' } }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
// Archivo de la versión según el sistema
const ASSET = () => process.platform === 'win32' ? /\.exe$/i : process.platform === 'darwin' ? /-mac\.zip$/i : /\.AppImage$/i;
const canAutoInstall = () => process.platform === 'win32' || process.platform === 'darwin' || (process.platform === 'linux' && !!process.env.APPIMAGE);
async function checkUpdates(manual) {
  try {
    if (!UPD.owner || !UPD.repo || pending) return pending ? notifyUpdate() : null;
    if (!app.isPackaged && !process.env.GJ_UPDATE_TEST) return;
    const rel = await getJSON(`https://api.github.com/repos/${UPD.owner}/${UPD.repo}/releases/latest`);
    const ver = rel.tag_name;
    if (!newer(ver, app.getVersion())) { if (manual && win) win.webContents.send('gj-update', { state: 'none', version: app.getVersion() }); return; }
    const asset = rel.assets.find(a => ASSET().test(a.name)), sums = rel.assets.find(a => /sha256/i.test(a.name));
    if (!asset || !sums) return;
    if (!canAutoInstall()) { if (win) win.webContents.send('gj-update', { state: 'manual', version: String(ver).replace(/^v/, ''), url: rel.html_url }); return; }
    const txt = await (await net.fetch(sums.browser_download_url)).text();
    const line = txt.split(/\r?\n/).find(l => l.trim().endsWith(asset.name));
    const want = line && (line.match(/[a-f0-9]{64}/i) || [])[0];
    const buf = Buffer.from(await (await net.fetch(asset.browser_download_url)).arrayBuffer());
    const got = crypto.createHash('sha256').update(buf).digest('hex');
    if (!want || got.toLowerCase() !== want.toLowerCase()) throw new Error('La descarga no coincide con su huella; se descarta');
    const file = path.join(app.getPath('temp'), `gj-update-${String(ver).replace(/[^\w.-]/g, '')}-${asset.name.replace(/[^\w.-]/g, '_')}`);
    await fsp.writeFile(file, buf);
    pending = { file, version: String(ver).replace(/^v/, '') };
    notifyUpdate();
  } catch (e) { console.warn('Actualización:', e.message); if (manual && win) win.webContents.send('gj-update', { state: 'error', message: e.message }); }
}
function notifyUpdate() { if (win && pending) win.webContents.send('gj-update', { state: 'ready', version: pending.version }); }
function backupBeforeUpdate() { try { if (fs.existsSync(DB_FILE())) fs.copyFileSync(DB_FILE(), path.join(BACKUPS(), `antes-de-actualizar-${app.getVersion()}-${Date.now()}.json`)); } catch {} }
function runInstaller(relaunch) {
  if (!pending) return false;
  backupBeforeUpdate();
  const { spawn, execFileSync } = require('child_process');
  const f = pending.file; pending = null;
  try {
    if (process.platform === 'win32') {
      spawn(f, ['/S', ...(relaunch ? ['/R'] : [])], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'linux') {
      const target = process.env.APPIMAGE, tmp = target + '.nuevo';
      fs.copyFileSync(f, tmp); fs.chmodSync(tmp, 0o755); fs.renameSync(tmp, target);
      if (relaunch) spawn(target, [], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      // El .app actual: .../Nombre.app/Contents/MacOS/ejecutable
      const bundle = path.resolve(path.dirname(app.getPath('exe')), '..', '..');
      const dir = path.join(app.getPath('temp'), 'gj-update-mac-' + Date.now());
      fs.mkdirSync(dir, { recursive: true });
      execFileSync('/usr/bin/ditto', ['-x', '-k', f, dir]);
      const nuevo = fs.readdirSync(dir).find(n => n.endsWith('.app'));
      if (!nuevo) throw new Error('El paquete no trae la app');
      const sh = path.join(dir, 'actualizar.sh');
      const q = s => "'" + String(s).replace(/'/g, "'\\''") + "'";
      fs.writeFileSync(sh, `#!/bin/sh\nwhile kill -0 ${process.pid} 2>/dev/null; do sleep 0.5; done\nrm -rf ${q(bundle)}\n/usr/bin/ditto ${q(path.join(dir, nuevo))} ${q(bundle)}\n/usr/bin/xattr -dr com.apple.quarantine ${q(bundle)} 2>/dev/null\n${relaunch ? `/usr/bin/open ${q(bundle)}\n` : ''}`);
      fs.chmodSync(sh, 0o755);
      spawn('/bin/sh', [sh], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (e) { console.warn('No se pudo instalar la actualización:', e.message); return false; }
  return true;
}
ipcMain.handle('update:check', async () => { await checkUpdates(true); return true; });
ipcMain.handle('update:install', async () => { if (runInstaller(true)) setTimeout(() => app.exit(0), 300); return true; });
ipcMain.handle('app:version', async () => app.getVersion());
ipcMain.handle('openData', async () => { await shell.openPath(DATA()); return true; });
app.on('before-quit', () => { if (pending) runInstaller(false); });
