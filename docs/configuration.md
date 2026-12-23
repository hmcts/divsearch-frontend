# Configuration

The [server](../src/main/server.ts) reads the port from the environment. Application settings are read through [node-config defaults](../config/default.json) and the [environment variable mapping](../config/custom-environment-variables.json).

| Setting                                 | Default                                        | Effect                                                                                                                 |
| --------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                  | `3100`                                         | HTTP or HTTPS listener port. Keep the Helm port or browser test URL aligned if you override it.                        |
| `NODE_ENV`                              | `development` when unset                       | Development uses HTTPS and webpack middleware. `yarn start` sets `production` and serves the built assets over HTTP.   |
| `APPLICATIONINSIGHTS_CONNECTION_STRING` | Unset                                          | Environment mapping for `appInsights.connectionString`. Use a synthetic loopback endpoint for a local telemetry check. |
| `OTEL_SERVICE_NAME`                     | `divsearch-frontend` when telemetry is enabled | Sets the telemetry service name and default cloud role.                                                                |
| `TEST_URL`                              | `http://localhost:3100`                        | Target for smoke checks and browser tests against a running frontend.                                                  |
| `TEST_HEADLESS`                         | `true`                                         | Use `false` to show the Playwright browser.                                                                            |

## Authentication, sessions and drafts

| Setting                                                                   | Local default                                                           | Shared environment                                                                                         |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `DIVSEARCH_LOCAL_DEVELOPMENT`                                             | `true`                                                                  | Set `false`. The Helm chart does this.                                                                     |
| `DIVSEARCH_PUBLIC_URL`                                                    | `http://localhost:3100` or `https://localhost:3100` in development mode | Set the HTTPS origin registered for this frontend. IDAM must allow `/auth/callback` and the return to `/`. |
| `DIVSEARCH_IDAM_ISSUER`                                                   | `http://localhost:5062/o`                                               | Set the HTTPS IDAM issuer used for discovery.                                                              |
| `DIVSEARCH_IDAM_BROWSER_BASE_URL`                                         | Uses the issuer origin                                                  | Set the public HTTPS IDAM web origin for sign-in and sign-out redirects.                                   |
| `DIVSEARCH_IDAM_CLIENT_ID`, `DIVSEARCH_IDAM_CLIENT_SECRET`                | `cftlib` for both                                                       | Use the registered confidential frontend client and its secret.                                            |
| `DIVSEARCH_REDIS_URL`, `DIVSEARCH_REDIS_PASSWORD`                         | Unset. Set a URL to opt in to Redis.                                    | Supply the `rediss://` connection URL and its credential.                                                  |
| `DIVSEARCH_LOCAL_STORE_PATH`                                              | `.divsearch-store` relative to the frontend working directory           | Used only for the local file store.                                                                        |
| `DIVSEARCH_SESSION_SECRET`                                                | A fixed local-only value                                                | Supply the same secret of at least 32 characters to each replica.                                          |
| `DIVSEARCH_CASE_API_URL`                                                  | `http://localhost:4013`                                                 | Use the Case API base URL for the target environment.                                                      |
| `DIVSEARCH_S2S_URL`, `DIVSEARCH_S2S_MICROSERVICE`, `DIVSEARCH_S2S_SECRET` | `http://localhost:8489`, `divsearch_frontend`, no secret                | Use the S2S provider, onboarded identity and its TOTP secret.                                              |

The frontend reads mounted `frontend-redis-url`, `frontend-redis-password`, `frontend-idam-client-secret` and `frontend-s2s-secret` from the `divsearch` vault. It uses `frontend-redis-password` to authenticate to Redis and sign session cookies. Mounted values take precedence over environment mappings. Redis holds the sessions across frontend restarts and replicas. Keep Redis access restricted to the application. Deployed sign-in requires HTTPS, PKCE, state, nonce and a valid signed ID token. [Session middleware](../src/main/modules/session.ts) · [IDAM client](../src/main/modules/idam.ts)

When `DIVSEARCH_LOCAL_DEVELOPMENT` is true, the file store is selected if the Redis URL is unset, including when `yarn start` sets `NODE_ENV=production`. Use one frontend process per local store and keep the directory between runs. The store directory must be owned by the frontend user with mode `0700`. Files are written with mode `0600`. Sessions can contain IDAM tokens and are removed on sign-out. Old session files are pruned at startup. A configured Redis connection is required to become ready when Redis is selected.

## Application Insights and mounted configuration

The [Application Insights module](../src/main/modules/appinsights/index.ts) starts telemetry when `appInsights.connectionString` is configured. It enables Live Metrics and records an `App insights activated` startup trace. It excludes the IDAM callback and Redis session instrumentation from telemetry. An ordinary local start can leave the connection string unset.

The [Yarn resolutions](../package.json) pin Azure Monitor's HTTP instrumentation to `0.302.0` to address CVE-2026-128080. The instrumentation uses OpenTelemetry API `1.10.0`, which falls outside some peer ranges declared by the current Azure Monitor dependency tree. [Security advisory](https://github.com/advisories/GHSA-3v2p-hm54-8qcq)

The Azure Monitor-specific Node SDK resolution pins `0.223.2` outside Azure Monitor's declared `^0.221.0` range. It updates the three legacy tracing packages flagged by the CNP audit to `2.12.1`. Recheck compatibility and run the loopback walkthrough when changing these resolutions or upgrading Application Insights.

The [Helm chart](../charts/divsearch-frontend/values.yaml) requests `app-insights-connection-string` from the `divsearch` Key Vault. Outside development mode, [the properties-volume module](../src/main/modules/properties-volume/index.ts) loads the mounted files and maps `secrets.divsearch.app-insights-connection-string` to `appInsights.connectionString` before telemetry starts. A mounted value takes precedence over an environment-mapped value when both are present. Development skips the volume load and can still use the environment mapping.

Use the [loopback telemetry walkthrough](testing.md#loopback-telemetry-walkthrough) to check the startup trace, request telemetry, cloud role and Live Metrics with a synthetic connection string.
