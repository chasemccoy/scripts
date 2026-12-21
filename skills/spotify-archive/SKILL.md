---
name: spotify-archive
description: Update, search or answer questions from Chase's saved copy of their Spotify library on voyager's Warp Core drive, including the playlists they make for every year and month (named 2022 and 2022.10), liked songs, albums, artists, podcasts and saved audio. Use when Chase asks to back up or archive Spotify, wants the audio for a playlist, asks what was in a playlist or when a song was added, or wants something that has gone from Spotify. Not for playing music.
allowed-tools: Bash, Read
---

# Spotify archive

`/Volumes/Warp Core/archives/spotify` on voyager is a copy of the library in plain files. Its `README.md` explains the
folders, and `index.md` lists every playlist with its dates. From the MacBook, run the same commands through
`ssh voyager '…'`.

```sh
cd "/Volumes/Warp Core/archives/spotify"
grep -ril --include='*.md' "some artist" playlists library   # where a song, artist or album appears
cat playlists/2022/2022.10.md                              # one month
```

`versions/` holds earlier copies of lists that lost songs or were reordered. Look there when the question is what used to be
in one. `music/` holds the audio, and `music/index.json` says where each song came from and what couldn't be found.

## Updating

Chase runs this by hand and doesn't want it scheduled for now. On voyager:

```sh
cd ~/Repositories/scripts/spotify
node update.mjs            # add --no-open to print the sign-in address without opening a browser
node music.mjs             # audio for the yearly and monthly playlists; add names in quotes for other playlists
node --test                # after changing the code
```

`update.mjs` only reads from Spotify, and neither script deletes from the archive. Chase wants archives to be idempotent: running either one again
leaves every file as it was unless something really changed, and an interrupted run carries on. Keep that true when changing
the code. If it says Spotify's limit was reached, leave it until the time it gives. Afterwards, tell Chase what was
added, what's gone from Spotify and any problems it printed.

## Audio

`music.mjs` keeps each recording once and gives each playlist an `.m3u8` file that plays it. Songs come from YouTube through
spotDL as M4A, at about 128 kbps. `/Volumes/Warp Core/archives/spotdl/albums` holds 39 older
albums as MP3s. Most of those songs aren't in this archive, and the script can't match them because they have no ISRC, so keep them.
A run tries up to 300 songs and can take an hour or two, so run it in the background, and no more than once a day. It lists songs it couldn't find, and ones whose length differs from
Spotify's, which may be the wrong version. It tries missing songs again each time.

After about 650 songs in one go, YouTube may ask it to "confirm you're not a bot" and refuse everything from this connection. The
script stops by itself. Leave it for a day and run it again; don't use Chase's YouTube sign-in or another connection to get
around it. If single videos still download but this doesn't, run `pipx upgrade spotdl --include-deps`.
Keep the Spotify app out of spotDL, since Spotify's terms ban using an app to copy music.

## Signing in

Spotify makes Chase approve the app again every 180 days. The script prints an address and waits for up to 12 hours, so run it
in the background and give Chase the address, since only Chase can sign in and approve it. The approval comes back to
`127.0.0.1:9900` on voyager, so it has to happen in a browser there. On another device the last page won't load, but its
address still has what's needed: ask Chase for it, check that it starts with `http://127.0.0.1:9900/?code=`, and open it on
voyager with `curl`.

The sign-in is kept in `~/.config/spotify-archive` on voyager. Never print it or put it in the repo, which is public.
Playlist folders and listening history aren't available this way. Spotify's own data export has the listening history.
