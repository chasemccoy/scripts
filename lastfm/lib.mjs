// Reading a download of a Last.fm history, merging it with what's saved, and counting plays.
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

export const root = process.env.LASTFM_ARCHIVE ?? '/Volumes/Warp Core/archives/lastfm'

// Times are saved in UTC. Months and the readable files go by this time zone, whichever computer this runs on.
const clock = new Intl.DateTimeFormat('sv', { timeZone: 'America/Chicago', dateStyle: 'short', timeStyle: 'short' })
export const localTime = (at) => (at ? clock.format(new Date(at)) : '')
export const localDay = (at) => localTime(at).slice(0, 10)

// Plays that were added to Last.fm without a date come with one in 1970, a second apart. Last.fm itself began in 2002.
const FIRST = Date.UTC(2002, 0, 1) / 1000

const drop = (o) => { const kept = Object.entries(o).filter(([, v]) => v); return kept.length ? Object.fromEntries(kept) : undefined }

/** One play, from the way Last.fm's API gives it (user.getRecentTracks). */
function scrobble(t) {
  const uts = Number(t.date.uts), named = (o) => o?.['#text'] || o?.name || undefined
  const s = {
    at: uts >= FIRST ? new Date(uts * 1000).toISOString().replace('.000Z', 'Z') : undefined,
    undated: uts >= FIRST ? undefined : uts, // its place among the plays without a date
    name: t.name, artist: named(t.artist), album: named(t.album),
    mbid: drop({ track: t.mbid, artist: t.artist?.mbid, album: t.album?.mbid }),
  }
  return JSON.parse(JSON.stringify(s))
}

// What Last.fm shows when it has no picture.
const NO_PICTURE = '2a96cbd8b46e442fc41c2b86b821562f'

/** Everything in a download: a list of the API's pages, or a file with one page. It can be gzipped. */
export function readDownload(buffer) {
  const bytes = buffer[0] === 0x1f && buffer[1] === 0x8b ? gunzipSync(buffer) : buffer
  const json = JSON.parse(bytes.toString('utf8'))
  const pages = (Array.isArray(json) ? json : [json]).map((p) => p?.recenttracks ?? p)
  if (!pages.length || !pages.every((p) => p?.track)) throw new Error("This isn't a download of Last.fm's recent tracks: it should be a list of pages, each with its tracks.")
  // A song that's playing right now is listed too, with no date. It isn't a play yet.
  const tracks = pages.flatMap((p) => p.track).filter((t) => t.date?.uts)
  const pictures = new Map(), links = new Map()
  for (const t of tracks) {
    const s = scrobble(t), picture = t.image?.at(-1)?.['#text']
    // Newest first, so the first one found is the latest.
    if (picture && !picture.includes(NO_PICTURE) && s.album && !pictures.has(albumKey(s))) pictures.set(albumKey(s), picture)
    if (t.url && !links.has(trackKey(s))) links.set(trackKey(s), t.url)
  }
  const total = Number(pages[0]['@attr']?.total)
  return { scrobbles: tracks.map(scrobble), pictures, links, total, complete: tracks.length === total, user: pages[0]['@attr']?.user, sha256: createHash('sha256').update(bytes).digest('hex'), bytes }
}

const join = (...parts) => parts.join('\u0000')
export const trackKey = (s) => join(s.artist, s.name)
export const albumKey = (s) => join(s.artist, s.album)
const place = (s) => (s.at ? Date.parse(s.at) / 1000 : s.undated)
export const key = (s) => join(place(s), s.artist, s.name)
const order = (a, b) => place(a) - place(b) || (key(a) < key(b) ? -1 : 1)

/**
 * Adds a download to what's saved. A play is the same one if its time, artist and song are, and the download's details win.
 * If the download is complete, then a saved play from the time it covers that isn't in it has been removed or renamed on
 * Last.fm. Those are given back as `gone`, to be kept apart, since a renamed one would be counted twice.
 */
export function merge(saved, { scrobbles, complete }) {
  const all = new Map(saved.map((s) => [key(s), s])), now = new Map(scrobbles.map((s) => [key(s), s]))
  let from = Infinity, to = -Infinity
  for (const s of scrobbles) { from = Math.min(from, place(s)); to = Math.max(to, place(s)) }
  const gone = complete ? saved.filter((s) => !now.has(key(s)) && place(s) >= from && place(s) <= to) : []
  const added = [...now.keys()].filter((k) => !all.has(k)).length
  for (const [k, s] of now) all.set(k, s)
  for (const s of gone) all.delete(key(s))
  return { all: [...all.values()].sort(order), gone, added }
}

/** Plays by artist, album or song, the most played first, with the first and last time of each. */
export function count(scrobbles, by) {
  const found = new Map()
  for (const s of scrobbles) {
    const k = by(s)
    if (k === undefined) continue
    const c = found.get(k) ?? { key: k, plays: 0, latest: s }
    c.plays++
    if (s.at) { c.first ??= s.at; c.last = s.at }
    c.latest = s
    found.set(k, c)
  }
  return [...found.values()].sort((a, b) => b.plays - a.plays || (a.key < b.key ? -1 : 1))
}
export const byArtist = (s) => s.artist
export const byAlbum = (s) => (s.album ? albumKey(s) : undefined)
export const byTrack = trackKey

/** Stretches of more than three weeks with nothing in them, when the history is likely to be missing something. */
export function gaps(scrobbles) {
  const dated = scrobbles.filter((s) => s.at), out = []
  for (let i = 1; i < dated.length; i++) {
    const days = Math.round((Date.parse(dated[i].at) - Date.parse(dated[i - 1].at)) / 864e5)
    if (days > 21) out.push({ from: localDay(dated[i - 1].at), to: localDay(dated[i].at), days })
  }
  return out
}
