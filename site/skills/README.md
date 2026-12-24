# Skills

A skill is a folder with a `SKILL.md` file: step-by-step instructions an AI agent follows to do one job in this repo
the house way. The file starts with a short frontmatter block (`name` and `description`) that tells an agent when the
skill applies, followed by the instructions in plain Markdown.

## Skills in this repo

| Skill | What it does |
| --- | --- |
| [add-belgian-tool](add-belgian-tool/SKILL.md) | Adds one Belgian provider end to end: checks whether an official MCP server already exists, reads the vendor's official API docs, decides between a server, a guide or a directory entry, builds a server from [templates/server](../templates/server), tests it offline, runs a separate verification pass, updates the catalogue and opens a pull request. |

The skill works together with [templates/server](../templates/server), a small working package for an imaginary
API-key provider. Every place a builder must change is marked `TEMPLATE:`.

## Use a skill in Claude Code

Claude Code loads skills from a `.claude/skills/` folder, either in the project you work in or in your home folder.
Copy the skill's folder there:

```bash
# for this repo only
mkdir -p .claude/skills && cp -R skills/add-belgian-tool .claude/skills/

# or for every project on this machine
mkdir -p ~/.claude/skills && cp -R skills/add-belgian-tool ~/.claude/skills/
```

Start a new Claude Code session in the repo. Claude picks the skill up by its description when you ask something like
"add Accountable to belgian-mcp", or you can call it by name with `/add-belgian-tool`.

## Use a skill with any other agent

A `SKILL.md` is plain instructions; nothing in it depends on Claude. With Cursor, Codex, Copilot, Gemini or your own
agent, give it the file as context and ask it to follow the steps, for example:

> Read skills/add-belgian-tool/SKILL.md in this repo and follow it to add Robaws.

Agents that read `AGENTS.md` at the repo root can also be pointed at this folder from there. The commands inside the
skill (typecheck, tests, `npm run catalogue`) are ordinary shell commands and work the same for every agent.
