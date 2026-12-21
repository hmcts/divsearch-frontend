# 0001 Separate page content, templates and journey state

**Status:** Accepted

## Context

The prototype needs to keep its eligibility and download rules consistent as the screens change. Welsh copy may be required later. The first release serves English.

## Decision

Keep screen text and validation messages in [per-screen content modules](../../src/main/content), with common wording in [shared content](../../src/main/content/common/content.ts). Keep GOV.UK markup, form structure and rendering conditions in [Nunjucks](../../src/main/views). Keep progression, validation decisions and session changes in the [journey router](../../src/main/routes/journey.ts).

The home and journey routes pass `en` to the templates. Every content module exports `cy = en` as a placeholder using the same keys. The placeholder represents English copy. Adding Welsh translations and selecting a language are future changes.

## Consequences

Copy can be edited without changing form values, routes or how the server advances the journey. The template and route contexts still need compatible keys. Use [the screen change guide](../contributing/changing-a-screen.md) and [browser walkthroughs](../testing.md#manual-browser-walkthroughs) to verify rendering. The [route tests](../../src/test/routes/journey.ts) exercise selected state transitions and the server-side PDF gate.
