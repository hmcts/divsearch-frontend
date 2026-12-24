const { execFileSync } = require('node:child_process');
const { readFileSync, rmSync, writeFileSync } = require('node:fs');
const { cpus, totalmem } = require('node:os');
const { join, resolve } = require('node:path');
const { parse } = require('node-html-parser');
const { default: Odhin } = require('odhin-reports-playwright');
const { version } = require('../../../../package.json');
const { applyPresentation } = require('./presentation/enhance.cjs');

const safeError = { message: 'Signed journey failed. See the marked step for the failed operation.' };
const failureStatuses = new Set(['failed', 'timedOut', 'interrupted']);
const statuses = ['passed', 'failed', 'timedOut', 'skipped', 'interrupted'];
const publicFeature = 'Eligibility';
const signedFeature = 'Signed CCD journey';
const integrationFeature = 'Draft recovery';
const integrationError = { message: 'Draft recovery integration failed. See the marked HTTP step.' };
const publicSpec = resolve(__dirname, '../e2e/eligibility.spec.mts');
const recoverySpec = resolve(__dirname, '../integration/draft-recovery.spec.mts');

function reportBranch(fallback) {
  const { PLAYWRIGHT_REPORT_BRANCH, CHANGE_BRANCH, GITHUB_HEAD_REF, GIT_BRANCH, BRANCH_NAME, GITHUB_REF_NAME } =
    process.env;
  const branch = [
    PLAYWRIGHT_REPORT_BRANCH,
    CHANGE_BRANCH,
    GITHUB_HEAD_REF,
    GIT_BRANCH,
    BRANCH_NAME,
    GITHUB_REF_NAME,
  ].find(name => name?.trim());
  if (branch) return branch.trim().replace(/^refs\/heads\//, '');
  try {
    return (
      execFileSync('/usr/bin/git', ['branch', '--show-current'], {
        cwd: resolve(__dirname, '../../../..'),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || fallback
    );
  } catch {
    return fallback;
  }
}

function runInfo(baseURL, workers, jenkins, integration) {
  const url = integration ? undefined : new URL(baseURL ?? `http://127.0.0.1:${process.env.DA_BROWSER_PORT}`);
  const host = url?.hostname ?? '127.0.0.1';
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(host);
  const target = local ? 'local' : (/\.(preview|aat|ithc|demo|perftest)\./.exec(host)?.[1] ?? host);
  const ci = process.env.CI === 'true' || process.env.CI === '1' || jenkins;
  const context = ci ? 'ci' : 'local-run';
  const ram = Math.round((totalmem() / 1024 ** 3) * 10) / 10;
  return {
    Release: `${version} | branch=${reportBranch(ci ? 'unknown' : 'local')}`,
    'Test Environment': `${target} | ${context} | url=${url?.origin ?? 'worker-local loopback with stubs'} | configured_workers=${workers} | agent_cpu_cores=${cpus().length} | agent_ram_gib=${ram}`,
  };
}

function featureRow(feature, tests, total) {
  const duration = tests.reduce((sum, test) => sum + test.durationMs, 0) / 1000;
  const statusCells = statuses
    .map(status => `<td class="result-status-${status}">${tests.filter(test => test.status === status).length}</td>`)
    .join('');
  const share = Math.round((tests.length / total) * 100);
  return `<tr><td>${feature}</td><td>${tests.length}</td><td>${duration.toFixed(1)} s</td>${statusCells}<td>${share}%</td></tr>`;
}

function featureOverview(results) {
  const features = [publicFeature, signedFeature, integrationFeature]
    .map(feature => ({ feature, tests: results.filter(item => item.feature === feature) }))
    .filter(({ tests }) => tests.length > 0);
  const largest = features.reduce((current, item) => (item.tests.length > current.tests.length ? item : current), {
    feature: '',
    tests: [],
  });
  const percentage = Math.round((largest.tests.length / results.length) * 100);
  const rows = features.map(({ feature, tests }) => featureRow(feature, tests, results.length)).join('');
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

  return `<section class="dashboard-block mt-3 mb-3 odhin-thin-border" id="odhin-feature-summary">
    <h2 class="info-box-header">Feature Overview</h2>
    <div class="odhin-table"><div class="odhin-feature-overview-layout">
      <div class="odhin-feature-overview-sidebar">
        <div class="odhin-feature-overview-cards">
          <div class="odhin-feature-overview-card">
            <div class="odhin-feature-overview-card-value">${results.length}</div>
            <div class="odhin-feature-overview-card-label">Tests</div>
          </div>
          <div class="odhin-feature-overview-card">
            <div class="odhin-feature-overview-card-value">${features.length}</div>
            <div class="odhin-feature-overview-card-label">Features</div>
          </div>
        </div>
        <div class="odhin-feature-overview-largest">
          <div class="odhin-feature-overview-largest-title">Largest feature</div>
          <strong>${largest.feature}</strong>
          <div class="odhin-feature-overview-largest-note">${largest.tests.length} of ${results.length} tests (${percentage}%)</div>
        </div>
      </div>
      <div class="table-responsive odhin-feature-overview-table">
        <table class="table table-sm mb-0">
          <thead><tr>${headers.map(header => `<th>${header}</th>`).join('')}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div></div>
  </section>`;
}

function namedSteps(steps, redactedError) {
  return steps
    .filter(step => step.category === 'test.step')
    .map(({ title, category, duration, error, steps }) => ({
      title,
      category,
      duration,
      error: error ? redactedError : undefined,
      steps: namedSteps(steps, redactedError),
      attachments: [],
    }));
}

function formatResponseBody(body) {
  if (body === null) return 'No body';
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function httpExchangeDetails({ method, url, requestBody, status, responseBody }) {
  const details = parse(
    '<details class="http-exchange border rounded p-2 m-2"><summary></summary>' +
      '<div class="http-body mt-2"><strong>Request body</strong><pre></pre></div>' +
      '<div class="http-body mt-2"><strong>Response body</strong><pre></pre></div></details>'
  ).firstChild;
  details.querySelector('summary').textContent = `${method} ${url} → HTTP ${status}`;
  const [request, response] = details.querySelectorAll('pre');
  request.textContent = requestBody === null ? 'No body' : JSON.stringify(requestBody, null, 2);
  response.textContent = formatResponseBody(responseBody);
  return details;
}

function renderHttpExchanges(root, httpEvidence) {
  for (const [id, attachments] of httpEvidence) {
    for (const [index, attachment] of attachments.entries()) {
      if (!attachment?.body) continue;
      const step = root.getElementById(`${id}-${index}-accordionFlush`);
      if (!step) throw new Error('Missing Odhín step for HTTP exchange');
      for (const exchange of JSON.parse(attachment.body.toString('utf8'))) {
        step.appendChild(httpExchangeDetails(exchange));
      }
    }
  }
}

module.exports = class BrowserReport {
  results = [];
  httpEvidence = new Map();

  constructor({ suite, output, baseURL, jenkins }) {
    this.suite = suite;
    this.output = output;
    this.baseURL = baseURL;
    this.jenkins = jenkins;
    this.file = join(output, 'playwright-odhin.html');
    this.summary = join(output, 'run.json');
  }

  onBegin(config, suite) {
    this.expected = suite.allTests().length;
    rmSync(this.file, { force: true });
    rmSync(this.summary, { force: true });
    if (!this.expected) return;

    this.workers = config.workers;
    // The upstream constructor clears the output directory. Only create it for an actual run.
    const titles = { all: 'End-to-end', public: publicFeature, signed: signedFeature, integration: 'HTTP integration' };
    this.reporter = new Odhin({
      outputFolder: this.output,
      indexFilename: 'playwright-odhin.html',
      title: `DA Search · ${titles[this.suite]}`,
      project: 'Decree Absolute',
      testFolder: this.suite === 'integration' ? 'src/test/playwright/integration' : 'src/test/playwright/e2e',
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
    // The combined report only publishes browser attachments from the eligibility spec.
    const isPublic = this.suite === 'public' || (this.suite === 'all' && test.location.file === publicSpec);
    const integration = this.suite === 'integration';
    const nonPublicFeature = integration ? integrationFeature : signedFeature;
    const redactedError = integration ? integrationError : safeError;
    const id = `${test.id}-${result.retry}`;
    if (integration && test.location.file === recoverySpec) {
      this.httpEvidence.set(
        id,
        result.steps
          .filter(step => step.category === 'test.step')
          .map(step =>
            step.attachments.find(
              item => item.name === 'draft-recovery-http' && item.contentType === 'application/json'
            )
          )
      );
    }
    this.results.push({
      feature: isPublic ? publicFeature : nonPublicFeature,
      target: `#${id}`,
      status: result.status,
      durationMs: result.duration,
      startedAt: result.startTime.toISOString(),
      worker: result.workerIndex,
      retry: result.retry,
      tags: test.tags,
    });
    const attachments =
      isPublic && failureStatuses.has(result.status)
        ? result.attachments.filter(item => item.name === 'screenshot' && item.contentType === 'image/png' && item.path)
        : [];
    return this.reporter.onTestEnd(test, {
      ...result,
      errors: isPublic ? result.errors : result.errors.map(() => redactedError),
      steps: isPublic ? result.steps : namedSteps(result.steps, redactedError),
      stdout: [],
      stderr: [],
      attachments,
    });
  }

  printsToStdio() {
    return this.suite !== 'public' && this.suite !== 'integration';
  }

  onError() {
    this.runnerError = true;
  }

  async onEnd(result) {
    try {
      if (!this.expected) {
        process.stderr.write('No Playwright tests ran. Check test selection and runner setup.\n');
        return { status: 'failed' };
      }
      if (this.results.length !== this.expected) throw new Error('Incomplete Playwright result');
      await this.reporter.onEnd();
      const root = parse(readFileSync(this.file, 'utf8'));
      const rows = root.querySelectorAll('#test-list-table tbody tr');
      if (
        rows.length !== this.results.length ||
        !rows.every(row => this.results.some(r => r.target === row.attributes['data-bs-target']))
      ) {
        throw new Error('Odhín rows do not match this run');
      }
      const dashboard = root.querySelector('#TabDashboard');
      if (!dashboard) throw new Error('Odhín dashboard missing');
      const runInfoRows = dashboard.querySelectorAll('.testcase-run-info-table tr');
      const metadata = runInfo(this.baseURL, this.workers, this.jenkins, this.suite === 'integration');
      for (const [label, value] of Object.entries(metadata)) {
        const cell = runInfoRows
          .find(row => row.querySelector('th')?.textContent.trim() === label)
          ?.querySelector('td');
        if (!cell) throw new Error(`Odhín Run info row missing: ${label}`);
        cell.textContent = value;
      }
      const filesSummary = dashboard
        .querySelectorAll('.dashboard-block')
        .find(block => block.querySelector('.info-box-header')?.textContent.trim() === 'Files Summary');
      if (!filesSummary) throw new Error('Odhín Files Summary missing');
      const fileChart = filesSummary.querySelector('#chart-file');
      // Native Odhín still initialises the file chart after rendering.
      if (fileChart) dashboard.insertAdjacentHTML('beforeend', `<div hidden>${fileChart.outerHTML}</div>`);
      filesSummary.replaceWith(featureOverview(this.results));
      renderHttpExchanges(root, this.httpEvidence);
      applyPresentation(root, this.results);
      if (!root.querySelector('#odhin-report-ui')) throw new Error('Odhín dashboard script missing');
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
        `Odhín generation failed: ${this.suite === 'public' ? error.message : 'check result and dashboard structure'}\n`
      );
      return { status: 'failed' };
    }
  }
};
