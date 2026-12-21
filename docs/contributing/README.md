# Contributing to DA Search frontend

Use the [primitives catalog](../primitives.yaml) to find code, tests and guides for the capability you are changing.

- [Change a screen or its copy](changing-a-screen.md) for content modules, Nunjucks and accessibility.
- [Change a journey branch](changing-a-journey-branch.md) for session state, prerequisites, form validation and retries.
- [Record a design decision](../decisions/README.md) for a choice future changes need to preserve.
- [Build and deployment](../deployment.md) for chart, image or pipeline changes.
- [Open or update a pull request](../../CONTRIBUTING.md#open-or-update-a-pull-request) using the [pull request template](../../.github/PULL_REQUEST_TEMPLATE.md).

Run `yarn check:docs` after editing Markdown or the catalog. The checker examines root Markdown files and Markdown under `docs/` and `.github/`. It verifies repository-local links, heading anchors with GitHub-style slugs, ADR statuses and the catalog schema and paths. After dependencies are installed, it runs without network access.

When moving a capability, update the catalog paths and guide links. Use paths relative to the repository root in `docs/primitives.yaml`. List automated evidence in `tests` and put manual steps in the referenced guides. Follow [Testing](../testing.md) for the other checks.
