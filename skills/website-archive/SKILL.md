---
name: website-archive
description: Browse, add to or rebuild Chase's archive of their own past websites (The Owlery, chasem.co, chsmc.org and others) on voyager's Warp Core drive, where each past version opens offline. Use when Chase wants to see how one of their sites looked in some year, add a version from the Wayback Machine or from a repo's source, or check that saved versions still work. For saving one page of someone else's site, use archive-webpage; for an author's writing, use collections.
allowed-tools: Bash, Read, Write, Edit
---

# Website archive

`/Volumes/Warp Core/archives/websites` on voyager. Open `index.html` there to browse, or
`https://chsmc.tools/raw/archives/websites/index.html` through Bridge. Each site is a folder:

- `site.json`: its addresses and its versions. **This is the only file to edit by hand.**
- `versions/<name>/`: the saved site. `version.json` lists its pages, what's missing and where borrowed files came from.
- `screenshots/<name>/`: a picture of every page, and `check.json` with what didn't load.
- `captures/`, `raw/`, `live/`: what was downloaded, kept so that nothing is asked for twice.

```sh
website-archive list theowlery.co          # what the Wayback Machine has, by year
website-archive build theowlery.co 2014    # leave the version off for all of them
website-archive check theowlery.co         # opens every page with the network off
```

A version in `site.json` has `name`, `about`, `at` (the date to aim for), and `from` and `to` (the dates that design was live; pages from
outside them are left out, so designs don't mix). Optional: `scripts: true` keeps the site's own JavaScript, `drop` lists scripts to
leave out, `start` adds pages nothing links to, `exclude` skips addresses, and `sources` names folders in the site's `source/` to borrow
missing files from.

## The Wayback Machine

It allows few requests and blocks visitors who ask quickly, for hours. The command makes one request at a time, six seconds apart, and stops
at the first refusal (exit code 75) with everything kept. Then leave it for hours, not minutes. Don't shorten the gap, run it from
two places, or look for a way around a block. Run it in the background: a first build of a site can take hours.

## Common Crawl

Another public archive, which allows far more requests. It keeps pages but almost no styles, fonts or images. Run
`website-archive crawl <site> [from year] [to year]` once (about ten seconds for each of its crawls, so run it in the background), then
give the version `"archive": "commoncrawl"` and build it as usual. Files it doesn't have are fetched from the live web, then looked for in
the version's `sources`. There, a file from another host goes in `_other/<host>/`. Before setting dates, open pages from
several months: a design can change more often than you'd think.

## From a repo's source

Often better than the Wayback Machine, since nothing is missing. Check out the commit in a temporary folder, build it with the Node or Ruby
of its time, add a version with `built` set to the repo's name, then `website-archive snapshot <site> <version> <built folder>`. The folder
has to be on voyager. What a build fetches from an API is from today, not from then, so say so in `about`.

Always run `check` afterwards, and look at a few of the screenshots.
