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

## Plays that are there twice

Since July 2023, what Chase plays on the Sonos speakers at home reaches Last.fm twice, because Spotify and Sonos both report it.
Chase wants each play counted once. The script marks the second one `"double": true` in `scrobbles/**/*.json` and leaves it out of
everything else, so `years/`, `library/`, `index.md` and the `.md` files are right as they are. **Leave out marked plays when you
count from the `.json` files, and don't count from `downloads/`, which has no marks.** Totals are lower than on Last.fm's own site
for this reason.

A play is only marked when it comes right when the first one would have counted: halfway through the song, or after four minutes.
That takes knowing how long the song is, from the Spotify archive, from MusicBrainz (saved in `library/lengths.json`) or from when
the next song started. The rest could be Chase starting a song over, so they stay, and a few doubles are still counted.

## Updating

Since December 2026, Last.fm's API refuses to read anything unless the key's owner pays for Pro, so there's no script that fetches
new plays. Chase gets a download of the whole history from another service (a JSON file named `recenttracks-…`), then:

```sh
lastfm-archive ~/Desktop/recenttracks-….json    # on either Mac
```

It adds only the plays that aren't saved yet, never deletes one, and marks the new doubles. It asks MusicBrainz about songs that may
be doubled and have no known length, which can take a few minutes. If MusicBrainz is too busy, the script says so: run it again with
the same file later to look up the rest. Plays that have been removed or renamed on Last.fm move to
`removed.json`. Chase wants archives to be idempotent: the same file again changes nothing. Keep that true when changing the
code, which is in `~/Repositories/scripts/lastfm` (`node --test` there). The MacBook runs voyager's copy over ssh, so push
and pull it on both.
