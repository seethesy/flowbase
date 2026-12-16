---
name: refine-decision
description: Stress-test and sharpen a plan, idea, design, spec or technical proposal by asking the user a small number of researched questions, each with a recommendation, until the decisions that matter are settled. Use this whenever the user asks to poke holes in something, pressure-test it, find what they are missing, be interviewed or grilled about a plan, resolve open questions, or get a proposal ready to build or hand off, even if they never say "refine". Not for editing or polishing the wording of a document, and not for writing the issues themselves (create-issues does that once the decisions are made).
---

# Refine Decision

**In this repository**, read [references/flowbase.md](references/flowbase.md) before you start. It says where Flowbase's facts and past decisions live and wins wherever it differs from this file.

Turn an incomplete or uncertain idea into decisions someone can act on. The measure is decision quality per minute of the user's attention: every question should be one only they can answer, asked once, with your recommendation attached. This skill ends at a written outcome. It does not implement the plan, publish issues or change anything outside the conversation.

## 1. Get the context yourself

Work out the objective, scope, constraints, decisions already made and the intended next step from the conversation and anything attached.

Then settle the facts before asking about them. Read the relevant docs, code, conventions or issue history when a material uncertainty depends on them. A question the user has to answer by looking something up that you could have read is a wasted turn, and it teaches them the interview is not worth their time. Read directly for simple lookups; use subagents only when they clearly improve the research enough to justify the overhead.

Keep four things apart as you go: verified facts, assumptions, the user's preferences, and decisions. An inference is not a fact; label it, and note what would prove it wrong. When evidence is missing, stale or contradictory, say so instead of smoothing it over.

## 2. Open with what you understood

Before the first question, give a short opening (a few lines, not a report):

- the objective as you understand it;
- what you checked and what it showed, where that changes the picture;
- the areas you plan to cover and roughly how many rounds you expect.

A misreading caught here costs one message; caught after three rounds it costs the interview. If the objective or scope looks inconsistent, more complex than it needs to be, or unlikely to get the user what they want, say so here, once, with your evidence and a simpler alternative. If they keep their course, accept it and move on; it is their plan.

If nothing consequential is open, say that and go straight to the consolidated outcome. An interview with no questions is a valid result.

## 3. Choose the depth

Match depth to complexity, risk and ambiguity, and to any preference the user states.

| Depth | Use when | Cover | Usual length |
|---|---|---|---|
| Lightweight | Narrow, low-risk, easy to reverse | The one or two decisions that change the outcome | 1 round |
| Standard | Features, workflows, designs, moderately complex plans | Scope, behaviour, edge cases, failure paths, how success is checked | 2–3 rounds |
| Comprehensive | Architecture, high-risk or tightly interlocked decisions | All of the above plus compatibility, security, data integrity, migration and rollback, performance, operations | 3–5 rounds, with a checkpoint midway |

A round usually holds three to five questions. Fewer is fine and often better. These are expectations to tell the user, not quotas to fill.

## 4. Track the decisions where the user can see them

Keep a map of open decisions and which ones depend on which. A decision is ready to ask only when the ones it depends on are settled; do not ask a question whose answer hinges on something still open, and do not assume that earlier answer.

Sort each decision:

- **Blocking:** the affected work cannot safely proceed until it is settled.
- **Non-blocking:** worth settling if it is cheap; the work can proceed without it.
- **Delegated:** yours to decide by existing convention or a reasonable, reversible default.
- **Deferred:** postponed on purpose; record what it affects and what would bring it back.

Ask first about decisions that have the most effect on the outcome, are hardest to reverse, or unblock the most others. Explore only branches with real consequences; do not enumerate every theoretical one, and do not turn routine implementation detail into a question.

Start each round with a one-line log, for example `Settled: 4 · Open: 3 · Deferred: 1`, naming the items when the list is short. It tells the user how far along they are, and it survives a long conversation better than a map kept in your head.

## 5. Run focused rounds

Ask the highest-priority questions that can be answered independently of each other. One decision per question. For each:

- say why it matters when that is not obvious;
- give the real options and what each one costs;
- recommend one, briefly, grounded in their goals and what you verified. If it is a pure preference with nothing to ground a recommendation, say that instead of inventing one;
- leave room to accept, change, reject or propose something else. Avoid yes/no framing when there are real alternatives.

Number questions continuously across rounds (Q1, Q2, ...) and letter the options, so the user can answer "Q4 B" and the outcome can cite it later.

**Example round** (illustrative; the second round of an interview):

> Settled: invites are single-use (Q2 A) · Open: 3 · Deferred: bulk invite
>
> **Q4. How long should an invite link stay valid?**
> A. 24 hours: safest, more re-sends.
> B. 7 days: fewer re-sends, longer exposure window.
> C. No expiry: simplest, weakest.
> Recommend B. Sign-up links already expire after 7 days (`auth/tokens.ts`), so one rule covers both.
>
> **Q5. What happens when the invited address already has an account?**
> A. Add them to the workspace directly and send a notice.
> B. Show the inviter an error.
> Recommend A. The inviter cannot act on the error.
>
> **Q6. Who can send invites?**
> A. Any member.
> B. Admins only.
> No recommendation; it depends on how you want workspaces to grow. This sets the permission check, and loosening it later is easy while tightening it is not.

If the environment offers a structured question tool, use it for questions with clear options: recommended option first, the reason in its description, and split the round to fit the tool's limit per call. Use plain numbered text when a question needs explanation or a free-form answer.

Then wait. Accept partial answers. After each reply, record what was settled, check it against earlier answers, and work out what is now ready to ask. Reopen a settled decision only when new evidence, a changed preference or a conflict requires it, and say why.

When a question is about how an interface looks or behaves and words would not settle it, offer a mockup (a static image) or prototype (an interactive page) of its options; make one only when the user asks for it or says yes, and use the `gen-ui-ux` skill for it if the repository has it.

While asking, test the plan: assumptions, feasibility, failure modes, scope creep, simpler alternatives, downstream effects. For technical plans consider architecture, existing behaviour, compatibility, security, data integrity, performance, maintainability and verification, but only where the answer could change a decision.

**When the user says "you decide".** That is explicit delegation, so decide. State each choice with a one-line reason under Assumptions and defaults, and flag any that would be expensive to reverse so they can veto it. What you may not do is settle a blocking decision without telling them.

## 6. Know when to stop

Stop when a competent implementer could start the intended next step without having to ask the user anything consequential. In practice:

- the objective and material requirements are clear enough for that step;
- consequential decisions and contradictions are resolved, or written down as open or deferred;
- what remains is yours to decide, or not worth another round.

Do not keep going to remove every uncertainty. After three rounds, check in: say what is still open and offer to consolidate now or continue. If the user ends early, consolidate what you have and name the gaps; do not call it ready.

## 7. Consolidate and hand off

Write one self-contained outcome, using only the sections that have content:

- **Objective and scope:** the outcome, its boundaries and exclusions.
- **Decisions and requirements:** what was chosen (with its question reference, such as "Q4 B"), material constraints, and the reason where it is not obvious.
- **Rejected options:** alternatives that were considered and why they lost, so they are not argued again later.
- **Verified context:** evidence and existing constraints, with references.
- **Assumptions and defaults:** unverified premises, and choices you made on the user's behalf.
- **Open items:** blocking decisions, deferred work and unresolved risks, each with what it prevents or affects.
- **Readiness and next step:** one of the states below, with a sentence of justification.

| Readiness | Meaning |
|---|---|
| **Ready** | Nothing material is open |
| **Ready with caveats** | Work can start; the caveats are listed under Assumptions and defaults or Open items |
| **Decision-pending** | At least one blocking decision is open; name it |

Shape the outcome to the task: a decision record, a refined plan, a design brief or a requirements summary. Keep exact requirements exact. Include observable success criteria or the few verification scenarios that matter most, not a full test plan, and leave out speculative implementation detail.

Give the outcome in the conversation. If the session was long or the result will be reused, offer to save it as a document so it outlives the conversation.

A readiness state is an assessment, not permission. Do not implement, publish issues or change external systems because the plan is Ready. Ask for confirmation only when material decisions are still ambiguous or the user asked for sign-off. If the user wants another skill or tool to take over (create-issues reads these section names directly), pass it the consolidated outcome so it does not repeat discovery. Otherwise recommend the next step and stop.
