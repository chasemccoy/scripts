// Since July 2023, listening on the Sonos speakers at home reaches Last.fm twice: Spotify reports it and so does Sonos. One gives
// the time the song started. The other gives the time it counted as played, which by Last.fm's rule is halfway through it, or
// after four minutes. So a song that seems to start again right then is the same play. Nobody repeats a song like that: in the
// twelve years before, 91 of 91,000 plays happened to, and since then 13,000 of 93,000.
import path from 'node:path'
import { readJson } from '../spotify/lib.mjs'
import { trackKey } from './lib.mjs'

const since = Date.parse('2023-07-01T05:00:00Z') / 1000
const near = 15 // seconds
const latest = 240 // when a play counts at the latest
const countsAfter = (length) => Math.min(length / 2, latest)
const seconds = (s) => Date.parse(s.at) / 1000

/** A name without notes about guests and remasters. */
export const unadorned = (name) => name
  .replace(/[([](?:feat|ft|with|featuring)\b[^)\]]*[)\]]/gi, '').replace(/ (?:feat|ft|featuring)\.? .*$/i, '')
  .replace(/ - (?:\d{4} )?(?:digital )?remaster(?:ed)?(?: \d{4})?(?: version)?$|[([][^)\]]*\bremaster(?:ed)?\b[^)\]]*[)\]]/gi, '').trim() || name
/** For comparing names from different places: no accents, capitals, punctuation or notes like those. What else is in brackets stays, since a remix or a live version isn't as long as the song. */
export const loosely = (name) => name && (unadorned(name).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/['’‘]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || name)
const nameKey = (artist, name) => `${loosely(artist)}\0${loosely(name)}`

/** How long the songs in the Spotify archive are. Empty when it isn't there. */
export function spotifyLengths(root) {
  const lengths = new Map()
  const { playlists = {} } = readJson(path.join(root, 'state.json'), {})
  for (const file of ['library/liked-songs', ...Object.values(playlists).map((p) => p.path)]) {
    for (const { name, artists, durationMs } of readJson(path.join(root, `${file}.json`), {}).items ?? []) if (name && durationMs) for (const a of artists ?? []) lengths.set(nameKey(a.name, name), durationMs / 1000)
  }
  return lengths
}

/**
 * How long songs are, going by how long it was until the next one started. Two times have to agree, because a song is often
 * skipped or paused. Plays in a row count as one, since they may be the same play.
 */
function lengthsHeard(plays) {
  const times = new Map()
  for (let i = 0, next; i < plays.length; i = next) {
    const song = trackKey(plays[i])
    next = i + 1
    while (plays[next] && trackKey(plays[next]) === song) next++
    const time = plays[next] ? seconds(plays[next]) - seconds(plays[i]) : 0
    if (next - i <= 2 && time > 60 && time < 900) times.set(song, [...(times.get(song) ?? []), time])
  }
  const lengths = new Map()
  for (const [song, all] of times) { const time = agreed(all); if (time) lengths.set(song, time) }
  return lengths
}
/** The time that the most agree on, within 4 seconds. Undefined when no two do. */
export function agreed(times) {
  let most = 1, found
  for (const time of times.sort((a, b) => a - b)) {
    const agree = times.filter((t) => Math.abs(t - time) <= 4).length
    if (agree > most) { most = agree; found = time }
  }
  return found
}

/**
 * Marks the plays that are another one reported again, with `double: true`. `scrobbles` is oldest first. `lookedUp` is what
 * library/lengths.json has. Also gives back the songs that could be doubled but nothing says how long they are, to look up.
 */
export function markDoubles(scrobbles, { spotify = new Map(), lookedUp = [] } = {}) {
  const found = new Map(lookedUp.map((s) => [trackKey(s), s.seconds]))
  const heard = lengthsHeard(scrobbles.filter((s) => s.at))
  const lengthOf = (s) => spotify.get(nameKey(s.artist, s.name)) ?? found.get(trackKey(s)) ?? heard.get(trackKey(s))
  const lastCounted = new Map(), unknown = new Map()
  const marked = scrobbles.map(({ double, ...s }) => {
    if (!s.at) return s
    const song = trackKey(s), at = seconds(s), after = at - lastCounted.get(song)
    if (at >= since && after <= latest + near) {
      const length = lengthOf(s)
      if (length && Math.abs(after - countsAfter(length)) <= near) return { ...s, double: true }
      if (!length && !found.has(song)) unknown.set(song, { name: s.name, artist: s.artist, mbid: s.mbid?.track })
    }
    lastCounted.set(song, at) // so a song played again in full is still two plays
    return s
  })
  return { marked, unknown: [...unknown.values()] }
}
