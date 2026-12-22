import test from 'node:test';
import assert from 'node:assert/strict';
import { checkScript } from '../lib/doctor.js';

const firstCode = script => checkScript(script).diagnostics[0]?.code;

test('host modules, network APIs, timers, buffers and console are unavailable', () => {
  const report = checkScript('function main(c) {' +
    'for (const key of ["require","process","Buffer","module","exports","fetch","WebSocket",' +
    '"setTimeout","setInterval","setImmediate","queueMicrotask","SharedArrayBuffer","Atomics","WebAssembly","console"]) {' +
    'if (typeof globalThis[key] !== "undefined") throw new Error(key + " exposed"); } return c; }');
  assert.deepEqual(report.diagnostics, []);
});

test('input objects belong to the guest realm; constructor-based code generation is disabled', () => {
  assert.equal(firstCode('function main(c) { c.constructor.constructor("return process")(); return c; }'), 'SCRIPT_ERROR');
  assert.equal(firstCode('function main(c) { (async () => {}).constructor("return process")(); return c; }'), 'SCRIPT_ERROR');
  assert.equal(firstCode('function main(c) { eval("1+1"); return c; }'), 'SCRIPT_ERROR');
});

test('an infinite loop in main is stopped after one second', () => {
  assert.equal(firstCode('function main(c) { while (true) {} }'), 'SCRIPT_TIMEOUT');
});

test('top-level loops share the execution timeout', () => {
  assert.equal(firstCode('while (true) {} function main(c) { return c; }'), 'SCRIPT_TIMEOUT');
});

test('result getters and toJSON cannot evade the execution timeout', () => {
  assert.equal(firstCode('function main() { return { get rules() { while (true) {} } }; }'), 'SCRIPT_TIMEOUT');
  assert.equal(firstCode('function main() { return { toJSON() { while (true) {} } }; }'), 'SCRIPT_TIMEOUT');
});

test('Promise microtask loops are covered by the timeout', () => {
  assert.equal(firstCode('function main(c) { Promise.resolve().then(() => { while (true) {} }); return c; }'), 'SCRIPT_TIMEOUT');
});

test('async main is rejected with a useful diagnostic', () => {
  assert.equal(firstCode('async function main(c) { return c; }'), 'MAIN_ASYNC_UNSUPPORTED');
});

test('cycles and primitive-producing toJSON are rejected', () => {
  assert.equal(firstCode('function main(c) { c.self = c; return c; }'), 'SCRIPT_ERROR');
  assert.equal(firstCode('function main() { return { toJSON() { return 42; } }; }'), 'MAIN_RETURN_INVALID');
});

test('hostile thrown objects stay within the time limit', () => {
  assert.equal(firstCode('function main() { throw { get message() { while (true) {} } }; }'), 'SCRIPT_TIMEOUT');
});
