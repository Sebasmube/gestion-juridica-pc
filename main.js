// Gestión jurídica PC: la misma app, con los datos guardados en este computador.
const { app, BrowserWindow, protocol, ipcMain, shell, dialog, Notification, net, Tray, Menu, nativeImage } = require('electron');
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
  win.once('ready-to-show', () => { if (!process.argv.includes('--oculta')) win.show(); });
  // Al cerrar con la X, la app queda en segundo plano (junto al reloj) en lugar de cerrarse
  win.on('close', e => {
    if (quitting || !tray || !winPrefs().bandeja) return;
    e.preventDefault(); win.hide();
    const p = winPrefs();
    if (!p.avisado) { saveWinPrefs({ avisado: true }); try { new Notification({ title: 'Gestión jurídica sigue abierta', body: 'Quedó en segundo plano, junto al reloj. Ábrela desde ese ícono o elige Salir para cerrarla del todo.', icon: path.join(__dirname, 'icon.png') }).show(); } catch {} }
  });
  // Los enlaces externos se abren en el navegador
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); } });
  win.loadURL('app://local/index.html');
}

app.on('second-instance', () => showWin());

/* ---------- Segundo plano (bandeja del sistema) ---------- */
let tray = null, quitting = false;
const PREFS = () => path.join(DATA(), 'ventana.json');
function winPrefs() { try { return Object.assign({ bandeja: true, avisado: false }, JSON.parse(fs.readFileSync(PREFS(), 'utf8'))); } catch { return { bandeja: true, avisado: false }; } }
function saveWinPrefs(o) { try { fs.mkdirSync(DATA(), { recursive: true }); fs.writeFileSync(PREFS(), JSON.stringify(Object.assign(winPrefs(), o))); } catch {} }
function showWin() { if (!win) return createWindow(); if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
function trayMenu() {
  const p = winPrefs(), login = process.platform === 'linux' ? null : app.getLoginItemSettings().openAtLogin;
  return Menu.buildFromTemplate([
    { label: 'Abrir Gestión jurídica', click: showWin },
    { type: 'separator' },
    { label: 'Al cerrar la ventana, dejarla en segundo plano', type: 'checkbox', checked: p.bandeja, click: m => { saveWinPrefs({ bandeja: m.checked }); tray.setContextMenu(trayMenu()); } },
    ...(login === null ? [] : [{ label: 'Iniciar con el computador (en segundo plano)', type: 'checkbox', checked: login, click: m => { app.setLoginItemSettings({ openAtLogin: m.checked, args: ['--oculta'] }); tray.setContextMenu(trayMenu()); } }]),
    { type: 'separator' },
    { label: 'Salir', click: () => { quitting = true; app.quit(); } }
  ]);
}
function makeTray() {
  try {
    const img = nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: process.platform === 'darwin' ? 18 : 16, height: process.platform === 'darwin' ? 18 : 16 });
    tray = new Tray(img);
    tray.setToolTip('Gestión jurídica PC');
    tray.setContextMenu(trayMenu());
    tray.on('click', showWin); tray.on('double-click', showWin);
  } catch (e) { console.warn('Sin bandeja del sistema', e); }
}
app.on('before-quit', () => { quitting = true; });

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
  makeTray();
});
app.on('window-all-closed', () => app.quit());
app.on('activate', () => showWin());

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
  if (process.env.GJ_MSMOCK) app.whenReady().then(() => {
    const M = require(process.env.GJ_MSMOCK);
    for (const ch of ['ms:status', 'ms:messages', 'ms:attachments', 'ms:setLast']) ipcMain.removeHandler(ch);
    ipcMain.handle('ms:status', async () => ({ clientId: 'x', connected: true, account: 'yo@outlook.com', last: '' }));
    ipcMain.handle('ms:messages', async () => M.messages);
    ipcMain.handle('ms:attachments', async (_e, id) => M.attachments[id] || []);
    ipcMain.handle('ms:setLast', async () => true);
  });
  app.whenReady().then(() => setTimeout(async () => {
    win.webContents.on('console-message', (e) => console.log('[page]', e.message, e.sourceId||'', e.lineNumber||''));
    const r = await win.webContents.executeJavaScript(process.env.GJ_JS || 'document.title');
    console.log('RESULT', JSON.stringify(r));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(process.env.GJ_TEST, 'shot.png'), img.toPNG());
    app.quit();
  }, +(process.env.GJ_WAIT || 6000)));
}

/* ---------- Correo de Outlook (Microsoft Graph) ----------
   El usuario inicia sesión una vez con su cuenta Microsoft. El permiso que se pide es solo de lectura
   (Mail.Read). El token se guarda cifrado con el llavero del sistema (safeStorage) y nunca sale de este PC. */
const { safeStorage } = require('electron');
const MS_FILE = () => path.join(DATA(), 'outlook.json');
const MS_REDIRECT = 'https://login.microsoftonline.com/common/oauth2/nativeclient';
const MS_SCOPE = 'offline_access User.Read Mail.Read';
const msRead = () => { try { return JSON.parse(fs.readFileSync(MS_FILE(), 'utf8')); } catch { return {}; } };
const msWrite = o => fs.writeFileSync(MS_FILE(), JSON.stringify(o));
const enc = t => safeStorage.isEncryptionAvailable() ? 'e:' + safeStorage.encryptString(t).toString('base64') : 'p:' + Buffer.from(t).toString('base64');
const dec = t => !t ? '' : t.startsWith('e:') ? safeStorage.decryptString(Buffer.from(t.slice(2), 'base64')) : Buffer.from(t.slice(2), 'base64').toString();
const b64url = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
let msAccess = null; // { token, exp }

async function msToken(form) {
  const r = await net.fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(j.error_description || j.error || ('Error ' + r.status));
  const o = msRead(); if (j.refresh_token) o.refresh = enc(j.refresh_token); msWrite(o);
  msAccess = { token: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000 };
  return msAccess.token;
}
async function msGetToken() {
  if (msAccess && msAccess.exp > Date.now()) return msAccess.token;
  const o = msRead(); if (!o.clientId || !o.refresh) { const e = new Error('No has conectado tu correo.'); e.code = 'login'; throw e; }
  try { return await msToken({ client_id: o.clientId, grant_type: 'refresh_token', refresh_token: dec(o.refresh), scope: MS_SCOPE }); }
  catch (e) { e.code = 'login'; throw e; }
}
async function graph(url) {
  const t = await msGetToken();
  const r = await net.fetch(url.startsWith('http') ? url : 'https://graph.microsoft.com/v1.0' + url, { headers: { Authorization: 'Bearer ' + t, Prefer: 'outlook.body-content-type="text"' } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || ('Error ' + r.status));
  return j;
}

ipcMain.handle('ms:status', async () => { const o = msRead(); return { clientId: o.clientId || '', connected: !!o.refresh, account: o.account || '', last: o.last || '' }; });
ipcMain.handle('ms:setLast', async (_e, iso) => { const o = msRead(); o.last = iso; msWrite(o); return true; });
ipcMain.handle('ms:logout', async () => { const o = msRead(); delete o.refresh; delete o.account; msWrite(o); msAccess = null; return true; });
ipcMain.handle('ms:login', async (_e, clientId) => {
  clientId = String(clientId || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) throw new Error('El Id. de aplicación no tiene el formato correcto.');
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(12));
  const url = 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?' + new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: MS_REDIRECT, response_mode: 'query', scope: MS_SCOPE, code_challenge: challenge, code_challenge_method: 'S256', state, prompt: 'select_account' });
  const code = await new Promise((resolve, reject) => {
    const w = new BrowserWindow({ width: 520, height: 700, parent: win, modal: true, title: 'Conectar Outlook', autoHideMenuBar: true, webPreferences: { partition: 'msauth' } });
    let done = false;
    const check = (u) => {
      if (!u || !u.startsWith(MS_REDIRECT)) return false;
      const p = new URL(u).searchParams; done = true;
      if (p.get('error')) reject(new Error(p.get('error_description') || p.get('error')));
      else if (p.get('state') !== state) reject(new Error('Respuesta de inicio de sesión no válida.'));
      else resolve(p.get('code'));
      setImmediate(() => { if (!w.isDestroyed()) w.close(); });
      return true;
    };
    w.webContents.on('will-redirect', (e, u) => { if (check(u)) e.preventDefault(); });
    w.webContents.on('will-navigate', (e, u) => { if (check(u)) e.preventDefault(); });
    w.webContents.on('did-navigate', (_e, u) => check(u));
    w.on('closed', () => { if (!done) reject(new Error('Se cerró la ventana sin terminar.')); });
    w.loadURL(url);
  });
  const o = msRead(); o.clientId = clientId; msWrite(o);
  await msToken({ client_id: clientId, grant_type: 'authorization_code', code, redirect_uri: MS_REDIRECT, code_verifier: verifier, scope: MS_SCOPE });
  try { const me = await graph('/me?$select=mail,userPrincipalName'); const o2 = msRead(); o2.account = me.mail || me.userPrincipalName || ''; msWrite(o2); } catch {}
  return { ok: true, account: msRead().account || '' };
});
// Correos de la bandeja de entrada recibidos desde una fecha (solo lectura)
ipcMain.handle('ms:messages', async (_e, sinceIso) => {
  const sel = 'id,internetMessageId,subject,from,toRecipients,ccRecipients,receivedDateTime,hasAttachments,body,webLink,conversationId';
  let url = '/me/mailFolders/inbox/messages?' + new URLSearchParams({ $filter: 'receivedDateTime ge ' + sinceIso, $orderby: 'receivedDateTime desc', $top: '50', $select: sel });
  const out = [];
  while (url && out.length < 300) { const j = await graph(url); for (const m of j.value || []) out.push({ id: m.id, mid: m.internetMessageId || m.id, subject: m.subject || '', from: m.from && m.from.emailAddress || {}, to: (m.toRecipients || []).concat(m.ccRecipients || []).map(x => x.emailAddress && x.emailAddress.address || ''), date: m.receivedDateTime, hasAtt: !!m.hasAttachments, body: (m.body && m.body.content || '').slice(0, 60000), link: m.webLink || '' }); url = j['@odata.nextLink'] || ''; }
  return out;
});
// Adjuntos de un correo (sin las imágenes incrustadas y hasta 20 MB cada uno)
ipcMain.handle('ms:attachments', async (_e, id) => {
  const j = await graph('/me/messages/' + encodeURIComponent(id) + '/attachments?$select=id,name,contentType,size,isInline');
  const out = [];
  for (const a of j.value || []) {
    if (a.isInline || !/fileAttachment/i.test(a['@odata.type'] || '') || a.size > 20 * 1024 * 1024) { if (!a.isInline) out.push({ name: a.name, skipped: true, size: a.size }); continue; }
    const f = await graph('/me/messages/' + encodeURIComponent(id) + '/attachments/' + encodeURIComponent(a.id));
    out.push({ name: f.name, type: f.contentType || 'application/octet-stream', size: f.size, b64: f.contentBytes || '' });
  }
  return out;
});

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
