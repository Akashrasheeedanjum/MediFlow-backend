const base = require('./jest.base.cjs');

/** @type {import('jest').Config} */
module.exports = { ...base, testRegex: '\\.int-spec\\.ts$' };
