function main(config) {
  // The real group is "🤖 AI栏" (with a space). Names must match exactly.
  config.rules.unshift('DOMAIN-SUFFIX,example.net,🤖AI栏');
  // Removing a node leaves references in both groups.
  config.proxies = config.proxies.filter(node => node.name !== '日本 02');
  return config;
}
