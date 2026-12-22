// Split only outer commas so AND/OR/NOT expressions keep their nested clauses.
export function parseRule(rule) {
  if (typeof rule !== 'string') return { error: '规则必须是字符串。' };
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < rule.length; i++) {
    if (rule[i] === '(') depth++;
    if (rule[i] === ')') depth--;
    if (depth < 0) return { error: '规则括号不匹配。' };
    if (rule[i] === ',' && depth === 0) {
      parts.push(rule.slice(start, i).trim());
      start = i + 1;
    }
  }
  if (depth !== 0) return { error: '规则括号不匹配。' };
  parts.push(rule.slice(start).trim());
  if (parts.length < 2 || parts.some(part => part.length === 0)) {
    return { error: '规则至少需要两段，且不能有空字段。' };
  }
  const type = parts[0].toUpperCase();
  if (type === 'MATCH') {
    return parts.length === 2
      ? { type, target: parts[1], parts }
      : { error: 'MATCH 格式应为 MATCH,策略组。' };
  }
  if (parts.at(-1).toLowerCase() === 'no-resolve') parts.pop();
  if (parts.length !== 3) {
    return { error: '普通规则格式应为 类型,匹配内容,策略组[,no-resolve]。' };
  }
  if (!/^[A-Z][A-Z0-9-]*$/.test(type)) return { error: '规则类型名称非法。' };
  return { type, value: parts[1], target: parts[2], parts };
}

export function normalizeName(name) {
  return name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

export function closestGroup(name, names) {
  const normalized = normalizeName(name).slice(0, 256);
  let best;
  let bestDistance = Infinity;
  for (const candidate of names) {
    const score = distance(normalized, normalizeName(candidate).slice(0, 256));
    if (score < bestDistance) {
      best = candidate;
      bestDistance = score;
    }
  }
  return best;
}
