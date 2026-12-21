import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Spotify } from './api.mjs'
import { fileName, folder, keepKnown, loses, plain, table } from './lib.mjs'
import { update } from './update.mjs'
import { forSpotdl, saveMusic, songPath } from './music.mjs'

// A small stand-in for Spotify. `playlists` and `liked` can be changed between runs.
const track = (n, extra = {}) => ({ type: 'track', name: `Song ${n}`, uri: `spotify:track:${n}`, external_urls: { spotify: `https://open.spotify.com/track/${n}` }, duration_ms: 1000, artists: [{ name: `Artist ${n}`, uri: `spotify:artist:${n}` }], album: { name: `Album ${n}`, artists: [], images: [] }, external_ids: { isrc: `ISRC${n}` }, available_markets: ['US'], ...extra })
const entry = (n, extra) => ({ added_at: `2022-10-${String(n).padStart(2, '0')}T18:00:00Z`, added_by: { id: 'me' }, item: track(n, extra) })
const playlist = (id, name, items, extra = {}) => ({ id, name, items, snapshot: JSON.stringify([name, items]), owner: { id: 'me', display_name: 'Me' }, cover: `https://image-cdn-ak.spotifycdn.com/image/ab67706c0000bebb${id}`, ...extra })

function world(playlists) {
  const w = { root: fs.mkdtempSync(path.join(os.tmpdir(), 'spotify-')), playlists, liked: [entry(1)], calls: [], quota: Infinity, short: false }
  const page = (all, url) => { const u = new URL(url), at = Number(u.searchParams.get('offset') ?? 0), size = Number(u.searchParams.get('limit') ?? 20); u.searchParams.set('offset', at + size); return { items: all.slice(at, at + size), total: all.length + (w.short ? 5 : 0), next: at + size < all.length ? u.href : null } }
  globalThis.fetch = async (url, { headers }) => {
    assert.equal(headers.authorization, 'Bearer token')
    const p = new URL(url).pathname.replace('/v1', '')
    w.calls.push(p)
    const send = (body, status = 200, h = {}) => new Response(JSON.stringify(body), { status, headers: h })
    if (w.calls.length > w.quota) return send({ error: { status: 429, message: 'Too many requests', reason: 'QUOTA_EXCEEDED' } }, 429, { 'retry-after': '3600' })
    if (p === '/me') return send({ id: 'me' })
    if (p === '/me/playlists') return send(page(w.playlists.map((l) => ({ id: l.id, name: l.name, description: l.description ?? '', owner: l.owner, snapshot_id: l.snapshot, images: [{ url: l.cover, width: 640 }], external_urls: { spotify: `https://open.spotify.com/playlist/${l.id}` } })), url))
    const m = p.match(/^\/playlists\/(\w+)\/items$/)
    if (m) { const l = w.playlists.find((l) => l.id === m[1]); return l.hidden ? send({ error: { status: 404, message: 'Not found' } }, 404) : send(page(l.items, url)) }
    if (p === '/me/tracks') return send(page(w.liked, url))
    if (p === '/me/following') return send({ artists: { items: [{ name: 'Artist 1', uri: 'spotify:artist:1' }], total: 1, next: null } })
    return send(page([], url))
  }
  w.run = () => { w.calls = []; return update({ root: w.root, api: new Spotify({ token: async () => 'token', pause: async () => {} }), log: () => {}, getImage: async (u) => Buffer.from(u) }) }
  w.read = (f) => JSON.parse(fs.readFileSync(path.join(w.root, f), 'utf8'))
  w.has = (f) => fs.existsSync(path.join(w.root, f))
  w.versions = (f) => w.has(`versions/${f}`) ? fs.readdirSync(path.join(w.root, 'versions', f)) : []
  return w
}

test('yearly and monthly playlists are grouped by year', () => {
  assert.equal(folder('2022', true), '2022'); assert.equal(folder('2022.10', true), '2022'); assert.equal(folder('2022.13', true), 'other')
  assert.equal(folder('1989', true), '1989'); assert.equal(folder('2022 favourites', true), 'other'); assert.equal(folder('2022.10', false), 'followed')
})
test('names are safe to use as files', () => { assert.equal(fileName('AC/DC: live'), 'AC-DC- live'); assert.equal(fileName('../../x'), '-..-x'); assert.equal(fileName('...'), 'Untitled'); assert.equal(fileName('mix🍄'), 'mix🍄') })
test('tables and descriptions read cleanly', () => { assert.match(table(['a'], [['x | y\nz']]), /x \\\| y z/); assert.equal(plain('Rock &amp; Roll &#x27;n&#39; &lt;3'), `Rock & Roll 'n' <3`) })

test('a first run saves everything, and a second one only asks for the lists', async () => {
  const w = world([playlist('a1', '2022.10', Array.from({ length: 130 }, (_, i) => entry(1 + (i % 28)))), playlist('b2', 'road trip', [entry(3)])])
  assert.deepEqual((await w.run()).problems, [])
  assert.equal(w.read('playlists/2022/2022.10.json').items.length, 130)
  assert.equal(w.read('playlists/2022/2022.10.json').items[0].isrc, 'ISRC1')
  assert.ok(w.has('playlists/2022/2022.10.jpg')); assert.ok(w.has('playlists/other/road trip.md')); assert.ok(w.has('README.md'))
  assert.match(fs.readFileSync(path.join(w.root, 'index.md'), 'utf8'), /## 2022\n[\s\S]*2022\.10 \| 130 \| 2022-10-01/)
  assert.equal(w.read('library/liked-songs.json').items.length, 1); assert.ok(w.read('library/artists.json').items[0].firstSaved)
  await w.run()
  assert.equal(w.calls.filter((c) => c.includes('/items')).length, 0); assert.equal(w.versions('playlists/2022/2022.10').length, 0)
})
test('adding songs keeps no earlier copy, removing or reordering them does', async () => {
  const w = world([playlist('a1', '2022.10', [entry(1), entry(2)])]), set = (items) => { w.playlists = [playlist('a1', '2022.10', items)] }
  await w.run(); set([entry(1), entry(5), entry(2)]); await w.run()
  assert.equal(w.versions('playlists/2022/2022.10').length, 0)
  set([entry(2), entry(1), entry(5)]); await w.run(); set([entry(2)]); await w.run()
  assert.equal(w.versions('playlists/2022/2022.10').length, 2)
  assert.equal(w.read('playlists/2022/2022.10.json').items.length, 1)
})
test('unliked songs stay in an earlier copy', async () => {
  const w = world([playlist('a1', 'x', [entry(1)])]); w.liked = [entry(1), entry(2)]
  await w.run(); w.liked = [entry(2)]; await w.run()
  const [v] = w.versions('library/liked-songs'); assert.equal(w.read(`versions/library/liked-songs/${v}`).items.length, 2)
})
test('a song Spotify removes keeps its details', async () => {
  const w = world([playlist('a1', 'x', [entry(1), entry(2), entry(3)])]); await w.run()
  w.playlists = [playlist('a1', 'x', [entry(1, { name: '', artists: [{ name: '' }], external_ids: {}, album: { name: '', images: [] } }), { ...entry(2), item: null }, entry(3, { available_markets: [] })])]
  await w.run()
  const [a, b, c] = w.read('playlists/other/x.json').items
  assert.deepEqual([a.name, a.artists[0].name, a.isrc, a.album.name, a.available], ['Song 1', 'Artist 1', 'ISRC1', 'Album 1', false])
  assert.deepEqual([b.name, b.isrc, b.available], ['Song 2', 'ISRC2', false])
  // No countries only means it was reissued under another ID.
  assert.equal(c.available, undefined)
  assert.equal(w.versions('playlists/other/x').length, 0)
})
test('a playlist that disappears is kept and marked, and unmarked if it returns', async () => {
  const a = playlist('a1', '2022', [entry(1)]), b = playlist('b2', 'x', [entry(2)]), w = world([a, b]); await w.run()
  w.playlists = [b]; await w.run(); assert.ok(w.read('playlists/2022/2022.json').goneSince); assert.equal(w.read('playlists/2022/2022.json').items.length, 1)
  w.playlists = [a, b]; await w.run(); assert.equal(w.read('playlists/2022/2022.json').goneSince, undefined)
})
test('an incomplete list never marks playlists as gone or replaces a fuller copy', async () => {
  const w = world([playlist('a1', 'x', [entry(1), entry(2)]), playlist('b2', 'y', [entry(1)])]); await w.run()
  w.short = true; w.playlists = [playlist('a1', 'x', [entry(1)])]; w.liked = []
  assert.ok((await w.run()).problems.length)
  assert.equal(w.read('playlists/other/x.json').items.length, 2); assert.equal(w.read('playlists/other/y.json').goneSince, undefined); assert.equal(w.read('library/liked-songs.json').items.length, 1)
  w.short = false; w.playlists = []; await w.run(); assert.equal(w.read('playlists/other/y.json').goneSince, undefined)
})
test('playlists that share a name, or trade names, never overwrite each other', async () => {
  const w = world([playlist('a1', 'Mix', [entry(1)]), playlist('b2', 'mix', [entry(2)])]); await w.run()
  const song = (id) => w.read(`${w.read('state.json').playlists[id].path}.json`).items[0].name
  assert.deepEqual([song('a1'), song('b2')], ['Song 1', 'Song 2'])
  // The name is given up by one playlist and taken by a new one that's listed first.
  w.playlists = [playlist('c3', 'Mix', [entry(3)]), playlist('a1', 'Old mix', [entry(1)]), playlist('b2', 'mix', [entry(2)])]; await w.run()
  assert.deepEqual([song('a1'), song('b2'), song('c3')], ['Song 1', 'Song 2', 'Song 3'])
  w.playlists = [playlist('c3', 'Old mix', [entry(3)]), playlist('a1', 'Mix', [entry(1)]), playlist('b2', 'mix', [entry(2)])]; await w.run()
  assert.deepEqual([song('a1'), song('b2'), song('c3')], ['Song 1', 'Song 2', 'Song 3'])
  assert.equal(new Set(Object.values(w.read('state.json').playlists).map((p) => p.path.toLowerCase())).size, 3)
})
test('a playlist whose songs are hidden is still listed', async () => {
  const w = world([playlist('a1', 'Daily', [], { hidden: true, owner: { id: 'spotify' } })]); assert.deepEqual((await w.run()).problems, [])
  assert.equal(w.read('playlists/followed/Daily.json').itemsHidden, true)
})
test('reaching the limit stops the run, and the next one carries on', async () => {
  const w = world(['a', 'b', 'c', 'd'].map((n, i) => playlist(`${n}${i}`, n, [entry(1)]))); w.quota = 4
  const r = await w.run(); assert.ok(r.stopped); assert.match(r.problems[0], /limit was reached/); assert.equal(Object.keys(w.read('state.json').playlists).length, 2)
  w.quota = Infinity; assert.equal((await w.run()).added, 2)
})
test('the access token only goes to Spotify', async () => { await assert.rejects(new Spotify({ token: async () => 'token', pause: async () => {} }).get('https://example.com/v1/me'), /Not a Spotify/) })
test('dates that change nothing are not a loss', () => {
  const a = { name: 'x', items: [{ uri: '1', addedAt: 'a' }] }
  assert.equal(loses(a, { name: 'x', items: [{ uri: '0', addedAt: 'b' }, { uri: '1', addedAt: 'a' }] }), false); assert.equal(loses(a, { name: 'x', description: 'new', items: a.items }), true)
  assert.deepEqual(keepKnown([{ addedAt: 'z' }], []), [{ addedAt: 'z', available: false }])
})
test('a renamed playlist moves to its new year and leaves nothing behind', async () => {
  const w = world([playlist('a1', '2027.07', [entry(1)]), playlist('b2', 'x', [entry(2)])]); await w.run()
  w.playlists[0] = playlist('a1', '2026.07', [entry(1)]); await w.run()
  assert.ok(!w.has('playlists/2027')); assert.ok(!w.has('versions')); assert.ok(w.has('playlists/2026/2026.07.jpg'))
  assert.deepEqual(w.read('playlists/2026/2026.07.json').earlierNames, ['2027.07']); assert.doesNotMatch(fs.readFileSync(path.join(w.root, 'index.md'), 'utf8'), /2027/)
})

// Stand-ins for spotDL and ffprobe. A song's file holds its own name, and anything in `lost` can't be found.
function audio(w, { lost = [], seconds = 1, why } = {}) {
  const calls = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'incoming-'))
  const make = (name, ext = 'm4a') => { const f = path.join(dir, `${name}.${ext}`); fs.writeFileSync(f, name); return f }
  return { calls, make, run: (names = [], old = new Map()) => saveMusic({ root: w.root, names, log: () => {}, probe: async () => ({ seconds, source: 'https://music.youtube.com/x' }), earlier: async () => old,
    download: async (songs) => { calls.push(songs.map((e) => e.name)); return { files: new Map(songs.filter((e) => !lost.includes(e.name)).map((e) => [e.uri.split(':').pop(), make(e.uri.split(':').pop())])), errors: new Map(why ? songs.filter((e) => lost.includes(e.name)).map((e) => [e.uri.split(':').pop(), why]) : []) } } }) }
}
test('audio is saved once per recording, for the yearly and monthly playlists', async () => {
  const w = world([playlist('a1', '2022', [entry(1), entry(2)]), playlist('b2', '2022.10', [entry(2), { ...entry(3), item: track(3, { external_ids: { isrc: 'ISRC1' } }) }]), playlist('c3', 'road trip', [entry(4)])]); await w.run()
  const a = audio(w), r = await a.run()
  assert.deepEqual([r.total, r.downloaded, r.missing.length], [2, 2, 0]); assert.deepEqual(a.calls, [['Song 1', 'Song 2']])
  const m3u = fs.readFileSync(path.join(w.root, 'playlists/2022/2022.10.m3u8'), 'utf8').trim().split('\n').filter((l) => !l.startsWith('#'))
  assert.equal(m3u.length, 2); for (const l of m3u) assert.ok(fs.existsSync(path.join(w.root, 'playlists/2022', l)), l)
  await a.run(); assert.equal(a.calls.length, 1)
  assert.equal((await a.run(['Road trip'])).downloaded, 1); assert.ok(w.has('playlists/other/road trip.m3u8'))
  await assert.rejects(a.run(['nope']), /No playlist called nope/)
})
test('earlier downloads are reused and left where they were', async () => {
  const w = world([playlist('a1', '2022', [entry(1), entry(2)])]); await w.run()
  const a = audio(w), old = a.make('old', 'mp3'), r = await a.run([], new Map([['ISRC1', { file: old }]]))
  assert.deepEqual([r.reused, r.downloaded], [1, 1]); assert.ok(fs.existsSync(old)); assert.ok(w.has('music/Artist 1/Album 1/Song 1.mp3'))
})
test('songs that can\'t be found are noted in place and tried again', async () => {
  const w = world([playlist('a1', '2022', [entry(1), entry(2)])]); await w.run()
  const r = await audio(w, { lost: ['Song 1'], seconds: 60 }).run()
  assert.equal(r.missing.length, 1); assert.equal(r.off[0].secondsOff, 59); assert.ok(w.read('music/index.json').missing.ISRC1)
  assert.match(fs.readFileSync(path.join(w.root, 'playlists/2022/2022.m3u8'), 'utf8'), /# Not saved: Artist 1 - Song 1\n#EXTINF/)
  assert.equal((await audio(w).run()).missing.length, 0); assert.deepEqual(w.read('music/index.json').missing, {})
})
test('it stops when nothing is coming through', async () => {
  const w = world([playlist('a1', '2022', Array.from({ length: 28 }, (_, i) => entry(i + 1)).flatMap((e, i) => [e, { ...e, item: track(100 + i) }, { ...e, item: track(200 + i) }]))]); await w.run()
  const lost = Array.from({ length: 300 }, (_, i) => `Song ${i}`), a = audio(w, { lost, why: 'AudioProviderError: YT-DLP download error' })
  assert.equal((await a.run()).stopped, true); assert.equal(a.calls.length, 1)
  // Songs that aren't on YouTube are no reason to stop.
  const b = audio(w, { lost, why: 'LookupError: No results found' }), r = await b.run(); assert.equal(r.stopped, false); assert.equal(b.calls.flat().length, r.missing.length)
})
test('two recordings with the same name and album keep separate files', async () => {
  const same = { name: 'Same', artists: [{ name: 'A' }], album: { name: 'B', images: [] } }, w = world([playlist('a1', '2022', [entry(1, same), entry(2, same)])]); await w.run()
  await audio(w).run(); const s = w.read('music/index.json').songs; assert.notEqual(s.ISRC1.file, s.ISRC2.file)
})
test('spotDL gets everything it would otherwise look up', () => {
  const e = { name: 'S', uri: 'spotify:track:1', artists: [{ name: 'AC/DC' }], album: { name: 'B', uri: 'spotify:album:2' }, durationMs: 1500, disc: 2, track: 3 }, s = forSpotdl(e)
  for (const k of ['genres', 'disc_count', 'tracks_count', 'track_number', 'album_id', 'album_artist']) assert.notEqual(s[k] ?? null, null, k)
  assert.equal(songPath(e), 'music/AC-DC/B/2-03 S')
})
test('running again changes nothing', async () => {
  const w = world([playlist('a1', '2022', [entry(1), entry(2)]), playlist('b2', 'x', [entry(3)]), playlist('c3', 'Daily', [], { hidden: true, owner: { id: 'spotify' } })])
  w.playlists[1].description = 'Rock &amp; roll'
  const files = () => Object.fromEntries(fs.readdirSync(w.root, { recursive: true }).filter((f) => f !== 'state.json' && fs.statSync(path.join(w.root, f)).isFile()).map((f) => { const s = fs.statSync(path.join(w.root, f), { bigint: true }); return [f, `${s.ino} ${s.mtimeNs} ${s.size}`] }))
  const state = () => { const { lastRun, ...s } = w.read('state.json'); return s }
  await w.run(); await audio(w, { lost: ['Song 2'] }).run(); const before = files(), known = state()
  assert.ok(Object.keys(before).length > 15)
  await w.run(); await audio(w, { lost: ['Song 2'] }).run(); assert.deepEqual(files(), before); assert.deepEqual(state(), known)
  // The same again when Spotify calls everything changed and serves the covers from another address and in another size.
  for (const p of w.playlists) { p.snapshot += '2'; p.cover = p.cover.replace('-ak', '-fa').replace('bebb', 'da84') }
  await w.run(); assert.deepEqual(files(), before)
})
test('a song YouTube refuses gets one more try', async () => {
  const w = world([playlist('a1', '2022', [entry(1), entry(2), entry(3)])]); await w.run()
  const a = audio(w), calls = []
  const r = await saveMusic({ root: w.root, log: () => {}, probe: async () => ({ seconds: 1 }), download: async (songs) => {
    calls.push(songs.map((e) => e.name)); const ok = songs.filter((e) => e.name === 'Song 1' || (e.name === 'Song 2' && calls.length > 1)), i = (e) => e.uri.split(':').pop()
    return { files: new Map(ok.map((e) => [i(e), a.make(i(e))])), errors: new Map(songs.filter((e) => e.name !== 'Song 1').map((e) => [i(e), 'AudioProviderError: YT-DLP download error'])) }
  } })
  assert.deepEqual(calls, [['Song 1', 'Song 2', 'Song 3'], ['Song 2', 'Song 3']]); assert.equal(r.downloaded, 2); assert.equal(r.missing.length, 1)
})
test('a run stops at its limit, and the next one starts with songs not tried yet', async () => {
  const w = world([playlist('a1', '2022', [entry(1), entry(2), entry(3)])]); await w.run()
  const a = audio(w, { lost: ['Song 1'] }), run = () => saveMusic({ root: w.root, limit: 2, log: () => {}, probe: async () => ({ seconds: 1 }), download: async (songs) => { a.calls.push(songs.map((e) => e.name)); const i = (e) => e.uri.split(':').pop(); return { files: new Map(songs.filter((e) => e.name !== 'Song 1').map((e) => [i(e), a.make(i(e))])), errors: new Map() } } })
  const one = await run(), two = await run()
  assert.deepEqual([one.downloaded, one.missing.length, one.untried], [1, 1, 1]); assert.deepEqual([two.downloaded, two.untried], [1, 0])
  assert.deepEqual(a.calls, [['Song 1', 'Song 2'], ['Song 3', 'Song 1']])
})
