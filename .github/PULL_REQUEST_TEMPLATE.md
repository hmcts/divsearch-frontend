## What changed?

Describe the screens, copy, journey behaviour or operational setup affected and the impact on users or operations. Link the work item where applicable.

## Assumptions and decisions for review

Record open decisions about journey behaviour, English and Welsh copy, or the boundary between the prototype and live integrations. Explain your reasoning and say what reviewers should confirm.

## Primitives affected

List the affected primitive IDs and describe what changed for each. [Primitives catalog](../docs/primitives.yaml)

## Compatibility and rollout

Describe any impact on routes, form values, existing browser sessions, preview configuration or Case API contracts. Include rollout order and how to recover if rollout fails, where applicable. [Build and deployment guide](../docs/deployment.md)

## How was it verified?

List the checks and journey branches you exercised and their results. Record any checks you skipped and why. For application code changes, record the changed-line coverage result and explain any shortfall. For visible changes, include before-and-after screenshots using synthetic data. For dependency changes, include the CNP audit result and explain any relevant changes to audit suppressions. [Testing guide](../docs/testing.md) · [Changed-line coverage](../docs/testing.md#changed-line-coverage) · [CNP audit](../docs/deployment.md#github-and-jenkins-checks)
