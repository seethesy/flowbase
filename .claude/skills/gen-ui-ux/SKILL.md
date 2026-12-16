---
name: gen-ui-ux
description: Generate repository-aligned UI/UX mockups and interactive prototypes for new features, screens, components, and redesigns. Use when visualizing or exploring an interface before implementation, not for production feature development or review-only design audits.
---

# Generate UI/UX

**In this repository**, read [references/flowbase.md](references/flowbase.md) before you start. It says how to build, render and deliver Flowbase mockups and prototypes, and wins wherever it differs from this file.

## Purpose and Triggers

Create reviewable interface designs that satisfy the requested user workflows and conform to the repository's design standards.

Use for mockups, clickable prototypes, layout alternatives, and visual explorations. Do not modify production interfaces, implement backend functionality, or perform standalone design audits under this skill.

## Required Context

Inspect only sources relevant to the requested interface, in this order:

1. User requirements, target users, workflows, intended devices, and requested fidelity.
2. Repository instructions, design specifications, design system, tokens, accessibility requirements, and relevant feature documentation.
3. Existing screens, shared components, layouts, navigation patterns, styles, assets, and component examples.
4. Relevant data models and application states; manifests and preview tooling when generating code-based prototypes.

Use the Repository Design Standards section to resolve a task-specific design brief internally. Design specifications establish intended behavior; existing interfaces establish current behavior. Do not treat a legacy inconsistency as a design standard.

If repository access is unavailable, stop and request access. If standards are undocumented, infer consistent conventions from representative screens. Ask only about unresolved conflicts or missing requirements that materially affect the design; otherwise use reversible, repository-consistent defaults.

## Repository Design Standards

This repository's design standards are in [`docs/design-standards.md`](../../../docs/design-standards.md): visual foundations, components, layout and navigation, interaction and motion, states and content, accessibility, and explicit exclusions. Read the categories that apply to the requested interface there, and the source files each row names. A category that document does not cover has no settled standard: resolve it as the rules below say, and do not present the default you choose as a repository rule.

**Resolution rules:**

- Load only categories and sources relevant to the requested interface; do not audit the entire design system for each task.
- Follow governing repository instructions and mandatory constraints. Apply explicit task requirements and configured standards where compatible; prefer documented design conventions over inferred patterns. Requested redesigns may depart from existing patterns within mandatory constraints. Resolve material conflicts before generation rather than silently overriding them.
- Use existing tokens before hardcoded equivalents, and existing components, variants, and assets before introducing new patterns. Keep authoritative design files as the single source of truth; reference them rather than duplicating values in this skill.
- Respect explicit exclusions across all categories. Do not change the shared design system under this skill.

## Execution Workflow

1. **Scope.** Identify the user goal, entry point, primary actions, key states, target viewports, and acceptance criteria. Honor requested fidelity and number of alternatives; otherwise produce one high-fidelity design.
2. **Ground.** Resolve only the applicable repository design standards, including project-specific requirements and exclusions, and identify reusable tokens, components, and assets. Preserve established patterns unless the requested improvement warrants a departure permitted by the resolution rules. Evaluate deviations internally.
3. **Choose the medium.** Use a static mockup for visual/layout review and an interactive prototype when the requested outcome depends on navigation, state changes, or interactions. Honor explicit format requests. Prefer supported repository-native preview tooling for code-based prototypes; otherwise use an available standalone preview. Never substitute a static rendering for a requested interactive prototype without authorization.
4. **Generate.** Design the primary flow and relevant responsive and application states. Use realistic synthetic data, meaningful content, clear visual hierarchy, and established design conventions. Include only task-relevant states and controls. Keep prototype interactions functional within scope; simulate external services and persistence locally. For alternatives, keep requirements constant and vary meaningful design decisions.
5. **Validate and refine.** Inspect the rendered artifact at representative viewports and exercise key interactions when supported. Apply the Quality Criteria, correct material defects, and recheck affected areas. Stop when acceptance criteria pass or further validation is blocked. Do not present a materially incomplete or unusable artifact as complete.
6. **Deliver.** Use the repository's established design/prototype location if authorized; otherwise return isolated artifacts. Do not modify production code, add repository dependencies, alter shared design tokens, deploy, or call live services without separate authorization.

## Output Contract

**Return only the generated UI/UX artifacts.** Present viewable mockups or runnable prototypes directly when supported; otherwise return only the artifact links or paths with minimal identifying link labels. Make previews directly usable where supported and package any required runtime resources with the artifact.

Do not include introductions, summaries, explanations, design rationale, recommendations, implementation details, validation reports, supported-flow descriptions, or follow-up offers. Perform analysis and verification internally. Do not generate separate reports or insert explanatory annotations into the design to circumvent this restriction. Ordinary interface copy and necessary in-interface indications of simulated behavior are permitted.

If an essential prerequisite is missing, a material conflict remains unresolved, or the requested medium cannot be produced, return only the minimum necessary clarification or blocker statement. If a material limitation makes the artifact unusable or misleading, resolve it before delivery or treat it as a blocker. This is the only exception to artifact-only delivery, subject to governing instructions.

## Quality Criteria

- **Conformance:** Matches applicable repository design standards, including configured component, motion, and responsive rules; respects exclusions and reuses available tokens and components. Intentional deviations satisfy the resolution rules.
- **Usability:** Primary workflows are discoverable, coherent, and efficient; actions, feedback, navigation, and relevant edge states are clear.
- **Visual quality:** Consistent hierarchy, typography, alignment, spacing, density, and content; no unintended clipping or overlap at checked viewports.
- **Accessibility:** Apply the resolved accessibility target (WCAG 2.2 AA as the fallback for web interfaces). Check applicable contrast, focus, keyboard access, labeling, non-color cues, and target sizes. Assess only observable properties for static mockups.
- **Prototype fidelity:** Requested interactions and transitions work in the preview; simulated behavior cannot be mistaken for live functionality; no deceptive affordances or live side effects.
- **Verification:** Internally distinguish rendered inspection and executed interaction checks from static review. Do not claim compliance or runtime success without evidence. Handle material unresolved requirements and limitations under the Output Contract; do not emit a separate verification report.
