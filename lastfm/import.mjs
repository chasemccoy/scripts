#!/usr/bin/env node
// Files a download of your Last.fm history on Warp Core. Run it with each new download: it adds the plays that aren't
// saved yet, and never deletes one. Plays that Spotify and Sonos both reported are marked, and only counted once: see
// doubles.mjs. Running it again with the same file changes nothing.
//   node import.mjs <file.json>              on voyager
//   node import.mjs - --name <file.json>     read the file from another program
// From the MacBook, use lastfm-archive <file.json>.
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { lock, plural, readJson, root as spotifyRoot, table, write as writeFile } from '../spotify/lib.mjs'
import { markDoubles, spotifyLengths } from './doubles.mjs'
import * as lib from './lib.mjs'
import { lookUp } from './musicbrainz.mjs'

const { localDay, localTime } = lib
const number = (n) => n.toLocaleString('en-US')
// One entry on each line: still JSON, and a search shows the whole entry.
const lines = (items) => (items.length ? `[\n${items.map((i) => JSON.stringify(i)).join(',\n')}\n]\n` : '[]\n')
const monthFile = (s) => { if (!s.at) return 'undated'; const m = localDay(s.at).slice(0, 7); return `${m.slice(0, 4)}/${m.replace('-', '.')}` }

const lengthsFile = (root) => path.join(root, 'library/lengths.json')

function readSaved(root) {
  const dir = path.join(root, 'scrobbles')
  if (!fs.existsSync(dir)) return { saved: [], files: [] }
  const files = fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
  return { saved: files.flatMap((f) => readJson(path.join(dir, `${f}.json`))), files }
}

/** `spotify` is how long songs are, from the Spotify archive. */
export function importDownload({ root, buffer, name, spotify, now = new Date(), log = console.log }) {
  let changed = false
  const write = (file, data) => { if (writeFile(file, data)) changed = true }
  const download = lib.readDownload(buffer), stateFile = path.join(root, 'state.json')
  const state = readJson(stateFile, { imports: [] })
  if (state.user && download.user && state.user !== download.user) throw new Error(`This download is ${download.user}'s, and the archive is ${state.user}'s.`)
  if (!download.complete) log(`This download has ${number(download.scrobbles.length)} of ${number(download.total)} plays, so it's only used to add to what's saved.`)

  const { saved, files } = readSaved(root)
  const { all: merged, gone, added } = lib.merge(saved, download)
  const { marked: all, unknown } = markDoubles(merged, { spotify, lookedUp: readJson(lengthsFile(root), []) })
  const counted = all.filter((s) => !s.double), doubles = all.length - counted.length

  // The download itself is kept just as it came, since it has details that the other files leave out.
  const known = state.imports.find((i) => i.sha256 === download.sha256)
  let file = known?.file
  if (!file) {
    const base = path.basename(name).replace(/\.gz$/, '').replace(/\.json$/, '')
    file = `downloads/${base}.json.gz`
    for (let n = 2; fs.existsSync(path.join(root, file)); n++) file = `downloads/${base} (${n}).json.gz`
  }
  if (!fs.existsSync(path.join(root, file))) write(path.join(root, file), gzipSync(download.bytes, { level: 9 }))

  // Kept before anything is taken out of its month, so that stopping halfway can't lose one.
  const removedFile = path.join(root, 'removed.json'), before = readJson(removedFile, []), current = new Set(all.map(lib.key))
  const removed = new Map(before.filter((s) => !current.has(lib.key(s))).map((s) => [lib.key(s), s]))
  for (const { double, ...s } of gone) removed.set(lib.key(s), { ...s, goneSince: localDay(now) })
  if (removed.size || before.length) write(removedFile, lines([...removed.values()]))

  const months = Map.groupBy(all, monthFile)
  for (const [month, items] of months) {
    const base = path.join(root, 'scrobbles', month), title = month === 'undated' ? 'Plays without a date' : month.split('/')[1]
    write(`${base}.json`, lines(items))
    const once = items.filter((s) => !s.double), twice = items.length - once.length
    write(`${base}.md`, `# ${title}\n\n${plural(once.length, 'play')}${twice ? `, and ${plural(twice, 'double')} left out` : ''}\n\n${table(['Time', 'Song', 'Artist', 'Album'], once.map((s) => [localTime(s.at), s.name, s.artist, s.album]))}\n`)
  }
  for (const f of files) if (!months.has(f)) for (const ext of ['json', 'md']) fs.rmSync(path.join(root, 'scrobbles', `${f}.${ext}`), { force: true })

  // Pictures and links only come with a download, so ones saved earlier are kept if this one doesn't have them.
  const old = (rel, by, field) => new Map(readJson(path.join(root, 'library', `${rel}.json`), []).map((e) => [by({ artist: e.artist, album: e.name, name: e.name }), e[field]]))
  const pictures = old('albums', lib.albumKey, 'picture'), links = old('songs', lib.trackKey, 'url')
  const span = (c) => ({ plays: c.plays, first: c.first, last: c.last })
  const library = {
    artists: [['Artist'], lib.count(counted, lib.byArtist).map((c) => ({ name: c.latest.artist, ...span(c), mbid: c.latest.mbid?.artist }))],
    albums: [['Album', 'Artist'], lib.count(counted, lib.byAlbum).map((c) => ({ name: c.latest.album, artist: c.latest.artist, ...span(c), mbid: c.latest.mbid?.album, picture: download.pictures.get(c.key) ?? pictures.get(c.key) }))],
    songs: [['Song', 'Artist'], lib.count(counted, lib.byTrack).map((c) => ({ name: c.latest.name, artist: c.latest.artist, ...span(c), mbid: c.latest.mbid?.track, url: download.links.get(c.key) ?? links.get(c.key) }))],
  }
  for (const [rel, [heads, items]] of Object.entries(library)) {
    write(path.join(root, 'library', `${rel}.json`), lines(items))
    write(path.join(root, 'library', `${rel}.md`), `# ${rel[0].toUpperCase()}${rel.slice(1)}\n\n${number(items.length)}, the most played first\n\n${table(['#', ...heads, 'Plays', 'First', 'Last'], items.map((e, i) => [i + 1, e.name, ...(heads.length > 1 ? [e.artist] : []), number(e.plays), localDay(e.first), localDay(e.last)]))}\n`)
  }
  writeYears({ root, counted, doubles, write })

  if (changed || !known || state.plays !== counted.length || state.doubles !== doubles) {
    if (!known) state.imports.push({ file, sha256: download.sha256, plays: download.scrobbles.length, complete: download.complete, newest: all.at(-1)?.at, imported: now.toISOString() })
    writeFile(stateFile, JSON.stringify({ user: state.user ?? download.user, plays: counted.length, doubles, oldest: all.find((s) => s.at)?.at, newest: all.at(-1)?.at, lastRun: now.toISOString(), imports: state.imports }, null, 2) + '\n')
  }
  return { plays: counted.length, doubles, added, gone: gone.length, known: Boolean(known), unknown }
}

function writeYears({ root, counted, doubles, write }) {
  const months = Map.groupBy(counted, monthFile)
  const years = Map.groupBy(counted.filter((s) => s.at), (s) => localDay(s.at).slice(0, 4)), rows = []
  const top = (items, by, n) => lib.count(items, by).slice(0, n)
  for (const [year, items] of [...years].sort(([a], [b]) => b - a)) {
    const [artists, albums, songs] = [lib.byArtist, lib.byAlbum, lib.byTrack].map((by) => top(items, by, 50))
    rows.push([year, number(items.length), number(new Set(items.map(lib.byArtist)).size), artists[0]?.latest.artist, albums[0] && `${albums[0].latest.album} (${albums[0].latest.artist})`, `${songs[0].latest.name} (${songs[0].latest.artist})`])
    const chart = (heads, list, pick) => table(['#', ...heads, 'Plays'], list.map((c, i) => [i + 1, ...pick(c.latest), number(c.plays)]))
    write(path.join(root, 'years', `${year}.md`), [`# ${year}`, '', plural(items.length, 'play'), '', '## Artists', '', chart(['Artist'], artists, (s) => [s.artist]), '', '## Albums', '', chart(['Album', 'Artist'], albums, (s) => [s.album, s.artist]), '', '## Songs', '', chart(['Song', 'Artist'], songs, (s) => [s.name, s.artist]), ''].join('\n'))
  }
  for (const f of fs.existsSync(path.join(root, 'years')) ? fs.readdirSync(path.join(root, 'years')) : []) if (/^\d{4}\.md$/.test(f) && !years.has(f.slice(0, 4))) fs.rmSync(path.join(root, 'years', f))
  const undated = months.get('undated')?.length ?? 0, missing = lib.gaps(counted)
  write(path.join(root, 'index.md'), ['# Listening history', '',
    `${plural(counted.length, 'play')}, ${localDay(counted.find((s) => s.at)?.at)} to ${localDay(counted.at(-1)?.at)}`, '',
    ...(doubles ? [`${number(doubles)} more on Last.fm ${doubles === 1 ? 'is' : 'are'} left out, because Spotify and Sonos both reported the same play.`, ''] : []),
    ...(undated ? [`${plural(undated, 'play')} of these came without a date, and are in \`scrobbles/undated\`.`, ''] : []),
    '## Years', '', table(['Year', 'Plays', 'Artists', 'Top artist', 'Top album', 'Top song'], rows), '',
    '## Months', '', table(['Month', 'Plays'], [...months].filter(([m]) => m !== 'undated').sort(([a], [b]) => (a < b ? 1 : -1)).map(([m, items]) => [m.split('/')[1], number(items.length)])), '',
    ...(missing.length ? ['## Gaps', '', 'More than three weeks with nothing scrobbled:', '', table(['From', 'To', 'Days'], missing.map((g) => [g.from, g.to, number(g.days)])), ''] : [])].join('\n'))
  write(path.join(root, 'README.md'), README)
}

const README = `# Last.fm

A copy of a Last.fm listening history: every play, with its time, song, artist and album. Plain files, no database.

- \`index.md\` has the totals for each year and month, and the gaps.
- \`scrobbles/<year>/\` has a file for each month, as a \`.md\` to read and a \`.json\` with every detail, oldest first.
  \`scrobbles/undated\` has plays that were added to Last.fm without a date, so they count here but not in any year.
- \`years/\` has the top 50 artists, albums and songs of each year.
- \`library/\` has every artist, album and song, with how many times it was played, and the first and last time.
  \`library/lengths.json\` has how long some songs are, looked up on MusicBrainz to find doubles. No length means it wasn't there.
- \`downloads/\` has the files this was made from, just as they came. They have a few more details, such as picture sizes.
- \`removed.json\`, if it's there, has plays that were saved here and have since been removed or renamed on Last.fm.
- \`state.json\` says what was imported and when.

Since July 2023, listening on the speakers at home is on Last.fm twice, because Spotify and Sonos both report it. The second one
is kept in \`scrobbles\`, marked \`"double": true\` in the \`.json\`, and left out of everything else: the \`.md\` files and all the counts.
It's only marked when it comes right when the first one would have counted, halfway through the song, so a few doubles are still there.

Times in the \`.json\` files are UTC. Months, and times in the \`.md\` files, are Chicago's. \`mbid\` is a MusicBrainz ID, for finding
the same thing elsewhere. Last.fm doesn't have one for everything.

\`~/Repositories/scripts/lastfm\` built this. To add newer plays, download the history again and run \`lastfm-archive <file>\` on
either Mac. Don't edit files here by hand.
`

/** Looks up how long songs are and saves each answer as it comes. Says how many it couldn't ask about, which the next run will. */
export async function saveLengths({ root, songs, look = lookUp, log = console.log }) {
  if (!songs.length) return 0
  const saved = new Map(readJson(lengthsFile(root), []).map((s) => [lib.trackKey(s), s])), before = saved.size
  try {
    await look(songs, (found) => {
      for (const s of found) saved.set(lib.trackKey(s), s)
      writeFile(lengthsFile(root), lines([...saved].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, s]) => s)))
    }, { log })
  } catch (error) { log(`Stopped looking up song lengths: ${error.message}. Some doubles may still be counted. Run this again to look up the rest.`) }
  return songs.length - (saved.size - before)
}

async function main() {
  const args = process.argv.slice(2), at = args.indexOf('--name'), given = at >= 0 ? args.splice(at, 2)[1] : undefined, [file] = args
  if (!file || args.length > 1 || (file === '-' && !given)) { console.error('Usage: lastfm-archive <file.json>'); return 2 }
  const buffer = file === '-' ? Buffer.concat(await Array.fromAsync(process.stdin)) : fs.readFileSync(file)
  const release = lock(lib.root)
  if (!release) { console.log('Already running.'); return 1 }
  try {
    const run = () => importDownload({ root: lib.root, buffer, name: given ?? file, spotify })
    const spotify = spotifyLengths(spotifyRoot), first = run()
    const missed = await saveLengths({ root: lib.root, songs: first.unknown })
    const { plays, doubles } = first.unknown.length > missed ? run() : first
    const total = `The archive has ${plural(plays, 'play')}${doubles ? `, not counting ${number(doubles)} that Spotify and Sonos both reported` : ''}.`
    if (first.known && !first.added && !first.gone) console.log(`Already imported. ${total}`)
    else console.log(`${plural(first.added, 'new play')}${first.gone ? `, and ${number(first.gone)} no longer on Last.fm, kept in removed.json` : ''}. ${total}`)
    return 0
  } finally { release() }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().then((code) => { process.exitCode = code }, (error) => { console.error(error.message); process.exitCode = 1 })
