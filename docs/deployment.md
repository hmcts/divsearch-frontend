# Build and deployment

## Build and package locally

`yarn build:prod` runs the native TypeScript 7 compiler through `yarn typecheck`, then generates the production assets and Nunjucks asset includes with webpack. The `typescript` dependency supplies the TypeScript 6 compiler API used by webpack tooling, `ts-node`, Jest and ESLint. `yarn build` uses the development webpack settings.

The [Dockerfile](../Dockerfile) uses the HMCTS Node.js 26 Alpine ACR base, installs Corepack, runs an immutable Yarn install and builds the production assets in the image. `yarn build:server` compiles the server into `dist/server`. `yarn copy:server-assets` copies its templates, public assets and sample downloads into that directory. The runtime stage runs the compiled `dist/server/server.js` on port `3100` via `yarn start`. The [Docker build context](../.dockerignore) excludes generated assets and local TLS files. The runtime stage inherits the build-stage install.

See [Run in Docker](local-development.md#run-in-docker) for the published loopback port and health check.

## GitHub and Jenkins checks

| Entry point                                         | What it runs                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [GitHub CI Checks](../.github/workflows/checks.yml) | Runs on pushes and pull requests targeting `master`. Sets up Node from `.nvmrc`, installs and enables Corepack, then runs `yarn cichecks`.                                                                                                                                                                  |
| [GitHub CodeQL](../.github/workflows/codeql.yaml)   | Runs the repository's CodeQL analysis workflow separately from `cichecks`.                                                                                                                                                                                                                                  |
| [CNP Jenkins](../Jenkinsfile_CNP)                   | Delegates the Node.js pipeline for product `divsearch`, component `frontend` to `Infrastructure@2.19.0`. The build success hook runs `yarn check:docs`, rebuilds Puppeteer and builds the production assets. The functional command installs its own Playwright Chromium and tests the deployed `TEST_URL`. |
| [CNP nightly Jenkins](../Jenkinsfile_nightly)       | Delegates to the same pinned library's Node.js nightly pipeline. Jenkins schedules the job between 07:00 and 07:59 on weekdays in its scheduler time zone.                                                                                                                                                  |

The shared Node pipeline's security stage uses `yarn npm audit --recursive --environment production --json` for Yarn 4. Its wrapper compares the results with [yarn-audit-known-issues](../yarn-audit-known-issues) and fails for unsuppressed findings, including deprecation notices. Running the raw command lists the findings before suppression. [Pinned audit wrapper](https://github.com/hmcts/cnp-jenkins-library/blob/b649808ab59aaa41b4a55882f178b4e49d2b21ac/resources/uk/gov/hmcts/pipeline/yarn/yarn-audit-with-suppressions.sh)

## Helm and environment values

The [frontend chart](../charts/divsearch-frontend/Chart.yaml) wraps the HMCTS `nodejs` chart. [Base values](../charts/divsearch-frontend/values.yaml) set port `3100`, the ACR repository `hmctsprod.azurecr.io/divsearch/frontend`, the environment-based ingress host and the DA Search Key Vault mapping. The [preview overlay](../charts/divsearch-frontend/values.preview.template.yaml) and [AAT overlay](../charts/divsearch-frontend/values.aat.template.yaml) receive the image and FQDN from Jenkins.

Inspect the base chart locally with ACR access.

```sh
helm dependency build charts/divsearch-frontend
helm template divsearch-frontend charts/divsearch-frontend --set global.environment=aat
```

Check the rendered image, ingress, health routes and vault mount when changing a chart or overlay. Review the values supplied by the target pipeline when checking preview or AAT substitutions.

## Shared deployment and future integration

Before a first shared deployment, verify that CNP can build and publish the component image and chart and that the target environment provisions its ingress, workload identity and Key Vault access. The chart uses the `divsearch` service account for workload identity. In Preview and AAT, verify that the service account is federated with `divsearch-aat-mi` and that the identity can read the frontend secrets from `divsearch-aat`.

For [draft integration](architecture.md#case-api-draft-integration), provision Redis with TLS and configure the shared session signing secret across replicas. Register the frontend IDAM client for authorization code with PKCE, its `/auth/callback` URL and its sign-out return URL. AAT and Preview use AAT HMCTS Access for discovery, sign-in and sign-out. Enable the HMCTS Access issuer for the `divsearch-frontend` client in AAT IDAM before deploying. Include Preview and AAT redirect URLs where applicable. Onboard the frontend's server-side `divsearch_frontend` S2S identity and add it to the Case API inbound allowlist. Verify deployment settings and vault access before running a browser check in a shared environment. Roll out this frontend with the Case API and CCD definition that accept the search ID and reference on `case-searches` and authorise citizen events in CCD. Recovery needs the configured CCD Elasticsearch case index and the Case API’s `GET /drafts/active` route. A pending search from the earlier request format needs a fresh search. A bound request can still show its read-only answers. The Case API deployment guide owns its CCD and case assignment requirements.

Coordinate the frontend rollout across replicas sharing a Redis session namespace. The new frontend reads the older session format and moves the draft reference and discovery flag into the journey on the next saved mutation. An older replica cannot read that migrated draft state. During a mixed-version rollout or rollback, an older replica may have to recover the draft from CCD search. A recently created draft may be temporarily absent from the index.
