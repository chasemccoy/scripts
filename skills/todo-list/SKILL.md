---
name: todo-list
description: Manage tasks and projects in the Things todo app. Use when user asks to add, find, search, complete, reschedule, delete, or list tasks, projects, areas, or tags.
allowed-tools: Bash(things-mcp:*), mcp__things__FindItems, mcp__things__GetListContents, mcp__things__CreateOrUpdateItems, mcp__things__ReorderItems, mcp__things__DuplicateItems
---

# Task management

Chase keeps tasks and projects in Things. Work with it only through its official MCP server, which goes through the app. Never read or write Things' database, and don't use unofficial Things tools: Cultured Code warns that both can damage the data on every device.

## How to call it

**In Claude Code**, use the `things` MCP server's tools (`mcp__things__FindItems` and so on; load them with ToolSearch if they're deferred). Their descriptions cover the details.

**Anywhere else** (familiar, scripts, or a session without those tools), run `things-mcp`, which calls the same tools and prints JSON:

```bash
things-mcp GetListContents '{"list":"today"}'
things-mcp GetListContents '{"list":{"type":"project","id":"<id>"}}' --all
things-mcp FindItems '{"title":"passport"}'
things-mcp FindItems '{"completion-date":{"from":"2026-12-01"}}' --all
things-mcp CreateOrUpdateItems '{"items":[{"type":"to-do","attributes":{"title":"Call the dentist","when":"2026-12-21@09:00"}}]}'
things-mcp CreateOrUpdateItems '{"items":[{"type":"to-do","operation":"update","id":"<id>","attributes":{"completed":true}}]}'
things-mcp tools CreateOrUpdateItems
```

- `--all` fetches every page of a long list.
- `things-mcp tools` lists the tools, and `things-mcp tools <name>` prints one tool's full description and input.
- For text with quotes in it, pass `-` and send the JSON on stdin.
- If it isn't on the PATH, it's `~/Repositories/scripts/bin/things-mcp`.

**`FindItems` also finds things in the Trash** when searching by title, deadline or date. Skip results with `"trashed": true`, and to-dos whose project (`list-id`) is trashed. `GetListContents` leaves them out, so prefer it when a built-in list answers the question.

Built-in lists: `inbox`, `today`, `tomorrow`, `upcoming`, `anytime`, `someday`, `deadlines`, `logbook`, `all-projects`, `repeating`, `sidebar`, `tags`.

## Adding tasks

- Everything is addressed by ID. To add to a project, area or heading, find it first with `FindItems` and pass its ID as `list-id` or `heading-id`.
- **Match the project Chase names against the real ones.** Project names often start with an emoji. Use an exact or obvious match, ask when it's unclear, and don't create a project without being asked.
- With no project mentioned, suggest one only if the fit is obvious; otherwise add it to the Inbox by leaving out `when`, `list-id` and `heading-id`.
- `when` is the day to do it, as a date (today's date for Today), `evening`, `anytime` or `someday`. Add `@hh:mm` for a reminder at a time. `deadline` is the day it's due. Check today's date with `date` first.
- Tags have to exist already; don't invent them.
- Say where each task went.

### Shopping and groceries

- Each item is its own to-do in the **🛒 Shopping** project, never one combined task: "milk, bread, eggs" is three.
- Food, drink, toiletries and cleaning supplies go under the **Groceries** heading, and everything else under **Misc.**
- Read the project first and skip anything already open there.

### Blog post ideas

They go in the **✍️ Blog posts** project, titled with just the idea.

## Changing and deleting

- Update by ID. If several to-dos match the description, ask which one.
- **To delete, move to the Trash**: update the item with `"trashed": true`. `DeleteItems` can't be undone, so use it only when Chase asks for something to be deleted permanently.
- `CreateOrUpdateItems` and `DeleteItems` take `"dryRun": true`, which shows what a call would change. Use it before changing a whole project, area or tag, and tell Chase about any other items it affects.

## Linking to a task

`things:///show?id=<id>` opens a to-do or project in Things on any device.
