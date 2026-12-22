// Private subprocess entry point. Never pass host objects/functions into the VM.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { types } from 'node:util';

const send = value => process.stdout.write(JSON.stringify(value), () => process.exit(0));

try {
  const { script, config } = JSON.parse(readFileSync(0, 'utf8'));
  const context = vm.createContext(Object.create(null), {
    name: 'clash-script-doctor',
    codeGeneration: { strings: false, wasm: false },
    microtaskMode: 'afterEvaluate'
  });
  // All values below are created in the guest realm, including the input config.
  // Serialization and getters run inside the SAME timed evaluation as main().
  const source = '(() => {\n' +
    'const encode = JSON.stringify; const decode = JSON.parse;\n' +
    'const isArray = Array.isArray; const toString = String;\n' +
    'const GuestPromise = Promise; const promiseThen = Promise.prototype.then;\n' +
    'const input = decode(' + JSON.stringify(JSON.stringify(config)) + ');\n' +
    'const originalDns = input.dns;\n' +
    'for (const key of ["require", "process", "Buffer", "module", "exports",\n' +
    '  "fetch", "WebSocket", "XMLHttpRequest", "setTimeout", "setInterval",\n' +
    '  "setImmediate", "queueMicrotask", "SharedArrayBuffer", "Atomics",\n' +
    '  "WebAssembly", "eval", "Function", "console"]) {\n' +
    '  Object.defineProperty(globalThis, key, { value: undefined, writable: false, configurable: false });\n' +
    '}\n' +
    'try {\n' +
    ' const execute = () => {\n' + script + '\n;\n' +
    '  if (typeof main !== "function") return { missingMain: true };\n' +
    '  return { value: main(input) };\n' +
    ' };\n' +
    ' const execution = execute();\n' +
    ' if (execution.missingMain) return encode({ code: "MAIN_MISSING", message: "未找到 main(config) 函数。" });\n' +
    ' const result = execution.value;\n' +
    ' if (!result || typeof result !== "object" || isArray(result))\n' +
    '   return encode({ code: "MAIN_RETURN_INVALID", message: "main 必须返回配置对象，不能返回空值、数组或基本类型。" });\n' +
    ' if (result instanceof GuestPromise) {\n' +
    '   promiseThen.call(result, () => {}, () => {});\n' +
    '   return encode({ code: "MAIN_ASYNC_UNSUPPORTED", message: "main 必须同步返回配置对象，不支持 Promise。" });\n' +
    ' }\n' +
    ' if (typeof result.then === "function")\n' +
    '   return encode({ code: "MAIN_ASYNC_UNSUPPORTED", message: "main 必须同步返回配置对象，不支持 thenable。" });\n' +
    ' const dnsReplaced = result.dns !== originalDns;\n' +
    ' const serialized = encode(result);\n' +
    ' if (typeof serialized !== "string" || serialized.length > 8 * 1024 * 1024)\n' +
    '   return encode({ code: "MAIN_RETURN_INVALID", message: "返回对象无法序列化或超过 8 MiB 字符限制。" });\n' +
    ' const output = decode(serialized);\n' +
    ' if (!output || typeof output !== "object" || isArray(output))\n' +
    '   return encode({ code: "MAIN_RETURN_INVALID", message: "返回值序列化后必须仍是配置对象。" });\n' +
    ' return encode({ config: output, dnsReplaced });\n' +
    '} catch (error) {\n' +
    ' let message = "脚本抛出了无法描述的异常";\n' +
    ' try { message = toString(error && error.message !== undefined ? error.message : error).slice(0, 1000); } catch {}\n' +
    ' return encode({ code: "SCRIPT_ERROR", message: "脚本执行或返回值序列化失败：" + message });\n' +
    '}\n' +
    '})()';
  const compiled = new vm.Script(source, { filename: 'extension.js' });
  const payload = compiled.runInContext(context, { timeout: 1000, breakOnSigint: true });
  if (typeof payload !== 'string') throw new Error('Invalid sandbox response');
  // Only primitive text crosses back to the host; never inspect guest exceptions.
  process.stdout.write(payload, () => process.exit(0));
} catch (error) {
  // isNativeError rejects Proxies without invoking traps. Read only own DATA
  // descriptors of native errors: never trigger guest message/code getters.
  const nativeError = types.isNativeError(error);
  const code = nativeError ? Object.getOwnPropertyDescriptor(error, 'code')?.value : undefined;
  const message = nativeError ? Object.getOwnPropertyDescriptor(error, 'message')?.value : undefined;
  const timeout = code === 'ERR_SCRIPT_EXECUTION_TIMEOUT';
  send({
    code: timeout ? 'SCRIPT_TIMEOUT' : 'SCRIPT_ERROR',
    message: timeout ? '脚本执行超过 1 秒，已终止。' : '脚本编译或沙箱执行失败。',
    detail: !timeout && typeof message === 'string' ? message.slice(0, 1000) : undefined
  });
}
