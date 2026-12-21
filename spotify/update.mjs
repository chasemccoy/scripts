#!/usr/bin/env node
// Saves your Spotify library to Warp Core. Run it whenever you like: it adds what's new, keeps an earlier copy of any
// list that lost something, and never deletes. If it's interrupted, run it again and it carries on.
//   node update.mjs             bring everything up to date, signing in first if needed
//   node update.mjs --sign-in   approve the app again before its 180 days run out
//   --no-open                   print the sign-in address without opening a browser
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { accessToken, signIn, signInEnds } from './auth.mjs'
import { CutOff, Spotify } from './api.mjs'
import * as lib from './lib.mjs'

const { readJson, write, writeJson, plural } = lib
const today = () => new Date().toLocaleDateString('sv')

// Puts the copy that's about to be replaced in versions/, named for the day it was saved.
function keepVersion(root, rel, before) {
  const dir = path.join(root, 'versions', rel), date = lib.day(before.saved)
  let name = date
  for (let n = 2; fs.existsSync(path.join(dir, `${name}.json`)); n++) name = `${date}-${n}`
  writeJson(path.join(dir, `${name}.json`), before)
  return path.join(dir, name)
}

export async function update({ root, api, log = console.log, getImage }) {
  const state = readJson(path.join(root, 'state.json'), { playlists: {} }), problems = [], done = { added: 0, changed: 0, kept: 0 }
  const saveState = () => writeJson(path.join(root, 'state.json'), state)
  const me = await api.get('/me')

  // One list from the library, such as liked songs. Lists aren't in an order you chose, so only what's in them matters.
  async function list(rel, title, address, { pick, clean, render, fill }) {
    try {
      const file = path.join(root, 'library', `${rel}.json`), before = readJson(file)
      const { items: raw, complete } = await api.all(address, pick)
      for (const r of raw) await fill?.(r)
      const items = lib.keepKnown(raw.filter(Boolean).map(clean), before?.items)
      // Spotify doesn't say when you followed an artist, so the day it was first saved here is the next best thing.
      for (const e of items) if (!e.addedAt) e.firstSaved ??= today()
      const now = lib.settle({ name: title, saved: new Date().toISOString(), items }, before)
      if (before && lib.same(before, now)) return void log(`${title}: ${items.length}, no changes`)
      const lost = before && lib.loses(before, now, { ordered: false })
      if (!complete) problems.push(`${title}: Spotify sent only part of the list${lost ? ', so the saved copy was left alone' : ''}`)
      if (!complete && lost) return
      if (lost) { keepVersion(root, `library/${rel}`, before); done.kept++ }
      writeJson(file, now)
      write(path.join(root, 'library', `${rel}.md`), `# ${title}\n\n${plural(items.length, 'entry', 'entries')}\n\n${items.length ? render(items) + '\n' : ''}`)
      log(`${title}: ${items.length}${before ? ` (was ${before.items.length})` : ''}`)
    } catch (error) { if (error instanceof CutOff) throw error; problems.push(`${title}: ${error.message}`) }
  }

  async function cover(rel, now, before) {
    if (!now.cover) return
    const file = path.join(root, `${rel}.jpg`), same = lib.samePicture(before?.cover, now.cover)
    if (same && fs.existsSync(file)) return
    const image = await getImage(now.cover)
    if (!image) return void problems.push(`${now.name}: couldn't save the cover`)
    // Covers Spotify makes from four albums can be made again. One you chose can't, so the old one is kept.
    if (fs.existsSync(file) && before?.cover && !before.cover.includes('mosaic.')) write(path.join(root, 'versions', rel, `${lib.day(before.saved)}.jpg`), fs.readFileSync(file))
    write(file, image)
  }

  async function playlist(p, taken) {
    const known = state.playlists[p.id], before = known && readJson(path.join(root, `${known.path}.json`))
    const mine = p.owner?.id === me.id, base = `playlists/${lib.folder(p.name, mine)}/${lib.fileName(p.name)}`
    // Two playlists can share a name, and this drive treats "Mix" and "mix" as the same file.
    const free = (rel) => (taken.get(rel.toLowerCase()) ?? p.id) === p.id
    const rel = free(base) ? base : `${base} (${p.id.slice(0, 6)})`
    taken.set(rel.toLowerCase(), p.id)
    const details = { name: p.name, description: lib.plain(p.description) || undefined, id: p.id, url: p.external_urls?.spotify, owner: { id: p.owner?.id, name: p.owner?.display_name ?? undefined }, public: p.public ?? undefined, collaborative: p.collaborative || undefined, cover: [...(p.images ?? [])].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url }
    const unchanged = before && !known.goneSince && known.path === rel && known.snapshot === p.snapshot_id && before.name === details.name && before.description === details.description && lib.samePicture(before.cover, details.cover)
    if (unchanged && fs.existsSync(path.join(root, `${rel}.md`)) && (!before.cover || fs.existsSync(path.join(root, `${rel}.jpg`)))) return

    let items = [], complete = true, itemsHidden
    try {
      const all = await api.all(`/playlists/${p.id}/items?limit=100&additional_types=track,episode`)
      items = lib.keepKnown(all.items.filter(Boolean).map(lib.song), before?.items); complete = all.complete
    } catch (error) {
      if (![403, 404].includes(error.status)) throw error
      // Playlists made by Spotify only share their name and cover. Keep any songs saved before that changed.
      itemsHidden = true; items = before?.items ?? []
    }
    // A new name doesn't need a whole earlier copy, just a note of what it was.
    const earlierNames = before && before.name !== p.name ? [...(before.earlierNames ?? []), before.name] : before?.earlierNames
    const now = lib.settle({ ...details, earlierNames, snapshot: p.snapshot_id, saved: new Date().toISOString(), itemsHidden, items }, before)
    const lost = before && lib.loses(before, now)
    if (!complete) problems.push(`${p.name}: Spotify sent only part of the playlist${lost ? ', so the saved copy was left alone' : ''}`)
    if (!complete && lost) return
    // Spotify can count a playlist as changed when nothing in it is different.
    if (before && known.path === rel && lib.same(before, now)) {
      await cover(rel, now, before); write(path.join(root, `${rel}.md`), lib.playlistMarkdown(before))
      state.playlists[p.id] = { ...known, snapshot: p.snapshot_id }
      return saveState()
    }
    if (known && known.path !== rel) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
      for (const ext of ['json', 'md', 'jpg', 'm3u8']) { const from = path.join(root, `${known.path}.${ext}`); if (fs.existsSync(from)) fs.renameSync(from, path.join(root, `${rel}.${ext}`)) }
      try { fs.rmdirSync(path.dirname(path.join(root, known.path))) } catch { /* other playlists are still in it */ }
      if (known.path.toLowerCase() !== rel.toLowerCase()) taken.delete(known.path.toLowerCase())
    }
    if (lost) { keepVersion(root, rel, before); done.kept++ }
    await cover(rel, now, before)
    writeJson(path.join(root, `${rel}.json`), now)
    write(path.join(root, `${rel}.md`), lib.playlistMarkdown(now))
    state.playlists[p.id] = { path: rel, name: p.name, snapshot: p.snapshot_id }
    saveState()
    done[before ? 'changed' : 'added']++
    log(`${before ? 'Updated' : 'Saved'} ${rel.slice(10)}: ${plural(items.length, 'song')}`)
  }

  let stopped
  try {
    // Playlists come first: they're what matters most if Spotify cuts the run short.
    const { items: raw, complete } = await api.all('/me/playlists?limit=50')
    const lists = raw.filter((p) => p?.id), here = new Set(lists.map((p) => p.id))
    log(`${plural(lists.length, 'playlist')} in your library`)
    // Every saved file belongs to its playlist until that playlist moves out. Renamed playlists go first, so that a new
    // one can use the name they've given up and never write over them.
    const taken = new Map(Object.entries(state.playlists).map(([id, k]) => [k.path.toLowerCase(), id]))
    const renamed = (p) => state.playlists[p.id] && state.playlists[p.id].name !== p.name
    for (const p of [...lists.filter(renamed), ...lists.filter((p) => !renamed(p))]) try { await playlist(p, taken) } catch (error) { if (error instanceof CutOff) throw error; problems.push(`${p.name}: ${error.message}`) }
    if (!complete || !lists.length) problems.push('Spotify sent only part of your list of playlists')
    else for (const [id, known] of Object.entries(state.playlists)) if (!here.has(id) && !known.goneSince) {
      known.goneSince = today()
      const file = path.join(root, known.path), saved = { ...readJson(`${file}.json`), goneSince: known.goneSince }
      writeJson(`${file}.json`, saved); write(`${file}.md`, lib.playlistMarkdown(saved))
      log(`No longer in your library, and kept here: ${known.name}`)
    }

    await list('liked-songs', 'Liked songs', '/me/tracks?limit=50', { clean: lib.song, render: lib.songTable })
    await list('albums', 'Saved albums', '/me/albums?limit=50', { clean: lib.album, render: lib.albumTable, fill: async (r) => { const t = r?.album?.tracks; if (t?.next) t.items.push(...(await api.all(t.next)).items) } })
    await list('artists', 'Followed artists', '/me/following?type=artist&limit=50', { pick: (b) => b.artists, clean: lib.artist, render: (items) => [...items].sort((a, b) => a.name.localeCompare(b.name)).map((a) => `- ${a.name}`).join('\n') })
    const shows = (items) => lib.table(['Title', 'By', 'Added'], items.map((e) => [e.name, e.by, lib.day(e.addedAt)]))
    await list('podcasts', 'Podcasts', '/me/shows?limit=50', { clean: lib.show, render: shows })
    await list('episodes', 'Saved episodes', '/me/episodes?limit=50', { clean: lib.song, render: lib.songTable })
    await list('audiobooks', 'Audiobooks', '/me/audiobooks?limit=50', { clean: lib.show, render: shows })
  } catch (error) { if (!(error instanceof CutOff)) throw error; stopped = error; problems.push(error.message) }

  writeIndex(root, state)
  if (!stopped) state.lastRun = new Date().toISOString()
  state.problems = problems
  saveState()
  return { ...done, problems, stopped: Boolean(stopped) }
}

function writeIndex(root, state) {
  const groups = {}
  for (const k of Object.values(state.playlists)) (groups[k.path.split('/')[1]] ??= []).push(k)
  const rank = (g) => g === 'other' ? '1' : g === 'followed' ? '2' : `0${9999 - g}`
  const heading = { other: 'Other playlists you made', followed: 'Playlists by other people' }
  const parts = Object.keys(groups).sort((a, b) => rank(a).localeCompare(rank(b))).map((g) => `## ${heading[g] ?? g}\n\n${lib.table(['Playlist', 'Songs', 'First added', 'Last added', 'Note'], groups[g].sort((a, b) => a.name.localeCompare(b.name)).map((k) => {
    const p = readJson(path.join(root, `${k.path}.json`)), [from, to] = lib.span(p.items)
    return [k.name, p.items.length, from, to, k.goneSince ? `no longer in your library (${k.goneSince})` : p.itemsHidden ? 'songs not shared by Spotify' : '']
  }))}`)
  write(path.join(root, 'index.md'), `# Playlists\n\n${plural(Object.keys(state.playlists).length, 'playlist')}\n\n${parts.join('\n\n')}\n`)
  write(path.join(root, 'README.md'), README)
}

const README = `# Spotify

A copy of a Spotify library: every playlist, plus liked songs, albums, artists and podcasts. Plain files, no database.

- \`index.md\` lists every playlist.
- \`playlists/<year>/\` has the yearly and monthly playlists. \`playlists/other/\` has the rest you made, and
  \`playlists/followed/\` has other people's. Each playlist has a \`.md\` to read, a \`.json\` with every detail, and its cover.
- \`library/\` has liked songs, albums, artists, podcasts, saved episodes and audiobooks.
- \`music/\` has the audio, one copy of each song, sorted by artist and album. A playlist with audio also has an \`.m3u8\`
  that plays its songs in order from here. \`music/index.json\` says where each song came from and what couldn't be found.
  39 whole albums saved in July 2026 are in there too, each with an \`.m3u8\` in its folder that plays it in order.
- \`versions/\` has the earlier copy of anything that lost songs or was reordered. The date is when that copy was saved. Added
  songs don't make a new version, since every song has the date it was added. Renamed playlists list their \`earlierNames\`.
- \`state.json\` is how the script knows what changed.

Nothing is deleted. A playlist that's gone from Spotify stays here with \`goneSince\`. A song Spotify has removed keeps its
details, with \`available: false\`. \`isrc\` is the recording's standard ID, for finding the same song on another service.

\`~/Repositories/scripts/spotify\` on voyager built this. Run \`node update.mjs\` there to bring it up to date, then
\`node music.mjs\` for the audio. Don't edit files here by hand.
`

async function main() {
  const { root } = lib, args = process.argv.slice(2), open = !args.includes('--no-open')
  if (args.includes('--sign-in') || !await accessToken()) { await signIn({ open }); console.log('Signed in.') }
  const release = lib.lock(root)
  if (!release) { console.log('Already running.'); return 1 }
  try {
    const api = new Spotify({ token: async (o) => { const t = await accessToken(o); if (!t) throw new CutOff('The sign-in has run out. Run this again to approve the app.'); return t } })
    const getImage = async (url) => { try { const r = await fetch(url, { signal: AbortSignal.timeout(30000) }); return r.ok ? Buffer.from(await r.arrayBuffer()) : null } catch { return null } }
    const r = await update({ root, api, getImage })
    console.log(`\n${plural(r.added, 'new playlist')}, ${r.changed} updated, ${plural(r.kept, 'earlier copy', 'earlier copies')} kept, ${plural(api.requests, 'request')}`)
    if (r.problems.length) console.log(`Problems:\n  ${r.problems.join('\n  ')}`)
    const ends = signInEnds()
    if (ends && ends - Date.now() < 21 * 864e5) console.log(`The sign-in runs out on ${ends.toLocaleDateString('sv')}. Use --sign-in to renew it.`)
    return r.problems.length ? 1 : 0
  } finally { release() }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().then((code) => { process.exitCode = code }, (error) => { console.error(error.message); process.exitCode = 1 })
