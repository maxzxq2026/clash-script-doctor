import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('./sandbox-runner.js', import.meta.url));

export function dryRun(script, config) {
  const child = spawnSync(process.execPath, ['--max-old-space-size=64', runner], {
    input: JSON.stringify({ script, config }),
    encoding: 'utf8',
    timeout: 2000, // VM gets 1 second; allow process startup/IPC additional time.
    killSignal: 'SIGKILL',
    maxBuffer: 16 * 1024 * 1024,
    // Do not inherit NODE_OPTIONS, preloads, credentials or user configuration.
    env: {},
    windowsHide: true
  });
  if (child.error?.code === 'ETIMEDOUT') {
    return { code: 'SCRIPT_TIMEOUT', message: '沙箱子进程超时，已强制终止（VM 执行上限 1 秒）。' };
  }
  if (child.error || child.status !== 0) {
    return {
      code: 'SANDBOX_FAILURE',
      message: '沙箱子进程异常退出，可能超过内存或输出限制。',
      detail: { exitCode: child.status, signal: child.signal, reason: child.error?.code }
    };
  }
  try {
    return JSON.parse(child.stdout);
  } catch {
    return { code: 'SANDBOX_FAILURE', message: '沙箱没有返回有效的 JSON 结果。' };
  }
}
