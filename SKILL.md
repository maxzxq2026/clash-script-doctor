---
name: clash-script-doctor
description: Dry-run and diagnose Clash Verge Rev / Mihomo JavaScript extension scripts against a local JSON configuration, especially rule targets, policy groups, and overwritten subscription rules.
---

# clash-script-doctor

Use this skill when a user asks to check, review, or troubleshoot a Clash Verge Rev / Mihomo extension script using the function main(config) { ...; return config; } pattern. It is useful for missing policy-group names, dangling node references, accidentally replaced rules, and DNS changes.

Run from this project directory:

    node bin/cli.js check /path/to/script.js
    node bin/cli.js check /path/to/script.js --config /path/to/config.json
    node bin/cli.js check /path/to/script.js --config /path/to/config.json --json

Without --config, the tool uses examples/sample-config.json. This fixture includes 🤖 AI栏, PROXY, sample nodes, rules, and DNS. The configuration must be a complete JSON object.

Use the Chinese report for troubleshooting. Each diagnostic has a stable code, level (error or warning), plain-language message, and structured evidence. A missing rule target is an error; its suggestion ignores case, whitespace, and emoji but the actual name must still be corrected exactly. A missing node or group member is also an error. Rule-count reductions, missing/non-final MATCH, duplicate or shadowed rules, and loss of DNS settings are warnings. Errors make the command exit with status 1; warnings alone exit 0.

Execution is offline. The script runs in a fresh child process and Node VM with a one-second VM timeout; Node host APIs such as require, process, and Buffer are not exposed. Treat this as a constrained dry-run for trusted local scripts, not a security boundary for hostile code. It does not emulate the full Clash/Mihomo kernel or prove that a configuration is accepted at runtime. Review the output and test changes with the target client.

If a warning identifies rules as dropped, compare the before/after counts and merge custom rules with the existing list instead of assigning a replacement array. For a MATCH warning, keep it as the final rule. For DNS warnings, preserve existing nameserver and fake-ip-filter values when applying changes.
