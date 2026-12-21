# Changing a journey branch

The [journey router](../../src/main/routes/journey.ts) owns step order, prerequisites, transitions and state. Use the [prototype journey map](../architecture.md#prototype-journey) to identify the branch and its entry points.

1. Decide what must be present in the session before the new step, how the requester can reach it directly, and what becomes invalid when an earlier answer changes. Update the step prerequisites and clearing of downstream progress together. The guard sends incomplete sessions to the earliest required step.
2. If you add a route with a POST, include it in the session and CSRF middleware paths. Submit the [CSRF field](../../src/main/views/macros/csrf.njk) from the view, validate the submitted value server-side and return the appropriate error or redirect. Use only known journey routes for Back or signposting destinations.
3. Keep progression and download gates in the router. Use the Case API state for payment preparation and cancellation. Select the sample attachment from the bound source and permit the download after a successful mock payment. A declined payment should remain retryable.
4. Add or adjust focused assertions in the [Supertest journey tests](../../src/test/routes/journey.ts) for new progression, errors or access rules. Use [synthetic cases](../../src/main/journey/cases.ts) and sample PDFs.
5. Update [the journey map](../architecture.md#prototype-journey), [the manual checks](../testing.md#manual-browser-walkthroughs) and [the relevant capability entry](../primitives.yaml) when the behaviour or test paths change.

Run `yarn check:docs`, `yarn lint`, `yarn build:prod` and `yarn test:routes`. Verify the changed branch in the browser, including direct access or retry where it matters, then check that both sample PDFs still download. Run `yarn test:a11y` when a screen or form changed.
