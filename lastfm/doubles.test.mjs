import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { loosely, markDoubles, spotifyLengths } from './doubles.mjs'
import { importDownload, saveLengths } from './import.mjs'
import { lookUp } from './musicbrainz.mjs'

const start = Date.parse('2024-06-08T15:00:00Z')
const play = (name, seconds, from = start) => ({ at: new Date(from + seconds * 1000).toISOString(), name, artist: 'Artist' })
const lookedUp = [['a', 200], ['b', 180], ['long', 700]].map(([name, seconds]) => ({ name, artist: 'Artist', seconds }))
/** The places of the plays that are marked. */
const marked = (plays, from, known = lookedUp) => markDoubles(plays.map(([name, s]) => play(name, s, from)), { lookedUp: known }).marked.flatMap((s, i) => (s.double ? [i] : []))

test('a play that starts halfway through the same song is that play again', () => {
  assert.deepEqual(marked([['a', 0], ['a', 101], ['b', 200], ['b', 288]]), [1, 3])
  assert.deepEqual(marked([['long', 0], ['long', 241]]), [1]) // a long one counts after four minutes
  assert.deepEqual(marked([['a', 0], ['b', 95], ['a', 100]]), [2]) // the next song can be reported in between
})

test('playing a song again is two plays, reported once or twice', () => {
  assert.deepEqual(marked([['a', 0], ['a', 200], ['a', 400]]), [])
  assert.deepEqual(marked([['a', 0], ['a', 100], ['a', 200], ['a', 300]]), [1, 3])
  assert.deepEqual(marked([['a', 0], ['a', 140]]), []) // started over
})

test('nothing before July 2023 is marked, and neither is a play without a date', () => {
  assert.deepEqual(marked([['a', 0], ['a', 100]], Date.parse('2023-06-30T12:00:00Z')), [])
  assert.deepEqual(markDoubles([{ undated: 1, name: 'a', artist: 'Artist' }, { undated: 101, name: 'a', artist: 'Artist' }], { lookedUp }).marked.filter((s) => s.double), [])
})

test('how long a song is can come from when the next one started, if two times agree', () => {
  const twice = [['x', 0], ['b', 240], ['x', 1000], ['x', 1120], ['b', 1241]]
  assert.deepEqual(marked(twice), [3])
  assert.deepEqual(marked(twice.slice(2)), []) // once isn't enough: it could be a short song played twice
})

test('asks about songs that could be doubled and have no length, until the answer is that nobody knows', () => {
  const plays = [play('x', 0), play('x', 100), play('y', 300), play('y', 900), play('a', 2000), play('a', 2100)]
  assert.deepEqual(markDoubles(plays, { lookedUp }).unknown.map((s) => s.name), ['x'])
  assert.deepEqual(markDoubles(plays, { lookedUp: [...lookedUp, { name: 'x', artist: 'Artist' }] }).unknown, [])
})

test('marks are worked out again each time', () => {
  const once = markDoubles([play('a', 0), play('a', 100)], { lookedUp }).marked
  assert.equal(once[1].double, true)
  assert.deepEqual(markDoubles(once, { lookedUp }).marked, once)
  assert.equal(markDoubles(once, { lookedUp: [{ name: 'a', artist: 'Artist', seconds: 400 }] }).marked[1].double, undefined)
})

test('names are compared without what differs from place to place', () => {
  assert.equal(loosely('Déjà Vu (feat. Someone) - 2011 Remaster'), 'deja vu')
  assert.equal(loosely('Song [with Someone]'), 'song')
  assert.equal(loosely('Song (Live at Home)'), 'song live at home') // not as long as the song
  assert.equal(loosely('Feature Film'), 'feature film')
  assert.equal(loosely('???'), '???')
  assert.equal(loosely('Isn’t It'), loosely("Isn't It"))
})

const folder = (t) => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lastfm-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return root }

test('reads lengths from the Spotify archive, or does without it', (t) => {
  const root = folder(t), put = (file, data) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), JSON.stringify(data)) }
  assert.equal(spotifyLengths(root).size, 0)
  put('state.json', { playlists: { one: { path: 'playlists/One' }, gone: { path: 'playlists/Gone' } } })
  put('playlists/One.json', { items: [{ name: 'Song (feat. Guest)', artists: [{ name: 'Ártist' }, { name: 'Guest' }], durationMs: 200_000 }, { name: 'Local' }] })
  const { marked } = markDoubles([{ ...play('Song', 0) }, { ...play('Song', 100) }], { spotify: spotifyLengths(root) })
  assert.deepEqual(marked.map((s) => s.double), [undefined, true])
})

test('doubles stay in the archive, marked, and are not counted', async (t) => {
  const root = folder(t), uts = (s) => String(start / 1000 + s), track = (name, s) => ({ name, artist: { '#text': 'Artist' }, album: { '#text': 'Album' }, date: { uts: uts(s) } })
  const buffer = Buffer.from(JSON.stringify([{ track: [track('b', 300), track('x', 100), track('x', 0)], '@attr': { user: 'someone', total: '3' } }]))
  const run = (now) => importDownload({ root, buffer, name: 'history.json', now: new Date(now), log: () => {} })
  const json = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')), text = (file) => fs.readFileSync(path.join(root, file), 'utf8')
  const files = () => fs.readdirSync(root, { recursive: true }).map((f) => `${f} ${fs.statSync(path.join(root, f)).mtimeMs}`).filter((f) => !/^(library|scrobbles|scrobbles\/2024|years|downloads) /.test(f)).sort()

  const first = run('2026-12-29T12:00:00Z')
  assert.deepEqual([first.plays, first.doubles, first.unknown.map((s) => s.name)], [3, 0, ['x']])
  assert.equal(await saveLengths({ root, songs: first.unknown, look: async (songs, save) => save([{ name: 'x', artist: 'Artist', seconds: 202 }]) }), 0)
  const second = run('2026-12-29T13:00:00Z')
  assert.deepEqual([second.plays, second.doubles, second.added, second.unknown], [2, 1, 0, []])
  assert.deepEqual(json('scrobbles/2024/2024.06.json').map((s) => [s.name, s.double]), [['x', undefined], ['x', true], ['b', undefined]])
  assert.match(text('scrobbles/2024/2024.06.md'), /2 plays, and 1 double left out/)
  assert.equal(text('scrobbles/2024/2024.06.md').match(/\| x \|/g).length, 1)
  assert.deepEqual(json('library/songs.json').map((s) => [s.name, s.plays]), [['b', 1], ['x', 1]])
  assert.deepEqual(json('library/artists.json').map((s) => s.plays), [2])
  assert.match(text('years/2024.md'), /2 plays/)
  assert.match(text('index.md'), /1 more on Last.fm is left out/)
  const state = json('state.json')
  assert.deepEqual([state.plays, state.doubles, state.lastRun], [2, 1, '2026-12-29T13:00:00.000Z'])

  const before = files()
  run('2026-12-30T12:00:00Z')
  assert.deepEqual(files(), before)
})

test('keeps the answers it got when MusicBrainz stops answering', async (t) => {
  const root = folder(t), said = []
  const look = async (songs, save) => { save([{ name: 'one', artist: 'Artist', seconds: 100 }]); throw new Error('MusicBrainz is too busy to answer') }
  assert.equal(await saveLengths({ root, songs: [{ name: 'one', artist: 'Artist' }, { name: 'two', artist: 'Artist' }], look, log: (s) => said.push(s) }), 1)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'library/lengths.json'), 'utf8')), [{ name: 'one', artist: 'Artist', seconds: 100 }])
  assert.match(said[0], /too busy to answer\. .*Run this again/)
})

test('looks songs up by ID, then by name, and waits when MusicBrainz is busy', async () => {
  const asked = [], found = []
  const recording = (id, title, artist, length, more) => ({ id, title, length, 'artist-credit': [{ name: artist, artist: { name: artist } }], ...more })
  const answers = [null, // busy
    [recording('id-1', 'One', 'Artist', 100_400), recording('other', 'Two', 'Artist', 200_000, { releases: [{ media: [{ track: [{ id: 'track-2' }] }] }] })],
    [recording('r1', 'Three', 'Artist', 300_000), recording('r2', 'Three', 'Artist', 301_000), recording('r3', 'Three', 'Artist', 250_000), recording('r4', 'Three', 'Artist', 420_000, { disambiguation: 'live, 2019' }), recording('r5', 'Four', 'Someone Else', 90_000), recording('r6', "Isn't", 'Artist', 150_000)]]
  const fetch = async (url, { headers }) => { asked.push(decodeURIComponent(url.split('query=')[1])); assert.equal(headers['User-Agent'], 'lastfm-archive/1.0'); const a = answers.shift(); return a ? { ok: true, json: async () => ({ recordings: a }) } : { ok: false, status: 503 } }
  await lookUp([{ name: 'One', artist: 'Artist', mbid: 'id-1' }, { name: 'Two', artist: 'Artist', mbid: 'track-2' }, { name: 'Three', artist: 'Artist', mbid: 'gone' }, { name: 'Isn’t (feat. Guest)', artist: 'Artist' }, { name: 'Four', artist: 'Artist' }], (some) => found.push(...some), { fetch, pause: 0 })
  assert.deepEqual(found, [{ name: 'One', artist: 'Artist', seconds: 100 }, { name: 'Two', artist: 'Artist', seconds: 200 }, { name: 'Three', artist: 'Artist', seconds: 300 }, { name: 'Isn’t (feat. Guest)', artist: 'Artist', seconds: 150 }, { name: 'Four', artist: 'Artist' }])
  assert.equal(asked.length, 3)
  assert.match(asked[2], /recording:"Isn’t" AND artistname:"Artist"/) // a search doesn't find it without the apostrophe
  assert.match(asked[0], /^rid:id-1 OR tid:id-1 OR rid:track-2/)
})
