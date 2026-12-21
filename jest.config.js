module.exports = {
  roots: ['<rootDir>/src/test/routes', '<rootDir>/src/test/unit', '<rootDir>/src/main'],
  testRegex: '(/src/test/.*|\\.(test|spec))\\.(ts|js)$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  testEnvironment: 'node',
  collectCoverageFrom: ['<rootDir>/src/main/**/*.ts', '!<rootDir>/src/main/**/*.d.ts'],
  coverageThreshold: {
    global: {
      lines: 90,
      branches: 90,
      functions: 90,
      statements: 90,
    },
  },
  transform: {
    '^.+\\.ts?$': 'ts-jest',
  },
};
