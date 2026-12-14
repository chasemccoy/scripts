---
name: magpie
description: Add or revise a reference in Magpie, Chase's private lookbook of software aesthetics (~/Repositories/magpie on voyager, magpie.chsmc.tools). Use whenever Chase asks to add, capture, recapture, dissect or fix a reference of an app or site ("add Linear to magpie", "capture the Rex app and its UI", "add usgraphics.com as a reference, all the subpages", "the shadows aren't dissected", "there are issues with the page"), or to change how Magpie captures or shows references. Covers choosing the capture route (public site, logged-in app, bot-protected site, native Mac app), what to settle with Chase before starting, the quality gates a capture and its page must pass before reporting, and the report itself.
---

# Magpie references

Magpie captures how a piece of software looks and distils it into facets (color, type, surfaces, effects, …)
shown in the Folio at magpie.chsmc.tools/<slug>. The references are in `~/Data/magpie/library`, a git repo separate from the
code. The repo's `README.md` has the pipeline and the CLI, and its
`CLAUDE.md` has the rules and a long list of gotchas. Read both before working. This skill is the process around
them: the order to do things in and the checks that have to pass, learned from the first six references and
from what Chase sent back about them.

Magpie is authored on voyager. Check `whoami` first; on the MacBook, do the work over `ssh voyager` or tell
Chase it needs a session there. Desktop control and his Chrome act on the machine the session runs on.

## What a good first round looks like

Every round that needed a second pass failed one of these. They are the standard, in Chase's words where he
gave them:

1. **The captures show the software as he sees it.** The window in front, at the display's real density, with no
   capture artifacts. ("your screenshots seem to be of the unfocused window and maybe show some weird artifacts")
2. **Everything is captured.** Every subpage, every settings page, menus, both schemes. ("be sure to get all the
   subpages"; "This entire thing is private, for me only, so capture everything")
3. **Surfaces are taken apart, not described.** Shadows, hairlines, fills, glass and blend modes as layers with
   numbers, checked against pixels. ("i feel like you didn't really dissect the shadows and effects on the
   panels and tabs")
4. **The page is right when he opens it.** No overlapping figures, blank boxes or stamp-sized crops. ("there are
   some issues with the page")
5. **A weak capture is not shipped as a finished reference.** ("No we can't do this without detailed
   screenshots. Just pause")

## 1. Settle things before capturing

Run `bin/magpie list` first: if the reference exists, this is a revision, and its `sources/how/` and notes say
how it was made. Then pick the route.

| The source is | Route | Read |
|---|---|---|
| A public site the capture browser can open | `magpie capture` | README, "The pipeline" |
| An app behind his login | `magpie live`, snapshots from his own browser | README, "Software behind a login" |
| A site that blocks the capture browser | his Chrome (the `mcp__claude-in-chrome__*` tools): 2x tile screenshots plus measured styles | README, "A site that refuses the capture browser" |
| A native Mac app | desktop control (the `mcp__computer-use__app_*` tools): 2x zoom tiles stitched with `magpie tiles` | `references/native-app.md` in this skill, start to finish |

Try the better route before settling for a worse one: if the capture browser is refused, his Chrome is next,
not giving up ("You can't open it in chrome?").

Then send Chase **one** message with everything you need from him. Approvals asked for mid-run have timed out
more than once because he was on his phone or at the other Mac. Do not wait for the reply: start straight away
on whatever none of the answers can change (the inventory, the app's bundle or the site's stylesheets, captures
that need nothing from him), and take up the rest when he answers. Put in the message, where it applies:

- **Screen takeover** (native apps). Menus, popovers, and hover and pressed states need the whole screen and the
  pointer. The approval card appears on the machine the session runs on and times out in about a minute, so ask
  him to say when he is sitting at it, and request the screen only after he does.
- **What will be on screen.** An app shows his real content, or nothing at all on a machine he does not use it
  on. Say which you found and ask whether to capture it as it is, or make throwaway content for the capture
  (a session, a document, a few sample items) and remove it afterwards. An empty app makes a weak reference.
- **Light and dark.** If the app has its own appearance setting you will switch it and put it back. If only the
  system setting changes it, ask before touching System Settings.
- **Scope.** Default to everything: read the sitemap and navigation for a site; list every settings page, menu
  and layout option for an app. Ask only whether anything should be left out.
- **A screenshot from him**, for any native app or any site you cannot open in the capture browser: one picture
  of the thing as he sees it is the cheapest check there is, and it has caught what nothing else did.
- **Fonts and downloads** (sites). Keeping a site's webfonts for the specimens needs his word each time. Never
  download installers, archives or PDFs unasked.

## 2. Find evidence better than pixels

Do this first; it needs nothing from him. Look for what the software says about itself: computed styles and
stylesheets for the web; for a native app, its bundle (`Contents/Resources`, nested `.bundle`s) for theme and
style files, asset catalogs and fonts. Rex ships every surface's layer recipe as JSON, which turned guesses
into declared values. Copy such files into `sources/tokens` as text.

Keep provenance honest: `measured` (computed styles, accessibility frames), `declared` (the source's own
files), `drawn`, `inferred` (read from pixels). Never upgrade one.

## 3. Capture, then look before distilling

Inventory first: write down every screen, state and scheme you intend to capture, then capture against the
list. For an app, use its own CLI or scripting to reach states where it has one, and write down every setting
you change so you can put it back.

Open **every** capture at full size (Read the image) before writing a single facet, and ask:

1. Is the window the active one? Coloured traffic lights, accent-coloured switches, shadows present. An
   inactive window is a different, flatter design: keep one capture of it as a state, not as the reference.
2. Is it at the display's density? The image should be twice the window's size in points on his machines;
   `magpie tiles` refuses tiles that are not. A zoom saved with a `scale` below 1 is saved small.
3. Is any surface flat mid-grey, or a different colour from his screenshot? Glass captured without what is
   behind it does that. Those surfaces need a whole-screen capture; do not record their colours from a bad one.
4. Are both schemes there for the main screens, with the same pane or item focused in each?
5. Are the states there: hover, pressed, focus, selected, open menus, empty states, errors? List the ones you
   could not get.
6. Does it match his screenshot, if he gave one?

If the main screens fail any of the first three, fix the capture before going on (`references/native-app.md`
has the ways out for an app). If you cannot, stop and tell him what is needed and why (standard 5), and carry
on only with work the bad captures do not feed.

## 4. Distil

Follow "Adding or revising a reference" in the repo's `CLAUDE.md`; its gotchas hold the mechanics. A reference
made from images (a native app, a blocked site) skips `capture`, `digest` and `inspect`; specimens and
`verify` are worth building for a site whose styles you measured and optional otherwise. The parts every round
so far got wrong at first:

- **Name the reference's own facet first.** Before writing any facet, say in a sentence what this software is
  known for visually that the shared facets would scatter (Rex: the terminal theme is the design system; Things:
  time; Linear: the keyboard). That is its own facet: give it a `title` and a `why`, gather or write its claims
  there, and make it the lead if it is the first thing you would tell someone. Leave out common facets that
  would only say "none", with the reason (repo README, "Facets").
- **Group color tokens by the part they play** (`color.surface.*`, `color.text.*`, `color.border.*`,
  `color.accent.*`), or the Folio's figures each draw every color.
- **Take the surfaces apart.** For each surface that matters (window, bar, panel or pane, selected item, card,
  popover, floating thing), record its layers in the effects facet's `materials` (README, "Materials"): shadow,
  outside hairline, backdrop, fill, glass or tint, inside highlight, content opacity, in light and dark, with
  blend mode and provenance, and how the stack changes by state. A sentence about "soft shadows" is not this.
- **Read edges with `magpie pixels … --row/--col`** and compare them with the declared recipe: hairline
  widths, how far a shadow reaches, how dark it is at the edge.
- **Name close-up regions** for those edges (a corner where two panels and the window meet, the end of a
  selection pill, a floating shadow) as well as mid-sized components. Regions under about 40pt across make
  stamp-sized crops with pins piled on each other.

## 5. Check the page yourself

Do all of this before telling Chase anything is ready:

```bash
bin/magpie check <slug>
```

```bash
bin/magpie audit <slug>
```

`check` must give 0 errors and every warning must be read. `audit` walks the page a viewport at a time in light
and dark, lists pictures that never loaded, crops too small to read, overflowing boxes and text over text, and
writes sheets of four viewports to `.preview/audit/<slug>/`. Fix every finding, then **open every sheet** and
look: the findings only cover what can be counted. Start with the cover: every cell of the grid at the top should hold a tile (a hole there is the first thing he sees). Then look for figures that say nothing (a row of near-identical
swatches, an empty frame, a crop of blank surface), a hero that is not the best screen, and anything that reads
wrong in dark. A full-page screenshot is not a substitute: lazy pictures make it lie in both directions.

If a figure is wrong because of how the Folio draws it, fix the Folio for every reference (it must stay
reference-agnostic) and re-run the audit on one other reference to see nothing else moved. Run `pnpm check` and
`pnpm test`, then `pm2 restart magpie` (plain, never `--update-env`).

## 6. Put things back

Close tabs you opened, remove content you created for the capture, restore every setting you changed and read
it back to confirm (`defaults read <bundle id>` for an app), release the app (`app_release`), and kill any dev
server you started by PID. Say in the report
what you touched.

## 7. Report

Lead with whether it is ready and what is not in it. Then, briefly: what was captured (counts, schemes), what
was found (the two or three things that make this software look like itself), what could not be captured and
exactly what would get it, what you touched on his machine, and that nothing is committed. Send the hero and one
dissection figure with SendUserFile, which reaches him on whatever device he is following from. Images and fonts stay out of git; commit or push only when he asks.

## Keep this skill honest

When a round teaches something new, put the mechanics in the repo's `CLAUDE.md` gotchas and, if it changes the
order of work or adds a check, change this file. If a check here turns out not to earn its place, remove it.
