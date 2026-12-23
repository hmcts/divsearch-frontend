# DA Search frontend

Citizen-facing Express prototype for requesting a copy of a divorce final order or decree absolute.

## Run locally

Use the Node.js version in [.nvmrc](.nvmrc). Install Corepack separately with Node.js 26.

```sh
nvm install
npm install --global corepack@0.37.0
corepack enable
yarn install --immutable
yarn build:prod
yarn build:server
yarn copy:server-assets
yarn start
```

Open the [start page](http://localhost:3100) or [health endpoint](http://localhost:3100/health). The [local development guide](docs/local-development.md) covers HTTPS, Docker and alternate ports.

The local frontend uses a private file store by default. For the signed-in journey, start the local Case API CFTLib stack and sign in with its synthetic requester after the eligibility questions. Use `1738-6691-1718-6360` for a sample final order or `12345678901234` for a sample decree absolute. At payment confirmation, simulate success and download the sample PDF. [CFTLib setup](docs/local-development.md#run-the-signed-in-journey-with-cftlib) · [Browser walkthroughs](docs/testing.md#manual-browser-walkthroughs)

## Work on the frontend

- [Documentation](docs/README.md)
- [Contributing](CONTRIBUTING.md) and the [pull request template](.github/PULL_REQUEST_TEMPLATE.md)
- [Architecture and Case API integration](docs/architecture.md)
- [Primitives catalog](docs/primitives.yaml)

Run `yarn check:docs` after editing documentation or capability entries. Use `yarn cichecks` for the GitHub CI checks.

## Template and fixtures

Based on the [HMCTS Express application template](https://github.com/hmcts/expressjs-template/tree/f7f7182). The journey and synthetic PDFs come from the [HMCTS decree absolute prototype](https://github.com/hmcts/decree-absolute-prototype/tree/25660ac33e993314ab962e8390eab182990cb6e0). The [prototype licence](src/main/journey/downloads/LICENCE.txt) is included alongside the sample PDFs.
