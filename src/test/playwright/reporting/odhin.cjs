const { readFileSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { parse } = require('node-html-parser');
const { default: Odhin } = require('odhin-reports-playwright');
const { applyPresentation } = require('./exui/enhance.cjs');

const safeError = { message: 'Signed journey failed. See the marked step for the failed operation.' };
const failureStatuses = new Set(['failed', 'timedOut', 'interrupted']);
const statuses = ['passed', 'failed', 'timedOut', 'skipped', 'interrupted'];

function namedSteps(steps) {
  return steps
    .filter(step => step.category === 'test.step')
    .map(({ title, category, duration, error, steps }) => ({
      title,
      category,
      duration,
      error: error ? safeError : undefined,
      steps: namedSteps(steps),
      attachments: [],
    }));
}

module.exports = class BrowserReport {
  constructor({ suite, output }) {
    this.signed = suite === 'signed';
    this.feature = this.signed ? 'Signed CCD journey' : 'Eligibility';
    this.output = output;
    this.file = join(output, 'playwright-odhin.html');
    this.summary = join(output, 'run.json');
    this.results = [];
  }

  onBegin(config, suite) {
    this.expected = suite.allTests().length;
    rmSync(this.file, { force: true });
    rmSync(this.summary, { force: true });
    if (!this.expected) return;

    // The upstream constructor clears the output directory. Only create it for an actual run.
    this.reporter = new Odhin({
      outputFolder: this.output,
      indexFilename: 'playwright-odhin.html',
      title: `DA Search · ${this.feature}`,
      project: 'Decree Absolute',
      testEnvironment: this.signed ? 'Local CFTLib' : 'Chromium',
      testFolder: 'src/test/playwright/e2e',
      startServer: false,
      embedAssets: true,
      embedAttachments: true,
      consoleLog: false,
      consoleError: false,
      testOutput: false,
      testListColumns: ['PROJECT', 'FILE'],
    });
    return this.reporter.onBegin(config, suite);
  }

  onTestEnd(test, result) {
    this.results.push({
      feature: this.feature,
      target: `#${test.id}-${result.retry}`,
      status: result.status,
      durationMs: result.duration,
      startedAt: result.startTime.toISOString(),
      worker: result.workerIndex,
      retry: result.retry,
      tags: test.tags,
    });
    const attachments =
      !this.signed && failureStatuses.has(result.status)
        ? result.attachments.filter(item => item.name === 'screenshot' && item.contentType === 'image/png' && item.path)
        : [];
    return this.reporter.onTestEnd(test, {
      ...result,
      errors: this.signed ? result.errors.map(() => safeError) : result.errors,
      steps: this.signed ? namedSteps(result.steps) : result.steps,
      stdout: [],
      stderr: [],
      attachments,
    });
  }

  printsToStdio() {
    return this.signed;
  }

  onError() {
    this.runnerError = true;
  }

  async onEnd(result) {
    try {
      if (!this.expected) {
        process.stderr.write('No browser tests ran. Check test selection and runner setup.\n');
        return { status: 'failed' };
      }
      if (this.results.length !== this.expected) throw new Error('Incomplete browser result');
      await this.reporter.onEnd();
      const root = parse(readFileSync(this.file, 'utf8'));
      const rows = root.querySelectorAll('#test-list-table tbody tr');
      if (
        rows.length !== this.results.length ||
        !rows.every(row => this.results.some(r => r.target === row.getAttribute('data-bs-target')))
      ) {
        throw new Error('Odhín rows do not match this run');
      }
      const dashboard = root.querySelector('#TabDashboard');
      if (!dashboard) throw new Error('Odhín dashboard missing');
      const duration = this.results.reduce((total, item) => total + item.durationMs, 0) / 1000;
      const headers = [
        'Feature',
        'Tests',
        'Execution Time',
        'Passed',
        'Failed',
        'Timed out',
        'Skipped',
        'Interrupted',
        'Share of suite',
      ];
      dashboard.insertAdjacentHTML(
        'afterbegin',
        `<section class="dashboard-block mt-3 mb-3" id="odhin-feature-summary">
        <h2 class="info-box-header">Feature Overview</h2>
        <div class="table-responsive"><table class="table table-sm mb-0">
          <thead><tr>${headers.map(header => `<th>${header}</th>`).join('')}</tr></thead>
          <tbody><tr><td>${this.feature}</td><td>${rows.length}</td><td>${duration.toFixed(1)} s</td>
          ${statuses.map(status => `<td class="result-status-${status}">${this.results.filter(item => item.status === status).length}</td>`).join('')}
          <td>100%</td></tr></tbody>
        </table></div></section>`
      );
      applyPresentation(root, this.results);
      if (!root.querySelector('#webapp-report-ui')) throw new Error('EXUI presentation missing');
      const incomplete = this.runnerError || this.results.some(item => item.status === 'skipped');
      const status = incomplete ? 'failed' : result.status;
      writeFileSync(this.file, root.toString());
      writeFileSync(this.summary, JSON.stringify({ status, tests: this.results }, null, 2) + '\n');
      process.stdout.write(`Odhín · ${this.file} · ${status}\n`);
      if (incomplete) return { status };
    } catch (error) {
      rmSync(this.file, { force: true });
      rmSync(this.summary, { force: true });
      process.stderr.write(
        `Odhín generation failed: ${this.signed ? 'check result and dashboard structure' : error.message}\n`
      );
      return { status: 'failed' };
    }
  }
};
