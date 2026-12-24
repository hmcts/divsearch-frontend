# Testing

Run source and documentation checks from the frontend repository. Start the app before running tests that use `TEST_URL`.

## Automated checks

| Command                                          | Scope                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `yarn check:docs`                                | Offline checks for local Markdown links and heading anchors, ADR status and supersession, and the primitives catalog.                                                                                                                                                                                           |
| `yarn lint`                                      | Stylelint, ESLint and Prettier checks.                                                                                                                                                                                                                                                                          |
| `yarn build:prod`                                | Native TypeScript check and production webpack build.                                                                                                                                                                                                                                                           |
| `yarn test:routes`                               | Runs the Supertest suites for [health and readiness](../src/test/routes/home.ts), [sign-in and sign-out](../src/test/routes/auth.ts) and the [copy request journey](../src/test/routes/journey.ts).                                                                                                             |
| `yarn test`                                      | Runs the route suites and focused unit tests for the [Case API client](../src/test/unit/drafts.ts), [IDAM client](../src/test/unit/idam.ts), [draft recovery](../src/test/unit/draft-recovery.ts) and [local file storage](../src/test/unit/local-files.ts) and [server lifecycle](../src/test/unit/server.ts). |
| `yarn test:coverage`                             | Runs the same suites and requires at least 90% each for lines, branches, functions and statements across application TypeScript under `src/main`. The report is in `coverage/lcov-report`.                                                                                                                      |
| `yarn test:a11y`                                 | [Pa11y checks](../src/test/a11y/a11y.ts) the start page with Chromium via Puppeteer using HTML CodeSniffer and axe. Set `PUPPETEER_EXECUTABLE_PATH` to use a compatible local browser when needed.                                                                                                              |
| `TEST_URL=http://localhost:3100 yarn test:smoke` | [Smoke test](../src/test/smoke/smoke.ts) checks the start-page response from a running instance.                                                                                                                                                                                                                |
| `yarn cichecks`                                  | Runs the immutable install, documentation check, production build, lint, Jest coverage gate and Pa11y, as used by GitHub Actions.                                                                                                                                                                               |

### Browser tests

Install Playwright and Chromium once with `yarn test:e2e:setup`. On a clean Linux host also run
`yarn --cwd src/test/playwright exec playwright install --with-deps chromium`.

- `yarn test:e2e:public` builds and tests the compiled frontend in a temporary loopback instance. The Odhín dashboard links **Eligibility** to the test, its steps and any failure screenshot.
- `TEST_URL=http://localhost:3100 yarn test:functional` checks an already running frontend. On Jenkins, Playwright configures three workers and can run public tests in the same file concurrently. The current public suite has one eligibility scenario. CNP Jenkins collects the Odhín report and JUnit result from `functional-output`. The self-signed certificate is accepted for a loopback HTTPS target only. Add `--list` to list tests without replacing reports.
- `yarn test:e2e` runs all three browser scenarios in one Playwright execution. Start the compiled frontend from this checkout and the local CFTLib stack first. Set `TEST_URL` if the frontend is on a port other than `3100`. An existing `PW_CFTLIB_URL` takes precedence for both journeys. Open `test-results/odhin-e2e/playwright-odhin.html` for the **Eligibility** and **Signed CCD journey** breakdowns.

The single-target commands write to `test-results/odhin-public-e2e` and `test-results/odhin-signed-e2e`. Set `TEST_HEADLESS=false` to show Chromium. Run one build and test matrix per checkout to keep report paths separate.

### HTTP integration tests

Install the Playwright test workspace with `YARN_ENABLE_SCRIPTS=false yarn --cwd src/test/playwright install --immutable`. Run `yarn test:integration` locally. It builds the frontend and runs three draft recovery cases in parallel on isolated loopback servers with mocked IDAM, S2S and Case API responses. The suite needs no Chromium download or running CFTLib stack.

Open `test-results/odhin-integration/playwright-odhin.html` and choose **View steps**. Expand a downstream call to see its method, loopback URL, status and synthetic request and response bodies. Service credentials and unexpected inputs are redacted. Each run clears the previous integration report before building. Use `yarn test:integration --list` to list cases and keep the existing report.

On Jenkins Preview and AAT, the functional stage runs integration on three workers alongside public E2E. The build page links to **Playwright Integration Tests** and **Playwright E2E** separately, with the environment in each link name. Both links are published after the suites finish, including when a test fails. If setup fails before Playwright generates a report, the link points to an explanation.

## Changed-line coverage

Aim for at least 90% coverage of executable application lines added or changed relative to the pull request's base branch. Use the Jest line coverage report to check those lines. Record the result and explain any shortfall in **How was it verified?**. Exercise the important outcomes of changed branches, including failure paths and access checks where relevant.

Changed-line coverage is a review expectation. The automated Jest gate measures coverage across the whole frontend.

## Mutation testing

When changing journey rules, security or validation behaviour, or tests of those rules, run a focused check on the files that own the affected behaviour. Include adjacent files when they share the rule. For example, to mutate draft recovery, run:

```sh
yarn test:mutation --mutate src/main/journey/draft-recovery.ts
```

Pass a comma-separated list to `--mutate` when several files own the behaviour. For changes limited to copy, styling or documentation, use the relevant checks above. For an explicitly requested app-wide run, use `yarn test:mutation` with no `--mutate` filter. It measures authored TypeScript under `src/main`, excluding declaration files. The **90% app-wide threshold** is assessed across that full scope. Stryker can also exit nonzero when a focused subset scores below 90%. Interpret that result against the selected files. The Jest coverage gate remains part of `yarn cichecks`.

Both forms build the templates and use the same backend-independent Jest suites with Stryker's TypeScript checker. The CFTLib stack is unnecessary. The temporary sandbox uses a visible path so Express can serve the sample PDF fixtures during route tests. Stryker writes the HTML report to `reports/mutation/html/report.html` and JSON to `reports/mutation/mutation.json`.

- **Survived** means the tests still passed with the mutation in place. Check whether the change exposes a test gap or has equivalent behaviour.
- **No coverage** means no selected test exercised the mutated code.
- **Timed out** means the mutant run exceeded a time or execution limit. Stryker counts this as detected, so report timeouts separately from assertion failures.

For a focused run, report the command and files, score and outcome counts, meaningful survivors or coverage gaps, and report paths. Note compiler-rejected mutants separately since Stryker excludes them from the score. [Stryker configuration](../stryker.config.json)

## CFTLib signed-in browser test

Start the compiled frontend over HTTP and a local Case API CFTLib stack with real Elasticsearch.
The [signed Playwright scenarios](../src/test/playwright/e2e/signed.spec.mts) use two workers with independent synthetic citizens and are part of `yarn test:e2e`. Use `yarn test:cftlib` to run those scenarios on their own.

```sh
yarn test:e2e:setup
TEST_URL=http://localhost:3100 yarn test:cftlib
```

`yarn test:cftlib` runs `test:e2e:signed`. To exercise explicit seeded citizen overrides, set
`DA_CFTLIB_DYNAMIC_CITIZENS=0` and optionally set `CFTLIB_CITIZEN_EMAIL` and `CFTLIB_SECOND_CITIZEN_EMAIL`.
Seeded mode runs serially and checks that neither fixture has an active draft before use.

Route tests also exercise immediate restart with a stale cancelled hit, with and without another active request. The browser scenarios verify that sign-in and invalid input leave the session without a draft. They check draft creation on a first-search hit and miss, read the draft as the citizen from CCD, and verify the miss, lookup error and later matches through the Case API. CFTLib reserves `99999999999999` for the synthetic lookup error. They also exercise changing the match, preparing payment, read-only answers, cancelling and creating a new request, and downloading both sample PDFs. After simulating payment and notification, they read the real case in local CCD as the CFTLib workflow fixture and verify the successful payment, send record and `Completed` state. The citizen can still download the sample through the signed-in session. The recovery paths check that sign-out removes the rotated session, then sign-in opens the same request after a miss, a saved match or payment preparation. Before the next step relies on discovery after sign-out, the scenarios wait for Elasticsearch to reflect the current search, payment preparation or cancellation. The second citizen has a separate browser session and cannot discover or read the first citizen’s case.

The test defaults to `http://localhost:3100` and reads CCD at `http://localhost:4452/data`. If your CFTLib stack exposes CCD on a different port, set `CFTLIB_CCD_URL` to its Data Store base URL, including `/data`. Set `DIVSEARCH_LOCAL_STORE_PATH` on the test command if the frontend uses a different directory. Set `DIVSEARCH_REDIS_URL` to the same loopback URL on the frontend and the test command when exercising Redis. Use `TEST_URL`, `DIVSEARCH_CASE_API_URL`, `DIVSEARCH_IDAM_ISSUER` and `DIVSEARCH_S2S_URL` to match any other loopback ports configured for the frontend. Signed reports retain step names and outcomes. Screenshots, traces, raw errors and browser logs are excluded.

The completed-order scenario selects **Request another copy**, repeats eligibility in the same signed-in session and submits an empty search. It verifies that the invalid search creates no draft, then checks that the first valid search creates a different CCD reference and that the citizen can read it in `Draft`.

## Manual browser walkthroughs

These walkthroughs complement the checked-in tests. Start each successful journey in a fresh browser session. Use synthetic data throughout.

### Sign-in, draft creation and sign-out

1. Start the local Case API, IDAM and S2S services. [CFTLib setup](local-development.md#run-the-signed-in-journey-with-cftlib)
2. Answer **Yes** to all eligibility questions and select **Continue to HMCTS sign in**. Choose **DA Search citizen** or enter `divsearch-citizen@example.com` and the local fixture password. Expect to return to **Enter your case number** with a new session cookie.
3. Enter a valid sample reference and select **Find case**. **Check your answers** opens once the Case API returns the match recorded by CCD. Verify that CCD returns the case in `Draft` when read as that requester. The Case API repository's CFTLib testing guide describes the CCD read and the requester grant. Keep tokens and Redis session contents out of test logs.
4. Select **Sign out**. Confirm the frontend and IDAM cookies are cleared and the old server-side session no longer exists. Open `/case-reference` again, answer the eligibility questions and confirm that IDAM asks you to sign in again.

### Successful download for each sample

1. Open [the start page](http://localhost:3100) and select **Start now**. Answer **Yes** to **Do you have a case reference number?**, **Can you pay online?** and **Was the case finalised after 2015?**
2. Select **Continue to HMCTS sign in** and use the synthetic CFTLib requester.
3. Enter one of the sample references below and select **Find case**. Verify the document type, names and signed-in requester’s email in **Check your answers**.
4. Select **Continue and pay**. Verify the payment screen opens and **check your answers** shows the selected case without a change action.
5. Select **Continue to payment** on **Pay for your copy**, then **Continue** on **Enter payment details**. On **Confirm your payment**, select **Simulate successful payment**. In CFTLib the Case API records a synthetic payment and send, then completes the request in CCD.
6. Check that **Application complete** shows the 16-digit CCD reference and the requester’s email under **What happens next**. Choose **Continue to download**. Check that the download page names the selected document. Select **Download your final order (PDF)** or **Download your decree absolute (PDF)** and verify the sample filename and document type.
7. In CFTLib, select **Request another copy** on the download page and answer the eligibility questions again. Continue to **Find case** in the same signed-in session. Submit an empty form and check the validation error. Enter a valid reference and check that the citizen can read a new CCD draft with a different reference from the completed request.
8. Complete the new request using the other sample reference, or use the other synthetic citizen to repeat the walkthrough in a fresh session.

| Reference             | Expected names               | Document        | Download                     |
| --------------------- | ---------------------------- | --------------- | ---------------------------- |
| `1738-6691-1718-6360` | Morgan Ellis and Robin Ellis | Final order     | `sample-final-order.pdf`     |
| `12345678901234`      | Alex Taylor and Sam Taylor   | Decree absolute | `sample-decree-absolute.pdf` |

### Eligibility, lookup and payment retries

- Answer **No** to an eligibility question. Verify that **Other ways to get a copy** opens and **Back** returns to that question.
- On **Enter your case number**, search for `11111111111111`. If this is the first valid search, verify it creates a draft and records a miss. Verify that the alternative guidance opens and **Back** returns to the lookup. Find a valid sample reference on the same draft. Choose **Search for a different case** from **Check your answers** and find the other sample. Confirm the displayed details change while the original draft is reused.
- On **Pay for your copy**, follow **Cancel this request and start again** and confirm cancellation. Check that an empty case lookup opens and the cancelled case stays in `Cancelled` in the Case API. Find another sample to create a new draft.
- On **Confirm your payment**, select **Simulate declined payment**. Verify that **Payment declined** opens. Choose **Try again**, continue past **Enter payment details**, and simulate success. Finish the download.
- In a fresh browser session, open `/download?_file=yes` directly. Verify that the journey asks for eligibility before serving a file.

## Loopback telemetry walkthrough

This is a manual diagnostic for Application Insights changes. It uses a synthetic key and local HTTPS endpoints. Install dependencies, then run `yarn build:prod`, `yarn build:server` and `yarn copy:server-assets` first.

In the first terminal, create a temporary certificate and start a local HTTPS receiver. The same process starts a loopback proxy that closes outbound SDK requests. Keep the printed directory for the next terminal.

```sh
export MOCK_DIR=$(mktemp -d)
printf '%s\n' "$MOCK_DIR"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout "$MOCK_DIR/key.pem" -out "$MOCK_DIR/cert.pem"
node - <<'NODE'
const { readFileSync } = require('node:fs');
const { createServer } = require('node:https');
const { createServer: createProxy } = require('node:http');
const { gunzipSync } = require('node:zlib');
const dir = process.env.MOCK_DIR;
createServer({ key: readFileSync(dir + '/key.pem'), cert: readFileSync(dir + '/cert.pem') }, async (req, res) => {
  if (req.url.includes('QuickPulseService')) {
    console.log('Live Metrics request');
    res.writeHead(200, { 'x-ms-qps-subscribed': 'false' }).end();
    return;
  }
  if (!req.url.endsWith('/track')) {
    res.writeHead(404).end();
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  const body = (req.headers['content-encoding'] === 'gzip' ? gunzipSync(bytes) : bytes).toString().trim();
  const events = body.startsWith('[') ? JSON.parse(body) : body.split('\n').map(JSON.parse);
  for (const event of events) {
    console.log(event.data?.baseType, event.data?.baseData?.message ?? event.data?.baseData?.name, event.tags?.['ai.cloud.role']);
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ itemsReceived: events.length, itemsAccepted: events.length, errors: [] }));
}).listen(14318, '127.0.0.1');
const proxy = createProxy((_req, res) => res.writeHead(403).end());
proxy.on('connect', (_req, socket) => socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'));
proxy.listen(14319, '127.0.0.1');
NODE
```

In a second terminal in the frontend repo, set `MOCK_DIR` to the printed directory and run the HTTP app with synthetic telemetry settings.

```sh
NODE_EXTRA_CA_CERTS="$MOCK_DIR/cert.pem" \
APPLICATIONINSIGHTS_CONNECTION_STRING='InstrumentationKey=00000000-0000-0000-0000-000000000001;IngestionEndpoint=https://127.0.0.1:14318;LiveEndpoint=https://127.0.0.1:14318' \
APPLICATIONINSIGHTS_STATSBEAT_DISABLED=true APPLICATION_INSIGHTS_NO_STATSBEAT=true \
HTTP_PROXY=http://127.0.0.1:14319 HTTPS_PROXY=http://127.0.0.1:14319 NO_PROXY=127.0.0.1,localhost \
OTEL_NODE_RESOURCE_DETECTORS=env,process,host OTEL_SERVICE_NAME=divsearch-frontend PORT=3101 yarn start
```

Request the homepage from a third terminal.

```sh
curl -fsS -H 'traceparent: 00-1234567890abcdef1234567890abcdef-1122334455667788-01' http://localhost:3101/ > /dev/null
```

Allow several seconds for the exporter to flush. Check the receiver for the `App insights activated` trace, a `RequestData` event for the request, the `divsearch-frontend` cloud role on both, and a Live Metrics request. Stop both processes when finished. See [Configuration](configuration.md#application-insights-and-mounted-configuration) for the mounted Key Vault path used in shared environments.
