# clash-script-doctor

**v1.1.0** adds checks for duplicate node/group names, policy-group cycles, exposed controllers, DNS values, and listener ports.

An offline, zero-dependency Node.js checker for Clash Verge Rev / Mihomo JavaScript extension scripts. It runs function main(config) { ...; return config; } against a local configuration and reports common mistakes before you load the result in the client.

## 痛点 / Why

策略组名包含空格、emoji 时，规则里少一个字符就可能让内核报 proxy not found。脚本把 rules 整体赋成新数组时，订阅中的几百条规则可能无声消失；删节点会留下悬空引用，MATCH 顺序错误也会让后续规则永远匹配不到。本工具离线执行扩展脚本并检查这些常见问题，不修改输入文件。

Policy-group names with spaces or emoji are easy to mistype, causing proxy not found. Replacing the whole rules array can discard subscription rules; deleting a node can leave dangling references, and a misplaced MATCH makes later rules unreachable. This tool runs an offline dry-run and reports these issues without changing your files.

## Requirements and installation

- Node.js 18 or newer
- No runtime or development dependencies; no network access is needed

Clone or copy this project, then run it directly:

    node bin/cli.js check examples/good.js
    node bin/cli.js check examples/bad-group-name.js --config examples/sample-config.json

The package also declares the clash-script-doctor bin entry. After installing it with npm, use clash-script-doctor check ... . There is no install or postinstall script.

## Usage

    node bin/cli.js check <script.js> [--config config.json] [--json]

When --config is omitted, the checker loads the built-in sample configuration. It contains proxy nodes, PROXY, the emoji-and-space group 🤖 AI栏, example subscription rules, and DNS. A supplied configuration must be a complete JSON object (JavaScript config files and YAML are not accepted).

Human-readable output is Chinese. --json prints a JSON report with ok, a summary, and diagnostics. Every diagnostic has a stable code, level, message, and evidence field. Exit status is 1 when at least one error is present and 0 otherwise; warnings alone do not fail the command.

### Examples

    node bin/cli.js check examples/good.js
    node bin/cli.js check examples/bad-group-name.js --json
    node bin/cli.js check examples/bad-swallow-rules.js

Typical output:

    clash-script-doctor 离线体检报告
    规则数量：9 → 2
    结果：0 个错误，2 个警告

    [警告] RULES_DROPPED：rules 数量骤降超过 50%，疑似整体替换吞掉了订阅规则。
      证据：{"before":9,"after":2,"droppedPercent":77.78}

    [警告] DNS_REPLACED：dns 被整体替换，并丢失原有 nameserver / fake-ip-filter 字段或条目。
      证据：{"lost":{"nameserver":["https://dns.example/dns-query"],"fake-ip-filter":["*.lan","localhost"]}}

For a typo such as 🤖AI栏, the missing-target error suggests 🤖 AI栏. The suggestion is approximate; fix the script to use the exact name from the resulting configuration.

## 检查项 / Checks

| Check | Severity | What it reports |
| --- | --- | --- |
| main(config) | Error | Missing main, thrown exception, timeout, or a return value that is not a plain JSON configuration object |
| Rule targets | Error | Targets missing from proxies, policy groups, DIRECT, REJECT, or PASS; group-name suggestions ignore case, whitespace, and emoji |
| Group members | Error | Missing proxy/group references and empty static groups |
| Duplicate names | Error | Duplicate proxy/group names and conflicts with DIRECT, REJECT, or PASS |
| Group cycles | Error | Circular proxy-group references, including self-reference |
| Dangerous config | Warning | An all-interface external-controller without a non-empty secret; allow-lan adds context but does not warn alone |
| DNS values | Error | Invalid fake-ip-range IPv4 CIDR or missing/invalid nameserver entries |
| Listener ports | Error | Invalid or duplicate nonzero mixed-port/port/socks-port/redir-port/tproxy-port values; zero disables a listener |
| Rule count | Warning | Resulting rule count is strictly more than 50% below the input count |
| MATCH | Warning | Missing MATCH or a MATCH rule that is not last |
| Duplicate/shadowed rules | Warning | Exact duplicate rules and later DOMAIN / DOMAIN-SUFFIX entries covered by an earlier DOMAIN-SUFFIX |
| DNS replacement | Warning | A replaced dns object has lost an original nameserver or fake-ip-filter key/value |
| Rule format | Error | Missing fields, empty fields, malformed MATCH, or an unsupported outer field count |

## Safety and limitations

The command is offline and runs scripts in a Node.js node:vm context inside a fresh child process. It removes access to require, process, Buffer, common network/timer globals, and string-based code generation; the VM execution limit is one second, with an additional subprocess timeout and memory/output limits. These safeguards reduce accidental access and runaway execution. node:vm is not a security boundary for hostile code; only dry-run trusted local extension scripts. The checker does not make network requests and does not write the supplied configuration.

This is an offline static-plus-sandbox dry-run, not a full Clash/Mihomo runtime emulator. It cannot guarantee full kernel compatibility, validate every version-specific rule or group option, resolve proxy-provider contents, or prove that the client will accept a configuration. A rule-count warning is heuristic. Empty provider-backed and include-all groups are treated as dynamic, and may still have no usable members at runtime. Verify changes in the target client.

## Development

    npm test

The suite uses only Node's built-in node:test and node:assert modules.

## 中文摘要

这是 clash-script-doctor v1.1.0：一个 Node.js >=18、零依赖、离线运行的小工具。它将扩展脚本放进有 1 秒执行上限的 VM 子进程进行 dry-run，并检查策略组/节点引用、重名与循环引用、危险控制器配置、DNS 与端口值、吞规则、MATCH、重复和遮蔽规则、DNS 丢项及规则格式问题。VM 沙箱不是恶意代码的安全边界，工具也不保证与内核完全兼容。运行 npm test 执行测试。
