import { config as testConfig } from './src/test/config';

const { setHeadlessWhen } = require('@codeceptjs/configure');

setHeadlessWhen(testConfig.TestHeadlessBrowser);
const cftlib = process.env.TEST_CFTLIB === 'true';
export const config: CodeceptJS.MainConfig = {
  name: 'functional',
  gherkin: cftlib
    ? { features: './src/test/cftlib/features/*.feature', steps: ['./src/test/steps/cftlib.ts'] }
    : testConfig.Gherkin,
  output: './functional-output/functional/reports',
  helpers: testConfig.helpers,
  tests: './*_test.{js,ts}',
  require: ['tsx/esm'],
  plugins: cftlib
    ? {}
    : {
        allure: {
          enabled: true,
          require: '@codeceptjs/allure-legacy',
        },
        pause: {
          on: 'fail',
          enabled: !testConfig.TestHeadlessBrowser,
        },
        retryFailedStep: {
          enabled: true,
        },
        screenshot: {
          on: 'fail',
          enabled: true,
          fullPageScreenshots: true,
        },
      },
};
