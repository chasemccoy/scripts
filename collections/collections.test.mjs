import test from 'node:test'
import * as cheerio from 'cheerio'
import { describe, savePage, splitPage } from './web.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { openIndex } from './common-crawl.mjs'
import { Assets, Items, cleanText, contained, isListMachinery, makeViewable, parseDate, shingles, stripTracking, urlKey, frontmatter, write } from './lib.mjs'
import { copyOf, feedDay, feedPosts, newest, payload, redirectTo } from './captures.mjs'
import { readMessage, emlFrom, oneOfEach, place } from './mail.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'collections-'))

test('invisible hyphens and odd spaces are removed', () => assert.equal(cleanText('capa­bil­ity — the end'), 'capability—the end'))
test('dates keep the precision they came with', () => {
  assert.equal(parseDate('October 25, 2021'), '2021-10-25')
  assert.equal(parseDate('Sent: July 2026'), '2026-07')
  assert.equal(parseDate('November  3, 2003'), '2003-11-03')
  assert.equal(parseDate('Aug 23, 2009 / Home'), '2009-08-23')
  assert.equal(parseDate('Sept. 9, 2012'), '2012-09-09')
  assert.equal(parseDate('Maybe someday'), null)
})
test('tracking is stripped from links, the rest of the address is kept', () => {
  assert.equal(stripTracking('https://a.com/?utm_source=x'), 'https://a.com/')
  assert.equal(stripTracking('https://a.com/b?id=1&utm_source=x#c'), 'https://a.com/b?id=1#c')
  assert.equal(stripTracking('https://a.com/b?utm_source=x&id=1'), 'https://a.com/b?id=1')
})
test('www, trailing slashes and index.html make no difference to an address', () => assert.equal(urlKey('https://www.a.com/b/'), urlKey('http://a.com/b/index.html')))
test('mailing-list links are never requested', async () => {
  for (const u of ['https://x.us1.list-manage.com/track/open.php?u=1', 'https://buttondown.com/unsubscribe/1', 'https://buttondown-0000.com/o/abc/', 'https://buttondown.com/w/confirm-subscription/1']) {
    assert.ok(isListMachinery(u)); assert.equal(await new Assets(tmp()).add(u), null)
  }
  const out = await makeViewable('<p>Hi</p><img src="https://x.list-manage.com/track/open.php"><a href="https://buttondown.com/unsubscribe/1">bye</a><script>x()</script>', 'https://a.com/', 'items/a/b', new Assets(tmp()))
  assert.doesNotMatch(out, /list-manage|unsubscribe|script/)
})
test('a copy is recognised by how much text it shares', () => {
  const a = shingles('one two three four five six seven eight nine ten'), b = shingles('zero one two three four five six seven eight nine ten eleven')
  assert.equal(contained(a, b), 1); assert.ok(contained(b, a) < 1)
})
test('an asset path can never leave the assets folder', () => {
  const a = new Assets('/x')
  for (const u of ['https://a.com/..%2f..%2fetc/passwd', 'https://a.com/%2e%2e/%2e%2e/b.png']) assert.ok(path.normalize(a.localPath(u)).startsWith('assets/a.com/'))
})
test('an edit keeps the earlier wording, with its images still found', () => {
  const root = tmp(), items = new Items(root), r = { id: 'lab/x', title: 'X', captured: '2026-01-01' }
  items.save(r); write(path.join(root, 'items/lab/x/item.md'), '![a](../../../assets/a.com/a.png)')
  items.keepVersion(r); items.keepVersion(r)
  assert.deepEqual(r.versions, ['2026-01-01', '2026-01-01-2'])
  assert.match(fs.readFileSync(path.join(root, 'items/lab/x/versions/2026-01-01/item.md'), 'utf8'), /\(\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/assets\/a\.com/)
})
test('details at the top are quoted safely', () => assert.match(frontmatter({ title: 'A "b": c', series: 'lab' }), /^title: "A \\"b\\": c"$/m))
test('messages come out of Apple Mail files whole', async () => {
  const eml = 'From: A <a@b.com>\r\nSubject: Hi\r\nMessage-ID: <1@b>\r\nDate: Sat, 30 Jan 2021 18:16:15 +0000\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Café <a href="https://b.com/x?utm_source=m">x</a> <a href="https://b.list-manage.com/track/click">y</a></p>'
  const f = path.join(tmp(), '1.emlx'); fs.writeFileSync(f, `${Buffer.byteLength(eml)}      \n${eml}<?xml version="1.0"?><plist/>`)
  assert.equal(emlFrom(f).toString(), eml)
  const m = await readMessage(emlFrom(f))
  assert.equal(m.id, '<1@b>'); assert.match(m.text, /Café/); assert.deepEqual(m.links, ['https://b.com/x'])
})
test('a short email goes with the page it names, never with another email that shares its footer', () => {
  const page = { id: 'newsletters/truthfeel', title: 'Truthfeel', url: 'https://a.com/truthfeel' }, other = { id: 'email/in-search', title: 'In search of the new' }
  const at = (o) => place({ subject: '‡ Truthfeel', short: true, best: other, score: 0.75, linked: [], firstGone: false, items: [page, other], ...o })?.id
  assert.equal(at({}), page.id)
  assert.equal(at({ subject: '‡ Something else', linked: [page] }), page.id)
  assert.equal(at({ subject: '‡ Dreams of discord', firstGone: true, linked: [page] }), undefined)
  assert.equal(at({ subject: '‡ Keep going', short: false, best: page, score: 0.9 }), page.id)
  assert.equal(at({ subject: '‡ Keep going', short: false, best: page, score: 0.2 }), undefined)
})
test('a page listing several posts is cut into one page each', () => {
  const post = (n, who) => `<h1>${n}</h1><p>${n} text</p><i>${who}</i> <a href="/p/${n}/#comments">0</a> <a href="/p/${n}/">Perma</a> File under: x</div>`
  const pages = splitPage(`<html><body><div class="entry">${post('one', 'Robin')}${post('two', 'Matt')}</div></body></html>`, 'https://a.com/monthly/', { start: '<div class="entry">', end: 'File under:[^<]*</div>', link: 'href="([^"#]+)">Perma' })
  assert.deepEqual(pages.map((p) => p.url), ['https://a.com/p/one/', 'https://a.com/p/two/'])
  assert.match(pages[1].html, /two text/); assert.doesNotMatch(pages[1].html, /one text|Robin/)
})
test('a copy from a web archive is unwrapped, and the newest one of each page is used', () => {
  const page = '<p>Héllo</p>\r\n\r\n<p>more</p>', site = `HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n${page}`
  assert.equal(payload(Buffer.from(`WARC/1.0\r\nContent-Length: ${Buffer.byteLength(site)}\r\n\r\n${site}\r\n\r\n`)).toString(), page)
  const copies = [['http://a.com/x', '2019'], ['https://a.com/x/?utm_source=y', '2021'], ['https://a.com/tag/z', '2020'], ['https://b.com/x', '2022']].map(([url, timestamp]) => ({ url, timestamp }))
  assert.deepEqual(newest(copies, { hosts: ['a.com'], exclude: ['^/tag/'] }).map((c) => c.timestamp), ['2021'])
})
test('posts in a saved feed become pages with a title, a date and their whole text', () => {
  const [p, ...rest] = feedPosts('<rss><channel><item><title>A &amp; B</title><link>https://a.com/blog/ab/</link><pubDate>Wed, 06 Jun 2018 00:00:00 +0000</pubDate><description>&lt;p&gt;Hello&lt;/p&gt;</description></item><item><title>No text</title><link>/x</link></item></channel></rss>', 'https://a.com/feed.xml')
  assert.equal(rest.length, 0); assert.equal(p.url, 'https://a.com/blog/ab/')
  assert.match(p.html, /<h1>A &amp; B<\/h1><time datetime="2018-06-06">/); assert.match(p.html, /<p>Hello<\/p>/)
})
test('letters are told apart from mailings, and an email sent to two addresses counts once', async () => {
  const eml = (h) => Buffer.from(`From: A <a@b.com>\r\nSubject: Hi\r\nDate: Sat, 30 Jan 2021 18:16:15 +0000\r\n${h}Content-Type: text/plain\r\n\r\nHello there`)
  assert.equal((await readMessage(eml('List-Unsubscribe: <https://b.com/u>\r\n'))).bulk, true); assert.equal((await readMessage(eml(''))).bulk, false)
  const m = (date, text = 'same words') => ({ subject: 'Hi', text, date: new Date(date) })
  assert.equal(oneOfEach([m('2020-01-01'), m('2020-01-01T02:00'), m('2020-01-01T03:00', 'other words'), m('2020-02-01')]).length, 3)
})
test('a saved copy that only points to a new address is not a page', () => {
  const at = (body) => redirectTo(`<html><head><meta http-equiv="refresh" content="0; url=/new/"></head><body>${body}</body></html>`, 'https://a.com/old/')
  assert.equal(at('Redirecting...'), 'https://a.com/new/'); assert.equal(at('word '.repeat(50)), null)
  assert.equal(redirectTo('<p>Short but real.</p>', 'https://a.com/old/'), null)
})
test('a lost stylesheet is replaced by the nearest version of it, and nothing else is', () => {
  const copies = ['http://a.com/s.css?100', 'https://a.com/s.css?200', 'https://a.com/b.css?210', 'https://a.com/i.png?w=1'].map((url) => ({ url }))
  assert.equal(copyOf('https://a.com/s.css?100', copies).url, 'http://a.com/s.css?100')
  assert.equal(copyOf('https://a.com/s.css?190', copies).url, 'https://a.com/s.css?200')
  assert.equal(copyOf('https://a.com/i.png?w=2', copies), undefined)
})
test("a description the whole site shares is left out, and a piece's own is kept", () => {
  const $ = (s) => cheerio.load(`<meta name="description" content="${s}">`)
  assert.equal(describe($('My website'), { siteDescriptions: ['^My website$'] }), '')
  assert.equal(describe($('About eels'), { siteDescriptions: ['^My website$'] }), 'About eels')
  assert.equal(describe($('My website'), {}), 'My website')
})
test("a site's lines are found in Common Crawl's index files, wherever they fall", async () => {
  const line = (key, n) => `${key} 2014010100${String(n).padStart(4, '0')} {"url": "https://x/${n}", "status": "200"}`
  const all = [...Array.from({ length: 30000 }, (_, i) => line(`com,a${String(i).padStart(6, '0')})/${'p'.repeat(200)}`, 1)), ...Array.from({ length: 25 }, (_, i) => line(`com,example)/${String(i).padStart(3, '0')}`, i)), line('com,example,blog)/', 1), ...Array.from({ length: 30000 }, (_, i) => line(`com,z${String(i).padStart(6, '0')})/${'p'.repeat(200)}`, 1))]
  let cluster = '', at = 0
  const parts = []
  for (let i = 0; i < all.length; i += 7) { const gz = gzipSync(all.slice(i, i + 7).join('\n') + '\n'); cluster += `${all[i].split(' {')[0]}\tcdx-00000.gz\t${at}\t${gz.length}\t${i}\n`; parts.push(gz); at += gz.length }
  const cdx = Buffer.concat(parts)
  const files = { 'cluster.idx': Buffer.from(cluster), 'cdx-00000.gz': cdx }
  let reads = 0
  const lookUp = await openIndex('X', async (file, from, to) => { reads++; const f = files[file.split('/').pop()]; return { data: f.subarray(from, to), size: f.length } })
  assert.ok(files['cluster.idx'].length > 1 << 20)
  assert.deepEqual((await lookUp('www.example.com')).map((c) => c.url), Array.from({ length: 25 }, (_, i) => `https://x/${i}`))
  assert.ok(reads < 15)
  assert.equal((await lookUp('blog.example.com')).length, 1)
  assert.equal((await lookUp('a000000.com')).length, 1)
  assert.equal((await lookUp('z029999.com')).length, 1)
  for (const h of ['nothing.example.com', 'aaa.aero', 'zzz.zw']) assert.equal((await lookUp(h)).length, 0)
})
test('a copy saved before 2013, with one line of notes, is unwrapped too', () => assert.equal(payload(Buffer.from('http://a.com/ 1.2.3.4 20100902170349 text/html 60\nHTTP/1.0 200 OK\r\nContent-Type:text/html\r\n\r\n<p>Hello</p>')).toString(), '<p>Hello</p>'))
test('words after the number make no difference to a Tumblr address', () => {
  assert.equal(urlKey('http://a.com/post/170031657/whats-my-motivation'), urlKey('http://a.com/post/170031657'))
  assert.notEqual(urlKey('http://a.com/post/2012/one'), urlKey('http://a.com/post/2012/two'))
})
test('a post with no title goes by how it starts, and folders named by year never collide', async () => {
  const root = tmp(), items = new Items(root), assets = new Assets(root), stats = { added: 0 }
  const save = (n, text) => savePage({ url: `https://b.a.com/post/${n}`, html: `<title>A</title><div class="post"><p>${text}</p></div><i>Aug 23, 2009</i>`, src: { name: 's', series: 'tumblr', names: 'year', untitled: '^A$', content: ['.post'], date: ['i'] }, items, assets, root, stats, log() {} })
  await save(1000001, 'How much pie can you eat?')
  await save(1000002, 'How much pie can you eat?')
  await save(1000003, 'One two three four five six seven eight nine ten eleven')
  assert.deepEqual([...items.all.keys()], ['tumblr/2009-how-much-pie-can-you-eat', 'tumblr/2009-how-much-pie-can-you-eat-2', 'tumblr/2009-one-two-three-four-five-six-seven-eight-nine-ten'])
  assert.equal(items.byUrl('https://b.a.com/post/1000003').title, 'One two three four five six seven eight nine ten…')
})
test("a feed's dates stay on the author's own day", () => {
  assert.equal(feedDay('2009-04-23T21:23:33-06:00'), '2009-04-23')
  assert.equal(feedDay('Tue, 31 Aug 2010 23:10:00 -0500'), '2010-08-31')
  assert.equal(feedDay('Fri, 08 Feb 2013 00:11:11 +0000'), '2013-02-08')
  assert.equal(feedDay('Fri, 08 Feb 2013 00:11:11 GMT'), '2013-02-08')
  assert.equal(feedDay(''), '')
})
