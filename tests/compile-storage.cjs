// Test-only compiler. Run in Node/Electron main, never in a Blink renderer.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const assert = require('node:assert/strict');

function compileStorage(directory) {
  const source = fs.readFileSync(path.join(__dirname, '../views/credential-storage.es'), 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: 'storage.ts', reportDiagnostics: true
  });
  assert.equal(output.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  // Keep ordinary Node globals (Buffer, process, timers) out of the parameter
  // list. Production source declares its own Buffer. Only require/window need
  // injection to model poi's config and remote interfaces.
  const wrapper = [
    "'use strict';",
    'module.exports = function createStorage(require, window, __dirname) {',
    "  'use strict';",
    '  const module = { exports: {} };',
    '  const exports = module.exports;',
    output.outputText,
    '  return module.exports;',
    '};', ''
  ].join('\n');
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, 'compiled-storage.cjs');
  fs.writeFileSync(target, wrapper, 'utf8');
  return target;
}
module.exports = { compileStorage };
