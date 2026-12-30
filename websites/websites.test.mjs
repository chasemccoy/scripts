import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fingerprint } from './check.mjs'
import { gzipSync } from 'node:zlib'
import { CommonCrawl } from './crawl.mjs'
import { Copies, Version, keyOf, pad, pictures, srcset } from './build.mjs'
import { LocalSite } from './local.mjs'

// A pretend Wayback Machine, so nothing here touches the real one.
const page = (body, head = '') => ['text/html', `<html><head><title>T</title><link rel="stylesheet" href="/s.css?ver=1">${head}</head><body>${body}</body></html>`]
const held = {
  '20140105000000 http://old.test/': page('<a href="/about/">About</a><a href="/gone/">Gone</a><img src="/a.png"><img src="http://www.old.test:80/lost.png"><script src="/mint/?js"></script>'),
  '20140110000000 http://www.old.test:80/about/': page('<a href="../">Home</a><img src="/a.png" srcset="/a.png 1x, /big.png 2x">'),
  '20180101000000 http://old.test/': page('new design'),
  '20180101000000 http://old.test/late/': page('only in the new design'),
  '20140106000000 http://old.test/s.css?ver=1': ['text/css', '@import "more.css"; body{background:url("/a.png")} @font-face{font-family:X;src:url(http://cdn.test/x.woff?#iefix)}'],
  '20140106000000 http://old.test/more.css': ['text/css', '@import "s.css?ver=1"; p{color:red}'],
  '20140106000000 http://old.test/a.png': ['image/png', 'PNG'],
}
async function setup(t, { refuse = () => false } = {}) {
  const asked = []
  const server = http.createServer((q, r) => {
    asked.push(q.url)
    if (refuse(asked.length)) { r.writeHead(429).end(); return }
    if (q.url.startsWith('/cdx')) { const rows = Object.entries(held).map(([k, [mime, b]]) => { const [ts, u] = k.split(' '); return [ts, u, '200', mime, `d${b.length}`] }); r.end(JSON.stringify([['timestamp', 'original', 'statuscode', 'mimetype', 'digest'], ...rows])); return }
    const [, ts, url] = q.url.match(/^\/web\/(\d+)id_\/(.+)$/), hit = held[`${ts} ${url}`] ?? (url.startsWith('http://cdn.test/x.woff') && ['font/woff', 'FONT'])
    if (!hit) { r.writeHead(404).end('no'); return }
    r.writeHead(200, { 'content-type': hit[0], 'memento-datetime': 'x' }).end(hit[1])
  }).listen(0)
  await new Promise((r) => server.once('listening', r))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'websites-')), root = path.join(dir, 'old')
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true }) })
  fs.mkdirSync(path.join(root, 'source/repo'), { recursive: true })
  fs.writeFileSync(path.join(root, 'site.json'), JSON.stringify({ hosts: ['old.test'], versions: [{ name: '2014', at: '2014-01-05', from: '2013', to: '2015-12-31', sources: ['repo'] }] }))
  const run = (...a) => new Promise((done) => execFile(process.execPath, [path.join(import.meta.dirname, 'update.mjs'), ...a], { env: { ...process.env, WEBSITES_DIR: dir, WAYBACK_BASE: `http://localhost:${server.address().port}`, WAYBACK_GAP: '1' } }, (e, out, err) => done({ code: e?.code ?? 0, out: out + err })))
  return { root, run, asked, read: (f) => fs.readFileSync(path.join(root, 'versions/2014', f), 'utf8') }
}

test('addresses are matched however they were written', () => {
  assert.equal(keyOf('http://www.old.test:80/about/'), keyOf('https://old.test/about#x'))
  assert.notEqual(keyOf('http://old.test/?p=1'), keyOf('http://old.test/?p=2'))
  assert.equal(pad('2014'), '20140101000000')
})
test('reads srcset with and without spaces', () => {
  assert.deepEqual(srcset('/a.png 350w,/b.png 700w, /c,d.png 2x'), [['/a.png', '350w'], ['/b.png', '700w'], ['/c,d.png', '2x']])
  assert.deepEqual(srcset('/a.png'), [['/a.png', undefined]])
})
test('no two pages share a picture name', () => {
  const long = 'a'.repeat(120), files = ['index.html', 'home/index.html', `${long}1/index.html`, `${long}2/index.html`, 'Post/index.html', 'post/index.html', '2013/10/sunrise/index.html'], names = pictures(files)
  assert.equal(names.get('index.html'), 'home.jpg')
  assert.equal(names.get('2013/10/sunrise/index.html'), '2013-10-sunrise.jpg')
  assert.equal(new Set([...names.values()].map((n) => n.toLowerCase())).size, files.length)
})
test('notices when a saved site has changed, but not when only its list has', (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'websites-')); t.after(() => fs.rmSync(d, { recursive: true }))
  fs.writeFileSync(path.join(d, 'index.html'), 'a'); const before = fingerprint(d)
  fs.writeFileSync(path.join(d, 'version.json'), '{}'); assert.equal(fingerprint(d), before)
  fs.writeFileSync(path.join(d, 'index.html'), 'b'); assert.notEqual(fingerprint(d), before)
})
test('a version only takes pages from its own dates', () => {
  const c = new Copies([{ timestamp: '20180101000000', url: 'http://old.test/', status: '200', mime: 'text/html' }])
  assert.equal(c.find('http://old.test/', { at: '20140101000000', from: '20130101000000', to: '20150101000000' }, { strict: true }), null)
})
test('builds a version that stands on its own', async (t) => {
  const s = await setup(t), r = await s.run('build', 'old')
  assert.equal(r.code, 0, r.out)
  const home = s.read('index.html'), about = s.read('about/index.html'), report = JSON.parse(s.read('version.json'))
  assert.match(home, /href="about\/index.html"/)
  assert.match(about, /href="\.\.\/index.html"/)
  assert.match(home, /web\.archive\.org\/web\/20140105000000\/http:\/\/old\.test\/gone\//)
  assert.doesNotMatch(home, /mint|<script/)
  assert.match(about, /src="\.\.\/_files\/a\.png"/)
  assert.doesNotMatch(about, /big\.png/)
  assert.equal(report.pages.length, 2)
  assert.ok(Date.parse(JSON.parse(fs.readFileSync(path.join(s.root, '../state.json'))).lastRun))
  assert.deepEqual(Object.keys(report.missing).sort(), ['http://www.old.test/big.png', 'http://www.old.test/lost.png'])
  const css = fs.readdirSync(path.join(s.root, 'versions/2014/_files')).find((f) => /^s\..*css$/.test(f))
  assert.match(s.read(`_files/${css}`), /url\(\.\.\/_other\/cdn\.test\/x\..*woff#iefix\)/)
})
test('running it again asks for nothing', async (t) => {
  const s = await setup(t)
  await s.run('build', 'old')
  fs.mkdirSync(path.join(s.root, 'screenshots/2014'), { recursive: true }); fs.writeFileSync(path.join(s.root, 'screenshots/2014/home.jpg'), '')
  await s.run('build', 'old')
  const n = s.asked.length, before = s.read('index.html'), version = s.read('version.json')
  assert.deepEqual(JSON.parse(version).pages.map((p) => p.picture), ['home.jpg', null])
  await s.run('build', 'old')
  assert.equal(s.read('version.json'), version)
  assert.equal(s.asked.length, n)
  assert.equal(s.read('index.html'), before)
})
test('stops at the first refusal and carries on later', async (t) => {
  let refusing = true
  const s = await setup(t, { refuse: (n) => refusing && n === 4 })
  const r = await s.run('build', 'old')
  assert.equal(r.code, 75, r.out)
  assert.equal(s.asked.length, 4)
  assert.equal(fs.existsSync(path.join(s.root, 'versions/2014')), false)
  refusing = false
  assert.equal((await s.run('build', 'old')).code, 0)
  assert.equal(s.asked.filter((u) => u.startsWith('/cdx')).length, 1)
})
test('uses the site’s own source for a file nobody saved, and says so', async (t) => {
  const s = await setup(t)
  fs.writeFileSync(path.join(s.root, 'source/repo/lost.png'), 'MINE')
  await s.run('build', 'old')
  assert.equal(s.read('_files/lost.png'), 'MINE')
  assert.deepEqual(JSON.parse(s.read('version.json')).borrowed, [{ url: 'http://www.old.test/lost.png', from: 'repo/lost.png' }])
})
test('reads a page from Common Crawl, and its styles from the live web', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'websites-')); t.after(() => fs.rmSync(root, { recursive: true }))
  const http1 = 'HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Café</p>'
  const record = gzipSync(`WARC/1.0\r\nContent-Length: ${Buffer.byteLength(http1)}\r\n\r\n${http1}\r\n\r\n`)
  let asked = 0
  const server = http.createServer((q, r) => { asked++; if (q.url === '/a.css') { r.setHeader('content-type', 'text/css'); return r.end('p{}') } const [, a, z] = q.headers.range.match(/(\d+)-(\d+)/); r.statusCode = 206; r.end(Buffer.concat([Buffer.alloc(7), record, Buffer.alloc(9)]).subarray(+a, +z + 1)) })
  await new Promise((r) => server.listen(0, r)); t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}`
  fs.mkdirSync(path.join(root, 'captures')); fs.writeFileSync(path.join(root, 'captures', 'commoncrawl.json'), JSON.stringify({ done: [], found: [{ timestamp: '20180520000000', url: 'http://old.test/', status: '200', mime: 'text/html', filename: 'x.warc.gz', offset: '7', length: String(record.length) }] }))
  for (let i = 0; i < 2; i++) {
    const c = new CommonCrawl(root, { base, gap: 0 }); assert.equal(c.list().length, 1)
    const page = await c.fetch('20180520000000', 'http://old.test/')
    assert.equal(page.body.toString(), '<p>Café</p>'); assert.match(page.type, /html/)
    assert.equal((await c.fetch('20180520000000', `${base}/a.css`)).body.toString(), 'p{}')
  }
  assert.equal(asked, 2, 'a second run asks for nothing')
})
test('puts masks inside the styles, drops notes about JavaScript, and borrows files from other hosts', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'websites-')); t.after(() => fs.rmSync(d, { recursive: true }))
  const put = (f, b) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), b) }
  put('in/index.html', '<style>i{-webkit-mask-image:url("/m.svg");background:url(/m.svg)}</style><noscript>Turn on JavaScript.</noscript><noscript><img src="/m.svg"></noscript><img src="http://gone.invalid/x/pic.png">')
  put('in/m.svg', '<svg/>'); put('source/_other/gone.invalid/x/pic.png', 'PIC')
  const from = new LocalSite(d, path.join(d, 'in'), { host: 'old.test', at: '20190101000000' })
  const r = await new Version({ site: { hosts: ['old.test'] }, v: { name: 'x', at: '2019', from: '2019', to: '2019-12-31' }, copies: new Copies(from.list()), wayback: from, out: path.join(d, 'out'), sources: [path.join(d, 'source')] }).build()
  const html = fs.readFileSync(path.join(d, 'out/index.html'), 'utf8')
  assert.match(html, /mask-image:url\("data:image\/svg\+xml;base64,PHN2Zy8\+"\)/); assert.match(html, /background:url\(_files\/m\.svg\)/)
  assert.doesNotMatch(html, /Turn on/); assert.match(html, /<img src="_files\/m\.svg">/)
  assert.equal(fs.readFileSync(path.join(d, 'out/_other/gone.invalid/x/pic.png'), 'utf8'), 'PIC'); assert.equal(r.borrowed.length, 1)
})
test('saves a snapshot of a site built from its source', async (t) => {
  const s = await setup(t), built = path.join(s.root, 'dist')
  fs.mkdirSync(path.join(built, 'post'), { recursive: true })
  fs.writeFileSync(path.join(built, 'index.html'), '<link rel=stylesheet href=/s.css><a href="/about">A</a><a href="/post/">P</a>')
  fs.writeFileSync(path.join(built, 'about.html'), '<title>About</title>')
  fs.writeFileSync(path.join(built, 'post/index.html'), '<a href="/">H</a>')
  fs.writeFileSync(path.join(built, 's.css'), 'p{}')
  fs.writeFileSync(path.join(s.root, 'site.json'), JSON.stringify({ hosts: ['old.test'], versions: [{ name: '2014', built: 'repo at abc', at: '2014-01-05', from: '2014', to: '2014-12-31' }] }))
  const r = await s.run('snapshot', 'old', '2014', built)
  assert.equal(r.code, 0, r.out)
  assert.match(s.read('index.html'), /href="about\/index.html".*href="post\/index.html"/)
  assert.equal(JSON.parse(s.read('version.json')).pages.length, 3)
  await s.run('build', 'old')
  assert.equal(JSON.parse(s.read('version.json')).pages.length, 3)
  assert.equal(s.asked.filter((u) => !u.startsWith('/cdx')).length, 0)
})
