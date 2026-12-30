// Turning what Spotify sends into plain records, comparing them with what's saved, and writing them out.
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'

export const root = process.env.SPOTIFY_ARCHIVE ?? '/Volumes/Warp Core/archives/spotify'

// Keeps two runs from working on the archive at once. Gives back a function that lets go, or null if one is running.
export function lock(root) {
  // Without this check, an unplugged drive would leave the archive in a plain folder on the Mac's own disk.
  if (!fs.existsSync(path.dirname(root))) throw new Error(`${path.dirname(root)} isn't there. Is Warp Core connected?`)
  fs.mkdirSync(root, { recursive: true })
  const file = path.join(root, '.updating')
  if (fs.existsSync(file)) { try { process.kill(Number(fs.readFileSync(file, 'utf8')), 0); return null } catch {} }
  fs.writeFileSync(file, String(process.pid))
  return () => fs.rmSync(file, { force: true })
}

export const readJson = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (error) { if (error.code === 'ENOENT') return fallback; throw error } }
// Files are only touched when what's in them changes, so running twice in a row leaves the archive exactly as it was. Says if it did.
export const write = (file, data) => {
  const bytes = Buffer.from(data)
  if (fs.existsSync(file) && fs.readFileSync(file).equals(bytes)) return false
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(`${file}.tmp`, bytes)
  fs.renameSync(`${file}.tmp`, file)
  return true
}
export const writeJson = (file, data) => write(file, JSON.stringify(data, null, 2) + '\n')
// Dates in the readable files are in this Mac's time zone. The JSON keeps Spotify's own UTC times.
export const day = (iso) => iso ? new Date(iso).toLocaleDateString('sv') : ''
const drop = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''))
// Playlists from Spotify's early years give 1970 as the date for every song, meaning it isn't known.
const when = (iso) => iso?.startsWith('1970-') ? undefined : iso
// Descriptions arrive with HTML codes such as &amp; and &#x27; in them.
export const plain = (s) => s?.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const link = (o) => o?.external_urls?.spotify
const biggest = (images) => images?.length ? [...images].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0].url : undefined
const people = (list) => list?.filter((a) => a?.name).map((a) => drop({ name: a.name, uri: a.uri }))

export function song(entry) {
  const t = entry.item ?? entry.track ?? entry.episode ?? {}
  const common = { name: t.name, uri: t.uri, url: link(t), durationMs: t.duration_ms, addedAt: when(entry.added_at), addedBy: entry.added_by?.id, explicit: t.explicit || undefined }
  if (t.type === 'episode') return drop({ type: 'episode', ...common, show: t.show && drop({ name: t.show.name, uri: t.show.uri }), released: t.release_date, description: t.description })
  const local = Boolean(entry.is_local ?? t.is_local)
  return drop({
    type: 'track', ...common, artists: people(t.artists) ?? [],
    album: t.album?.name && drop({ name: t.album.name, uri: t.album.uri, artists: people(t.album.artists), kind: t.album.album_type, released: t.album.release_date, artwork: biggest(t.album.images) }),
    disc: t.disc_number, track: t.track_number, isrc: t.external_ids?.isrc, local: local || undefined,
  })
}
export const album = (entry) => {
  const a = entry.album
  return drop({
    name: a.name, uri: a.uri, url: link(a), addedAt: entry.added_at, artists: people(a.artists), kind: a.album_type, released: a.release_date, label: a.label,
    upc: a.external_ids?.upc, artwork: biggest(a.images),
    tracks: a.tracks?.items?.map((t) => drop({ disc: t.disc_number, track: t.track_number, name: t.name, artists: people(t.artists), uri: t.uri, durationMs: t.duration_ms })),
  })
}
export const artist = (a) => drop({ name: a.name, uri: a.uri, url: link(a), genres: a.genres?.length ? a.genres : undefined, image: biggest(a.images) })
export const show = (entry) => { const s = entry.show ?? entry.audiobook ?? entry; return drop({ name: s.name, uri: s.uri, url: link(s), addedAt: entry.added_at, by: s.publisher || s.authors?.map((a) => a.name).join(', '), description: s.description, image: biggest(s.images) }) }

const key = (e) => `${e.uri ?? e.name}|${e.addedAt ?? ''}`

// Spotify blanks out the details of songs it removes. When that happens, the details saved earlier are kept. That's the only
// reliable sign: a song with no countries listed has usually been reissued under another ID, and still plays.
export function keepKnown(now, before = []) {
  const byUri = new Map(before.filter((e) => e.uri).map((e) => [e.uri, e])), current = new Set(now.map(key))
  const vanished = before.filter((e) => !current.has(key(e)))
  return now.map((e) => {
    let old = e.uri && byUri.get(e.uri)
    if (!old && !e.name) { const i = vanished.findIndex((v) => v.addedAt === e.addedAt); if (i >= 0) old = vanished.splice(i, 1)[0] }
    if (!old) return e.name ? e : { ...e, available: false }
    const merged = { ...old, ...e }
    if (!e.artists?.length && old.artists) merged.artists = old.artists
    if (!e.name) merged.available = false
    else if (e.available === undefined) delete merged.available
    return merged
  })
}

// Whether replacing `before` with `now` would lose anything. Added songs don't count: their dates show when they arrived.
export function loses(before, now, { ordered = true } = {}) {
  if ((before.description ?? '') !== (now.description ?? '')) return true
  const a = before.items.map(key), b = now.items.map(key)
  if (!ordered) { const have = new Set(b); return a.some((k) => !have.has(k)) }
  let i = 0
  for (const k of b) if (k === a[i]) i++
  return i < a.length
}

// Spotify serves the same picture from several addresses and in several sizes, which differ in the server, in a folder such
// as /640/ and in the first 16 characters of the picture's code. The one already saved is kept while the picture is the same.
const PICTURES = ['cover', 'artwork', 'image']
const picture = (url) => { try { return new URL(url).pathname.replace(/^\/\d+\//, '/').replace(/ab67[0-9a-f]{12}/g, '') } catch { return '' } }
export const samePicture = (a, b) => picture(a) === picture(b)
export function settle(now, before) {
  if (Array.isArray(now)) { const old = new Map((Array.isArray(before) ? before : []).map((e) => [key(e), e])); return now.map((e) => settle(e, old.get(key(e)))) }
  if (!now || typeof now !== 'object' || !before) return now
  return Object.fromEntries(Object.entries(now).map(([k, v]) => [k, PICTURES.includes(k) && samePicture(v, before[k]) ? before[k] : v && typeof v === 'object' ? settle(v, before[k]) : v]))
}
// Whether two copies say the same thing, whenever they were saved.
export function same(a, b) {
  const [x, y] = [a, b].map((o) => { const { saved, snapshot, ...rest } = JSON.parse(JSON.stringify(o)); return rest })
  return isDeepStrictEqual(x, y)
}

// 2022 and 2022.10 go in a folder for the year. Everything else you made goes in other, and other people's in followed.
export const folder = (name, mine) => !mine ? 'followed' : /^((?:19|20)\d\d)(?:[.\-\/ ](?:0?[1-9]|1[0-2]))?$/.exec(name.trim())?.[1] ?? 'other'
export const fileName = (name) => name.replace(/[\/\\:\x00-\x1f]/g, '-').replace(/^\.+/, '').trim().slice(0, 100).trim() || 'Untitled'

const cell = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/([|\\])/g, '\\$1').trim()
export const table = (heads, rows) => [heads, heads.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n')
const names = (list) => (list ?? []).map((a) => a.name).join(', ')
const note = (e) => e.available === false ? ' (no longer on Spotify)' : e.local ? ' (local file)' : ''
export const songTable = (items) => table(['#', 'Song', 'Artist', 'Album', 'Added'], items.map((e, i) => [i + 1, (e.name ?? 'Unknown') + note(e), e.show?.name ?? names(e.artists), e.album?.name, day(e.addedAt)]))
export const albumTable = (items) => table(['Album', 'Artist', 'Released', 'Added'], items.map((e) => [e.name + note(e), names(e.artists), e.released, day(e.addedAt)]))
export const span = (items) => { const d = items.map((e) => e.addedAt).filter(Boolean).sort(); return d.length ? [day(d[0]), day(d.at(-1))] : ['', ''] }
export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

export function playlistMarkdown(p) {
  const [from, to] = span(p.items)
  return [`# ${p.name}`, '', ...(p.description ? [p.description, ''] : []),
    `- ${plural(p.items.length, 'song')}${from ? `, added ${from === to ? `on ${from}` : `${from} to ${to}`}` : ''}`,
    `- Made by ${p.owner.name ?? p.owner.id}`, `- ${p.url}`, ...(p.itemsHidden ? ['- Spotify doesn\'t share the songs in this playlist'] : []), ...(p.goneSince ? [`- No longer in your Spotify library, as of ${p.goneSince}`] : []),
    '', ...(p.items.length ? [songTable(p.items), ''] : [])].join('\n')
}
