import { basename, dirname, join } from 'node:path';

import { globSync } from 'glob';

type Copy = Record<string, unknown>;
type English = Copy | ((document: string) => Copy);

function expectVisibleCopy(copy: object): void {
  const entries = Object.values(copy) as unknown[];
  expect(entries.length).toBeGreaterThan(0);
  for (const value of entries) {
    if (typeof value === 'object' && value !== null) {
      expectVisibleCopy(value);
    } else if (typeof value !== 'function') {
      expect(value).toEqual(expect.stringMatching(/\S/));
    }
  }
}

const screens = globSync(join(__dirname, '../../main/content/*/content.ts'))
  .sort()
  .map(path => ({ screen: basename(dirname(path)), path }));

test.each(screens)('$screen has visible English copy and uses it as the Welsh fallback', ({ path }) => {
  const { en, cy } = require(path) as { en: English; cy: English };

  expect(cy).toBe(en);
  if (typeof en === 'function') {
    expectVisibleCopy(en('final order'));
    expectVisibleCopy(en('decree absolute'));
  } else {
    expectVisibleCopy(en);
  }
});
