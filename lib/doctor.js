import { readFileSync } from 'node:fs';
import { dryRun } from './sandbox.js';
import { closestGroup, parseRule } from './rules.js';

const builtins = ['DIRECT', 'REJECT', 'PASS'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const loadSampleConfig = () => JSON.parse(readFileSync(new URL('../examples/sample-config.json', import.meta.url), 'utf8'));

export function makeReport(diagnostics, beforeRules = 0, afterRules = null) {
  const summary = { errors: 0, warnings: 0, beforeRules, afterRules };
  for (const diagnostic of diagnostics) {
    if (diagnostic.level === 'error') summary.errors++;
    if (diagnostic.level === 'warning') summary.warnings++;
  }
  return { ok: summary.errors === 0, summary, diagnostics };
}

export function checkScript(script, config = loadSampleConfig()) {
  const diagnostics = [];
  const add = (code, level, message, evidence = {}) => diagnostics.push({ code, level, message, evidence });
  if (!isObject(config)) {
    add('CONFIG_INVALID', 'error', '输入配置必须是完整的 JSON 对象。');
    return makeReport(diagnostics);
  }
  if (typeof script !== 'string' || Buffer.byteLength(script) > 1024 * 1024) {
    add('SCRIPT_INVALID', 'error', '脚本必须是 UTF-8 文本，且不超过 1 MiB。');
    return makeReport(diagnostics);
  }
  const beforeRules = Array.isArray(config.rules) ? config.rules.length : 0;
  let result;
  try {
    result = dryRun(script, config);
  } catch {
    add('CONFIG_INVALID', 'error', '输入配置无法作为 JSON 传入沙箱。');
    return makeReport(diagnostics, beforeRules);
  }
  if (result.code) {
    add(result.code, 'error', result.message, { detail: result.detail ?? null });
    return makeReport(diagnostics, beforeRules);
  }
  const output = result.config;
  if (!isObject(output)) {
    add('MAIN_RETURN_INVALID', 'error', 'main 返回结果不是配置对象。');
    return makeReport(diagnostics, beforeRules);
  }

  // Validate collections before dereferencing; malformed scripts produce reports,
  // not uncaught TypeErrors in the checker.
  for (const key of ['proxies', 'proxy-groups', 'rules']) {
    if (output[key] !== undefined && !Array.isArray(output[key])) {
      add('CONFIG_FIELD_INVALID', 'error', key + ' 必须是数组。', { field: key });
    }
  }
  const proxies = Array.isArray(output.proxies) ? output.proxies : [];
  const groups = Array.isArray(output['proxy-groups']) ? output['proxy-groups'] : [];
  const rules = Array.isArray(output.rules) ? output.rules : [];
  const named = [];
  for (const [kind, entries] of [['proxies', proxies], ['proxy-groups', groups]]) {
    entries.forEach((entry, index) => {
      if (!isObject(entry) || typeof entry.name !== 'string' || !entry.name.trim()) {
        add('CONFIG_ENTRY_INVALID', 'error', kind + ' 中的条目缺少有效 name。', { field: kind, index: index + 1 });
      } else {
        named.push(entry.name);
      }
    });
  }
  const known = new Set([...builtins, ...named]);
  const groupNames = groups.filter(group => isObject(group) && typeof group.name === 'string').map(group => group.name);
  const unknown = (target, code, location) => {
    if (known.has(target)) return;
    const suggestion = code === 'RULE_TARGET_NOT_FOUND' && typeof target === 'string'
      ? closestGroup(target, groupNames) : undefined;
    add(code, 'error', '引用的节点或策略组 ' + JSON.stringify(target) + ' 不存在。' +
      (suggestion === undefined ? '' : ' 是否想写 ' + JSON.stringify(suggestion) + '？'),
    { ...location, target, suggestion: suggestion ?? null });
  };

  groups.forEach((group, index) => {
    if (!isObject(group)) return;
    const location = { group: group.name ?? null, index: index + 1 };
    for (const field of ['proxies', 'use']) {
      if (group[field] !== undefined && !Array.isArray(group[field])) {
        add('GROUP_FIELD_INVALID', 'error', '策略组的 ' + field + ' 必须是数组。', { ...location, field });
      }
    }
    const members = Array.isArray(group.proxies) ? group.proxies : [];
    const providers = Array.isArray(group.use) ? group.use : [];
    // Providers and include-all can populate groups at runtime without proxies[].
    const dynamic = providers.length > 0 || group['include-all'] === true ||
      group['include-all-proxies'] === true || group['include-all-providers'] === true;
    if (!members.length && !dynamic) {
      add('GROUP_EMPTY', 'error', '策略组 ' + JSON.stringify(group.name) + ' 为空，没有可选节点或策略组。', location);
    }
    members.forEach((member, memberIndex) => {
      if (typeof member !== 'string' || !member.trim()) {
        add('GROUP_MEMBER_INVALID', 'error', '策略组成员必须是非空名称字符串。', { ...location, memberIndex: memberIndex + 1 });
      } else {
        unknown(member, 'GROUP_MEMBER_NOT_FOUND', { ...location, memberIndex: memberIndex + 1 });
      }
    });
  });

  if (beforeRules > 0 && rules.length < beforeRules / 2) {
    add('RULES_DROPPED', 'warning', 'rules 数量骤降超过 50%，疑似整体替换吞掉了订阅规则。', {
      before: beforeRules, after: rules.length, droppedPercent: Math.round((1 - rules.length / beforeRules) * 10000) / 100
    });
  }
  const seen = new Map();
  const suffixes = new Map();
  let hasMatch = false;
  rules.forEach((rule, offset) => {
    const index = offset + 1;
    const parsed = parseRule(rule);
    if (parsed.error) {
      add('RULE_INVALID', 'error', '第 ' + index + ' 条规则格式非法：' + parsed.error, { index, rule });
      return;
    }
    unknown(parsed.target, 'RULE_TARGET_NOT_FOUND', { index, rule });
    if (parsed.type === 'MATCH') {
      hasMatch = true;
      if (offset !== rules.length - 1) {
        add('MATCH_NOT_LAST', 'warning', 'MATCH 应放在最后，它之后的规则不会被匹配。', { index, rule, followingRules: rules.length - index });
      }
    }
    const key = parsed.parts.join(',');
    if (seen.has(key)) {
      add('RULE_DUPLICATE', 'warning', '第 ' + index + ' 条规则与前面的规则重复。', { index, rule, previousIndex: seen.get(key) });
    } else {
      seen.set(key, index);
    }
    if (parsed.type === 'DOMAIN-SUFFIX' || parsed.type === 'DOMAIN') {
      const domain = parsed.value.toLowerCase().replace(/^\./, '').replace(/\.$/, '');
      const labels = domain.split('.');
      for (let i = 0; i < labels.length; i++) {
        const previous = suffixes.get(labels.slice(i).join('.'));
        if (previous) {
          add('RULE_SHADOWED', 'warning', '第 ' + index + ' 条域名规则被前面的 DOMAIN-SUFFIX 遮蔽。', {
            index, rule, previousIndex: previous.index, previousRule: previous.rule
          });
          break;
        }
      }
      if (parsed.type === 'DOMAIN-SUFFIX' && !suffixes.has(domain)) suffixes.set(domain, { index, rule });
    }
  });
  if (!hasMatch) add('MATCH_MISSING', 'warning', '缺少最后的 MATCH 兜底规则。', { rules: rules.length });

  if (result.dnsReplaced && isObject(config.dns)) {
    const lost = {};
    for (const key of ['nameserver', 'fake-ip-filter']) {
      if (!Object.hasOwn(config.dns, key)) continue;
      const original = config.dns[key];
      const current = isObject(output.dns) ? output.dns[key] : undefined;
      if (current === undefined) lost[key] = original;
      else if (Array.isArray(original)) {
        const missing = original.filter(value => !Array.isArray(current) || !current.includes(value));
        if (missing.length) lost[key] = missing;
      }
    }
    if (Object.keys(lost).length) {
      add('DNS_REPLACED', 'warning', 'dns 被整体替换，并丢失原有 nameserver / fake-ip-filter 字段或条目。建议保留原设置后合并。', { lost });
    }
  }
  return makeReport(diagnostics, beforeRules, rules.length);
}

// Avoid terminal escape sequences from names/messages in human-readable reports.
const printable = text => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));

export function formatReport(report) {
  const { summary } = report;
  const lines = [
    'clash-script-doctor 离线体检报告',
    '规则数量：' + summary.beforeRules + ' → ' + (summary.afterRules ?? '未完成运行'),
    '结果：' + summary.errors + ' 个错误，' + summary.warnings + ' 个警告'
  ];
  if (!report.diagnostics.length) lines.push('未发现上述常见问题。');
  for (const item of report.diagnostics) {
    lines.push('', '[' + (item.level === 'error' ? '错误' : '警告') + '] ' + item.code + '：' + printable(item.message));
    lines.push('  证据：' + JSON.stringify(item.evidence));
  }
  return lines.join('\n');
}
