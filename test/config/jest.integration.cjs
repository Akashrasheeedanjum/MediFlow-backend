const base = require('./jest.base.cjs');

/** @type {import('jest').Config} */
module.exports = {
  ...base,
  testRegex: '\\.int-spec\\.ts$',
  globalSetup: '<rootDir>/test/config/global-setup.cjs',
  globalTeardown: '<rootDir>/test/config/global-teardown.cjs',
  setupFiles: ['<rootDir>/test/config/setup-env.cjs'],
  testTimeout: 30000,
};
