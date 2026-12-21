# DA Search frontend

Express prototype for requesting and downloading a copy of a divorce final order or decree absolute.

## Where to start

- [README](README.md) for setup and example references.
- [Documentation](docs/README.md) for task-based guides.
- [Primitives catalog](docs/primitives.yaml) for the code, tests and guides behind each capability.
- [Contributing](CONTRIBUTING.md) and the [pull request template](.github/PULL_REQUEST_TEMPLATE.md) for opening or updating a pull request.

## Working in this repo

- Use the synthetic CFTLib requester and sample case references for local tests. IDAM and the Case API handle sign-in and draft creation. Local sessions use a private file store by default. Shared environments use Redis. Lookup, payment and download still use synthetic data. [CFTLib setup](docs/local-development.md#run-the-signed-in-journey-with-cftlib)
- Edit screen copy in [content](src/main/content), GOV.UK markup in [views](src/main/views), and journey rules in [journey routes](src/main/routes/journey.ts). The routes select `en`. Each content module exports `cy = en` as a placeholder for future Welsh copy.
- Keep progression and download checks server-side. Every journey POST checks its session CSRF token before applying an answer. Check the [journey change guide](docs/contributing/changing-a-journey-branch.md) before adding a route or changing eligibility, retry or completion.
- For documentation-only changes run `yarn check:docs` and check formatting with `yarn exec prettier --check <changed Markdown files>`. For copy or markup changes run `yarn lint`, `yarn build:prod` and `yarn test:a11y`, then check the affected screen and both sample downloads in a browser. For journey logic changes also run `yarn test:routes` and exercise the affected retry, failure and direct-access paths. See [Testing](docs/testing.md).
- For changes to journey rules, security or validation behaviour, or tests of those rules, run focused mutation testing. Mutate the files that own the affected behaviour. Include adjacent files where they share that behaviour. For copy, styling and documentation-only changes, use the checks above. Run app-wide mutation testing only when explicitly requested. [Mutation testing](docs/testing.md#mutation-testing)
- For pipeline, chart or runtime changes use the [build and deployment guide](docs/deployment.md) and verify the affected stage or local container. Record durable design choices using the [ADR template](docs/decisions/0000-template.md).
- Before handing back a substantive change, ask an independent subagent to review the original request, later clarifications, and the final diff and new files. Use the [DA Search frontend review skill](.agents/skills/divsearch-review-change/SKILL.md).
