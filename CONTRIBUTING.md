# Contributing to Klados

Use Node 24, Git and Microsoft Edge. Run `npm ci` at the repository root and `npm run verify` before sending a pull request. Include a disposable fixture for Git changes and reproduce UI changes at desktop and mobile widths. Never attach your local session URL.

Local code lives in src. The hosted NestJS API lives in apps/api and uses the separate apps pnpm workspace. Its public sample uses fictional data only. Test changes without sending real prompts or customer repositories to an agent.

Good first contributions include graph resolution fixtures, keyboard navigation improvements and short examples of handoffs between different editors. Describe the workflow and expected behavior in the issue.
