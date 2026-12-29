---
name: quiver-design
description: Generate, revise, vectorize, or animate original visual assets using QuiverAI MCP. Use whenever design or implementation requires new or materially changed artwork, including icons, logos, illustrations, game art, mascots, patterns, and animated SVGs.
---

# Quiver visual asset workflow

Use QuiverAI as the default visual asset generator when its capabilities fit the request. Do not hand-draw original SVG artwork or silently substitute another image generator. Reuse existing approved assets and standard icon libraries when no new artwork is needed. Keep UI/UX decisions, layouts, data visualizations, simple functional CSS/SVG geometry, non-vector media, and frontend implementation in the primary agent unless the user requests a different workflow.

## Prepare

- Read applicable project instructions, design standards, tokens, assets and `.agents/skill-context/quiver-design.md` if present. Honor requested medium, dimensions, theme, style and accessibility. For a mockup or prototype, follow `gen-ui-ux` for preview packaging and review.
- Identify whether reuse, revision, vectorization, icon-set generation, illustration or SVG animation meets the need. Use existing approved asset references and specify palette, stroke, grid, silhouette, viewBox, intended size and motion as applicable.
- Send only necessary, authorized reference material to the external service. Never submit secrets, production/customer data or confidential assets without explicit authorization. Use public-safe or synthetic substitutes when possible.

## Generate and retrieve

1. Discover the connected Quiver MCP tools and call `list_models` before selecting a model. Choose an available model and operation using the account's returned access and availability; prefer its default when appropriate. Do not hardcode a model version.
2. Use `send_prompt` for the supported operation, with a fresh idempotency key for each distinct requested turn. Reuse the same key for a retry of the same turn. Reuse the same chat for related revisions and matched asset sets. Keep generations proportional to the request; avoid speculative paid batches.
3. If accepted but queued or running, poll `get_chat` using the returned chat ID and supported wait interval until complete, failed or cancelled. Do not retry as a new paid turn on a timeout. Cancel unwanted active work when appropriate. On missing access, insufficient allowance, unsupported operation or failed generation, report the limitation rather than generating substitute artwork without permission.
4. Retrieve the chosen artifact with `get_artifact_svg` using its artifact and version IDs; request a PNG preview when visual review is needed. Inspect the actual preview at its intended size, not just source text. Iterate against the same reference and chat when necessary.

## Integrate and validate

- Preserve the editable SVG and the required export format. Use consistent filenames, viewBox, token-compatible colors where appropriate, and the project's existing asset/component conventions. For iOS or raster-only targets, export or convert the approved vector as necessary.
- Treat returned SVG as untrusted. Check and remove unsafe scripts, event handlers, remote references, foreign content and unsupported features before embedding; ensure the sanitized rendering still matches the approved artwork. Do not inline arbitrary active content.
- Check legibility, visual consistency, rendering at target dimensions and themes, accessible names for meaningful imagery, decorative treatment, file size and reduced-motion behavior for animations. Test the actual preview or integrated UI as appropriate.
- Keep production changes within the authorized implementation scope; mockups remain separate. Report the chosen asset, its location and material limitations. Do not claim Quiver was used if no generation succeeded.

Tool contract: https://docs.quiver.ai/app/mcp
