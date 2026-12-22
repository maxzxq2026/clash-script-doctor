#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { checkScript, formatReport, loadSampleConfig, makeReport } from '../lib/doctor.js';

const help = '用法：clash-script-doctor check <script.js> [--config config.json] [--json]\n' +
  '或：node bin/cli.js check <script.js> [--config config.json] [--json]\n' +
  '不提供 --config 时使用内置示例。仅接受 JSON 配置；有 error 退出 1，只有 warning 退出 0。';
const args = process.argv.slice(2);
const json = args.includes('--json');
function fail(code, message, evidence = {}) {
  const report = makeReport([{ code, level: 'error', message, evidence }]);
  console.log(json ? JSON.stringify(report, null, 2) : formatReport(report));
  process.exitCode = 1;
}

function readLimited(path, limit) {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error('路径必须是普通文件');
  if (stat.size > limit) throw new Error('文件超过 ' + limit / 1024 / 1024 + ' MiB 限制');
  const content = readFileSync(path, 'utf8');
  if (Buffer.byteLength(content) > limit) throw new Error('文件超过大小限制');
  return content;
}

function run() {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(help);
    return;
  }
  if (args[0] !== 'check') {
    fail('CLI_USAGE', help);
    return;
  }
  let scriptPath;
  let configPath;
  let jsonSeen = false;
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--json' && !jsonSeen) jsonSeen = true;
    else if (arg === '--config' && configPath === undefined && args[i + 1] && !args[i + 1].startsWith('--')) configPath = args[++i];
    else if (!arg.startsWith('-') && scriptPath === undefined) scriptPath = arg;
    else {
      fail('CLI_USAGE', '参数无效或重复：' + arg + '\n' + help);
      return;
    }
  }
  if (!scriptPath) {
    fail('CLI_USAGE', '缺少脚本路径。\n' + help);
    return;
  }
  let script;
  let config;
  try {
    script = readLimited(scriptPath, 1024 * 1024);
  } catch (error) {
    fail('SCRIPT_READ_ERROR', '无法读取脚本：' + error.message, { path: scriptPath });
    return;
  }
  try {
    config = configPath === undefined ? loadSampleConfig() : JSON.parse(readLimited(configPath, 8 * 1024 * 1024));
  } catch (error) {
    fail('CONFIG_READ_ERROR', '无法读取 JSON 配置：' + error.message, { path: configPath ?? '内置示例' });
    return;
  }
  const report = checkScript(script, config);
  console.log(json ? JSON.stringify(report, null, 2) : formatReport(report));
  process.exitCode = report.ok ? 0 : 1;
}

run();
