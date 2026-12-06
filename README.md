# Klados

**Give your coding agent the context your team already has.**

Ask why an API changed, see what depends on it, and hand off the next step with the decision and code references attached. Klados connects team findings, tasks, and Graphify’s code maps to the editor you already use.

[Open Klados ↗](https://klados-web.vercel.app) · [Connect your editor](#connect-your-editor) · [Run locally](https://github.com/vvasa33/Klados/blob/27ad8f704fed477fc7c10df20fbf24afdbbeb0af/README.md#local-development)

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

[Claude Code setup](https://github.com/vvasa33/Klados/blob/27ad8f704fed477fc7c10df20fbf24afdbbeb0af/README.md#claude-code) · [Connection troubleshooting](https://github.com/vvasa33/Klados/blob/27ad8f704fed477fc7c10df20fbf24afdbbeb0af/README.md#troubleshooting)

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

## Develop Klados

[Local setup](https://github.com/vvasa33/Klados/blob/27ad8f704fed477fc7c10df20fbf24afdbbeb0af/README.md#local-development) · [API reference](https://github.com/vvasa33/Klados/blob/27ad8f704fed477fc7c10df20fbf24afdbbeb0af/README.md#context-and-task-api) · [Deployment](https://github.com/vvasa33/Klados/blob/27ad8f704fed477fc7c10df20fbf24afdbbeb0af/README.md#vercel) · [Roadmap](IMPLEMENTATION_PLAN.md)
