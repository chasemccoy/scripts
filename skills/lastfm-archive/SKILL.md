---
name: lastfm-archive
description: Update, search or answer questions from Chase's archive of their Last.fm listening history on voyager's Warp Core drive, with every play since 2011. Use when Chase has a new Last.fm download to add, asks what they listened to in some month or year, how often or when they first played a song, artist or album, or wants their scrobbles. Not for playing music, and not for playlists, which are in the Spotify archive.
allowed-tools: Bash, Read
---

# Last.fm archive

`/Volumes/Warp Core/archives/lastfm` on voyager has every play as plain files. Its `README.md` explains the folders, and
`index.md` has the totals by year and month. From the MacBook, run the same commands through `ssh voyager '…'`.

```sh
cd "/Volumes/Warp Core/archives/lastfm"
cat years/2024.md                                   # top artists, albums and songs of a year
grep -i "some artist" library/artists.md            # plays, and the first and last day
grep -rih "some song" scrobbles --include='*.md'    # every play of it, with times
```

Say what the history can't tell when it matters: `index.md` lists gaps of months or years with nothing scrobbled, and
`scrobbles/undated` has about 3,000 plays that came without a date.

## Updating

Since December 2026, Last.fm's API refuses to read anything unless the key's owner pays for Pro, so there's no script that fetches
new plays. Chase gets a download of the whole history from another service (a JSON file named `recenttracks-…`), then:

```sh
lastfm-archive ~/Desktop/recenttracks-….json    # on either Mac
```

It adds only the plays that aren't saved yet, and never deletes one. Plays that have been removed or renamed on Last.fm move to
`removed.json`. Chase wants archives to be idempotent: the same file again changes nothing. Keep that true when changing the
code, which is in `~/Repositories/scripts/lastfm` (`node --test` there). The MacBook runs voyager's copy over ssh, so push
and pull it on both.
