---
name: gen-ui-ux
description: Create design mockups and interactive prototypes, including selectable visual, animation and sound alternatives. Use for UI/UX exploration, design review and refining previous choices before implementation.
---

# Generate UI/UX

Deliver the requested design as a usable artifact. Keep the work separate from production implementation and from standalone UI audits.

## Establish the design

- Identify the workflow, audience, entry point, actions, states, device sizes, fidelity, supplied assets and requested alternatives. When another skill requests a visual, use its decision scope and give it the resulting assets.
- For a project design, read the target repository’s agent instructions and `.agents/skill-context/gen-ui-ux.md` if present. Follow the local preview, privacy and delivery rules. Read applicable parts of `docs/design-standards.md` and the sources they name. Inspect only relevant screens, shared components, layout, navigation, data, tokens, accessibility requirements and preview tooling.
- Use specifications for intended behavior and current screens for observed behavior. Follow mandatory exclusions and documented standards. Reuse available tokens, components, variants and assets. If a convention is missing, infer it from representative screens or choose a reversible default without claiming the project requires it. Honor explicit redesign requests within applicable constraints.
- Ask only for unavailable essential context or unresolved material conflicts. For a project-specific design that depends on inaccessible sources, request access. Keep a standalone creative request independent of any repository.
- **Do not invent visible copy.** No added subheadings, hints, taglines, descriptions, instructions, tooltips, sample messages, filler or similar text unless explicitly requested. Reuse supplied or existing UI copy. Use synthetic values for needed data fields. Keep necessary control labels and accessibility names concise. Put review controls outside the proposed product UI.

## Visual asset generation

- For new or revised original visual artwork, use the `quiver-design` skill and QuiverAI MCP by default. Existing approved assets, standard icons, layout and functional UI geometry do not require generation. Follow the original medium and preview requirements; do not silently substitute another generator when Quiver cannot perform the requested operation.

## Build the preview

Use a static PNG for a mockup and a working interactive artifact for a prototype. Preserve the requested medium. Use the project’s permitted preview tooling or a self-contained preview outside the checkout. Package all required resources. Simulate external actions and persistence locally. Do not change production code, dependencies, assets or shared design standards, deploy, or contact live services without separate authorization. The user's requested artwork generation authorizes the necessary Quiver MCP calls within the visual asset scope; never contact product services or send private data by default.

Produce one high-fidelity design by default, except for sound and animation requests below. Honor an explicit number of choices. Keep the use case, sample data, viewport and all unrelated variables fixed when comparing alternatives.

### Multiple options

- Provide **one group of selectable chips per variable** in the same prototype. Show a short variable label, one chip per option and a clear selected state with a border, shape or indicator as well as color. Keyboard navigation, focus and accessible selection state must work.
- Changing a chip updates the same preview immediately, preserving other selections. Support all compatible combinations. If variables are dependent, disable incompatible options and never silently clear an unrelated choice. Wrap chip groups on narrow displays.
- A requested design choice belongs in the preview. Never repeat it as a multiple-choice question in the accompanying decision round. Keep a compact selectable or copyable summary of the active settings in the review controls.

### Sound and animation

For each requested sound or animation, default to **five distinct options** labelled Option A through Option E. Include every option and all requested effects in one prototype. Use separate chip groups for independent requests. Provide replay and stop controls, and start sound only on user action. Switching choices stops previous playback.

| Control | Scope | Behavior |
|---|---|---|
| Duration | All effects | Slider measured in seconds with a visible value such as `1.2s`. Changing duration controls the complete playback time. |
| Volume | Sounds | Percentage slider with 0% silent and 100% the full intended level. |
| Pitch | Sounds | Percentage slider for pitch change. 0% keeps the original pitch, 20% raises frequency by 20%. Allow lowering the pitch within a playable range. |

Make the sliders functional and independently adjustable. Use time stretching or equivalent processing to keep duration fixed when changing pitch. Preserve pitch when adjusting duration. Retain settings per option and replay the active settings. A selection can read `Option A, 1.2s, 30% volume, 20% pitch`. Use only applicable values for an animation. Match motion to the requested physical behavior and honor reduced motion. Test replay, option changes, timing, mute, pitch and duration independence.

## Carry decisions between rounds

Before replacing a preview, preserve each confirmed choice in the user's available artifact storage outside source control. Save its original photos and attachments, a PNG of each selected visual or key state, and the selected option values. Preserve the chosen audio or animation and its settings when a still cannot represent the choice. Keep a link or location with the decision so another session can recover it. Never overwrite the previous round. If persistence is unavailable, deliver a downloadable selection bundle and state the limitation.

Use confirmed choices as fixed inputs for the next preview. Remove resolved variables, selected alternatives and discarded choices from the active options. Show only open decisions and requested revisions. Reopen a settled choice only when requested. When issue creation follows, hand off the actual PNG files for attachment to each relevant issue. An interactive link may accompany them. A link cannot substitute for the PNG.

## Validate and deliver

Inspect representative viewports and exercise primary interactions and relevant edge states. Check fidelity to the design standards, visual hierarchy, density, spacing, alignment, typography, focus, keyboard use, labels, non-color cues, contrast and target sizes. Use WCAG 2.2 AA as the fallback web target. Assess only observable properties in static images. Correct defects and recheck. Ensure previews cannot trigger live actions. Never claim runtime verification from source inspection.

Return only viewable mockups, runnable prototypes or minimally labelled artifact links with their required resources. Keep explanations, rationale, suggestions and validation reports out of the artifact and response. If blocked or a material limitation could mislead the reviewer, give only the essential clarification or limitation. Do not substitute a still for a requested working prototype.
