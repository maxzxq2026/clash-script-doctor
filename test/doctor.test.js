import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkScript, formatReport, loadSampleConfig } from '../lib/doctor.js';

const codes = report => report.diagnostics.map(item => item.code);
const runRules = rules => checkScript('function main(c) { return c; }', { rules });
const example = name => readFileSync(new URL('../examples/' + name, import.meta.url), 'utf8');

test('good example preserves input, subscription rules and DNS', () => {
  const config = loadSampleConfig();
  const snapshot = JSON.stringify(config);
  const report = checkScript(example('good.js'), config);
  assert.equal(report.ok, true);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.summary.afterRules, 10);
  assert.equal(JSON.stringify(config), snapshot);
});

test('every diagnostic has code/level/message/evidence and summary counts errors', () => {
  const report = checkScript(example('bad-group-name.js'));
  for (const diagnostic of report.diagnostics) {
    assert.equal(typeof diagnostic.code, 'string');
    assert.ok(['error', 'warning'].includes(diagnostic.level));
    assert.equal(typeof diagnostic.message, 'string');
    assert.equal(typeof diagnostic.evidence, 'object');
  }
  assert.equal(report.ok, false);
  assert.equal(report.summary.errors, 3);
});

test('missing main, invalid returns, thrown errors and syntax errors are errors', () => {
  const cases = [
    ['const unused = 1;', 'MAIN_MISSING'],
    ['function main() {}', 'MAIN_RETURN_INVALID'],
    ['function main() { return null; }', 'MAIN_RETURN_INVALID'],
    ['function main() { return []; }', 'MAIN_RETURN_INVALID'],
    ['function main() { return 42; }', 'MAIN_RETURN_INVALID'],
    ['function main() { throw new Error("boom"); }', 'SCRIPT_ERROR'],
    ['function main( {', 'SCRIPT_ERROR']
  ];
  for (const [script, code] of cases) {
    const report = checkScript(script);
    assert.equal(report.ok, false);
    assert.ok(codes(report).includes(code), script);
  }
});

test('const and arrow main work; ordinary object returns need not mutate input', () => {
  const report = checkScript('const main = c => ({ ...c });');
  assert.deepEqual(report.diagnostics, []);
});

test('missing rule targets suggest groups ignoring emoji, spaces and case', () => {
  for (const target of ['AI栏', '🤖AI栏', 'ai栏', 'proxy', 'PROX']) {
    const report = checkScript('function main(c) { c.rules.unshift(' +
      JSON.stringify('DOMAIN,example.net,' + target) + '); return c; }');
    const diagnostic = report.diagnostics.find(item => item.code === 'RULE_TARGET_NOT_FOUND');
    assert.ok(diagnostic, target);
    assert.equal(diagnostic.evidence.suggestion, /prox/i.test(target) ? 'PROXY' : '🤖 AI栏');
    assert.equal(diagnostic.evidence.index, 1);
  }
});

test('rule targets accept node names and all three builtins', () => {
  const config = loadSampleConfig();
  config.rules = ['DOMAIN,a.test,香港 01', 'DOMAIN,b.test,DIRECT', 'DOMAIN,c.test,REJECT', 'MATCH,PASS'];
  assert.deepEqual(checkScript('function main(c) { return c; }', config).diagnostics, []);
});

test('deleting nodes leaves dangling references; explicit empty groups fail', () => {
  const report = checkScript(example('bad-group-name.js'));
  assert.equal(report.diagnostics.filter(item => item.code === 'GROUP_MEMBER_NOT_FOUND').length, 2);
  const empty = checkScript('function main(c) { c["proxy-groups"][0].proxies = []; return c; }');
  assert.ok(codes(empty).includes('GROUP_EMPTY'));
});

test('provider and include-all groups are not falsely reported empty', () => {
  const report = checkScript('function main(c) { return c; }', {
    'proxy-groups': [
      { name: 'provider', use: ['subscription'] },
      { name: 'all', 'include-all': true },
      { name: 'nodes', 'include-all-proxies': true },
      { name: 'providers', 'include-all-providers': true }
    ],
    rules: ['MATCH,DIRECT']
  });
  assert.deepEqual(report.diagnostics, []);
});

test('rule count warning is strictly greater than 50 percent and warnings exit cleanly', () => {
  const report = checkScript(example('bad-swallow-rules.js'));
  assert.equal(report.ok, true);
  assert.ok(codes(report).includes('RULES_DROPPED'));
  assert.equal(report.diagnostics.find(item => item.code === 'RULES_DROPPED').evidence.droppedPercent, 77.78);
  const config = { rules: ['DOMAIN,a.test,DIRECT', 'DOMAIN,b.test,DIRECT', 'DOMAIN,c.test,DIRECT', 'MATCH,DIRECT'] };
  const half = checkScript('function main(c) { c.rules = c.rules.slice(-2); return c; }', config);
  assert.ok(!codes(half).includes('RULES_DROPPED'));
});

test('MATCH must be last and should exist', () => {
  assert.ok(codes(runRules(['MATCH,DIRECT', 'DOMAIN,a.test,DIRECT'])).includes('MATCH_NOT_LAST'));
  assert.ok(codes(runRules(['DOMAIN,a.test,DIRECT'])).includes('MATCH_MISSING'));
  assert.ok(!codes(runRules(['DOMAIN,a.test,DIRECT', 'MATCH,DIRECT'])).includes('MATCH_NOT_LAST'));
});

test('duplicate and suffix-shadowed rules identify earlier indices', () => {
  const report = runRules([
    'DOMAIN-SUFFIX,example.com,DIRECT',
    'DOMAIN-SUFFIX,example.com,DIRECT',
    'DOMAIN-SUFFIX,api.example.com,REJECT',
    'DOMAIN,www.example.com,REJECT',
    'DOMAIN-SUFFIX,notexample.com,DIRECT',
    'MATCH,DIRECT'
  ]);
  assert.equal(report.diagnostics.filter(item => item.code === 'RULE_DUPLICATE').length, 1);
  const shadowed = report.diagnostics.filter(item => item.code === 'RULE_SHADOWED');
  assert.deepEqual(shadowed.map(item => item.evidence.index), [2, 3, 4]);
  assert.ok(shadowed.every(item => item.evidence.previousIndex === 1));
});

test('later parent suffix does not shadow earlier child suffix', () => {
  const report = runRules(['DOMAIN-SUFFIX,api.example.com,DIRECT', 'DOMAIN-SUFFIX,example.com,REJECT', 'MATCH,DIRECT']);
  assert.ok(!codes(report).includes('RULE_SHADOWED'));
});

test('DNS replacement warns on lost keys and values, but a preserving merge is safe', () => {
  assert.ok(codes(checkScript(example('bad-swallow-rules.js'))).includes('DNS_REPLACED'));
  const modified = checkScript('function main(c) { c.dns = { ...c.dns, nameserver: [] }; return c; }');
  assert.deepEqual(Object.keys(modified.diagnostics.find(item => item.code === 'DNS_REPLACED').evidence.lost), ['nameserver']);
  const removed = checkScript('function main(c) { delete c.dns; return c; }');
  assert.ok(codes(removed).includes('DNS_REPLACED'));
  const preserved = checkScript('function main(c) { c.dns = { ...c.dns, enable: false }; return c; }');
  assert.ok(!codes(preserved).includes('DNS_REPLACED'));
});

test('malformed rules produce evidence rather than crashing', () => {
  const report = runRules(['DOMAIN', 'DOMAIN,example.com', ',PROXY', 'MATCH,', 'MATCH,DIRECT,extra',
    null, 123, 'AND,((DOMAIN,a.test),DIRECT', 'DOMAIN,a.test,DIRECT,extra', 'MATCH,DIRECT']);
  assert.equal(report.diagnostics.filter(item => item.code === 'RULE_INVALID').length, 9);
  assert.equal(report.ok, false);
});

test('no-resolve and nested logical commas preserve the correct target', () => {
  const report = runRules([
    'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve',
    'RULE-SET,private,DIRECT,no-resolve',
    'AND,((DOMAIN-SUFFIX,example.com),(OR,((NETWORK,UDP),(DST-PORT,443)))),REJECT',
    'NOT,((NETWORK,UDP)),DIRECT',
    'MATCH,DIRECT'
  ]);
  assert.deepEqual(report.diagnostics, []);
});

test('invalid collection, entry, group member and input shapes do not crash', () => {
  assert.ok(codes(checkScript('function main(c) { return c; }', [])).includes('CONFIG_INVALID'));
  const report = checkScript('function main(c) { return c; }', {
    proxies: [null, { name: 1 }],
    'proxy-groups': [null, { name: 'broken', proxies: [null, 'missing'] }, { name: 'wrong', proxies: 1 }],
    rules: 'MATCH,DIRECT'
  });
  for (const code of ['CONFIG_FIELD_INVALID', 'CONFIG_ENTRY_INVALID', 'GROUP_MEMBER_INVALID', 'GROUP_MEMBER_NOT_FOUND', 'GROUP_FIELD_INVALID']) {
    assert.ok(codes(report).includes(code), code);
  }
});

test('reports escape terminal control characters from script messages', () => {
  const report = checkScript('function main() { throw new Error("\\u001b[31munsafe"); }');
  const text = formatReport(report);
  assert.ok(!text.includes('\u001b'));
  assert.ok(text.includes('\\u001b'));
});
