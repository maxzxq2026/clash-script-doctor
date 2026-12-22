function main(config) {
  // Replacing the list silently discards subscription rules.
  config.rules = ['DOMAIN-SUFFIX,example.net,PROXY', 'MATCH,PROXY'];
  config.dns = { enable: true };
  return config;
}
