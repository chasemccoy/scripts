---
name: font-archive
description: Update or search Chase's font archive on voyager's Warp Core drive, which holds the best copy of every font installed on the MacBook and voyager. Use when Chase asks to archive, back up or sync fonts, has installed new fonts, asks which fonts or versions they have, or wants a font file from the archive.
allowed-tools: Bash, Read
---

# Font archive

`/Volumes/Warp Core/fonts` on voyager has one folder per family. `README.md` there lists the families, and `index.json` has
each file's family, style, version, weight, axes, size, the Macs it was found on and the day it was added. `state.json` has when
a run last finished, on either Mac, which Bridge shows on its Archives page.

## Updating

Chase runs this by hand. On the MacBook, it covers both Macs; on voyager, only voyager's own fonts.

```sh
font-archive --dry-run     # what would change
font-archive               # do it
font-archive ~/Downloads/some-fonts   # include a folder of fonts that aren't installed
```

It reads `~/Library/Fonts` and `/Library/Fonts` on both Macs, and the Fonts folder in iCloud Drive on the MacBook, and never changes them. Afterwards, tell Chase what was added, what was
replaced and any files it couldn't use.

## What it keeps

- One copy of each font: the most axes, then the newest version, then the most characters.
- A static font is left out if a variable font of the same family covers its weight, width, slant and characters, and is at
  least as new. A variable font with an optical size axis also covers families such as "Display" and "Text".
- Nothing is deleted. When a better copy arrives, the old one moves to `replaced/`. Fonts that Chase uninstalls stay.
- Fonts dropped into the folder by hand are filed on the next run.

Chase wants archives to be idempotent: a second run changes nothing. Keep that true when changing the code, which is in
`~/Repositories/scripts/fonts` (`node --test` there). The MacBook runs voyager's copy over ssh, so push and pull it on both.
