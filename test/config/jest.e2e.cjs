const base = require('./jest.integration.cjs');

/** @type {import('jest').Config} */
module.exports = { ...base, testRegex: '\\.e2e-spec\\.ts$' };
