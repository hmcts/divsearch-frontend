---
name: divsearch-review-change
description: Independently review substantive DA Search frontend changes before handoff. Use for changes to behaviour, journey rules, test coverage or expectations, and runtime configuration that affects the service.
---

# Review a DA Search frontend change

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
