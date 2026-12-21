# 0002 Store authenticated request state on the server

**Status:** Accepted

## Context

DA Search needs to create a draft in the signed-in requester's name and keep the authorization transaction and session available across frontend replicas.

## Decision

Keep eligibility public and start the IDAM authorization-code flow at the account step. Use Redis for the transaction, tokens and draft reference in shared environments. Use a private file store for single-process local development when Redis is unconfigured. Rotate the session ID after callback validation, and keep the eligibility answers. After validating the first search submission, obtain the draft before the lookup with the requester's bearer token and the frontend S2S token. Destroy the server-side session before sending the browser to IDAM sign-out.

Keep the confirmed draft reference in the browser’s server-side session. Serialize mutations for each session. After sign-out, rediscover the latest active request through the Case API’s requester-scoped CCD search. Recheck that search immediately before each create, including a retry after an uncertain result. Concurrent sessions can both find an empty index and create drafts. A retry can also create a duplicate if an earlier request succeeded before its response was lost and the draft is still absent from the index.

Require S256 PKCE in shared environments alongside state, nonce and signed ID token validation. The CFTLib loopback simulator drops PKCE parameters, so only its local flow can omit them.

## Consequences

Frontend replicas need access to Redis and the same signing secret. The Case API owns draft creation and requester grants. Frontend progression waits for a confirmed draft before the requester can check the details and continue to payment. [Architecture](../architecture.md#case-api-draft-integration) · [Configuration](../configuration.md#authentication-sessions-and-drafts)
