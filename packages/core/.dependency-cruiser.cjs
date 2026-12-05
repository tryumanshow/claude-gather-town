/** Hexagonal dependency direction: domain <- application <- adapters. Tests are exempt. */
module.exports = {
  forbidden: [
    {
      name: 'domain-is-pure',
      comment: 'Domain depends on nothing but itself and the protocol package.',
      severity: 'error',
      from: { path: '^src/domain/', pathNot: '__tests__' },
      to: { pathNot: ['^src/domain/', '^\\.\\./protocol/', '^@theater/protocol$', '^node_modules/zod'], dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'domain-no-io',
      comment: 'Domain never touches node built-ins (fs, child_process, sqlite, ...).',
      severity: 'error',
      from: { path: '^src/domain/' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'application-not-to-adapters',
      comment: 'Application talks to the outside world only through ports.',
      severity: 'error',
      from: { path: '^src/application/', pathNot: '__tests__' },
      to: { path: '^src/adapters/' },
    },
    {
      name: 'ports-not-to-adapters',
      severity: 'error',
      from: { path: '^src/ports' },
      to: { path: '^src/adapters/' },
    },
  ],
  options: {
    // Sibling workspace packages are checked by their own config, not followed into.
    doNotFollow: { path: ['node_modules', '^\\.\\./'] },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    tsConfig: { fileName: 'tsconfig.json' },
  },
};
