#!/usr/bin/env node
// Saves the audio for playlists in the archive. Each song is kept once in music/, and each playlist gets an .m3u8 file
// that plays its songs in order. Run update.mjs first. It can be stopped and run again, and only fetches what's missing.
//   node music.mjs                yearly and monthly playlists
//   node music.mjs "road trip"    those, and other playlists by name
//   node music.mjs --limit=100    try fewer songs than usual
// Songs come from YouTube through spotDL, as M4A so they're saved without being converted. spotDL gets every detail from
// the archive and runs with an empty settings folder, so it never uses the Spotify app or its sign-in.
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { fileName, folder, lock, plural, readJson, root as archive, write, writeJson } from './lib.mjs'

const CACHE = path.join(os.homedir(), 'Library/Caches/spotify-archive')
const EARLIER = '/Volumes/Warp Core/archives/spotdl'
const BATCH = 20
// YouTube blocked this connection for a day after about 650 songs in one go, so a run stays well under that.
const LIMIT = 300
const id = (uri) => uri?.split(':').pop()
// The same recording often appears on several releases. Its ISRC is the same on all of them, so it's saved once.
export const songKey = (e) => e.isrc ?? e.uri

export function songPath(e) {
  const by = (e.album?.artists?.[0] ?? e.artists[0])?.name ?? 'Unknown artist'
  const number = e.track ? `${e.disc > 1 ? `${e.disc}-` : ''}${String(e.track).padStart(2, '0')} ` : ''
  return path.join('music', fileName(by), fileName(e.album?.name ?? 'Unknown album'), fileName(number + e.name))
}

// What spotDL needs to know about a song. With nothing missing, it doesn't look anything up on Spotify.
export const forSpotdl = (e) => ({
  name: e.name, artists: e.artists.map((a) => a.name), artist: e.artists[0].name, genres: [], disc_number: e.disc ?? 1, disc_count: 0,
  album_name: e.album?.name ?? '', album_artist: (e.album?.artists?.[0] ?? e.artists[0]).name, album_id: id(e.album?.uri) ?? '', album_type: e.album?.kind ?? null,
  duration: Math.round(e.durationMs / 1000), year: Number((e.album?.released ?? '0').slice(0, 4)), date: e.album?.released ?? '', track_number: e.track ?? 1, tracks_count: 0,
  song_id: id(e.uri), explicit: Boolean(e.explicit), publisher: '', url: e.url, isrc: e.isrc ?? null, cover_url: e.album?.artwork ?? null, copyright_text: null,
})

export function playlistFile(p, songs) {
  const lines = ['#EXTM3U', `#PLAYLIST:${p.name}`]
  for (const e of p.items) {
    const title = `${(e.artists ?? []).map((a) => a.name).join(', ')} - ${e.name}`.replace(/\s+/g, ' '), saved = songs[songKey(e)]
    // Players skip lines that start with #, so a song that couldn't be saved is still noted in its place.
    lines.push(...(saved ? [`#EXTINF:${Math.round((e.durationMs ?? 0) / 1000)},${title}`, `../../${saved.file}`] : [`# Not saved: ${title}`]))
  }
  return lines.join('\n') + '\n'
}

export async function saveMusic({ root, names = [], limit = LIMIT, download, probe, earlier = async () => new Map(), log = console.log }) {
  const state = readJson(path.join(root, 'state.json')), indexFile = path.join(root, 'music/index.json'), index = readJson(indexFile, { songs: {}, missing: {} })
  if (!state) throw new Error('There are no saved playlists yet. Run update.mjs first.')
  const wanted = new Set(names.map((n) => n.toLowerCase()))
  const lists = Object.values(state.playlists).filter((k) => /^playlists\/\d{4}\//.test(k.path) || wanted.delete(k.name.toLowerCase())).sort((a, b) => a.path.localeCompare(b.path)).map((k) => ({ rel: k.path, ...readJson(path.join(root, `${k.path}.json`)) }))
  if (wanted.size) throw new Error(`No playlist called ${[...wanted].join(', ')}`)
  const all = new Map()
  for (const p of lists) for (const e of p.items) if (e.type === 'track' && !e.local && e.name && e.artists.length && !all.has(songKey(e))) all.set(songKey(e), e)
  const saved = (k) => index.songs[k] && fs.existsSync(path.join(root, index.songs[k].file))
  const files = new Set(Object.values(index.songs).map((s) => s.file.toLowerCase().replace(/\.\w+$/, '')))
  const count = { reused: 0, downloaded: 0 }

  async function keep(k, e, file, move, details) {
    let rel = index.songs[k]?.file.replace(/\.\w+$/, '') ?? songPath(e)
    if (!index.songs[k] && files.has(rel.toLowerCase())) rel += ` (${k.split(':').pop()})`
    files.add(rel.toLowerCase())
    rel += path.extname(file)
    const to = path.join(root, rel), { seconds } = await probe(file)
    fs.mkdirSync(path.dirname(to), { recursive: true })
    // On the same drive this copy shares its space with the original, so it takes up nothing extra.
    fs.copyFileSync(file, to, fs.constants.COPYFILE_FICLONE)
    if (move) fs.rmSync(file)
    const off = Math.round(seconds - e.durationMs / 1000)
    index.songs[k] = { file: rel, name: e.name, artists: e.artists.map((a) => a.name), uri: e.uri, ...details, saved: new Date().toLocaleDateString('sv'), ...(Math.abs(off) > 5 ? { secondsOff: off } : {}) }
    delete index.missing[k]
  }
  const store = () => { writeJson(indexFile, index); for (const p of lists) write(path.join(root, `${p.rel}.m3u8`), playlistFile(p, index.songs)) }

  let todo = [...all].filter(([k]) => !saved(k))
  log(`${plural(all.size, 'song')} in ${plural(lists.length, 'playlist')}, ${todo.length} still to save`)
  if (todo.length) {
    const have = await earlier()
    for (const [k, e] of todo) if (have.has(e.isrc)) { const h = have.get(e.isrc); await keep(k, e, h.file, false, { source: h.source, from: 'earlier download' }); count.reused++ }
    if (count.reused) log(`${count.reused} reused from earlier downloads`)
    store()
    todo = todo.filter(([k]) => !saved(k))
  }
  // Songs that haven't been tried go first, so ones that can't be found don't use up the run.
  todo = todo.sort(([a], [b]) => Boolean(index.missing[a]) - Boolean(index.missing[b])).slice(0, limit)
  let stopped = false, round = 1
  const refused = new Set()
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH), got = await download(batch.map(([, e]) => e))
    for (const [k, e] of batch) {
      const file = got.files.get(id(e.uri))
      if (file) { await keep(k, e, file, true, { source: (await probe(file)).source, from: 'YouTube' }); count.downloaded++ }
      else {
        const why = got.errors.get(id(e.uri)) ?? 'nothing close enough was found'
        if (/download error/i.test(why)) refused.add(k)
        index.missing[k] = { name: e.name, artists: e.artists.map((a) => a.name), uri: e.uri, why, since: index.missing[k]?.since ?? new Date().toLocaleDateString('sv') }
      }
    }
    store()
    log(`${Math.min(i + BATCH, todo.length)} of ${todo.length} done, ${count.downloaded} downloaded`)
    // A batch where nothing arrives and most songs were found but refused means YouTube has begun refusing everything. Carrying
    // on would only make that worse. Songs that simply aren't on YouTube don't count.
    if (!got.files.size && batch.length === BATCH && batch.filter(([k]) => refused.has(k)).length > BATCH / 2) { stopped = true; break }
    // YouTube sometimes refuses a song and then allows it a little later, so those get one more try at the end.
    if (i + BATCH >= todo.length && round === 1 && refused.size) {
      todo = todo.filter(([k]) => refused.has(k)); i = -BATCH; round = 2
      log(`Trying ${plural(todo.length, 'refused song')} again`)
    }
  }
  store()
  const left = [...all].filter(([k]) => !saved(k))
  return { ...count, stopped, total: all.size, missing: left.filter(([k]) => index.missing[k]).map(([, e]) => e), untried: left.filter(([k]) => !index.missing[k]).length, off: [...all.keys()].map((k) => index.songs[k]).filter((s) => s?.secondsOff) }
}

const run = promisify(execFile)
async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:format_tags=TSRC,comment', '-of', 'json', file])
  const { duration, tags = {} } = JSON.parse(stdout).format
  return { seconds: Number(duration), isrc: tags.TSRC, source: tags.comment }
}
async function earlier() {
  const found = new Map(), files = fs.existsSync(EARLIER) ? fs.readdirSync(EARLIER, { recursive: true }).filter((f) => f.endsWith('.mp3') && !path.basename(f).startsWith('._')).map((f) => path.join(EARLIER, f)) : []
  await Promise.all(Array.from({ length: 6 }, async () => { for (let f; (f = files.pop());) { try { const p = await probe(f); if (p.isrc) found.set(p.isrc, { file: f, source: p.source }) } catch {} } }))
  return found
}
async function download(songs) {
  const home = path.join(CACHE, 'spotdl'), out = path.join(CACHE, 'incoming'), list = path.join(CACHE, 'batch.spotdl'), errors = path.join(CACHE, 'errors.txt')
  for (const f of [out, errors]) fs.rmSync(f, { recursive: true, force: true })
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(out, { recursive: true })
  writeJson(list, songs.map(forSpotdl))
  const bin = process.env.SPOTDL ?? path.join(os.homedir(), '.local/bin/spotdl')
  let text = ''
  await new Promise((resolve, reject) => {
    const p = spawn(bin, ['download', list, '--format', 'm4a', '--bitrate', 'disable', '--output', path.join(out, '{track-id}.{output-ext}'), '--threads', '2', '--simple-tui', '--save-errors', errors,
      // YouTube makes yt-dlp run some JavaScript, and refuses many of the downloads if it can't. This lets it use Node.
      `--yt-dlp-args=--js-runtimes 'node:${process.execPath}'`], { cwd: CACHE, env: { ...process.env, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
    // Twenty songs take a few minutes. A batch that's still going after twenty has got stuck.
    const timer = setTimeout(() => p.kill(), 20 * 60000)
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { text = (text + d).slice(-200000) })
    p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('spotDL isn\'t installed. Run: pipx install --python python3.13 spotdl') : e))
    p.on('close', () => { clearTimeout(timer); resolve() })
  })
  const files = new Map(fs.readdirSync(out).filter((f) => f.endsWith('.m4a')).map((f) => [f.slice(0, -4), path.join(out, f)]))
  const lines = (fs.existsSync(errors) ? fs.readFileSync(errors, 'utf8') : '').split('\n')
  const why = new Map(songs.map((e) => [id(e.uri), lines.find((l) => l.includes(id(e.uri)))?.replace(/^\S*open\.spotify\.com\S*\s*-?\s*/, '').trim()]))
  if (!files.size) console.log(text.split('\n').filter((l) => /error|sign in|bot|429|403/i.test(l)).slice(-5).join('\n'))
  return { files, errors: why }
}

async function main() {
  const release = lock(archive)
  if (!release) { console.log('Already running.'); return 1 }
  try {
    const args = process.argv.slice(2), limit = args.find((a) => a.startsWith('--limit'))
    if (limit && !/^--limit=[1-9]\d*$/.test(limit)) throw new Error('Write the limit as --limit=100')
    const r = await saveMusic({ root: archive, names: args.filter((a) => a !== limit), limit: limit ? Number(limit.split('=')[1]) : LIMIT, download, probe, earlier })
    console.log(`\n${r.total - r.missing.length - r.untried} of ${plural(r.total, 'song')} saved: ${r.downloaded} downloaded and ${r.reused} reused this time`)
    if (r.stopped) console.log('Stopped early, because nothing was coming through. YouTube blocks connections that download a lot, so leave it for a day, then run this again. If other videos download fine, run: pipx upgrade spotdl --include-deps')
    if (r.untried) console.log(`${plural(r.untried, 'song')} not tried yet.${r.stopped ? '' : ' That\'s enough for one day, so YouTube doesn\'t block this connection. Run it again tomorrow.'}`)
    if (r.missing.length && !r.stopped) console.log(`Couldn't find:\n  ${r.missing.map((e) => `${e.artists.map((a) => a.name).join(', ')} - ${e.name}`).join('\n  ')}`)
    if (r.off.length) console.log(`Length differs from Spotify's, so these may be the wrong version:\n  ${r.off.map((s) => `${s.artists.join(', ')} - ${s.name} (${s.secondsOff > 0 ? '+' : ''}${s.secondsOff}s)`).join('\n  ')}`)
    return r.missing.length || r.untried ? 1 : 0
  } finally { release() }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().then((code) => { process.exitCode = code }, (error) => { console.error(error.message); process.exitCode = 1 })
