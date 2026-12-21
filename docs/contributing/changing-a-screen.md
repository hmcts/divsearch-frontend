# Changing a screen or its copy

1. Identify the view used by the [home route](../../src/main/routes/home.ts) or the [journey router](../../src/main/routes/journey.ts). Use [Architecture](../architecture.md#prototype-journey) to locate a route by stage.
2. Edit the screen's `en` export in [content](../../src/main/content). The three eligibility questions each have their own content module and share [the question view](../../src/main/views/journey/question.njk). Put repeated copy such as **Back**, **Continue** and error summary text in [shared content](../../src/main/content/common/content.ts).
3. Edit layouts, GOV.UK macros and link destinations in [Nunjucks views](../../src/main/views). Keep form names and submitted values aligned with the route handlers. For example, the **Yes** label is content, and the submitted value is `yes`. Retain the [CSRF macro](../../src/main/views/macros/csrf.njk) in POST forms and keep error summary links pointing to the matching input.
4. Keep the English route selection and the `cy = en` placeholder for this release. The placeholder is covered by the [content ADR](../decisions/0001-separate-content-templates-and-journey-state.md).

## Use the GOV.UK Design System

Choose the pattern that fits the user's task or page type, then check when to use each component it recommends. Follow the Nunjucks examples to set the macro options and reuse the matching GOV.UK Frontend macro in the existing page layout. [Patterns](https://design-system.service.gov.uk/patterns/) · [Components](https://design-system.service.gov.uk/components/)

The eligibility question template uses `govukRadios` and `govukButton` in a POST form with the app's CSRF macro. Its shared journey layout renders the GOV.UK error summary and Back link. [question.njk](../../src/main/views/journey/question.njk) · [page.njk](../../src/main/views/journey/page.njk)

## Check the change

Run `yarn lint`, `yarn build:prod` and `yarn test:a11y`. In a browser, check the changed screen, its validation state if applicable and the [sample downloads](../testing.md#successful-download-for-each-sample). The checked-in Pa11y test covers the start page. Inspect heading order, form labels, error focus and keyboard navigation on other screens you change.
