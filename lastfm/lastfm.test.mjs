import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { importDownload } from './import.mjs'
import { gaps, localDay, readDownload } from './lib.mjs'

const uts = (iso) => String(typeof iso === 'number' ? iso : Date.parse(iso) / 1000)
const play = (at, name = 'Song', artist = 'Artist', album = 'Album', extra = {}) => ({
  name, artist: { '#text': artist, mbid: 'artist-id' }, album: { '#text': album, mbid: '' }, mbid: '', streamable: '0', url: `https://last.fm/${name}`,
  image: [{ size: 'extralarge', '#text': `https://img/${album}.jpg` }], date: { uts: uts(at), '#text': '' }, ...extra,
})
/** A download as it comes: newest first, in pages. */
const download = (plays, { total = plays.length, user = 'someone', perPage = 2 } = {}) => {
  const pages = []
  for (let i = 0; i < plays.length; i += perPage) pages.push({ track: plays.slice(i, i + perPage), '@attr': { user, total: String(total) } })
  return Buffer.from(JSON.stringify(pages))
}
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lastfm-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const run = (buffer, name = 'history.json', now = '2026-12-30T12:00:00Z') => { const { unknown, ...r } = importDownload({ root, buffer, name, now: new Date(now), log: () => {} }); return r }
  const json = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')), text = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
  const files = () => fs.readdirSync(root, { recursive: true }).filter((f) => fs.statSync(path.join(root, f)).isFile()).sort()
  const state = () => files().map((f) => { const s = fs.statSync(path.join(root, f)); return [f, s.size, s.mtimeMs, s.ino].join() })
  return { root, run, json, text, files, state }
}

test('files plays by month in Chicago, with the ones that have no date apart', (t) => {
  const { run, json, text, files, root } = setup(t)
  // 3 AM UTC on June 1 is still May 31 in Chicago.
  const buffer = download([play('2024-06-01T12:00:00Z', 'B | side'), play('2024-06-01T03:00:00Z'), play(2, 'Old'), play(1, 'Older')])
  assert.deepEqual(run(buffer), { plays: 4, doubles: 0, added: 4, gone: 0, known: false })
  assert.deepEqual(files().filter((f) => f.startsWith('scrobbles')), ['scrobbles/2024/2024.05.json', 'scrobbles/2024/2024.05.md', 'scrobbles/2024/2024.06.json', 'scrobbles/2024/2024.06.md', 'scrobbles/undated.json', 'scrobbles/undated.md'])
  assert.deepEqual(json('scrobbles/2024/2024.05.json'), [{ at: '2024-06-01T03:00:00Z', name: 'Song', artist: 'Artist', album: 'Album', mbid: { artist: 'artist-id' } }])
  assert.match(text('scrobbles/2024/2024.06.md'), /\| 2024-06-01 07:00 \| B \\\| side \|/)
  assert.deepEqual(json('scrobbles/undated.json').map((s) => [s.undated, s.name]), [[1, 'Older'], [2, 'Old']])
  assert.match(text('index.md'), /2 plays of these came without a date/)
  assert.deepEqual(gunzipSync(fs.readFileSync(path.join(root, 'downloads/history.json.gz'))), buffer)
})

test('running it again with the same download changes nothing', (t) => {
  const { run, state } = setup(t), buffer = download([play('2024-06-02T12:00:00Z'), play('2024-05-01T12:00:00Z')])
  run(buffer)
  const before = state()
  assert.deepEqual(run(buffer, 'another name.json', '2027-01-01T00:00:00Z'), { plays: 2, doubles: 0, added: 0, gone: 0, known: true })
  assert.deepEqual(run(gzipSync(buffer), 'history.json.gz'), { plays: 2, doubles: 0, added: 0, gone: 0, known: true })
  assert.deepEqual(state(), before)
})

test('a later download only adds what is new, and an older one afterwards takes nothing away', (t) => {
  const { run, json, state } = setup(t)
  const first = [play('2024-06-02T12:00:00Z'), play('2024-05-01T12:00:00Z')], second = [play('2024-07-01T12:00:00Z', 'New'), ...first]
  run(download(first))
  assert.deepEqual(run(download(second), 'history.json'), { plays: 3, doubles: 0, added: 1, gone: 0, known: false })
  assert.equal(json('state.json').imports[1].file, 'downloads/history (2).json.gz')
  const before = state()
  assert.equal(run(download(first)).plays, 3)
  assert.deepEqual(state(), before)
})

test('plays that are gone from Last.fm are kept apart, and a new album name is just an update', (t) => {
  const { run, json } = setup(t)
  run(download([play('2024-06-03T12:00:00Z'), play('2024-06-02T12:00:00Z', 'Mispelled'), play('2024-06-01T12:00:00Z')]))
  const fixed = [play('2024-06-03T12:00:00Z', 'Song', 'Artist', 'Album (Deluxe)'), play('2024-06-02T12:00:00Z', 'Misspelled'), play('2024-06-01T12:00:00Z')]
  assert.deepEqual(run(download(fixed), 'fixed.json'), { plays: 3, doubles: 0, added: 1, gone: 1, known: false })
  assert.deepEqual(json('scrobbles/2024/2024.06.json').map((s) => [s.name, s.album]), [['Song', 'Album'], ['Misspelled', 'Album'], ['Song', 'Album (Deluxe)']])
  assert.deepEqual(json('removed.json').map((s) => [s.name, s.goneSince]), [['Mispelled', '2026-12-30']])
})

test('part of a history never removes anything', (t) => {
  const { run, files } = setup(t)
  run(download([play('2024-06-03T12:00:00Z'), play('2024-06-02T12:00:00Z', 'Middle'), play('2024-06-01T12:00:00Z')]))
  // Cut short: it says there are more than it has.
  assert.equal(run(download([play('2024-06-03T12:00:00Z'), play('2024-06-01T12:00:00Z')], { total: 9 }), 'cut.json').plays, 3)
  // Only the last few days: complete for those, and says nothing about the rest.
  assert.equal(run(download([play('2024-06-04T12:00:00Z', 'Next'), play('2024-06-03T12:00:00Z')]), 'recent.json').plays, 4)
  assert.ok(!files().includes('removed.json'))
})

test('counts plays, and keeps pictures and links from earlier downloads', (t) => {
  const { run, json, text } = setup(t)
  run(download([play('2024-06-03T12:00:00Z', 'One'), play('2024-06-02T12:00:00Z', 'Two', 'Other', ''), play('2023-06-01T12:00:00Z', 'One')]))
  run(download([play('2024-06-04T12:00:00Z', 'Three')]), 'recent.json')
  assert.deepEqual(json('library/artists.json').map((a) => [a.name, a.plays, a.first]), [['Artist', 3, '2023-06-01T12:00:00Z'], ['Other', 1, '2024-06-02T12:00:00Z']])
  assert.deepEqual(json('library/albums.json').map((a) => [a.name, a.plays, a.picture]), [['Album', 3, 'https://img/Album.jpg']])
  assert.deepEqual(json('library/songs.json')[0], { name: 'One', artist: 'Artist', plays: 2, first: '2023-06-01T12:00:00Z', last: '2024-06-03T12:00:00Z', url: 'https://last.fm/One' })
  assert.match(text('years/2024.md'), /3 plays/)
  assert.match(text('index.md'), /\| 2023-06-01 \| 2024-06-02 \| 367 \|/)
})

test('refuses what it should', (t) => {
  const { run } = setup(t)
  run(download([play('2024-06-03T12:00:00Z')]))
  assert.throws(() => run(download([play('2024-06-03T12:00:00Z')], { user: 'else' })), /else's, and the archive is someone's/)
  assert.throws(() => run(Buffer.from('{"a":1}')), /isn't a download/)
})

test('a song that is playing right now is not a play, and quiet weeks are gaps', () => {
  const now = { ...play('2024-06-03T12:00:00Z'), date: undefined, '@attr': { nowplaying: 'true' } }
  const { scrobbles, complete } = readDownload(download([now, play('2024-06-03T12:00:00Z')], { total: 1 }))
  assert.equal(scrobbles.length, 1)
  assert.ok(complete)
  assert.deepEqual(gaps([{ at: '2024-01-01T12:00:00Z' }, { undated: 4 }, { at: '2024-01-10T12:00:00Z' }]), [])
  assert.equal(localDay('2024-01-01T05:00:00Z'), '2023-12-31')
})
