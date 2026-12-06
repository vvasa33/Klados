<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/klados-wordmark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/klados-wordmark-light.svg">
    <img alt="Klados" src="docs/assets/klados-wordmark-light.svg" width="380">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/vvasa33/Klados/stargazers"><img alt="GitHub stars" src="https://shieldcn.dev/github/stars/vvasa33/Klados.svg?variant=secondary&size=sm"></a>
  &nbsp;
  <a href="https://klados-web.vercel.app"><img alt="Open Klados" src="https://shieldcn.dev/badge/Open%20Klados-59DB9E.svg?variant=secondary&size=sm"></a>
</p>

<p align="center">
  <strong>Shared context. Better agent work.</strong>
</p>

<p align="center">
  <img alt="Klados workspace with a finding, a proposed task, and the code it depends on" src="docs/assets/workspace.svg" width="900">
</p>

## When a chat thread is not enough

Klados is the project record your team and its coding agents share.

Ask why an API changed, see what depends on it, and hand off the next step with the finding and the code references attached. Decisions, tasks, and Graphify’s code maps stay with the project, and the editor you already use can read them.

- **Shared context.** Keep decisions, findings, and source evidence where the team and its agents can search.
- **Human-approved work.** Turn a finding into a task proposal. Review the evidence, approve the work, and inspect the result.
- **Codebase relationships.** Read Graphify entities, dependencies, and snapshot revisions beside the task.

## How it is different

| Compared with | What they are good at | Where Klados differs |
| --- | --- | --- |
| Chat in the editor | Answering from the files open right now | The decision, the task, and the code map stay with the project |
| Issue trackers | Assigning and closing work | A proposal carries the finding and the references the agent used |
| Code search | Finding a symbol | Graphify relationships sit next to the decision and the open task |

## Connect your editor

In Klados, open **MCP setup** and copy your access token. In Bash, load it into the environment you’ll use to start your editor.

```bash
read -r -s -p 'Klados access token: ' KLADOS_TOKEN
printf '\n'
export KLADOS_TOKEN
```

[![Install in VS Code](https://img.shields.io/badge/Install_in-VS_Code-007ACC?style=for-the-badge)](https://vscode.dev/redirect/mcp/install?name=klados&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fklados.vercel.app%2Fmcp%22%2C%22headers%22%3A%7B%22Authorization%22%3A%22Bearer%20%24%7Benv%3AKLADOS_TOKEN%7D%22%7D%7D)
[![Install in VS Code Insiders](https://img.shields.io/badge/Install_in-VS_Code_Insiders-147B70?style=for-the-badge)](https://insiders.vscode.dev/redirect/mcp/install?name=klados&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fklados.vercel.app%2Fmcp%22%2C%22headers%22%3A%7B%22Authorization%22%3A%22Bearer%20%24%7Benv%3AKLADOS_TOKEN%7D%22%7D%7D)
[![Install in Cursor](https://img.shields.io/badge/Install_in-Cursor-24292f?style=for-the-badge)](cursor://anysphere.cursor-deeplink/mcp/install?name=klados&config=eyJ1cmwiOiJodHRwczovL2tsYWRvcy52ZXJjZWwuYXBwL21jcCIsImhlYWRlcnMiOnsiQXV0aG9yaXphdGlvbiI6IkJlYXJlciAke2VudjpLTEFET1NfVE9LRU59In19)

**Codex**

```bash
codex mcp add klados --url https://klados.vercel.app/mcp --bearer-token-env-var KLADOS_TOKEN
```

[Claude Code setup](DEVELOPMENT.md#claude-code) · [Connection troubleshooting](DEVELOPMENT.md#troubleshooting)

<details>
<summary>Manual Cursor setup</summary>

If GitHub blocks the Cursor link, add this entry to your user-level `~/.cursor/mcp.json`.

```json
{
  "mcpServers": {
    "klados": {
      "url": "https://klados.vercel.app/mcp",
      "headers": { "Authorization": "Bearer ${env:KLADOS_TOKEN}" }
    }
  }
}
```

</details>

## Try it

> Find the decision behind our authentication flow. Which parts of the code depend on it, and is there any open work?

Your agent can search project decisions, follow Graphify relationships, and pull up related tasks. It can also publish a finding or propose a follow-up. Your team reviews and approves the work.

## Built on

Klados is a TypeScript monorepo. The dashboard is React on Vite. The API is NestJS. Supabase Auth establishes identity, and Postgres row-level security scopes every tenant. Vercel hosts the applications. Google Cloud runs agent workloads. Editors connect over the Model Context Protocol.

<details>
<summary>Tech stack</summary>

### Application

- **React 19**, **Vite**, **Tailwind CSS**, **TanStack Query**, and **React Router** for the dashboard.
- **NestJS**, **Zod**, and the **Model Context Protocol SDK** for the API and editor tools.

### Data and identity

- **Supabase Auth** for identity.
- **Postgres** with row-level security, through caller-scoped clients.

### Hosting

- **Vercel** for the dashboard and API.
- **Google Cloud** for cloud agent runs.

### Toolchain

- **pnpm** workspaces, **Node.js 24**, and **TypeScript**.

</details>

## Develop

- [Local development](DEVELOPMENT.md#local-development)
- [Context and task API](DEVELOPMENT.md#context-and-task-api)
- [Remote MCP](DEVELOPMENT.md#remote-mcp)
- [Deployment](DEVELOPMENT.md#vercel)
- [Roadmap](IMPLEMENTATION_PLAN.md)
