# Capturing a native Mac app

The worked example is `library/rex` in the Magpie repo: `sources/how/plan.mjs` (images and regions) and
`sources/how/facets.mjs` (facets, roles, essay) are generators you can copy the shape of. The README section
"A native app on this machine" has the reasoning; this is the sequence.

## The tools

- **Desktop control**: the `mcp__computer-use__*` tools. Load them all with one ToolSearch (`computer-use`),
  call `list_apps` to find the app's bundle id, then `request_access` for it.
- `app_screenshot` gives the window at one pixel per point, with the frames of its controls (use those frames
  as `measured` sizes and as region rectangles). **`app_zoom`**, or a `zoom` action inside `app_batch`, gives a
  part of the window at the display's density. Those zooms are the capture.
- Every image a tool returns is saved to the session's `tool-results` folder; each result prints the path.
  That folder is what `magpie tiles --from` wants.
- These tools work on the app without taking the screen. Whole-screen tools (`computer_batch`) need
  `request_full_control`, which shows Chase an approval card on that machine.

## What each kind of capture can show

| | Window look | Glass (menus, popovers, palettes) | Hover, pressed |
|---|---|---|---|
| App in the background, `app_zoom` | inactive: grey traffic lights, no shadows | flat grey | no |
| App active, `app_zoom` | as he sees it | flat grey | no |
| Whole screen, after `request_full_control` | as he sees it | as he sees it | yes |

Aim for the second row for every ordinary screen and the third for anything glass or pointer-driven.

**Making the app active without the screen.** A command of the app's own that opens a window usually activates
it: Rex's `client.settings` action did. After it, check `app_screenshot` for coloured traffic lights. Capture
that window while it is key, close it, and the main window becomes key. If nothing of the kind exists, the
main screens need the whole-screen route: say so and wait (see SKILL.md, section 3).

## What the second app taught (Things)

- **The best capture is the app in front, photographed with `app_zoom`.** Once Chase approves the screen and the
  app is frontmost, `app_zoom` still works and gives exact 2x tiles of the active window. Whole-screen zooms come
  back slightly resampled, so keep those for what has no window of its own.
- **The two kinds of tool exclude each other per app.** After any `app_*` call, `computer_batch` is refused until
  you `app_release` that app, and the other way round. Use `app_menu` and `app_key` for most things; release
  and use the screen only for what they refuse (a pop-up button, a hover).
- **Pickers and popovers are often their own windows.** After opening one, `app_list_windows` shows it; capture
  it as its own single-tile image. It comes on white with its shadow intact. For a dark one, composite the
  surround onto the dark window colour and keep the untouched file in `sources/images-as-captured`.
- **Never put `scale` on a zoom you keep**, not even 0.999: the tile no longer matches and the capture is lost.
- **Read region edges off the tiles in the right tile's coordinates.** A rectangle taken from the right-hand
  tile needs that tile's x offset added. A close-up that shows no corner means the rectangle is wrong: the
  audit sheets catch it, so look.
- **Check the theme against pixels before writing prose about it.** Sample with `magpie pixels … --at x,y` at
  points you have confirmed are inside the surface (not a scroller, not a margin).

## What the second sitting taught

- **Bring the app forward with `open_application`** once the screen is yours. A click on its window did not
  activate it; `open_application` did.
- **A whole-screen zoom shows glass as he sees it**, including the desktop coming through the chrome. Over a dark
  desktop a light window reads several levels darker than the window-only capture. Record both and say which.
- **Clicks on pop-up buttons and right-clicks may do nothing** under full-screen control. Prefer a setting's CLI
  action; if a setting can only be changed through a pop-up and the click fails twice, stop trying and say that
  the other scheme was not captured.
- **Recreate sample content from a file** (`sources/how/content.json` for Things) so a second sitting starts in
  seconds, and remove it every time a sitting ends, even one that could not go ahead.
- **Write the own facet's new claims from the new captures straight away** (`add` in `sources/how/own.mjs`), and
  run `magpie audit all` after any change to the Folio.

## Sequence

1. **Bundle first.** `ls` the app's `Contents/Resources` and nested bundles for JSON, plists, asset catalogs
   and fonts. Read its preferences (`defaults read <bundle id>`) and keep the output: it is the record of what
   to restore. Find its CLI or scripting interface and list its actions.
2. **Content.** Per Chase's answer: capture what is there, or create throwaway content through the CLI. Make
   it look like real use (several tabs or documents, a split, something running, a finished state).
3. **Start the reference.** `bin/magpie new <slug> --name "…" --platform macos --url <the app's site>`, then
   `bin/magpie tiles <slug> --from <tool-results> --init` so earlier images are disregarded.
4. **Capture each state.** Set the state (CLI where possible), then in one `app_batch`: a `screenshot` at a
   small `scale` to see where you are, then the zooms **with no `scale`**. Split the window a point off centre
   so every tile has its own size, for example for a 948×656 window:

   ```bash
   bin/magpie tiles <slug> workspace --from <tool-results> --tile 0,0,475,329 --tile 475,0,473,329 --tile 0,329,475,327 --tile 475,329,473,327
   ```

   Stitch after every state, before the next capture, and look at the result. One tile is enough for a variant
   you only need a corner of (another style setting, a density option).
5. **Both schemes.** Switch with the app's own setting, refocus the same pane or item, and capture the main
   screens again as `<name>-dark`.
6. **The inactive look.** Keep one capture of the main window while another window is key, as a state.
7. **Whole screen**, once Chase says he is at the machine: `request_full_control`, bring the app forward, and
   take every menu, popover, palette (type into it), hover and pressed state with `computer_batch` zooms saved
   to disk. Give the screen back with `release_full_control` as soon as you have them.
8. **Plan.** In `reference.json`, list each image under `capture.images` with `"scale": 2`, a title, and for a
   dark one `"scheme": "dark", "of": "<light name>"`; add regions as rectangles in image pixels (points × 2).
   Then:

   ```bash
   bin/magpie images <slug> && bin/magpie regions <slug> && bin/magpie usage <slug>
   ```

9. **Distil**, then `bin/magpie export <slug>`, `bin/magpie check <slug>`, `bin/magpie audit <slug>` as in
   SKILL.md.
10. **Restore.** Remove what you created, set every changed setting back, compare `defaults read` with the
    copy from step 1, `app_release`.

## What to write down

In the reference's `source.note` and facet notes: which row of the table each capture came from, which states
were not seen, and that colours of glass surfaces from a window-only capture are the material with nothing
behind it. A screenshot Chase supplies can stand in for a surface you could not capture; say that it is his.
