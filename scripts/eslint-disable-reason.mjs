// ESLint rule flowbase-comments/disable-reason: a comment that switches a lint
// finding off (`eslint-disable…`, `oxlint-disable…`) says why, after ` -- `.
// A comment that no longer silences anything is reported by ESLint itself
// (`reportUnusedDisableDirectives` in eslint.config.js).

const DISABLE = /^\s*(?:eslint|oxlint)-disable(?:-next-line|-line)?\b/;
const REASON = /\s--\s+\S/;

export default {
  rules: {
    "disable-reason": {
      meta: {
        type: "problem",
        docs: { description: "a lint-disable comment gives its reason after ` -- `" },
        messages: { missing: "Say why this finding is switched off: `{{comment}} -- <reason>`." },
        schema: [],
      },
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              if (DISABLE.test(comment.value) && !REASON.test(comment.value)) context.report({ loc: comment.loc, messageId: "missing", data: { comment: comment.value.trim() } });
            }
          },
        };
      },
    },
  },
};
