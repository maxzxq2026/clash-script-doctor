function main(config) {
  // Keep subscription rules and the final MATCH; insert custom rules first.
  config.rules = ['DOMAIN-SUFFIX,example.net,🤖 AI栏', ...config.rules];
  config.dns = { ...config.dns, 'prefer-h3': false };
  return config;
}
