## Agent routing

Delegate real chunks of work to subagents. Do small things directly.

- Finding code, tracing usages, understanding a module -> `Explore` (Haiku)
- Planning any feature/refactor touching 3+ files -> `planner` (Opus)
- Normal UI work -> `frontend-dev` (Sonnet)
- Normal backend work -> `backend-dev` (Sonnet)
- Auth, payments, migrations, security, concurrency, core logic,
  or anything the planner marks CRITICAL -> `critical-engineer` (Opus)

Typical flow: Explore -> planner -> implementer agent per step.

## Keep usage low

- Do NOT spawn a subagent for a one-file or few-line change; do it directly.
- When delegating, pass the exact file paths and relevant findings in the
  prompt so the agent doesn't re-explore the codebase.
- Pass the planner's step text and file list to implementer agents verbatim.
- Run independent steps in parallel only when they touch different files.
- Do not switch the main session model mid-task.
