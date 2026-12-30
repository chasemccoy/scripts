// Reads a website: finds its pages, keeps the original HTML, a viewable copy and clean Markdown of each.
import fs from 'node:fs'
import path from 'node:path'
import * as cheerio from 'cheerio'
import { get, makeViewable, toMarkdown, cleanText, words, sha, shingles, contained, parseDate, today, write, frontmatter, stripTracking, urlKey, slugify } from './lib.mjs'

const PAGE = /(\/|\/[^./]+|\.html?)$/
// Cuts a page that lists several whole posts into one page per post, keyed by each post's own address. `start` is where
// the posts begin, `end` matches the close of each one, and `link` captures its address.
// `heading` is a date shown once above several posts, and is given to each of them.
export function splitPage(html, url, { start, end, link, heading }) {
  const from = html.indexOf(start) + start.length
  if (from < start.length) return []
  const out = []
  let at = from, above = ''
  for (const m of html.matchAll(new RegExp(end, 'g'))) {
    if (m.index < from) continue
    let post = html.slice(at, m.index + m[0].length)
    const l = post.match(new RegExp(link))
    at = m.index + m[0].length
    const own = heading && post.match(new RegExp(heading, 'g'))
    if (own) above = own.at(-1)
    else post = above + post
    if (l) out.push({ url: new URL(l[1], url).href, html: `${html.slice(0, from)}${post}</div></body></html>` })
  }
  return out
}

// Posts that only survive on a page listing several are saved from there, once everything else has been read.
export async function saveFromLists(pages, src, { items, assets, root, log }, stats) {
  const wanted = new RegExp(src.split.require ?? src.require ?? '')
  for (const { url, html } of pages) for (const post of splitPage(html, url, src.split)) {
    if (!wanted.test(post.html) || items.byUrl(post.url)) continue
    await savePage({ ...post, src, items, assets, root, stats, log, foundIn: url })
  }
}

export async function updateSite(src, { items, assets, root, hints, log }) {
  const hosts = new Set(src.hosts), skip = (src.exclude ?? []).map((r) => new RegExp(r)), index = (src.indexes ?? []).map((r) => new RegExp(r))
  const follow = (src.follow ?? ['.']).map((r) => new RegExp(r))
  const stats = { pages: 0, added: 0, changed: 0, removed: 0, failed: [] }
  const queue = [], queued = new Set(), lists = []
  const norm = (u, base) => {
    let x
    try { x = new URL(u, base) } catch { return null }
    if (!/^https?:$/.test(x.protocol) || !hosts.has(x.host)) return null
    if (src.canonicalHost) x.host = src.canonicalHost
    x.protocol = 'https:'; x.hash = ''; x.search = ''
    if (!PAGE.test(x.pathname) || skip.some((r) => r.test(x.pathname))) return null
    return x.href
  }
  const isIndex = (u) => index.some((r) => r.test(new URL(u).pathname))
  const push = (u, base, always) => {
    const n = norm(u, base)
    if (!n || queued.has(urlKey(n))) return
    if (!always && !follow.some((r) => r.test(new URL(n).pathname))) return
    queued.add(urlKey(n)); queue.push(n)
  }
  for (const u of src.start) push(u, undefined, true)
  for (const u of hints) push(u, undefined)
  for (const f of src.feeds ?? []) {
    const r = await get(f)
    if (r.status !== 200) { stats.failed.push(`${f} ${r.error ?? r.status}`); continue }
    const $ = cheerio.load(r.body.toString('utf8'), { xml: true })
    $('entry').each((_, e) => push($(e).find('link').attr('href'), f, true))
    $('item').each((_, e) => push($(e).find('link').text(), f, true))
  }
  // Include pages saved before that nothing links to any more, to notice edits and removals.
  for (const r of items.all.values()) if (r.url && r.source === src.name) push(r.url, undefined, true)

  while (queue.length) {
    const url = queue.shift()
    const r = await get(url, { gap: src.gap })
    stats.pages++
    if (stats.pages % 50 === 0) log(`${src.name}: ${stats.pages} pages read, ${queue.length} to go`)
    const known = items.byUrl(url)
    if (r.status === 404 || r.status === 410) {
      // A dead old address doesn't count when the piece lives on at another.
      if (known?.url && !known.removed && !known.recovered && urlKey(known.url) === urlKey(url)) { known.removed = today(); rewriteHead(known, root); items.save(known); stats.removed++; log(`gone from the web, kept here: ${known.id}`) }
      continue
    }
    if (r.status !== 200) { if (known || !src.quietStatuses?.includes(r.status)) stats.failed.push(`${url} ${r.error ?? r.status}`); continue }
    if (!/html/.test(r.type)) continue
    if (!hosts.has(new URL(r.url).host)) continue
    const final = norm(r.url)
    if (!final) continue
    if (urlKey(final) !== urlKey(url)) { if (queued.has(urlKey(final))) continue; queued.add(urlKey(final)) }
    const html = r.body.toString('utf8'), $ = cheerio.load(html)
    $('a[href], area[href]').each((_, a) => push($(a).attr('href'), final))
    if (src.split && new RegExp(src.split.pages).test(new URL(final).pathname)) { lists.push({ url: final, html }); continue }
    if (isIndex(final) || (src.require && !new RegExp(src.require).test(html))) continue
    await savePage({ url: final, html, src, items, assets, root, stats, log })
  }
  if (src.split) await saveFromLists(lists, src, { items, assets, root, log }, stats)
  return stats
}

// Makes the text again from the originals already saved, without visiting the site. For when the clean-up improves.
export async function rebuildPages(src, { items, assets, root, log }) {
  const stats = { added: 0, changed: 0 }
  let n = 0
  for (const r of [...items.all.values()].filter((r) => r.url && r.source === src.name)) {
    const page = (src.pages ?? []).find((p) => p.url && urlKey(p.url) === urlKey(r.url))
    const html = fs.readFileSync(path.join(root, 'items', r.id, 'web.original.html'), 'utf8')
    await savePage({ url: r.url, html, src: { ...src, ...page, published: page?.published ?? src.dates?.find(([at]) => r.url.includes(at))?.[1], series: src.series ?? (src.type === 'pages' ? 'elsewhere' : undefined) }, items, assets, root, stats, log, rebuild: true })
    n++
  }
  return n
}

// A fixed list of single pages, such as essays published elsewhere. Each is saved once.
export async function updatePages(src, { items, assets, root, log }) {
  const stats = { pages: 0, added: 0, changed: 0, removed: 0, failed: [], unavailable: [] }
  for (const entry of src.pages) {
    const page = typeof entry === 'string' ? { url: entry } : entry
    if (items.byUrl(page.url)) continue
    const r = await get(page.url)
    stats.pages++
    const html = r.body.toString('utf8')
    if (r.status !== 200 || words(cheerio.load(html)('body').text()).length < 40) { stats.unavailable.push(`${page.url} ${r.error ?? r.status}`); continue }
    await savePage({ url: page.url, html, src: { ...src, ...page, series: page.series ?? src.series ?? 'elsewhere' }, items, assets, root, stats, log, name: page.name })
  }
  return stats
}

export function rewriteHead(r, root) {
  const f = path.join(root, 'items', r.id, 'item.md')
  write(f, frontmatter(r) + fs.readFileSync(f, 'utf8').replace(/^---\n[\s\S]*?\n---\n\n/, ''))
}
/** A page's own description. One that a site repeats on every page (`siteDescriptions`) says nothing about the piece. */
export function describe($, { siteDescriptions = [] }) {
  const s = cleanText($('meta[name=description], meta[property="og:description"]').attr('content') ?? '')
  return siteDescriptions.some((r) => new RegExp(r).test(s)) ? '' : s
}
export async function savePage({ url, html, src, items, assets, root, stats, log, name: givenName, rebuild, foundIn, recovered }) {
  const $ = cheerio.load(html)
  const body = $((src.content ?? ['main', 'article', 'body']).find((s) => $(s).length)).first()
  const heading = [body.find(src.title ?? 'h1').first(), $(src.title ?? 'h1').first()].find((h) => h.length) ?? $('h1')
  let title = src.heading ?? cleanText(heading.text() || $('meta[property="og:title"]').attr('content') || $('title').text()).replace(/\s+/g, ' ').trim()
  let date = null
  for (const s of src.date ?? []) { for (const el of $(s).toArray()) { date = parseDate($(el).attr('datetime') ?? $(el).attr('title') ?? '') ?? parseDate($(el).text()); if (date) break } if (date) break }
  // Many sites put the day in the address: /2021/12/23/title.
  const inUrl = url.match(/\/((?:19|20)\d\d)\/(\d\d)\/(\d\d)\//)
  date = src.published ?? (inUrl ? inUrl.slice(1).join('-') : date) ?? src.fallbackDate ?? null
  const parts = new URL(url).pathname.split('/').filter(Boolean)
  const series = src.series ?? (parts.length > 1 ? parts[0] : 'pages')
  let r = items.byUrl(url)
  const b = body.clone()
  b.find([...(src.remove ?? []), 'script', 'style', 'form', 'picture source'].join(',')).remove()
  b.find('h1, h2').each((i, h) => { if (i < 2 && words($(h).text()).join() === words(title).join()) $(h).remove() })
  const plain = cleanText(b.text()), hash = sha(words(plain).join(' '))
  // Quotes, links and pictures on a blog often have no title, so they go by how they start.
  if (src.untitled && new RegExp(src.untitled).test(title)) title = opening(b) || cleanText(parts.at(-1)).replace(/[-_]+/g, ' ')
  const name = givenName ?? (src.names === 'year' ? yearName(date, parts, title) : slugify((src.series || parts.length < 2 ? parts : parts.slice(1)).join('-').replace(/\.html?$/, '') || 'home'))
  let id = r?.id ?? `${series}/${name}`
  if (!r && src.names === 'year') for (let n = 2; items.all.has(id); n++) id = `${series}/${name}-${n}`
  const dir = path.join('items', id)
  if (r && urlKey(r.url ?? url) !== urlKey(url)) return
  if (!rebuild && r && r.hash === hash && !r.removed && fs.existsSync(path.join(root, dir, 'item.md'))) return
  if (!r && src.dedupe) {
    const twin = findTwin(plain, title, items, root)
    if (twin) { if (!twin.alsoAt?.includes(url)) { (twin.alsoAt ??= []).push(url); rewriteHead(twin, root); items.save(twin) } return }
  }
  const viewable = await makeViewable(html, url, dir, assets)
  b.find('img[src^="data:"]').remove()
  for (const el of b.find('img[src]').toArray()) { const p = await assets.add(new URL($(el).attr('src'), url).href); $(el).attr('src', p ? path.relative(dir, p).split('/').map(encodeURIComponent).join('/') : new URL($(el).attr('src'), url).href) }
  b.find('a[href]').each((_, a) => { try { $(a).attr('href', stripTracking(new URL($(a).attr('href'), url).href)) } catch {} })
  if (!r) stats.added++
  else if (!rebuild && r.hash !== hash) { items.keepVersion(r); stats.changed++; log(`edited: ${id}`) }
  r = { ...r, id, title, date: r?.date && date && r.date.startsWith(date) ? r.date : date ?? r?.date ?? null, series, source: src.name, url, description: describe($, src), words: words(plain).length, hash, captured: rebuild ? r.captured : today(), ...(foundIn && { foundIn }), ...(recovered && { recovered }) }
  if (!rebuild) { delete r.removed; write(path.join(root, dir, 'web.original.html'), html) }
  write(path.join(root, dir, 'web.html'), viewable)
  write(path.join(root, dir, 'item.md'), `${frontmatter(r)}# ${title}\n\n${toMarkdown(b.html() ?? '')}\n`)
  items.save(r)
}

// The first few words of the first paragraph that has any, or of everything.
const opening = (b) => {
  const first = b.find('p, blockquote, li, h1, h2, h3').toArray().map((e) => cheerio.load(e).text()).find((t) => t.trim())
  const w = cleanText(first ?? b.text()).split(/\s+/).filter(Boolean)
  return w.slice(0, 10).join(' ') + (w.length > 10 ? '…' : '')
}
/** A folder name made of the year and the last part of the address, for sites whose addresses are only numbers or months. */
export function yearName(date, parts, title) {
  const last = parts.at(-1)?.replace(/\.html?$/, '') ?? ''
  return slugify(`${date?.slice(0, 4) ?? ''} ${/^\d*$/.test(last) ? title : last}`)
}

// The same piece published at another address: nearly all the shorter text is in the longer one.
const cache = new Map()
function findTwin(text, title, items, root) {
  const a = shingles(text), same = sha(words(text).join(' '))
  for (const r of items.all.values()) {
    if (!cache.has(r.id)) cache.set(r.id, shingles(fs.readFileSync(path.join(root, 'items', r.id, 'item.md'), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').replace(/\]\([^)]*\)/g, ']')))
    const b = cache.get(r.id)
    if (words(r.title).join() === words(title).join() && r.hash === same) return r
    if (a.size < 20 ? words(r.title).join() === words(title).join() && contained(a, b) > 0.6 : Math.min(a.size, b.size) / Math.max(a.size, b.size) > 0.6 && contained(a, b) > 0.8) return r
  }
}
