# Klados interface handoff

This folder is the agent-facing export of the Klados product UI. Implement it in `apps/web` (Next.js, React, Tailwind). Read `screens.json` for structure and copy, `tokens.json` for color, type, and size, and the PNGs in `screens/` for spacing and alignment.

The source file is [Klados in Figma](https://www.figma.com/design/qXzUGjwYji0zTtRmzEkCcu/Klados).

## How to use this

1. Read `screens.json` before writing layout code.
2. Match copy, people, statuses, and branches exactly.
3. Use the screenshot when a spacing or alignment question is not in the JSON.
4. Keep the two visual systems separate. Desktop is the dark Fira Sans workspace. Mobile is Material 3.
5. Do not add Approve or Reject controls. Those were removed from the task cards.

## Screens

| Surface | Frame | Image |
| --- | --- | --- |
| Desktop, home | `11:139` | `screens/desktop-home.png` |
| Desktop, task | `50:565` | `screens/desktop-task.png` |
| Desktop, Klados MCP | `39:522` | `screens/desktop-klados-mcp.png` |
| Mobile, Chat | `30:639` | `screens/mobile-chat.png` |
| Mobile, Agents | `30:847` | `screens/mobile-agents.png` |
| Mobile, Tasks | `30:1010` | `screens/mobile-tasks.png` |
| Mobile, Forest | `30:1200` | `screens/mobile-forest.png` |

Desktop is a 1920 by 1080 workspace. The home column has an Organization dropdown, a Project dropdown, Shadow, Forest, the task list, then clickable integration rows. Shadow, Forest, Klados, and GitHub each have a leading icon. Klados opens the setup and health page. Opening a task replaces the workspace with that task: Session checks shows Harbor's change, the people, the nodes it touches, and a Sources list. Sources are the Google Meet where it was described, a Slack tweak, the GitHub branch, and the Jira ticket. Mobile is four 412 by 892 phones that share a Material app bar and a bottom navigation bar.
