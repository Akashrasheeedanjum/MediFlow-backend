import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

const noProcessEnv = {
  selector: "MemberExpression[object.name='process'][property.name='env']",
  message: 'Read environment variables only in src/config.',
};

const frameworks = {
  group: ['@nestjs/*', 'express', 'nestjs-pino'],
  message: 'Domain code must not depend on frameworks.',
};
const mongo = {
  group: ['mongoose', 'mongodb', '@nestjs/mongoose'],
  message: 'MongoDB details belong in infrastructure folders.',
};
const outerLayers = {
  group: ['**/infrastructure/**', '**/presentation/**'],
  message: 'Inner layers depend on contracts, not on outer layers.',
};
const application = { group: ['**/application/**'], message: 'Domain is the innermost layer.' };
const issueScope = {
  group: ['**/tenant-scope'],
  importNames: ['issueTenantScope'],
  message: 'Only code that verified membership or provisioning may issue a tenant scope.',
};
const crossTenant = {
  group: ['**/tenant-owned.plugin'],
  importNames: ['allowCrossTenant'],
  message: 'Cross-tenant reads need a security review before a file is allowed here.',
};

const restrict = (...patterns) => ({ 'no-restricted-imports': ['error', { patterns }] });

// Every file allowed to create a tenant scope or to read across tenants. Review changes here.
const SCOPE_ISSUERS = [
  'src/core/tenancy/tenant-scope.ts',
  'src/modules/tenancy/application/tenant-access.service.ts',
  'src/modules/tenancy/application/tenant-provisioning.service.ts',
  'src/modules/tenancy/application/invitation-acceptance.service.ts',
  'src/modules/tenancy/application/access-catalog.service.ts',
];
const CROSS_TENANT_READERS = [
  'src/modules/access-control/infrastructure/persistence/mongo-membership.repository.ts',
  'src/modules/tenancy/infrastructure/persistence/mongo-tenancy.repositories.ts',
];

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**'] },
  eslint.configs.recommended,
  {
    files: ['**/*.ts'],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/config/**'],
    rules: { 'no-restricted-syntax': ['error', noProcessEnv] },
  },
  // no-restricted-imports: for each file, the last matching block wins.
  { files: ['src/**/*.ts'], rules: restrict(mongo, issueScope, crossTenant) },
  { files: ['src/**/infrastructure/**/*.ts'], rules: restrict(issueScope, crossTenant) },
  {
    files: ['src/modules/*/*.module.ts'],
    rules: restrict(
      { group: ['mongoose', 'mongodb', '!@nestjs/mongoose'], message: mongo.message },
      issueScope,
    ),
  },
  {
    files: ['src/modules/*/domain/**/*.ts'],
    rules: restrict(frameworks, mongo, outerLayers, application, issueScope, crossTenant),
  },
  {
    files: ['src/modules/*/application/**/*.ts'],
    rules: restrict(mongo, outerLayers, issueScope, crossTenant),
  },
  { files: SCOPE_ISSUERS, rules: restrict(mongo, outerLayers, crossTenant) },
  { files: CROSS_TENANT_READERS, rules: restrict(issueScope) },
  {
    // Response bodies and container internals are untyped in tests.
    files: ['test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        module: 'writable',
        require: 'readonly',
        __dirname: 'readonly',
        process: 'readonly',
        URL: 'readonly',
      },
    },
  },
  prettier,
);
