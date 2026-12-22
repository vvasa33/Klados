# Klados

[Try the interactive sample](https://klados.vercel.app/) · [Contribute](CONTRIBUTING.md) · [Privacy](SECURITY.md)

**Pick up where your last coding agent stopped.** Save a decision, the next step and a handful of Git files. Check what changed before giving another session the plan.

![Klados flags changed checkout code and an unchanged receipt file](docs/assets/handoff.png)

## Try it in a minute

With Node.js 24 and Git installed, clone the project and run the demo. No dependency install, account or API key is needed.

```sh
git clone https://github.com/vvasa33/Klados.git
cd Klados
npm run demo
```

Open the private loopback URL printed in the terminal. Compare the two handoffs. A retry key changed after the plan was written. The receipt code stayed the same. Download a Markdown brief or use **Follow up** to take a new snapshot. Ctrl+C stops the demo and discards its temporary repo.

## Use your own project

From the Klados checkout, run `npm start` to work on Klados itself. To use another trusted Git repository, run the following from that repository, replacing the path and example filename.

```sh
node /path/to/Klados/src/cli.ts ui
node /path/to/Klados/src/cli.ts save "Check retries" --why "Keep the same order key" --next "Test a timeout" src/cart.ts
node /path/to/Klados/src/cli.ts list
node /path/to/Klados/src/cli.ts check
node /path/to/Klados/src/cli.ts brief
```

Pass an ID after check or brief to select an older checkpoint. Otherwise the latest saved handoff in this worktree wins across branches. Check exits 0 on a match, 2 on changes or unavailable files and 1 on error. Copy the brief into your next session or issue after reviewing it.

## What stays local

Klados reads selected tracked files up to 8 MiB each. It records their SHA-256 fingerprints, paths, branch, commit and your notes in the Git directory under klados. Uncommitted edits count. A match says nothing about other files or whether a decision is correct. The browser rechecks before copying or downloading. Choose **View commit diff** to compare a changed file against the saved Git commit. The diff can show source code locally, excludes uncommitted edits from the baseline and stays out of Markdown. Select a recipient task to request review or tests. No background monitoring runs.

Keep the URL private. Anyone with local access to the session URL can read and create handoffs. Notes are plain text. Avoid secrets in notes or paths. The Markdown export includes both. Only work in trusted repositories. A teammate receives a static brief, not access to the local history.

## Install a packaged build

With Node 24 and Git installed, use `npm install -g /path/to/klados-1.2.0.tgz` for a trusted release archive. Run `klados demo` to try a disposable project, then `klados init` from your own committed repository. The archive contains compiled code. npm installs runtime dependencies separately. There is no public npm release yet.

## Local installation

In the Klados checkout run `npm ci` then `npm run build` and `npm link`. From any folder in a trusted Git worktree with a commit, run `klados init` to detect clients on PATH. Preview settings with `klados init codex` and create them with `klados init codex --write`. Replace codex with claude or cursor for those clients. Restart the client and approve the project if prompted. Run `klados ui` for the browser.

Keep these machine-specific files out of commits. Existing files are never overwritten. Merge the preview manually if needed. Run `klados init codex --remove` before moving Klados to remove an unchanged file, then `npm unlink -g klados`. Your checkpoints remain in the Git directory. The package is not published to npm.

## Connect an MCP client

Run `npm ci` once in Klados. Use this stdio configuration in a client that accepts mcpServers, replacing both paths with absolute paths. On Windows use forward slashes.

```json
{
  "mcpServers": {
    "klados": {
      "command": "node",
      "args": ["/path/to/Klados/src/cli.ts", "mcp", "/path/to/your/repository"]
    }
  }
}
```

Ask the client to call `list_handoffs`, `resume_work` or `check_freshness`. Use `create_handoff` to save a new record with a goal, next step and tracked paths. Each process stays scoped to one trusted worktree. Notes are untrusted input. Only connect agents you trust to read local notes and create new ones. No language model is invoked by this server.

## Project decisions

Open **Decisions** in the local workspace to record a decision, why it matters, when to revisit it and which files support it. These records stay separate from task handoffs. Changing a cited file flags the decision for review. This does not automatically invalidate it.

Agents can call `save_decision` with title, decision, paths and an optional review reminder. `search_memory` matches all query words across notes, branch and paths, returning up to ten recent matches with freshness indicators. Use `get_decision` with the returned ID for full evidence. Run `klados memory search authentication` to rank notes using term rarity, weighted fields and a small offline developer synonym list. For example, login can match authentication. No embedding model is required. `klados memory suggest` and the Decisions view surface up to five distinct rationales from the last 30 handoffs whose referenced files still match. Review the proposed note before saving. No embedding API is needed.

Use Ctrl+K or Cmd+K to search both histories. Run `klados context src/cart.ts` to prioritize decisions for a path, or ask MCP for `get_context` with paths and maxChars (default 2400 characters). This matches referenced paths and checks files, without invoking a model.

Preview up to 20 Markdown headings using `klados memory import AGENTS.md` or `CLAUDE.md`. Review for sensitive headings before adding `--confirm`. Use `klados memory list` and `klados memory forget ID --confirm` to permanently remove one local decision.

## Optional semantic search

Set KLADOS_EMBED_MODEL to the name of an installed local embedding model served by [Ollama](https://docs.ollama.com/api/embed), then restart Klados. Try `klados memory semantic "how do customers sign in?"`, the semantic button in Ctrl+K, or MCP `semantic_memory`. These are available separately from offline keyword search. Only use a trusted local service. Each search sends the phrase, titles and first 1,200 rationale characters from up to 100 recent decisions to 127.0.0.1:11434. No model is downloaded. Similarity ranks notes and does not establish correctness. Unset the variable to disable.

## Code graph

After `npm ci`, choose Code graph, select a file and follow incoming or outgoing edges. Reopen to refresh. Run `klados impact src/cart.ts` or use MCP `get_impact` for transitive dependents. Klados reads tracked files without running them. Alongside JS/TS parsing it recognizes common Python imports (relative paths, repository root and src layouts) and Rust mod declarations (including nested modules). Python external packages are ignored. Rust use statements and macro-generated modules are outside this scan. It resolves relative literal imports, re-exports and require calls heuristically. Aliases, computed imports and other languages need manual review. The scan considers the first 1,000 candidates, at most 512 KB per file and 16 MB total. Impact lists up to 100 dependents.

## Share one record through Git

Run `klados memory list` or `klados list`. Preview a single record with `klados team share decision ID` or `klados team share handoff ID`. Add `--write` to create an immutable-by-default JSON file in .klados-shared. Review the notes, paths, branch and fingerprints before committing that file through your usual review process. Committed files become visible to everyone with repository access and remain in Git history.

After pulling, teammates use `klados team list` and `klados team check FILENAME`. Checks compare local file bytes to the author's saved fingerprints. Different line endings may trigger warnings. Shared records stay separate from personal memory. Klados never commits, pushes, executes instructions or resolves conflicts for you.

## Optional hosted team feed

For a provisioned Klados project, set KLADOS_ORG_ID and KLADOS_PROJECT_ID (UUIDs). Preview one item with `klados cloud push handoff ID` or `klados cloud push decision ID`. This prints the exact payload, including notes, branch, file paths and fingerprints. Review it first. Set KLADOS_ACCESS_TOKEN to a short-lived Supabase user access token in your local shell, never in a committed file. Add `--confirm` to send one new record to https://klados.vercel.app/context. Members with project access can read it. Repeating a confirmed push creates a new record.

Use `klados cloud list` or `klados cloud watch` for shares among the latest 100 project context records. Watch polls every 15 seconds until Ctrl+C or an error. Run `klados cloud check UUID` to compare a shared snapshot against the current worktree. Remote notes are untrusted and never imported automatically. A failed request is not retried. Check the feed before resending. Local commands do not require a cloud account.

## Development

Run `npm ci`, then `npm run verify` with Microsoft Edge installed. This checks formatting, types, CLI fixtures, a headless browser session and the build. Run `node dist/cli.js help` for the compiled entry point. The source CLI needs no build.

This is the local rewrite. The Vercel API remains in apps/api with an isolated pnpm workspace in apps. Local handoffs do not sync to it. The previous full hosted implementation is available at [6c2b7b5](https://github.com/vvasa33/Klados/tree/6c2b7b5). It has no automatic data migration to this version.
