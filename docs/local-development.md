# Local development

## Prerequisites

- Node.js `26.15.1` from [.nvmrc](../.nvmrc). The app supports Node.js `>=26.12.1 <27` because of the Application Insights runtime requirement.
- Corepack `0.37.0` installed separately and enabled. [package.json](../package.json) and [.yarnrc.yml](../.yarnrc.yml) select Yarn `4.19.0`.
- OpenSSL for the development HTTPS certificate. Use Docker and Compose V2 for the container option.

## Start over HTTP

Run the setup and start commands from this repository.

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

Open [localhost:3100](http://localhost:3100). `yarn start` sets `NODE_ENV=production` and starts the server over HTTP. Check the running app from another terminal.

```sh
curl -fsS http://localhost:3100/health
curl -fsS http://localhost:3100/info
```

Expect `"status":"UP"` from `/health`. Readiness checks the selected storage, including the Redis connection when configured. The info endpoint returns process and build information. Set `PORT=3101 DIVSEARCH_PUBLIC_URL=http://localhost:3101 yarn start` to use another port. Keep `TEST_URL` aligned for browser tests.

## Develop over HTTPS

```sh
yarn start:dev
```

Open [https://localhost:3100](https://localhost:3100). [Nodemon](../nodemon.json) runs the [certificate helper](../bin/generate-ssl-options.sh) and restarts for server code changes. Webpack development middleware serves the assets, and Nunjucks watches the templates. This mode uses a self-signed localhost certificate kept under the git-ignored `src/main/resources/localhost-ssl` directory. For a local health check only, use `curl -kfsS https://localhost:3100/health`.

A port can only have one listener. Stop the HTTP instance first or use `PORT=3101 DIVSEARCH_PUBLIC_URL=https://localhost:3101 yarn start:dev`. The callback and post-logout URL must be allowed by IDAM.

## Run the signed-in journey with CFTLib

1. In the DA Search Case API checkout, start `./gradlew bootWithCCD`. Follow its `docs/local-development.md` to prepare and import the case definition if needed. Check that the Case API on port `4013`, IDAM on `5062` and S2S on `8489` are up.
2. Start the frontend over HTTP on the host so it can reach the loopback IDAM issuer. With `DIVSEARCH_REDIS_URL` unset, the frontend uses its private local file store. Keep the same storage directory when restarting the frontend to retain unexpired browser sessions. The store removes expired sessions on startup and checks for expired records every five minutes while running. Use the matching Case API CFTLib build to run the simulated payment and notification workflow over loopback.
3. Follow the browser walkthrough with `divsearch-citizen@example.com` and the documented CFTLib fixture password `password`. This fixture has only the IDAM `citizen` role. The simulator accepts the configured loopback callback and drops PKCE parameters. The frontend still checks state, nonce and the ID token signature locally. [Browser walkthrough](testing.md#sign-in-draft-creation-and-sign-out)

### Use Redis locally

Run `docker compose up -d redis` and start the frontend with `DIVSEARCH_REDIS_URL=redis://127.0.0.1:6379 yarn start` to opt in. Readiness stays down if the configured Redis instance is unavailable.

## Run in Docker

```sh
docker compose up --build
```

[Compose](../docker-compose.yml) publishes container port `3100` to `127.0.0.1:3100`. The [Dockerfile](../Dockerfile) uses the HMCTS Node.js 26 Alpine base image from Azure Container Registry. Your Docker client needs access to the image. Stop any existing listener on the host port before starting Compose.

Compose starts the frontend with its own Redis service. For the full local sign-in walkthrough, use the host process above with the CFTLib loopback issuer. A containerised frontend needs a reachable IDAM issuer, Case API and S2S endpoint. [Configuration](configuration.md)
