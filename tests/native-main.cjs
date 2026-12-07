// Standalone, local-file-only Electron test. Never load poi or DMM data.
const { app, BrowserWindow, ipcMain, safeStorage } = require('electron');
const remoteMain = require('@electron/remote/main');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const phase = process.argv.at(-1);
const root = path.join(__dirname, '.ci-state');
let last = 'main script entered';
let finished = false;
let win;
function log(message) { fs.writeSync(1, `[native:${phase}] ${message}\n`); }
function progress(message) { last = message; log(message); }
function finish(ok, message) {
  if (finished) return;
  finished = true;
  clearTimeout(watchdog);
  log(message);
  app.exit(ok ? 0 : 1);
}
const watchdog = setTimeout(() => finish(false, `FAIL: timeout; last checkpoint: ${last}`), 90000);
progress(last);
app.disableHardwareAcceleration(); // Test harness only: avoid hosted GPU issues.
fs.mkdirSync(root, { recursive: true });
app.setName('poi-auto-login-ci');
app.setPath('userData', path.join(root, 'user-data'));
if (process.platform === 'linux') app.commandLine.appendSwitch('password-store', 'basic');
// Use the same nested CSON representation and host path as poi, with dummy data.
const cson = require('cson');
global.EXROOT = root;
global.ROOT = __dirname;
const file = path.join(root, 'config.cson');
let store = fs.existsSync(file) ? cson.parse(fs.readFileSync(file, 'utf8')) : {};
if (store instanceof Error) throw Error('Invalid test configuration');
function flush() { fs.writeFileSync(file, cson.stringify(store, undefined, 2), { mode: 0o600 }); }
function split(key) { return key.split('.'); }
global.testConfig = { get: key => { const [ns, field] = split(key); return store[ns]?.[field]; },
  set: (key, value) => { const [ns, field] = split(key); (store[ns] ||= {})[field] = value; flush(); },
  delete: key => { const [ns, field] = split(key); if (store[ns]) delete store[ns][field]; flush(); } };
global.testInvoke = (object, method, key) => object[method](key);
remoteMain.initialize();
progress('remote main initialized; waiting for app ready');

// Independent diagnostic: bypass remote entirely, but still test real native
// encryption. Only run on Windows/macOS when the renderer test has failed.
async function directProbe() {
  const sample = 'poi-ci-main-probe-dummy';
  progress('direct main async availability');
  assert.equal(await safeStorage.isAsyncEncryptionAvailable(), true);
  progress('direct main legacy encryption');
  const old = safeStorage.encryptString(sample);
  progress('direct main legacy async decryption');
  assert.equal((await safeStorage.decryptStringAsync(old)).result, sample);
  progress('direct main async encryption');
  const fresh = await safeStorage.encryptStringAsync(sample);
  assert.ok(Buffer.isBuffer(fresh));
  progress('direct main async decryption');
  assert.equal((await safeStorage.decryptStringAsync(fresh)).result, sample);
  finish(true, 'PASS: direct native probe (not a substitute for renderer tests)');
}

app.whenReady().then(async () => {
  progress(`app ready; ${process.platform}; Electron ${process.versions.electron}`);
  if (phase === 'probe' && process.platform !== 'linux') return directProbe();
  if (!['write', 'read'].includes(phase)) throw Error('Unknown test phase');
  if (phase === 'write') { store = {}; flush(); }
  progress('compile production storage in main process');
  const compiled = require('./compile-storage.cjs').compileStorage(root);
  assert.equal(typeof require(compiled), 'function');
  progress('creating local test window');
  win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } });
  const wc = win.webContents;
  remoteMain.enable(wc);
  wc.on('render-process-gone', (_, details) => finish(false, `FAIL: renderer gone (${details.reason}, exit ${details.exitCode}); last checkpoint: ${last}`));
  wc.on('did-fail-load', (_, code, _description, _url, isMainFrame) => {
    if (isMainFrame) finish(false, `FAIL: main frame load error ${code}`);
  });
  win.on('unresponsive', () => log('WARN: renderer unresponsive'));
  ipcMain.on('ci-progress', (event, message) => {
    if (event.sender === wc && !finished && typeof message === 'string') progress(`renderer: ${message}`);
  });
  ipcMain.on('ci-result', (event, outcome) => {
    if (event.sender !== wc || finished) return;
    // Result contains only predefined step labels, platform and error codes.
    finish(outcome && outcome.ok === true, JSON.stringify(outcome));
  });
  wc.on('did-finish-load', () => log('local HTML loaded'));
  progress('loading local HTML; waiting for renderer IPC');
  await win.loadFile(path.join(__dirname, 'native.html'), { query: { phase } });
}).catch(error => finish(false, `FAIL: ${error.name}; last checkpoint: ${last}`));
