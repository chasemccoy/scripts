# Scripts & AI configuration

Personal scripts, global utilities, and AI agent configuration for productivity and automation.

## What's here

This repository contains:

- **Claude configuration** - Settings, skills, and agent instructions
- **Global scripts** - Command-line utilities and automation
- **Skills** - Domain-specific knowledge and workflows for Claude Code

## Setup

Run the setup script to create symlinks from this repo to `~/.claude`:

```bash
cd ~/Repositories/scripts
./setup.sh
```

This creates:
- `~/.claude/CLAUDE.md` → `~/Repositories/scripts/CLAUDE.md`
- `~/.claude/skills/` → `~/Repositories/scripts/skills/`

Existing files are backed up automatically. It also links the scripts in `bin/` and sets up [Steno](https://github.com/chasemccoy/steno), so a new Mac's sessions are saved from the start.

## Claude configuration

### CLAUDE.md

Main configuration file (`CLAUDE.md`) defines:
- Directory structure and working directories
- Available skills and tools
- Usage notes and behavioral instructions
- Writing style preferences
- Date handling conventions

## Skills

Skills extend agent capabilities with specialized workflows and tool integrations. Each skill provides detailed instructions for interacting with specific systems or file formats.

#### 📝 Content and writing

- **[Blogging](./skills/blogging/)** - Manage blog posts in Markdown with frontmatter, style guide enforcement, and post organization.
- **[Log](./skills/log/)** - Daily journal entries in a single running Markdown file with chronological organization.

#### 🗂️ Knowledge management

- **[Obsidian Vault](./skills/obsidian-vault/)** - Comprehensive note management with frontmatter, wikilinks, semantic search via arrowhead CLI.
- **[Enchiridion](./skills/enchiridion/)** - SQLite-based knowledge repository for links, references, and research with linked records.
- **[Steno](./skills/steno/)** - Search every past Claude Code session, from all machines.
- **[Spotify archive](./skills/spotify-archive/)** - Keep a copy of a Spotify library as plain files, with the scripts in `spotify/`.
- **[Last.fm archive](./skills/lastfm-archive/)** - Keep a Last.fm listening history as plain files, from downloads added with `bin/lastfm-archive`.
- **[Font archive](./skills/font-archive/)** - Keep the best copy of every installed font on voyager's Warp Core drive with `bin/font-archive`.
- **[Website archive](./skills/website-archive/)** - Keep past versions of a website that open offline, from the Wayback Machine or from its source, with `bin/website-archive`.
- **[Apple Notes](./skills/apple-notes/)** - Interact with macOS Notes via AppleScript for search, creation, and editing.

#### ✅ Tasks and scheduling 

- **[Things](./skills/todo-list/)** - Manage tasks in Things 3 through its official MCP server, or `bin/things-mcp` where there is no MCP client.
- **[Calendar](./skills/calendar/)** - Access and manage macOS Calendar events via EventKit. View schedules, create events, properly handles recurring events.

#### 💻 Development

- **[Lab](./skills/lab/)** - Manage code examples and demos for SvelteKit-based examples site with auto-discovery.

#### 🐦 Social media

- **[Twitter](./skills/twitter/)** - Fetch tweet content from URLs without API authentication via public syndication endpoint.

## Repository structure

```
scripts/
├── CLAUDE.md          # Main configuration
├── setup.sh           # Setup script for symlinks
└── skills/            # Claude Code skills
    ├── apple-notes/
    ├── blogging/
    ├── calendar/
    ├── enchiridion/
    ├── lab/
    ├── log/
    ├── obsidian-vault/
    ├── things/
    └── twitter/
```