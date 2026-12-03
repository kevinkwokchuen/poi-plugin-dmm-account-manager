// Dedicated Electron harness. No poi installation, credentials or network login.
const { app, BrowserWindow } = require('electron');
const remoteMain = require('@electron/remote/main');
const fs = require('node:fs');
const path = require('node:path');
const phase = process.argv.at(-1);
const root = path.join(__dirname, '.ci-state');
fs.mkdirSync(root, { recursive: true });
app.setName('poi-auto-login-ci');
app.setPath('userData', path.join(root, 'user-data'));
// Force the deliberately insecure synchronous backend label on the Linux
// negative test; the plugin must refuse all Linux persistent storage regardless.
if (process.platform === 'linux') app.commandLine.appendSwitch('password-store', 'basic');
const file = path.join(root, 'config.json');
let store = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
function flush() { fs.writeFileSync(file, JSON.stringify(store), { mode: 0o600 }); }
global.testConfig = { get: key => store[key], set: (key, value) => { store[key] = value; flush(); }, delete: key => { delete store[key]; flush(); } };
global.testInvoke = (object, method, key) => object[method](key);
remoteMain.initialize();
const watchdog = setTimeout(() => { console.error('FAIL: Electron test timed out (possible OS keychain prompt)'); app.exit(1); }, 60000);
app.whenReady().then(async () => {
  if (!['write', 'read'].includes(phase)) throw Error('Unknown test phase');
  if (phase === 'write') { store = {}; flush(); }
  const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } });
  remoteMain.enable(win.webContents);
  await win.loadFile(path.join(__dirname, 'native.html'));
  const outcome = await win.webContents.executeJavaScript(`require(${JSON.stringify(path.join(__dirname, 'native-renderer.cjs'))}).run(${JSON.stringify(phase)})`);
  console.log(JSON.stringify(outcome));
  clearTimeout(watchdog);
  app.exit(outcome.ok ? 0 : 1);
}).catch(error => { console.error('FAIL: harness setup', error.name); clearTimeout(watchdog); app.exit(1); });
