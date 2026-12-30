// Pieces that are gone from the web but were saved by a public web archive. `find-captures.mjs` writes the list of
// copies to captures.json in the collection, and this saves the ones the collection doesn't have yet.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import * as cheerio from 'cheerio'
import { readJson, stripTracking, today, urlKey, words } from './lib.mjs'
import { rewriteHead, savePage, splitPage } from './web.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const day = (t) => `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`
const NAMES = { commoncrawl: 'Common Crawl', arquivo: 'Arquivo.pt' }

/** Fetches one saved copy: exactly what the site sent that day. */
export async function fetchCapture(c) {
  // Common Crawl turns requests away at random when it's busy, so it often takes a few tries.
  for (let i = 0; i < 10; i++) {
    await wait(i ? Math.min(2000 * i, 10000) : 700)
    try {
      if (c.service === 'commoncrawl') {
        const from = Number(c.offset), r = await fetch(`https://data.commoncrawl.org/${c.filename}`, { headers: { Range: `bytes=${from}-${from + Number(c.length) - 1}` }, signal: AbortSignal.timeout(60000) })
        if (r.status === 206) return payload(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())))
      } else {
        await wait(1500)
        const r = await fetch(`https://arquivo.pt/noFrame/replay/${c.timestamp}id_/${c.url}`, { signal: AbortSignal.timeout(60000) })
        if (r.status === 200) return Buffer.from(await r.arrayBuffer())
      }
    } catch { /* tried again */ }
  }
  return null
}

/** A saved copy has three parts, split by blank lines: notes about the visit, the site's headers, and the page. Before
 * 2013 the notes were a single line, starting with the address. */
export function payload(record) {
  if (!record.subarray(0, 5).equals(Buffer.from('WARC/'))) return record.subarray(record.indexOf('\r\n\r\n') + 4)
  const headers = record.indexOf('\r\n\r\n') + 4, body = record.indexOf('\r\n\r\n', headers) + 4
  const length = record.subarray(0, headers).toString().match(/^Content-Length:\s*(\d+)/im)
  return record.subarray(body, length ? headers + Number(length[1]) : undefined)
}

/** The newest good copy of each address. */
export function newest(captures, { hosts, exclude = [] }) {
  const skip = exclude.map((r) => new RegExp(r)), out = new Map()
  for (const c of captures) {
    const u = new URL(stripTracking(c.url))
    if (!hosts.includes(u.host) || skip.some((r) => r.test(u.pathname))) continue
    const k = urlKey(u.href.replace(/[?#].*$/, '')), had = out.get(k)
    if (!had || c.timestamp > had.timestamp) out.set(k, { ...c, url: u.href.replace(/[?#].*$/, '').replace(/^http:/, 'https:').replace(/:(80|443)\//, '/') })
  }
  return [...out.values()].sort((a, b) => a.url.localeCompare(b.url, 'en', { numeric: true }))
}

export async function updateCaptures(src, { items, assets, root, log, state }) {
  if (src.split) return updateListCaptures(src, { items, assets, root, log, state })
  const stats = { pages: 0, added: 0, changed: 0, removed: 0, failed: [] }
  const all = readJson(path.join(root, 'captures.json'), []), st = new Set(src.skipUrls ?? [])
  for (const c of newest(all.filter((c) => /html/.test(c.mime)), src)) {
    if (items.byUrl(c.url) || st.has(c.url)) continue
    const moved = sameSlug(items, c.url, src.movedTo)
    if (moved) { (moved.alsoAt ??= []).push(c.url); rewriteHead(moved, root); items.save(moved); continue }
    const body = await fetchCapture(c)
    stats.pages++
    if (!body) { stats.failed.push(`${c.url} (${NAMES[c.service]})`); continue }
    const to = redirectTo(body.toString('utf8'), c.url)
    if (to) { const r = items.byUrl(to); if (r) { (r.alsoAt ??= []).push(c.url); rewriteHead(r, root); items.save(r) } continue }
    const before = stats.added
    await savePage({ url: c.url, html: body.toString('utf8'), src: { ...src, published: src.dates?.find(([at]) => c.url.includes(at))?.[1] }, items, assets, root, stats, log, recovered: `${NAMES[c.service]}, ${day(c.timestamp)}` })
    if (stats.added > before) log(`recovered: ${items.byUrl(c.url).id}`)
  }
  for (const [old, url] of Object.entries(src.aliases ?? {})) { const r = items.byUrl(url); if (r && !items.byUrl(old)) { (r.alsoAt ??= []).push(old); rewriteHead(r, root); items.save(r) } }
  return stats
}

/** Where a page that only sends visitors on to a new address points, or null for a real page. */
export function redirectTo(html, url) {
  const $ = cheerio.load(html), to = $('meta[http-equiv=refresh i]').attr('content')?.match(/url\s*=\s*['"]?([^'"]+)/i)?.[1]
  return to && words($('body').text()).length < 40 ? new URL(to, url).href : null
}

/** A saved copy of a file. Stylesheets often have a version number in the address, so failing the exact one, the nearest version. */
export function copyOf(url, copies) {
  const key = (u) => u.replace(/^https?:/, ''), exact = copies.findLast((c) => key(c.url) === key(url))
  if (exact || !/\.css\?/.test(url)) return exact
  const [path, version] = key(url).split('?'), far = (c) => Math.abs(Number(c.url.split('?')[1]) - Number(version))
  return copies.filter((c) => key(c.url).split('?')[0] === path).sort((a, b) => (far(a) || 0) - (far(b) || 0))[0]
}

/** The day a post went up where its author was, so the time zone in a feed's date is left alone. */
export function feedDay(s) {
  const d = new Date(s.trim().replace(/\s*(Z|[A-Z]{2,4}|[+-]\d\d:?\d\d)$/, '') + ' UTC'), iso = s.match(/^\s*(\d{4}-\d\d-\d\d)/)
  return iso?.[1] ?? (isNaN(d) ? '' : d.toISOString().slice(0, 10))
}

/** The posts in a saved copy of a site's feed, each as a page of its own. Feeds that only carry summaries are no use here. */
export function feedPosts(xml, base) {
  const $ = cheerio.load(xml, { xml: true }), out = []
  $('item, entry').each((_, e) => {
    const at = (s) => $(e).children(s).first(), link = at('link').attr('href') ?? at('link').text().trim()
    const text = ['content\\:encoded', 'content', 'description'].map((s) => at(s).text()).find((t) => t.trim())
    if (!link || !text) return
    const day = feedDay(at('pubDate').text() || at('published').text() || at('updated').text() || at('dc\\:date').text()), page = cheerio.load('<main><h1></h1><time></time><div></div></main>')
    page('h1').text(at('title').text())
    page('time').attr('datetime', day)
    page('div').html(text)
    out.push({ url: new URL(link, base).href, html: page.html() })
  })
  return out
}

/** Posts whose own pages were never saved, but which are on a saved page listing several. Newest copy first. */
async function updateListCaptures(src, { items, assets, root, log, state }) {
  const stats = { pages: 0, added: 0, changed: 0, removed: 0, failed: [] }, read = new Set((state.lists ??= {})[src.name] ?? [])
  const copies = readJson(path.join(root, 'captures.json'), []).filter((c) => /html/.test(c.mime) && src.hosts.includes(new URL(c.url).host) && new RegExp(src.split.pages).test(new URL(c.url).pathname))
  for (const c of copies.sort((a, b) => b.timestamp.localeCompare(a.timestamp))) {
    const key = `${c.service} ${c.timestamp} ${c.url}`
    if (read.has(key)) continue
    const body = await fetchCapture(c)
    stats.pages++
    if (!body) { stats.failed.push(`${c.url} (${NAMES[c.service]}, ${day(c.timestamp)})`); continue }
    for (const post of splitPage(body.toString('utf8'), c.url, src.split)) {
      if (items.byUrl(post.url) || !new RegExp(src.split.require ?? '').test(post.html)) continue
      await savePage({ ...post, src, items, assets, root, stats, log, foundIn: c.url, recovered: `${NAMES[c.service]}, ${day(c.timestamp)}` })
    }
    read.add(key)
  }
  state.lists[src.name] = [...read]
  return stats
}

/** Posts whose own pages were never saved, but whose full text is in a saved copy of the site's feed. Newest copy first. */
export async function updateFeedCaptures(src, { items, assets, root, log, state }) {
  const stats = { pages: 0, added: 0, changed: 0, removed: 0, failed: [] }, skip = (src.exclude ?? []).map((r) => new RegExp(r))
  const read = new Set((state.feeds ??= {})[src.name] ?? [])
  const copies = readJson(path.join(root, 'captures.json'), []).filter((c) => /xml/.test(c.mime) && !/svg|html/.test(c.mime) && src.hosts.includes(new URL(c.url).host) && new RegExp(src.feed).test(new URL(c.url).pathname))
  for (const c of copies.sort((a, b) => b.timestamp.localeCompare(a.timestamp))) {
    const key = `${c.service} ${c.timestamp} ${c.url}`
    if (read.has(key)) continue
    const body = await fetchCapture(c)
    stats.pages++
    if (!body) { stats.failed.push(`${c.url} (${NAMES[c.service]}, ${day(c.timestamp)})`); continue }
    for (const post of feedPosts(body.toString('utf8'), c.url)) {
      if (!src.hosts.includes(new URL(post.url).host) || skip.some((r) => r.test(new URL(post.url).pathname)) || items.byUrl(post.url)) continue
      await savePage({ ...post, src: { ...src, content: ['main'], title: 'h1', date: ['time'], remove: ['main > time'] }, items, assets, root, stats, log, foundIn: c.url, recovered: `${NAMES[c.service]}, ${day(c.timestamp)}` })
    }
    read.add(key)
  }
  state.feeds[src.name] = [...read]
  return stats
}

/** A piece that moved from one of the author's sites to another and kept the last part of its address. */
function sameSlug(items, url, hosts = []) {
  const slug = (u) => new URL(u).pathname.split('/').filter(Boolean).at(-1)
  if (slug(url)) for (const r of items.all.values()) if (r.url && hosts.includes(new URL(r.url).host) && slug(r.url) === slug(url)) return r
}

/** Once a lost piece turns up, the email that announced it is filed with it. */
export function adoptEmails({ items, root, log }) {
  for (const e of [...items.all.values()].filter((r) => r.missing)) {
    const r = items.byUrl(e.missing)
    if (!r) continue
    const from = path.join(root, 'items', e.id), to = path.join(root, 'items', r.id)
    for (const m of e.emails) for (const x of ['.eml', '.html']) fs.renameSync(path.join(from, m.file + x), path.join(to, m.file + x))
    const text = fs.readFileSync(path.join(from, 'item.md'), 'utf8').replace(/^---\n[\s\S]*?\n---\n\n/, '')
    fs.writeFileSync(path.join(to, `${e.emails[0].file}.md`), text)
    r.emails = [...(r.emails ?? []), ...e.emails]
    if (!r.date || (r.date.length < 10 && e.date.startsWith(r.date))) r.date = e.date
    fs.rmSync(from, { recursive: true }); items.all.delete(e.id)
    rewriteHead(r, root); items.save(r)
    log(`found the original of ${e.id}: ${r.id}`)
  }
}
