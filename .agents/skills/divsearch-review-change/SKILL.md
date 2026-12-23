---
name: divsearch-review-change
description: Independently review substantive DA Search frontend changes before handoff. Use for changes to behaviour, journey rules, test coverage or expectations, and runtime configuration that affects the service.
---

# Review a DA Search frontend change

## Check Sonar findings locally before pushing

1. Compare the full candidate against the target branch. Include test JavaScript, TypeScript, reporter CSS and GitHub Actions YAML in the review. An import from another repository needs the same checks as authored code because the target project sees it as new code.
2. Use [SonarQube for IDE in connected mode](https://docs.sonarsource.com/sonarqube-for-vs-code/connect-your-ide/connected-mode) with the `hmcts_divsearch-frontend` project. Analyze the changed files before pushing. When the HMCTS-approved SonarQube CLI and local-change analysis are available, use them to check the full branch diff. Record which files and rules were checked, and any gaps. Local analysis and lint complement the hosted quality gate, which must still be verified on the pushed commit.
3. Apply the following checks from [PR #9](https://github.com/hmcts/divsearch-frontend/pull/9). Sonar initially flagged 31 issues, including findings that blocked the security and reliability gates.

| Area                                       | Check before pushing                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workflow install commands                  | Disable npm lifecycle scripts with `--ignore-scripts`. Set `YARN_ENABLE_SCRIPTS: 'false'` for the browser job and check that clean immutable installs, the build and Playwright still work. Invoke the installed Playwright CLI directly for Chromium setup.                                                                        |
| Reporter security                          | Open external viewers without opener access. Keep Perfetto JSON local until the user selects the downloaded file in Perfetto. Verify an actual failed public test still displays its screenshot.                                                                                                                                    |
| Reporter reliability                       | Give JavaScript sorting an explicit comparison, validate drag targets against the dashboard panel list, use `Number.parseFloat` and prefer `replaceAll` for literal replacements. Use the installed parser's attribute API in Node and `dataset` for real browser elements. Verify report rows, filters and step links in Chromium. |
| Reporter maintainability and accessibility | Consolidate same-scope CSS selectors and verify the resulting cascade at desktop and mobile widths. Check foreground and background contrast on hover and pressed states. Split nested expressions and keep regex construction readable.                                                                                            |

Resolve new security and reliability findings at their source. Keep the quality gate and analyzer scope intact. When a pre-push rule cannot run locally, assess the affected code directly and record the gap in the validation evidence.

For dashboard metadata changes, run SonarJS `no-os-command-from-path`, `prefer-regexp-exec` and `reduce-initial-value` against the reporter with type information enabled. Review constant instance initializers for class field declarations. Open the generated dashboard and check the target origin, branch, worker count, feature drilldowns and browser console.

## Request the review

Ask an independent subagent for a read-only review. Give it the original request, later clarifications, the frontend repository path, the final task-scoped diff and the contents of relevant new files. Include the checks run and their results. Label assumptions so the reviewer can challenge them. Let the reviewer form its own assessment before sharing yours.

If the checkout has no commit baseline, list the exact added, changed and removed files. Give the reviewer saved before-and-after diffs if available, or provide the final files and the best available evidence of their previous behaviour, such as earlier file copies or browser captures. Identify any gaps in that evidence.

## Review the change

- Check that the final change meets the request and clarifications. Trace affected routes and callers for regressions, and look for existing code that can replace duplicated rules or unnecessary indirection.
- Does each changed rule have one owner?
- Do callers receive only the data and operations they need?
- Do the tests cover the rule where it lives and verify the affected user journey?
- Check edge cases relevant to the change, including invalid inputs, direct access, expired or pre-existing sessions, retry, concurrent requests and failures after a side effect.
- Follow untrusted data through the frontend. Where relevant, check server-side progression and CSRF, IDAM callback and sign-out, Redis session handling, and the Case API trust boundary. Check for personal data or credentials in responses, redirects, logs and telemetry.
- For visible changes, check GOV.UK component use, labels, errors and keyboard navigation. Compare browser evidence with the success, failure and retry paths affected by the change. Use the [primitives catalog](../../../docs/primitives.yaml) and [testing guide](../../../docs/testing.md) to identify the relevant behaviour and verification.
- Report actionable findings in priority order, with the file and line, likely impact, and a proportionate fix or check. Explain how any code outside the diff affects the result. State the review outcome and list verification gaps.

## Close the review

Address confirmed findings and rerun affected checks. Ask the independent reviewer to reassess material changes made after the review. Report unresolved findings and verification gaps at handoff.
