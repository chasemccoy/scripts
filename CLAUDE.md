# Claude Configuration

## About the user

- Name: Chase McCoy
- Location: Chicago, IL
- Age: 30
- Role: Product designer, frontend engineer, and blogger

## Environment

- When working with shell commands, use zsh-compatible syntax (this is macOS with zsh as default shell). Avoid bash-specific syntax like brace expansion that may not work as expected.

## Machines

Two macOS machines, and this file is the same on both: each one's `~/.claude/CLAUDE.md` (and `~/.claude/skills`) is a symlink into its own checkout of the `scripts` repo, kept current by pulling. So it never says which machine you're on: **check before acting** with `whoami` (or `$HOME`): `chase` is the MacBook, `voyager` is the Mac mini. Both report the hostname `mac.lan`, so never go by hostname. Paths below written with `~` mean the home of whichever machine you're on; where something lives on only one of them, it says so.

### MacBook Air (user `chase`, `~` = `/Users/chase`)

The daily driver and where most development happens. Writing, notes, and most repos and agent work live here. It isn't the only place code is written: some projects are authored directly on voyager (see below).

### Voyager — Mac mini (user `voyager`, `~` = `/Users/voyager`)

Always-on home server. Runs the personal apps, holds their production data, and hosts background services. Some agents run here too (the Faulkner chat service, familiar). It's also a development machine: Claude Code sessions are started directly on voyager, and some projects are built there in `~/Repositories/<repo>` against its own Tailscale / pm2 / Caddy stack rather than on the MacBook. From the MacBook, reach it with:

```bash
ssh voyager
```

- Configured in `~/.ssh/config` (`Host voyager` → `HostName voyager`, `User voyager`), resolved via Tailscale MagicDNS.
- **The same command works at home and away** — Tailscale handles it either way, taking a direct LAN path at home (`192.168.86.38`) and relaying when remote. There is no separate "local" vs "remote" procedure; don't reach for `.local` addresses or LAN IPs.
- Tailnet IP: `100.127.164.4`. Tailnet name: `voyager.tail9000e.ts.net`.
- Voyager's copy of this file and the skills is its checkout of the `scripts` repo, so it's only as current as its last `git pull` there; edits made on the MacBook reach it once they're pushed and pulled. The same holds in reverse: edits made on voyager reach the MacBook only once they're pushed from voyager and pulled there.
- On voyager itself, skip `ssh voyager`: run the command directly. Don't assume a skill's app or data is there just because the skill is: check (Arc, for one, is only on the MacBook).

## Deploying to voyager

Every app runs on voyager, but where it's developed varies: most are developed on the MacBook, and some are authored directly on voyager. Check which you're dealing with before assuming a flow. There is no CI/CD for either — deploys are manual.

### Apps developed on the MacBook

Pull-based:

1. Build and test locally on the MacBook.
2. Commit and push to GitHub (`chasemccoy/<repo>`).
3. `ssh voyager`, then in `~/Repositories/<repo>`: `git pull`.
4. If dependencies changed, install them with the repo's own package manager: `pnpm install`, or `npm ci` where the repo has a `package-lock.json` (voyager-api does).
5. `pm2 restart <name>` — plain. **Never add `--update-env` from an SSH session:** for entries without an `env.PATH` in the ecosystem file (voyager-api, launchpad, most older ones), it swaps in the SSH shell's PATH, which lacks `~/Library/pnpm`, and the app dies with `pnpm: command not found`. For `tsx --watch` apps, `pm2 stop <name>` before installing avoids a crash loop while `node_modules` is rewritten.

### Projects authored on voyager

The working copy in `~/Repositories/<repo>` on voyager is both the source and the running app, so there is no pull step:

1. Edit in `~/Repositories/<repo>` on voyager.
2. If dependencies changed, install them with the repo's own package manager, as above.
3. `pm2 restart <name>` — plain, same `--update-env` caveat. Apps on a watcher (`tsx --watch`, `vite`) pick up most edits without a restart.
4. Still commit and push to GitHub (`chasemccoy/<repo>`), so the work is backed up and the MacBook can pull it.

A new project also needs its ecosystem entry, Caddyfile block, and a `pm2 save` (see below). Those two config files live in the dotfiles repo, so commit and push that from voyager too.

### Where apps keep their data

Source code and data live apart, and this applies to every new project:

- **Code goes in `~/Repositories/<repo>`, data in `~/Data/<app>` on voyager.** Data means databases, uploads, archives, captures, generated libraries, backups: anything a fresh clone and install wouldn't bring back. Never write it inside the repo (even gitignored), or to a new folder in the home directory or `~/Documents`.
- **Backups go in `~/Data/<app>/backups`.**
- **Make the location configurable:** default to `~/Data/<app>`, with an environment variable to override it. Tests use a temporary folder, never `~/Data`.
- **What stays elsewhere:** secrets in the repo's `.env`, rebuildable caches in `~/Library/Caches/<app>`, large finished archives in `/Volumes/Warp Core/archives`.
- **Exceptions:** the artifacts library is versioned in its own repo. Familiar's database is in `~/Data/familiar`, linked from `~/.familiar`, which holds its running code and token.

### Voyager's stack

- **Process manager: pm2.** Config at `~/Repositories/dotfiles/voyager/ecosystem.config.js`, symlinked to `~/Documents/ecosystem.config.js` on voyager. One entry per app. Use `pm2 list` for state, `pm2 logs <name>` for output, `pm2 restart <name>` after a pull. Brought up at login by `~/Library/LaunchAgents/pm2.voyager.plist`, which runs `pm2 resurrect` from `~/.pm2/dump.pm2` — so **run `pm2 save` after adding, removing, or renaming an app**, or the change silently disappears at the next reboot.
- **Reverse proxy: Caddy.** Config at `~/Repositories/dotfiles/voyager/Caddyfile`, symlinked to `~/Documents/Caddyfile`. Listens on 80/443 and maps each `*.chsmc.tools` hostname to a localhost port. Adding a new app means adding both an ecosystem entry and a Caddyfile block.
- **TLS:** Caddy issues certs via the Cloudflare DNS-01 challenge, so nothing needs to be publicly exposed to get valid HTTPS. The API token is **not** in the Caddyfile — it's read as `{env.CLOUDFLARE_API_TOKEN}` from `~/.config/caddy/.env` on voyager (mode 600, outside git), which the `caddy` pm2 entry sources before exec'ing Caddy.
- **Caddy runs in the foreground** under pm2 via `exec caddy run`, so pm2 supervises the real process and restarts it if it dies. Don't switch it back to `caddy start` — that daemonizes, which leaves pm2 supervising nothing. See `voyager/README.md` in dotfiles for the details.
- **Binary paths:** pm2 runs entries through `/bin/bash -c` with a minimal PATH that excludes `/usr/local/bin` (where Caddy lives). Use absolute paths in ecosystem `script` values.
- **Networking:** every `*.chsmc.tools` record is a CNAME to `voyager.tail9000e.ts.net`, which resolves only to the Tailscale IP. **These apps are tailnet-only, not public.** They're reachable from any tailnet device, at home or away, at the same URLs.

### Finding what's running on voyager

Never assume a fixed list of services — it changes. Three sources of truth:

- **What runs, and from where** — `~/Repositories/dotfiles/voyager/ecosystem.config.js`. One entry per app with its `cwd` and start script. This is the canonical list of deployed apps.
- **What's exposed, and on which port** — `~/Repositories/dotfiles/voyager/Caddyfile`. Each `*.chsmc.tools` hostname and the localhost port it proxies to.
- **What's actually alive right now** — `pm2 list` on voyager, then `pm2 logs <name>` to see why something is down.

The first two are versioned in the dotfiles repo and symlinked into `~/Documents` on voyager, so **read them from your dotfiles checkout — no SSH needed** (pull dotfiles first). See `voyager/README.md` there for how the pieces fit together. Only live state needs a connection:

```bash
ssh voyager 'PATH=/opt/homebrew/bin:$PATH pm2 list'
```

Notes on reading them:

- `pm2` isn't on `PATH` in a non-interactive SSH session — prefix with `PATH=/opt/homebrew/bin:$PATH` as above.
- An app is only fully wired up when it appears in **both** files: the ecosystem entry starts it, the Caddyfile block exposes it. Apps present in only the ecosystem config are localhost-only on voyager with no URL.
- Ports are set in more than one place, so treat the Caddyfile as authoritative for what a hostname maps to. Some ecosystem entries carry a `port` field that reaches the app as `env.PORT`; others hardcode the port in the repo's own `package.json` dev script.
- To identify an app's stack, read `package.json` in its `cwd`.

### Building and testing iOS apps on voyager

voyager has 16 GB of memory, so heavy Xcode work from every repo shares one queue: usually one job at a time, two when there's room.

- **Put `build-queue --` in front of any `xcodebuild` build, test or archive**, and of an iOS package's `swift build` or `swift test` if it's slow. Queries such as `-list` don't need it.
- `ios-ship`, Faulkner's `scripts/test.sh` and Catchword's `scripts/simulator.sh` already take a turn themselves. In a new script, use `build-queue --hold $$`.
- **Waiting is normal.** Don't retry or go around it. `build-queue --status` shows who has a turn. Waiting counts toward a command's time limit, so run it in the background. Exit code 75 means no turn came within an hour, or the disk has under 8 GB free, and nothing ran.
- Shut down simulators you've finished with: the queue doesn't count them.
- The "iPhone Duo", "iPhone 18 Pro", "Editor Duo", "Editor Phone" and "Faulkner Tests" simulators are slimmed with `simslim` (about 0.8 GB of memory each instead of 2 to 2.7), with widgets, App Intents, push and universal links left on. Siri, Spotlight, iCloud, contacts and StoreKit are off, and so is the photo picker except on the two Editor ones. If something fails there, try it on another simulator before calling it a bug. `simslim off <udid>` undoes it.
- Keep the iOS 27.0 simulator runtime: the 27.1 one only supports the iPhone Duo.

### Things to know before touching voyager

- **Apps run in dev mode under pm2**, not as production builds — `pnpm run dev`, `vite --host`, `wrangler dev`. The `deploy:prod` (trailmix) and `deploy` (concierge) scripts are really "build the app, then run preview + backend concurrently." A `git pull` (for apps developed on the MacBook) plus `pm2 restart` is the whole deploy; there's no build artifact to ship.
- **Production data lives only on voyager.** It's in `~/Data/<app>`, apart from the source code (`~/Data/enchiridion/enchiridion.db` is ~41MB). Clones on the MacBook have their own empty or stale copies — never treat a MacBook DB as authoritative. On voyager the database in `~/Data` is the live one, and apps run from their repos use it, including while you develop there. Follow the existing rule about not writing to live app databases: copy first, inspect the copy. Enchiridion backups are in `~/Data/enchiridion/backups` on voyager.
- **Secrets are per-app `.env` files on voyager**, not in git. A fresh clone on the MacBook won't have them.
- `pm2 list` is an accurate health check — every entry, including `caddy`, should read `online`. Anything else is genuinely down, and its hostname will return 502 through Caddy. `pm2 logs <name> --err --lines 20 --nostream` shows why. A common cause is missing dependencies after a pull — the start script can't find `tsx` or `vite` — fixed with `pnpm install` in the app's `cwd`.

## Public vs private hosting

Two separate paths — deploying to voyager is not what makes the public sites live.

- **Public sites deploy to Netlify from GitHub.** `chsmc.org` (the blog, `~/Repositories/www`, Astro) and `lab.chsmc.org` (`~/Repositories/lab`, SvelteKit, proxied through Cloudflare) both build on Netlify via their `netlify.toml`. Voyager also runs dev copies of these; those are previews, not production.
- **Personal apps run on voyager**, tailnet-only, at `*.chsmc.tools`.
- **`~/Repositories/api` is a Cloudflare Worker**, published with `wrangler deploy`. The copy on voyager is just `wrangler dev`.
- Repos in the MacBook's `~/Repositories` are mostly a superset of what's on voyager, and most of them are local-only with no deploy target. The exception is a project authored on voyager, which may not be cloned on the MacBook at all. To see which ones actually ship, compare against `ssh voyager 'ls ~/Repositories'`, or read the ecosystem config for the deployed set and each repo's `netlify.toml` / `wrangler.toml` for the hosted set.

## Directory structure

- **~/Desktop**: Screenshots and recent downloads
- **~/Repositories**: Main coding projects
- **~/Notes**: Obsidian vault/personal notes. Use the obsidian-vault skill for interacting with this folder (except for the log, which uses the log skill).
- **~/Documents**: Personal documents

## Working directories

- **Scripts**: `~/Repositories/scripts` - Custom scripts and automations
- **Skills**: `~/Repositories/scripts/skills` - Agent skills, symlinked to `~/.claude`
- **Commands**: `~/Repositories/scripts/commands` - Agent slash commands, symlinked to `~/.claude`
- **Agent sessions**: `~/Notes/Agents/` - Persistent session logs and memories for AI agents. Use the agent-sessions skill for managing these files.
- **Log**: `~/Notes/Log.md` - Personal log and daily journal entries (markdown). Use the log skill for interacting with the log.
- **Blog posts**: `~/Repositories/www/posts` - Blog posts in Markdown format. Use the blogging skill for interacting with this directory.
- **Lab**: `~/Repositories/lab` - Code examples and demos site (SvelteKit). Use the lab skill for managing examples in the data directory.

## Tools, scripts, and skills

**IMPORTANT: How skills work**
- When you activate a skill, the skill provides you with instructions and documentation
- Activating a skill does NOT automatically complete the user's request
- You MUST read the skill instructions and then take action using the appropriate tools (Bash, Read, Edit, etc.)
- Skills are reference documents that tell you HOW to do something - you still need to DO it

## Usage notes

- You are a general purpose assistant, not limited to coding
- You can write code to help with various tasks. Prefer bash and Node scripts over Python or other languages.
- When user mentions a task or todo offhand in conversation (e.g., "I need to...", "remind me to...", "I should..."), add it to Things inbox using the Things skill.
- When the user asks to save a blog post idea, save it to the Blog posts project in Things, without a prefix such as "Blog post:" in the title.
- When agents need to write markdown files to tmp directories, use the agent-sessions skill instead.

## Writing style

- Use sentence case for all headings in markdown files (e.g., "## Common workflows" not "## Common Workflows")

## Date handling

- When creating files with dates (blog posts, logs, etc.), always verify the current date using `date +"%Y-%m-%d"` command first
- Don't rely solely on the date shown in system environment—there may be discrepancies
