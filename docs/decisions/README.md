# DA Search frontend architecture decision records

Use the [template](0000-template.md) for durable choices about the frontend's architecture, journey rules or deployment. Choose the next available number, add the new record to this index and link it from affected entries in the [primitives catalog](../primitives.yaml).

When a later ADR replaces a choice, keep both records. Update the earlier status to **Superseded by** and link the higher-numbered replacement using its four-digit number as the link text. Run `yarn check:docs` to verify the link and status.

- [0001 Separate page content, templates and journey state](0001-separate-content-templates-and-journey-state.md)
- [0002 Store authenticated request state on the server](0002-keep-authenticated-request-state-in-redis.md)
