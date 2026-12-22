import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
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

  // Names share one namespace in Clash. Report once per name, with all source
  // locations (and any conflicting builtin) so callers can fix every entry.
  const nameLocations = new Map();
  for (const [field, entries] of [['proxies', proxies], ['proxy-groups', groups]]) {
    entries.forEach((entry, index) => {
      if (!isObject(entry) || typeof entry.name !== 'string' || !entry.name.trim()) return;
      const locations = nameLocations.get(entry.name) ?? [];
      locations.push({ field, index: index + 1 });
      nameLocations.set(entry.name, locations);
    });
  }
  for (const [name, locations] of nameLocations) {
    const builtinConflict = builtins.includes(name);
    if (locations.length > 1 || builtinConflict) {
      add('DUPLICATE_NAME', 'error', '节点、策略组或内置策略名 ' + JSON.stringify(name) + ' 重复。', {
        name, count: locations.length + (builtinConflict ? 1 : 0), locations, ...(builtinConflict ? { builtins: [name] } : {})
      });
    }
  }

  // Find directed cycles in group-to-group references. Canonical rotation
  // deduplicates the same cycle regardless of its traversal entry point.
  const groupByName = new Map();
  for (const group of groups) {
    if (isObject(group) && typeof group.name === 'string' && !groupByName.has(group.name)) groupByName.set(group.name, group);
  }
  const cycleKeys = new Set();
  const visited = new Set();
  const active = [];
  const activeIndex = new Map();
  const canonicalCycle = cycle => {
    const ring = cycle.slice(0, -1);
    const rotations = ring.map((_, index) => [...ring.slice(index), ...ring.slice(0, index)]);
    rotations.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    return rotations[0];
  };
  const visitGroup = name => {
    if (activeIndex.has(name)) {
      const cycle = [...active.slice(activeIndex.get(name)), name];
      const key = JSON.stringify(canonicalCycle(cycle));
      if (!cycleKeys.has(key)) {
        cycleKeys.add(key);
        add('GROUP_CYCLE', 'error', '策略组之间存在循环引用：' + cycle.join(' → ') + '。', { cycle });
      }
      return;
    }
    if (visited.has(name)) return;
    visited.add(name);
    activeIndex.set(name, active.length);
    active.push(name);
    const group = groupByName.get(name);
    for (const member of Array.isArray(group?.proxies) ? group.proxies : []) {
      if (typeof member === 'string' && groupByName.has(member)) visitGroup(member);
    }
    active.pop();
    activeIndex.delete(name);
  };
  for (const name of groupByName.keys()) visitGroup(name);

  if (isObject(output.dns)) {
    const dns = output.dns;
    if (dns['fake-ip-range'] !== undefined) {
      const value = dns['fake-ip-range'];
      const match = typeof value === 'string' && /^(\d{1,3}\.){3}\d{1,3}\/(\d|[12]\d|3[0-2])$/.test(value);
      const valid = match && value.split('/')[0].split('.').every(part => Number(part) <= 255);
      if (!valid) add('DNS_INVALID', 'error', 'fake-ip-range 必须是合法的 IPv4 CIDR（前缀 0–32）。', { field: 'fake-ip-range', value });
    }
    if (dns.nameserver !== undefined) {
      if (!Array.isArray(dns.nameserver) || dns.nameserver.length === 0) {
        add('DNS_INVALID', 'error', 'nameserver 必须是非空数组。', { field: 'nameserver', value: dns.nameserver });
      } else {
        const validNameServer = value => {
          if (typeof value !== 'string' || !value.trim()) return false;
          if (isIP(value.trim())) return true;
          if (/^(system|dhcp:\/\/system)$/i.test(value.trim())) return true;
          const match = /^(https|tls|quic|udp|tcp):\/\/(.+)$/i.exec(value.trim());
          if (!match) return false;
          try { return new URL(match[1].toLowerCase() + '://' + match[2]).hostname.length > 0; } catch { return false; }
        };
        dns.nameserver.forEach((value, index) => {
          if (!validNameServer(value)) add('DNS_INVALID', 'error', 'nameserver 中的地址格式无效。', { field: 'nameserver', value, index: index + 1 });
        });
      }
    }
  }

  const portFields = ['mixed-port', 'port', 'socks-port', 'redir-port', 'tproxy-port'];
  const activePorts = new Map();
  for (const field of portFields) {
    if (output[field] === undefined) continue;
    const port = output[field];
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      add('PORT_INVALID', 'error', field + ' 必须是 0–65535 的整数；0 表示禁用。', { field, value: port });
    } else if (port !== 0) {
      const fields = activePorts.get(port) ?? [];
      fields.push(field);
      activePorts.set(port, fields);
    }
  }
  for (const [port, fields] of activePorts) {
    if (fields.length > 1) add('PORT_INVALID', 'error', '多个监听端口不能重复。', { fields, port });
  }

  const controller = output['external-controller'];
  const noSecret = typeof output.secret !== 'string' || output.secret.length === 0;
  const allInterfaces = typeof controller === 'string' && /^(?:0\.0\.0\.0|\[::\]|::)(?::\d+)?$/.test(controller.trim());
  if (allInterfaces && noSecret) {
    const reasons = ['external-controller 绑定所有网络接口且未设置 secret'];
    if (output['allow-lan'] === true) reasons.push('allow-lan 为 true，局域网也可访问');
    add('DANGEROUS_CONFIG', 'warning', 'external-controller 对所有网络接口开放但没有 secret。', {
      field: 'external-controller', value: controller, reasons
    });
  }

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
  const counts = new Map();
  for (const item of report.diagnostics) counts.set(item.code, (counts.get(item.code) ?? 0) + 1);
  const lines = [
    'clash-script-doctor 离线体检报告',
    '规则数量：' + summary.beforeRules + ' → ' + (summary.afterRules ?? '未完成运行'),
    '结果：错误 ' + summary.errors + ' 个，警告 ' + summary.warnings + ' 个',
    '按 code 计数：' + (counts.size ? [...counts].map(([code, count]) => code + ' ' + count + ' 个').join('，') : '无')
  ];
  if (!report.diagnostics.length) lines.push('未发现上述常见问题。');
  const advice = {
    CONFIG_INVALID: '检查输入配置是否为完整、有效的 JSON 对象。',
    CONFIG_FIELD_INVALID: '将该配置字段改为要求的数组类型。',
    CONFIG_ENTRY_INVALID: '为每个节点或策略组填写非空字符串 name。',
    SCRIPT_INVALID: '提供不超过 1 MiB 的 JavaScript 文本。',
    SCRIPT_ERROR: '检查脚本中的异常和语法错误后重新运行。',
    MAIN_MISSING: '定义并导出可运行的 main(config) 函数。',
    MAIN_RETURN_INVALID: '让 main 返回普通配置对象。',
    DUPLICATE_NAME: '为重复节点或策略组改用唯一名称，并避免占用 DIRECT、REJECT、PASS。',
    GROUP_CYCLE: '调整策略组成员引用，打断 evidence.cycle 中的循环。',
    DANGEROUS_CONFIG: '将 external-controller 限制到本机，或设置非空 secret；按需关闭 allow-lan。',
    DNS_INVALID: '修正 DNS 地址或 fake-ip-range，使其符合字段要求。',
    PORT_INVALID: '为监听字段使用互不重复的 1–65535 整数；0 可用于禁用。',
    GROUP_FIELD_INVALID: '将策略组 proxies/use 字段改为数组。',
    GROUP_EMPTY: '为策略组添加有效成员，或启用 provider/include-all 动态来源。',
    GROUP_MEMBER_INVALID: '将策略组成员改为非空名称字符串。',
    GROUP_MEMBER_NOT_FOUND: '将策略组成员改为输出配置中存在的节点或策略组名称。',
    RULE_TARGET_NOT_FOUND: '将规则目标改为输出配置中存在的节点、策略组或内置策略名。',
    RULE_INVALID: '按 Clash 规则格式补齐字段并移除多余字段。',
    RULES_DROPPED: '在修改 rules 前保留原订阅规则，并确认最终规则数量。',
    MATCH_NOT_LAST: '将 MATCH 兜底规则移到 rules 数组末尾。',
    MATCH_MISSING: '在 rules 数组末尾添加 MATCH 兜底规则。',
    RULE_DUPLICATE: '删除重复规则，或确认重复项确有不同用途。',
    RULE_SHADOWED: '调整规则顺序或范围，避免前面的 DOMAIN-SUFFIX 遮蔽此规则。',
    DNS_REPLACED: '基于原 dns 对象合并修改，保留所需 nameserver 和 fake-ip-filter。'
  };
  const ordered = [
    ...report.diagnostics.filter(item => item.level === 'error'),
    ...report.diagnostics.filter(item => item.level !== 'error')
  ];
  for (const item of ordered) {
    lines.push('', '[' + (item.level === 'error' ? '错误' : '警告') + '] ' + item.code + '：' + printable(item.message));
    lines.push('  证据：' + JSON.stringify(item.evidence));
    lines.push('  建议：' + (advice[item.code] ?? '检查该诊断的证据，并修正对应配置或脚本。'));
  }
  return lines.join('\n');
}
