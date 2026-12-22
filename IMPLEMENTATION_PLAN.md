# Local rebuild
- [x] Save, list, check and export. Tested with disposable Git working trees, changed and missing paths and unrelated edits.
- [x] Private browser workspace. Tested with real Edge, temporary Git, Markdown downloads and mobile width.
- [x] Root CLI, build, local demo and developer checks.
- [x] Edge exercised file selection, stale-export blocking, local Git diff and review instructions without exporting source text.
- [x] Restore the Vercel API workspace. Verified production health returned 200 on eed99cf.
- [x] Test the local stdio server with the official MCP client, including changes within a live session.
- [x] Test local decision storage, retrieval, search and stale references via MCP and separate browser histories in Edge.
- [x] v0.6 · Exercise project setup preview, safe creation and removal for three clients using temporary directories. No live agent calls.
- [x] v0.7 · Edge checks for project-wide search, navigation and theme switching.
- [x] v0.8 · Test bounded path-based retrieval, stale labels, opt-in heading indexes and targeted removal.
- [x] v0.9 · Test static JS/TS graph, cycles, changed imports, incomplete coverage and linked decisions in Edge.
- [x] v1.0 · Public sample, onboarding docs, local verification workflow and mobile sample checks. npm publication is separate.
- [x] v1.1 · Verify explicit record sharing across two disposable Git clones and preserve personal history. Pin Windows CI checkout line endings.
- [x] Check signed-out production access on klados.vercel.app and normalize native Windows paths for Git.
- [x] Test static Python import and Rust module relationships alongside JS/TS impact analysis.
- [x] Check ranked terminology retrieval, duplicate suppression and draft-only suggestions in Edge.
- [x] Hosted feed fixture tests for opt-in writes, denied access, isolation, local rechecks and no automatic retries. Authenticated production writes not exercised.
- [x] Verify semantic ranking, invalid vectors, opt-in gating and local request contents with a simulated embedding provider. Codex CLI recognized generated stdio config in a temporary profile. No model invoked.
- [x] Smoke test compiled client configurations through real SDK subprocesses from outside the target worktree. Package remains private pending release credentials and licensing.
- [x] Build apps/web as a standalone static deployment of the same public sample as the API. Verify both GitHub Vercel status contexts after pushes.
- [x] Reproduce and correct four failures in nested diffs, tracked dot names, evidence prioritization and context limits. Add deterministic property checks and enable the hosted fixture suite in CI.
- [x] Exercise repeat edits before browser export, local session boundaries, scoped cloud errors, MCP validation and impact against an independent reachability matrix. Mutation checks in a disposable copy rejected five intentionally incorrect changes.
- [ ] Pilot with people using two editors. Compare time and stale decisions against plain Markdown.
- [ ] Decide on team sync after observing real handoffs.

Local tests used no paid model calls. The prior hosted architecture remains at Git revision 6c2b7b5.
