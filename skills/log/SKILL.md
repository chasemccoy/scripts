---
name: log
description: Manage personal log entries. Use when user asks to create, edit, delete, or organize log entries. You MUST use this skill when asked about the log or log entries.
version: 2.0.0
allowed-tools: Read, Edit, Grep, Bash
---

# Personal log management

The Log is `~/Notes/Log.md`, a running markdown file of daily entries and quick captures. Obsidian Sync carries every write to every device within seconds, so be deliberate.

**Add entries with the `logbook` command, never by hand.** It's the shared implementation of the format (also used by Daybook, voyager-api and Raycast): it finds or creates today's section, nests multi-line text correctly, and writes atomically without clobbering an edit in progress.

## Adding entries

```bash
logbook add "Finished the draft of [[Some Note]]"
```

- Text goes to the **top** of today's section, creating `## <Weekday>, <Month> <day>` at the top of the file if today has no section yet. Don't compute dates yourself.
- Multiple arguments are joined with spaces. Text starting with `- ` is fine as an argument.
- For multi-line text, or anything with quotes, backticks or `$`, pass it on stdin with a quoted heredoc:

```bash
logbook add <<'EOF'
[An article](https://example.com) by [[Author Name]]
	- What stood out
	- A second thought
EOF
```

How multi-line text is shaped:
- Explicit structure is respected: lines starting with `- ` are separate entries, and tab-indented lines nest under the line above.
- Plain lines with no markers or indentation become **one** entry, the first line on top and the rest nested under it.
- Blank lines are dropped. Existing markers are never doubled.

`logbook add --dedupe "[[Note]]"` does nothing if today already has that exact bullet.

If `logbook` isn't on `PATH`, run `~/Repositories/logbook/bin/logbook`.

## Reading

```bash
logbook today              # today's section (prints nothing if today has no entries yet)
logbook show --days 7      # the newest 7 day sections, exactly as in the file
logbook show --json        # parsed: [{ header, entries: [{ lines: [{ depth, hasBullet, text }] }] }]
grep -n -i "keyword" ~/Notes/Log.md
```

## Format

```markdown
--- 
## Wednesday, November 5
- Newest entry today
	- A nested line (tab-indented)
- Earlier entry today

## Tuesday, November 4
- Entry from yesterday
```

- Line 1 is `--- ` with a trailing space. Never touch it.
- Day headers: `## Weekday, Month Day`, with no year and no leading zero. Some older headers end with a stray space; leave them.
- Newest day at the top. Entries sit directly under their header with no blank line; one blank line separates days.
- Entries are `- ` list items. Children are indented with **tabs**. Some entries use Obsidian's `\t - ` variant; leave those as they are.
- Entries are brief. Wikilinks `[[Note Name]]` connect to other notes; inline tags go in parentheses, e.g. `([[Tag1]], [[Tag2]])`.
- The file covers the current year; past years are archived in `Slipbox/`.

## Editing or deleting existing entries

`logbook` only adds. To change or remove an entry, use the Edit tool on `~/Notes/Log.md`:

- Read the lines first and copy the exact text, including tabs and trailing spaces.
- Match the smallest unique string: the entry line itself, not the header and never the `--- ` line.
- Keep tabs as tabs. Don't leave a blank line between a header and its first entry.
- If you delete a day's last entry, delete its header and one of the blank lines around it too.
