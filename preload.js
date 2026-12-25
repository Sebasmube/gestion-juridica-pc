// Puente entre la página y el PC: ofrece las mismas funciones que usaba la app dentro de Claude.
const { ipcRenderer } = require('electron');
const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
const toBuf = async d => d instanceof Blob ? new Uint8Array(await d.arrayBuffer()) : d instanceof ArrayBuffer ? new Uint8Array(d) : d;

/* Base de datos local con la misma forma que la de Claude */
let store = null, loading = null;
const listeners = {};
const clone = v => JSON.parse(JSON.stringify(v));
async function ensure() { if (store) return store; if (!loading) loading = call('db:load').then(d => (store = d || {})); return loading; }
let saveT = null;
function persist() { clearTimeout(saveT); saveT = setTimeout(() => call('db:save', JSON.stringify(store)), 150); }
window.addEventListener('beforeunload', () => { if (saveT) { clearTimeout(saveT); call('db:save', JSON.stringify(store)); } });
function snapshot(k, changes) {
  const col = store[k] || {};
  const docs = Object.keys(col).map(id => ({ id, data: () => clone(col[id]) }));
  return { docs, docChanges: () => changes || docs.map(d => ({ type: 'added', doc: d })), metadata: { fromCache: false }, size: docs.length };
}
function emit(k, type, id) {
  const d = store[k] && store[k][id];
  const ch = [{ type, doc: { id, data: () => (d ? clone(d) : undefined) } }];
  for (const cb of listeners[k] || []) { try { cb(snapshot(k, ch)); } catch (e) { console.error(e); } }
}
function merge(t, v) {
  for (const [key, val] of Object.entries(v)) {
    if (val && typeof val === 'object' && val.__delete__ === true) delete t[key];
    else t[key] = val;
  }
  return t;
}
function docRef(p) {
  const [k, id] = String(p).split('/');
  return {
    id,
    async get() { await ensure(); const d = store[k] && store[k][id]; return { exists: !!d, id, data: () => (d ? clone(d) : undefined) }; },
    async set(v) { await ensure(); const ex = !!(store[k] && store[k][id]); (store[k] = store[k] || {})[id] = clone(v); persist(); emit(k, ex ? 'modified' : 'added', id); },
    async update(v) { await ensure(); if (!store[k] || !store[k][id]) { const e = new Error('No existe'); e.code = 'not_found'; throw e; } merge(store[k][id], clone(v)); persist(); emit(k, 'modified', id); },
    async delete() { await ensure(); if (store[k] && store[k][id]) { const old = store[k][id]; delete store[k][id]; persist(); const ch = [{ type: 'removed', doc: { id, data: () => clone(old) } }]; for (const cb of listeners[k] || []) cb(snapshot(k, ch)); } }
  };
}
const db = {
  collection(k) {
    return {
      doc: id => docRef(k + '/' + id),
      onSnapshot(cb) { (listeners[k] = listeners[k] || []).push(cb); ensure().then(() => cb(snapshot(k))); return () => { listeners[k] = (listeners[k] || []).filter(x => x !== cb); }; },
      async get() { await ensure(); return snapshot(k); }
    };
  },
  doc: docRef
};

const assets = {
  async upload(blob) { return call('blob:put', await toBuf(blob)); },
  async delete(id) { return call('blob:del', id); }
};

const downloads = {
  async save({ filename, data }) { const r = await call('save', filename, await toBuf(data)); if (r.declined) { const e = new Error('Cancelado'); e.code = 'declined'; throw e; } return r; }
};

let osInfo = null;
const getOs = async () => osInfo || (osInfo = await call('os:info'));
const GR = 'granted';
const desktop = {
  fs: {
    readdir: p => call('fs:readdir', p),
    exists: p => call('fs:exists', p),
    mkdir: (p, o) => call('fs:mkdir', p, o),
    async writeFile(p, d) { return call('fs:writeFile', p, await toBuf(d)); },
    stat: p => call('fs:stat', p),
    rename: (a, b) => call('fs:rename', a, b)
  },
  shell: { openPath: p => call('shell:openPath', p) },
  os: { platform: async () => (await getOs()).platform, tmpdir: async () => (await getOs()).tmpdir },
  notification: { show: o => call('notify', o || {}) },
  permissions: {
    async state(n) { return typeof n === 'string' ? GR : { notifications: GR, 'full-access': GR }; },
    async request(list) { const o = {}; for (const n of list || []) o[n] = GR; return o; },
    async manage() { return true; }
  },
  app: { dock: { setIcon: async () => ({}), setBadge: async t => call('badge', t) } },
  install: { state: async () => 'installed' },
  window: { print: () => call('print') },
  childProcess: { exec: (c, o) => call('exec', c, o) }
};

window.claude = {
  async use(name) {
    if (name === 'db') { await ensure(); return db; }
    if (name === 'assets') return assets;
    if (name === 'downloads') return downloads;
    if (name === 'desktop') return desktop;
    return null; // 'sample' (redacción con Claude) no está disponible fuera de Claude
  }
};

/* Funciones propias del programa de PC */
window.gjHost = {
  pickFolder: () => call('pickFolder'),
  checkUpdate: () => call('update:check'),
  installUpdate: () => call('update:install'),
  version: () => call('app:version'),
  openData: () => call('openData'),
  onUpdate: cb => ipcRenderer.on('gj-update', (_e, d) => cb(d)),
  outlook: {
    status: () => call('ms:status'),
    login: id => call('ms:login', id),
    logout: () => call('ms:logout'),
    messages: since => call('ms:messages', since),
    attachments: id => call('ms:attachments', id),
    setLast: iso => call('ms:setLast', iso)
  }
};
