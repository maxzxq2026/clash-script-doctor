import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const temporary = mkdtempSync(join(tmpdir(), 'clash-script-doctor-'));
after(() => rmSync(temporary, { recursive: true, force: true }));
const cli = args => spawnSync(process.execPath, ['bin/cli.js', ...args], { cwd: root, encoding: 'utf8', timeout: 5000 });
const report = result => {
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
};

test('CLI good example returns JSON and exit 0 using built-in config', () => {
  const result = cli(['check', 'examples/good.js', '--json']);
  assert.equal(result.status, 0);
  assert.equal(report(result).ok, true);
});

test('CLI errors exit 1 and warnings alone exit 0', () => {
  const bad = cli(['check', 'examples/bad-group-name.js', '--json']);
  assert.equal(bad.status, 1);
  assert.equal(report(bad).summary.errors, 3);
  const warning = cli(['check', 'examples/bad-swallow-rules.js', '--json']);
  assert.equal(warning.status, 0);
  assert.equal(report(warning).summary.warnings, 2);
});

test('CLI accepts a custom full JSON config and paths with spaces', () => {
  const script = join(temporary, 'custom script.js');
  const config = join(temporary, 'custom config.json');
  writeFileSync(script, 'function main(c) { return c; }');
  writeFileSync(config, JSON.stringify({ rules: ['MATCH,DIRECT'] }));
  const result = cli(['check', script, '--config', config, '--json']);
  assert.equal(result.status, 0);
  assert.equal(report(result).summary.beforeRules, 1);
});

test('CLI invalid arguments and unreadable files return structured errors', () => {
  const cases = [
    [['--json'], 'CLI_USAGE'],
    [['check', '--json'], 'CLI_USAGE'],
    [['check', 'examples/good.js', '--config', '--json'], 'CLI_USAGE'],
    [['check', 'examples/good.js', '--unknown', '--json'], 'CLI_USAGE'],
    [['check', 'missing.js', '--json'], 'SCRIPT_READ_ERROR'],
    [['check', 'examples', '--json'], 'SCRIPT_READ_ERROR'],
    [['check', 'examples/good.js', '--config', 'missing.json', '--json'], 'CONFIG_READ_ERROR']
  ];
  for (const [args, code] of cases) {
    const result = cli(args);
    assert.equal(result.status, 1);
    assert.equal(report(result).diagnostics[0].code, code);
  }
});

test('CLI rejects malformed JSON and non-object JSON', () => {
  const config = join(temporary, 'invalid.json');
  writeFileSync(config, '{broken');
  assert.equal(report(cli(['check', 'examples/good.js', '--config', config, '--json'])).diagnostics[0].code, 'CONFIG_READ_ERROR');
  writeFileSync(config, '[]');
  assert.equal(report(cli(['check', 'examples/good.js', '--config', config, '--json'])).diagnostics[0].code, 'CONFIG_INVALID');
});

test('CLI renders a Chinese report and supports --help', () => {
  assert.match(cli(['check', 'examples/good.js']).stdout, /离线体检报告/);
  const help = cli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /用法/);
});
