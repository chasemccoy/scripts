---
name: obsidian-vault
description: Manage Obsidian vault Markdown notes with frontmatter and wikilinks. Use when user asks to create, edit, delete, or organize Obsidian notes, or to add items to one of their lists (films, albums, meals, …) (excluding log entries, which are handled by the log skill).
version: 2.1.0
allowed-tools: Read, Edit, Write, Grep, Glob, Bash
---

# Obsidian Vault Management

**IMPORTANT**: This skill provides context and guidelines only. After invoking this skill, you MUST use the standard tools (Write, Edit, Read, Bash) to actually perform operations. The skill does not execute operations automatically.

## Vault setup

**VAULT PATH**: `~/Notes`

**LOG HANDLING**: Log.md and log entries are managed by the dedicated `log` skill, not this skill.

**Folder structure:**
- **@Inbox**: Quick captures and unsorted notes. Unless specified, new notes should be placed in this folder.
- **Agents**: Agent session logs and memories — managed by the agent-sessions skill, not this skill
- **Clippings**: Full articles saved with the Obsidian web clipper (frontmatter: title, source, author, created, tags)
- **Journal**: ARCHIVED — per-day notes from 2019–2024, superseded by Log.md. Never add new notes here.
- **Library**: Catalog of physical books and media, one note per item with rich frontmatter (title, authors, isbn, cover, pages, acquired). Follow the existing schema exactly when adding entries.
- **Projects**: Active projects (must have `description` frontmatter; archive completed to `Projects/Archive/`)
- **Readwise**: Auto-synced highlights - don't manually edit
- **Slipbox**: Permanent notes and knowledge base. Largely historical — includes many empty stub notes created as wikilink targets. Also holds past-year log archives (`2023 log.md`, `2024 log.md`, `2025 log.md`).
- **Templates**: Obsidian templates (`New note template` is applied via `obsidian create`)
- **Writing**: DORMANT — long-form drafts through 2024. Blog drafting now happens in `~/Repositories/www/posts` via the blogging skill; don't start new drafts here.
- **assets**: All images and attachments

The vault root also holds `Log.md` (log skill only), several `.base` map/table views, and `.canvas` maps — leave these to their owning workflows.

## Obsidian CLI

The `obsidian` CLI provides vault-aware operations and requires Obsidian to be running. **Prefer the CLI over direct file manipulation** for read, create, append, delete, move, and rename operations, as it respects Obsidian's index and link graph.

**Syntax notes:**
- Parameters use `=` notation: `obsidian read file="My Note"`
- `file=<name>` resolves by wikilink-style name (fuzzy); `path=<path>` is exact vault path
- Quote values containing spaces
- Use `\n` for newlines and `\t` for tabs in content values
- Target a specific vault with `vault=Notes` as first parameter (usually not needed)

### Key commands

**Reading and writing:**
```bash
obsidian read file="Note Name"                          # Read note by name
obsidian create name="Note Name" template="New note template" content="..."  # Create a note
obsidian append file="Note Name" content="New line"     # Append content
obsidian prepend file="Note Name" content="New line"    # Prepend content
```

**File management:**
```bash
obsidian delete file="Note Name"                        # Move to trash
obsidian delete file="Note Name" permanent              # Delete permanently
obsidian move file="Note Name" to="Folder/"             # Move to folder
obsidian rename file="Note Name" name="New Name"        # Rename note
obsidian files folder="@Inbox"                          # List files in folder
```

**Search:**
```bash
obsidian search query="search term"                     # Full-text search
obsidian search query="term" path="Slipbox" limit=10    # Scoped search
obsidian search:context query="term"                    # Search with line context
```

**Links and graph:**
```bash
obsidian backlinks file="Note Name"                     # List backlinks
obsidian links file="Note Name"                         # List outgoing links
obsidian orphans                                        # Files with no incoming links
obsidian deadends                                       # Files with no outgoing links
obsidian unresolved                                     # Unresolved wikilinks
```

**Properties/frontmatter:**
```bash
obsidian property:set name="status" value="done" file="Note Name"
obsidian property:read name="status" file="Note Name"
obsidian property:remove name="status" file="Note Name"
obsidian properties file="Note Name"                    # List all properties
```

**Tasks:**
```bash
obsidian tasks todo                                     # List incomplete tasks
obsidian tasks done                                     # List completed tasks
obsidian task file="Note Name" line=5 toggle            # Toggle task at line
```

**Tags:**
```bash
obsidian tags counts sort=count                         # Tags with counts
obsidian tags file="Note Name"                          # Tags in a file
```

## Writing conventions

### Voice and perspective

**CRITICAL: All notes must be written from Chase's first-person perspective.**

When creating or editing notes:
- Write as if Chase is writing for himself
- Use first person ("I", "my", "me")
- Adopt Chase's voice and thinking style
- Notes are personal knowledge, not documentation written about Chase
- Example: "I think this approach..." NOT "Chase thinks this approach..."
- Example: "This reminds me of..." NOT "This might remind the user of..."

These are personal notes in Chase's vault, not third-party documentation.

### File naming

- **Use sentence case**: Capitalize only the first word (e.g., `Meeting notes.md`, `Claude code productivity skill.md`)
- Descriptive names with spaces
- Avoid special characters: `# | ^ : %% [[ ]]`
- Filename IS the title (don't repeat in file)

### Formatting

- **No blank lines after headings**: Content should start immediately on the next line after a heading
  ```markdown
  ## Heading
  Content starts here immediately.

  - Or lists start immediately
  - Like this
  ```

## Markdown syntax

### Frontmatter

Optional metadata at the top of notes, enclosed in `---`:

```markdown
---
created: YYYY-MM-DD HH:mm
tags: [tag1, tag2]
aliases: [Alternative Name]
---

Content starts here.
```

**Rules:**
- Must be at the very top of the file
- Common fields: `created`, `description`, `tags`, `aliases`
- Notes in the Projects directory must have a `description` frontmatter field
- Preserve existing frontmatter unless asked to modify
- **No `title` property or `# Title` header** - filename IS the title

### Wikilinks

Syntax for internal links:

```markdown
[[Note Name]]                    # Link to another note
[[Note Name|Display Text]]       # Custom display text
[[Note Name#Heading]]           # Link to specific heading
[[Folder/Note Name]]            # Link to note in subfolder
![[Note Name]]                  # Embed the entire note
![[Image.png]]                  # Embed an image
![[Image.png|300]]              # Embed with width (in pixels)
```

### Tags

**Prefer wikilinks over tags.** Use tags sparingly:

- Tags: Status (`draft`), broad categorization, auto-generated (Readwise)
- Wikilinks: Concepts, people, topics, relationships between ideas
- Syntax: `tags: [tag1, tag2]` in frontmatter
- Keep taxonomy flat and minimal

### Embedding tweets

**ALWAYS embed tweets** using markdown image syntax:

```markdown
![](https://x.com/username/status/1234567890)
```

This works without any text - just the URL in image syntax. The Obsidian tweet embed plugin will render it properly.

### Images and attachments

**Storage**: `~/Notes/assets/` (flat structure)

**Embedding** (prefer wikilink syntax):
```markdown
![[image.png]]          # Embed
![[image.png|400]]      # With width
```

**Adding images**:
```bash
cp /path/to/image.jpg ~/Notes/assets/descriptive-name.jpg
```

## Core operations

### Searching

Use **arrowhead** for hybrid FTS + semantic search (preferred for discovery):

```bash
arrowhead search hybrid "query"          # Recommended for discovery
arrowhead search fts "query"             # Full-text only
arrowhead graph orphans                  # Find disconnected notes
arrowhead graph backlinks "note-title"   # Find backlinks
arrowhead notes list                     # List all notes
```

Options: `--limit N`, `--format [paths|ids|json]`

Use **obsidian CLI** for targeted text search:

```bash
obsidian search query="search term" limit=10
obsidian search:context query="term"     # With surrounding context
obsidian backlinks file="Note Name"      # Backlinks via vault graph
```

### Creating notes

**Preferred**: Use the obsidian CLI (requires Obsidian running). **Always include `template="New note template"`**:
```bash
obsidian create name="Note Name" path="@Inbox/Note Name.md" template="New note template" content="Content here."
```

**Fallback**: Use **Write** tool directly: `~/Notes/@Inbox/Note Name.md`

```markdown
---
created: YYYY-MM-DD HH:mm
---

Content starts here.
```

Pattern: vault_path + optional_subfolder + filename.md

**CRITICAL: Auto-linking existing notes**
- Before creating any note, search for potential wikilink targets using arrowhead or obsidian CLI
- When writing content that mentions other note names, ALWAYS wikilink them using `[[Note Name]]` syntax
- Search for partial matches: if content mentions "Toyama", search for notes containing "Toyama"
- Example workflow:
  1. Draft note content
  2. Run `arrowhead search fts "keyword"` or `obsidian search query="keyword"` for each potential note reference
  3. Add wikilinks for any matches found
  4. Write the note with all wikilinks included

### Editing notes

1. **Read** the note first (via `obsidian read file="Note Name"` or Read tool)
2. **Edit** with `old_string`/`new_string`, or use `obsidian append` / `obsidian prepend` for additions
3. Preserve frontmatter unless asked to modify

### List notes

A **list note** is any note whose frontmatter `tags` include `lists` (`tags: [lists]`, or a YAML `- lists` item): Films, TV shows, Albums, Meals, Wishlist, and so on. **Add to them with `logbook`, never by hand or with `obsidian append`.** It's the shared implementation Daybook and voyager-api use, and it writes atomically without clobbering an edit in progress.

```bash
logbook lists                                    # every list note, with item counts
logbook list show films                          # a list's contents
logbook list add films --dedupe "Spirited Away"  # append; skip it if it's already there
logbook list add meals --dedupe <<'EOF'
Lasagna
Tacos
EOF
```

- List names are file names without `.md`, matched case-insensitively ("tv shows" finds `TV shows.md`). An unknown name fails; it never creates a note.
- Each non-blank line becomes one item. Markers and indentation in your text are stripped, so don't add `- `.
- Items go at the **end** of the note, with the marker the list already uses (`- `, `* `, or the next number). In a list with `##` sections (Meals, Goods and wares), that's the **last** section. If the item belongs in another section, use the Edit tool instead.
- Always pass `--dedupe` unless the user wants a duplicate. It skips items whose visible text already matches a top-level item, ignoring case and spacing, so "the shining" matches `- The Shining` and "Larry David" matches `- [[Larry David]]`.
- To reorder, edit, or remove items, use the Edit tool.

### Deleting notes

**Preferred** (moves to Obsidian trash):
```bash
obsidian delete file="Note Name"
```

Confirm with user first.

### Moving and renaming

```bash
obsidian move file="Note Name" to="Slipbox/"     # Move to folder
obsidian rename file="Note Name" name="New Name" # Rename
```

### Folder operations

```bash
obsidian folders                                  # List all folders
obsidian files folder="Projects"                  # Files in folder
mkdir -p "~/Notes/Projects/Project Name"          # Create folder
```

## Advanced features

### Obsidian URIs

**ALWAYS link note references in your output** using obsidian:// URIs:

```
[Note Name](obsidian://open?vault=Notes&file=Note%20Name)
[Folder Note](obsidian://open?vault=Notes&file=Slipbox/Note%20Name)
```

URL-encode spaces as `%20`.

### Obsidian Bases (map views)

Create `.base` files for map visualizations. Example structure:

```yaml
filters:
  and:
    - file.folder == "Slipbox/Japan"
properties:
  file.name:
    displayName: Place
  coordinates:
    displayName: Coordinates
views:
  - type: map
    name: Map
    markerCoordinatesField: coordinates
    center: "[35.57684, 140.3672]"
    defaultZoom: 4.8
    coordinates: note.coordinates
    markerIcon: note.icon
    markerColor: note.color
    mapHeight: 320
  - type: table
    name: Table
    order:
      - file.name
      - coordinates
      - color
      - icon
```

**Location note frontmatter:**
```yaml
coordinates: 32.7042, 131.3117  # Plain format (not array)
```

**Embed**: `![[BaseName.base#Map]]`

**Adding places to maps:**

When adding new locations to an existing map:

1. Create a new note in the mapped folder
2. Add frontmatter with:
   - `coordinates: lat, lon` (required)
3. The map automatically updates

## Important reminders

- Use absolute paths for all direct file operations
- UTF-8 encoding
- Frontmatter must start at first line
- **ALWAYS link note references in your output** using obsidian:// URIs
- Always add wikilinks in notes to cross-link to other relevant notes
- New notes are always added to the @Inbox folder unless otherwise specified
- Obsidian CLI requires Obsidian to be running; fall back to direct file tools if it's not
