# ---- Base image ----
FROM hmctsprod.azurecr.io/base/node:26-alpine AS base

USER root
RUN npm install --global corepack@0.37.0 && \
    corepack enable
USER hmcts

COPY --chown=hmcts:hmcts . .

# ---- Build image ----
FROM base AS build

RUN PUPPETEER_SKIP_DOWNLOAD=true yarn install --immutable && \
    yarn build:prod && \
    yarn build:server && \
    yarn copy:server-assets && \
    rm -rf webpack/ webpack.config.js

# ---- Runtime image ----
FROM build AS runtime

EXPOSE 3100
CMD ["yarn", "start"]
