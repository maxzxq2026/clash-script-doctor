import test from 'node:test';
import assert from 'node:assert/strict';
import { checkScript, formatReport } from '../lib/doctor.js';

const run = output => checkScript('function main() { return ' + JSON.stringify(output) + '; }', {});
const codes = report => report.diagnostics.map(item => item.code);

test('DUPLICATE_NAME reports repeated merged names and builtin conflicts once', () => {
  const report = run({
    proxies: [{ name: 'same' }, { name: 'DIRECT' }],
    'proxy-groups': [{ name: 'same', proxies: ['DIRECT'] }],
    rules: ['MATCH,DIRECT']
  });
  const duplicates = report.diagnostics.filter(item => item.code === 'DUPLICATE_NAME');
  assert.equal(duplicates.length, 2);
  assert.deepEqual(duplicates[0].evidence, { name: 'same', count: 2, locations: [
    { field: 'proxies', index: 1 }, { field: 'proxy-groups', index: 1 }
  ] });
  assert.deepEqual(duplicates[1].evidence.builtins, ['DIRECT']);
  assert.equal(duplicates[1].evidence.count, 2);
});

test('GROUP_CYCLE reports a cycle once and handles self-reference', () => {
  const report = run({
    proxies: [{ name: 'node' }],
    'proxy-groups': [
      { name: 'A', proxies: ['B', 'node'] },
      { name: 'B', proxies: ['A'] },
      { name: 'self', proxies: ['self'] }
    ],
    rules: ['MATCH,A']
  });
  const cycles = report.diagnostics.filter(item => item.code === 'GROUP_CYCLE');
  assert.equal(cycles.length, 2);
  assert.deepEqual(cycles.map(item => item.evidence.cycle), [['A', 'B', 'A'], ['self', 'self']]);
});

test('DANGEROUS_CONFIG warns only for open controller without secret', () => {
  const dangerous = run({ 'external-controller': '0.0.0.0:9090', 'allow-lan': true, rules: ['MATCH,DIRECT'] });
  const finding = dangerous.diagnostics.find(item => item.code === 'DANGEROUS_CONFIG');
  assert.deepEqual(finding.evidence.reasons, [
    'external-controller 绑定所有网络接口且未设置 secret', 'allow-lan 为 true，局域网也可访问'
  ]);
  assert.ok(!codes(run({ 'external-controller': '0.0.0.0:9090', secret: 'example-only', rules: ['MATCH,DIRECT'] })).includes('DANGEROUS_CONFIG'));
  assert.ok(!codes(run({ 'allow-lan': true, rules: ['MATCH,DIRECT'] })).includes('DANGEROUS_CONFIG'));
});

test('DNS_INVALID accepts valid CIDR and nameserver forms, reports invalid values', () => {
  const valid = run({ dns: { 'fake-ip-range': '198.18.0.1/16', nameserver: [
    '1.1.1.1', '2001:4860:4860::8888', 'https://dns.example/dns-query', 'tls://dns.example:853',
    'quic://dns.example', 'udp://1.1.1.1:53', 'tcp://[2001:4860:4860::8888]:53', 'system', 'dhcp://system'
  ] }, rules: ['MATCH,DIRECT'] });
  assert.ok(!codes(valid).includes('DNS_INVALID'));
  const invalid = run({ dns: { 'fake-ip-range': '300.1.1.1/33', nameserver: ['https://', '', 'host.example', 4] }, rules: ['MATCH,DIRECT'] });
  const dns = invalid.diagnostics.filter(item => item.code === 'DNS_INVALID');
  assert.equal(dns.length, 5);
  assert.ok(dns.every(item => typeof item.evidence.field === 'string' && 'value' in item.evidence));
});

test('PORT_INVALID reports out-of-range and duplicate enabled ports; zero disables', () => {
  const report = run({ 'mixed-port': 7890, port: 7890, 'socks-port': 0, 'redir-port': 65536, 'tproxy-port': 1.5, rules: ['MATCH,DIRECT'] });
  const ports = report.diagnostics.filter(item => item.code === 'PORT_INVALID');
  assert.equal(ports.length, 3);
  assert.ok(ports.some(item => item.evidence.port === 7890 && item.evidence.fields.includes('mixed-port')));
  assert.ok(!ports.some(item => item.evidence.field === 'socks-port'));
  assert.ok(!codes(run({ 'mixed-port': 0, 'port': 1, 'socks-port': 2, rules: ['MATCH,DIRECT'] })).includes('PORT_INVALID'));
});

test('formatReport groups errors before warnings and includes per-code counts and advice', () => {
  const report = run({
    'external-controller': '::', 'allow-lan': true,
    'proxy-groups': [{ name: 'loop', proxies: ['loop'] }], rules: ['MATCH,DIRECT']
  });
  const text = formatReport(report);
  assert.match(text, /错误 1 个，警告 1 个/);
  assert.match(text, /按 code 计数：GROUP_CYCLE 1 个，DANGEROUS_CONFIG 1 个/);
  assert.ok(text.indexOf('[错误] GROUP_CYCLE') < text.indexOf('[警告] DANGEROUS_CONFIG'));
  assert.match(text, /建议：调整策略组成员引用/);
  assert.match(text, /建议：将 external-controller 限制到本机/);
});
