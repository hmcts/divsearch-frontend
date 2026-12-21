import { Server } from 'http';
import { AddressInfo } from 'net';

import supertest from 'supertest';

import { app } from '../../main/app';

const pa11y = require('pa11y');

let server: Server;
let port: number;

beforeAll(() => {
  server = app.listen(0);
  const address = server.address();
  if (address && typeof address !== 'string') {
    port = (address as AddressInfo).port;
  } else {
    throw new Error('Server address is not available');
  }
});

afterAll(() => {
  return server.close();
});

interface Pa11yResult {
  issues: Pa11yIssue[];
}

interface Pa11yIssue {
  code: string;
  context: string;
  message: string;
  runner?: string;
  type: string;
  selector: string;
}

function ensurePageCallWillSucceed(url: string): Promise<void> {
  return supertest(app)
    .get(url)
    .then((res: supertest.Response) => {
      if (res.status >= 400) {
        throw new Error(`Call to ${url} failed with status: ${res.status}`);
      }
    });
}

function runPally(url: string): Promise<Pa11yResult> {
  const fullUrl = `http://localhost:${port}${url}`;
  return pa11y(fullUrl, {
    runners: ['htmlcs', 'axe'],
    timeout: 120000,
    chromeLaunchConfig: { args: ['--no-sandbox', '--disable-setuid-sandbox'] },
  });
}

function expectNoErrors(messages: Pa11yIssue[]): void {
  const errors = messages.filter(
    issue =>
      issue.type === 'error' &&
      !(
        // Chromium's accessibility tree ignores this decorative SVG. Axe still scans the full page.
        issue.runner === 'htmlcs' &&
        issue.code === 'WCAG2AA.Principle1.Guideline1_3.1_3_1.F92,ARIA4' &&
        issue.context.includes('class="govuk-footer__crown"')
      )
  );
  if (errors.length > 0) {
    const errorsAsJson = `${JSON.stringify(errors, null, 2)}`;
    throw new Error(`There are accessibility issues: \n${errorsAsJson}\n`);
  }
}

function testAccessibility(url: string): void {
  describe(`Page ${url}`, () => {
    test('should have no accessibility errors', async () => {
      await ensurePageCallWillSucceed(url);
      const result = await runPally(url);
      expect(result.issues).toEqual(expect.any(Array));
      expectNoErrors(result.issues);
    }, 150000);
  });
}

testAccessibility('/');
