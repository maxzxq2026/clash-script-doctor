# Changelog

## 1.1.0

- Added duplicate proxy/group name and builtin-name conflict diagnostics.
- Added proxy-group cycle detection, including self-reference.
- Added warnings for all-interface external controllers without a secret.
- Validated DNS fake-ip-range and nameserver entries.
- Validated listener port ranges and duplicate nonzero ports; zero disables a port.
- Improved Chinese text reports with severity ordering, per-code counts, and repair suggestions.

## 1.0.0

- Initial offline, zero-dependency Clash / Mihomo script dry-run checker.
- Added diagnostics for script execution, group and rule targets, rule ordering and format, dropped rules, and replaced DNS settings.
