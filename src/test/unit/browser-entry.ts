import { initAll } from 'govuk-frontend';

jest.mock('govuk-frontend', () => ({ initAll: jest.fn() }));
jest.mock('../../main/assets/scss/main.scss', () => ({}));

test('initialises the GOV.UK frontend components from the browser entry point', () => {
  require('../../main/assets/js/index');

  expect(initAll).toHaveBeenCalledTimes(1);
});
