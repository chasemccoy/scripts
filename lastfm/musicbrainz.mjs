// Looking up how long songs are on MusicBrainz, a free public music database. It's sent songs' IDs, or their names and artists.
import { setTimeout as wait } from 'node:timers/promises'
import { agreed, loosely, unadorned } from './doubles.mjs'

// It asks for no more than one request a second. It's also often too busy to answer, and says so with a 503.
const pause = 1100, patience = 12

async function search(query, { fetch, pause }) {
  for (let tried = 0; tried < patience; tried++) {
    await wait(pause * Math.min(1 + tried / 2, 5))
    const response = await fetch(`https://musicbrainz.org/ws/2/recording?fmt=json&limit=100&query=${encodeURIComponent(query)}`, { headers: { 'User-Agent': 'lastfm-archive/1.0' }, signal: AbortSignal.timeout(30_000) }).catch(() => null)
    if (response?.ok) return (await response.json()).recordings ?? []
    await response?.body?.cancel()
    if (response && response.status !== 503 && response.status !== 429) throw new Error(`MusicBrainz answered ${response.status}`)
  }
  throw new Error('MusicBrainz is too busy to answer')
}

const quoted = (text) => `"${text.replace(/[\\"]/g, '\\$&')}"`
const seconds = (r) => Math.round(r.length / 1000)
const groups = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n))

/** Recordings by any of the artist's names, with the same name as the song. Live ones and remixes have it in their note. */
function matching(recordings, song) {
  const [artist, name] = [loosely(song.artist), loosely(song.name)]
  return recordings.filter((r) => r.length && loosely(r.title) === name && (r['artist-credit'] ?? []).some((a) => [a.name, a.artist?.name].some((n) => n && loosely(n) === artist)))
}
/** The length of the version most of them are. */
function usual(recordings) {
  const studio = recordings.filter((r) => !/live|remix|demo|instrumental|karaoke/i.test(r.disambiguation ?? ''))
  const times = (studio.length ? studio : recordings).map(seconds)
  return agreed(times) ?? times[0]
}

/**
 * Finds how long each song is, and hands over each lot of answers as it comes, so that stopping halfway keeps them. A song
 * MusicBrainz doesn't have comes back without `seconds`, so it isn't asked about again.
 */
export async function lookUp(songs, save, { fetch = globalThis.fetch, pause: between = pause, log = () => {} } = {}) {
  const ask = (query) => search(query, { fetch, pause: between })
  const answer = (song, time) => ({ name: song.name, artist: song.artist, ...(time ? { seconds: time } : {}) })
  const left = []
  let done = 0
  const progress = () => log(`Song lengths looked up: ${done} of ${songs.length}`)

  // Last.fm's IDs are for a recording, or for a song on one album.
  for (const group of groups(songs.filter((s) => s.mbid), 40)) {
    const recordings = await ask(group.map((s) => `rid:${s.mbid} OR tid:${s.mbid}`).join(' OR ')), found = []
    const byId = new Map(recordings.filter((r) => r.length).flatMap((r) => [r.id, ...(r.releases ?? []).flatMap((a) => a.media ?? []).flatMap((m) => m.track ?? []).map((t) => t.id)].map((id) => [id, r])))
    for (const song of group) { const r = byId.get(song.mbid); if (r) found.push(answer(song, seconds(r))); else left.push(song) }
    done += found.length
    if (found.length) save(found)
    progress()
  }
  // The rest by name, a few at a time. A song that's missing from a full answer may have been crowded out, so it's asked for alone.
  const byName = (s) => `(recording:${quoted(unadorned(s.name))} AND artistname:${quoted(s.artist)} AND video:false)`
  const alone = []
  for (const group of groups([...left, ...songs.filter((s) => !s.mbid)], 8)) {
    const recordings = await ask(group.map(byName).join(' OR ')), found = []
    for (const song of group) {
      const same = matching(recordings, song)
      if (same.length || recordings.length < 100) found.push(answer(song, same.length ? usual(same) : undefined)); else alone.push(song)
    }
    done += found.length
    if (found.length) save(found)
    progress()
  }
  for (const song of alone) {
    const same = matching(await ask(byName(song)), song)
    save([answer(song, same.length ? usual(same) : undefined)])
    if (++done % 10 === 0 || done === songs.length) progress()
  }
}
