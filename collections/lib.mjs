// Shared pieces: text clean-up, polite fetching, the asset pool, and reading and writing items.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import * as cheerio from 'cheerio'
import TurndownService from 'turndown'

export const sha = (s) => createHash('sha256').update(s).digest('hex')
export const today = () => new Date().toLocaleDateString('sv')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Soft hyphens, hair spaces and non-breaking spaces make text look right and make it unsearchable.
export const cleanText = (s) => s
  .replace(/[­​⁠﻿]/g, '')
  .replace(/[  ]*([—–])[  ]*/g, '$1')
  .replace(/[  -  ]/g, ' ')

export const words = (s) => cleanText(s).toLowerCase().replace(/https?:\/\/\S+/g, ' ').match(/[\p{L}\p{N}]+/gu) ?? []
export const shingles = (s, n = 5) => {
  const w = words(s), set = new Set()
  for (let i = 0; i + n <= w.length; i++) set.add(w.slice(i, i + n).join(' '))
  return set
}
// How much of a is also in b, from 0 to 1.
export const contained = (a, b) => {
  if (!a.size) return 0
  let hit = 0
  for (const x of a) if (b.has(x)) hit++
  return hit / a.size
}
export const slugify = (s) => cleanText(s).normalize('NFKD').toLowerCase().replace(/['’]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'untitled'

const MONTHS = 'january february march april may june july august september october november december'.split(' ')
// "October 25, 2021" and "Oct 25, 2021" → 2021-10-25, "July 2026" → 2026-07. Precision is kept, never invented.
export function parseDate(s) {
  const t = cleanText(s ?? '')
  const iso = t.match(/\b(19|20)\d\d-\d\d-\d\d\b/)
  if (iso) return iso[0]
  const m = t.match(new RegExp(`\\b(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join('|')}|sept)\\.?\\s+(?:(\\d{1,2})(?:st|nd|rd|th)?,?\\s+)?((?:19|20)\\d\\d)\\b`, 'i'))
  if (!m) return null
  const mm = String(MONTHS.findIndex((n) => n.startsWith(m[1].toLowerCase())) + 1).padStart(2, '0')
  return m[2] ? `${m[3]}-${mm}-${m[2].padStart(2, '0')}` : `${m[3]}-${mm}`
}

const last = new Map()
export async function get(url, { gap = 400, tries = 3 } = {}) {
  const host = new URL(url).host
  for (let i = 1; ; i++) {
    const wait = (last.get(host) ?? 0) + gap - Date.now()
    if (wait > 0) await sleep(wait)
    last.set(host, Date.now())
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(40000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; personal-archive/1.0)' } })
      const body = Buffer.from(await res.arrayBuffer())
      if ((res.status === 429 || res.status >= 500) && i < tries) { await sleep(4000 * i); continue }
      return { status: res.status, url: res.url, type: res.headers.get('content-type') ?? '', body }
    } catch (error) {
      if (i >= tries) return { status: 0, url, type: '', body: Buffer.alloc(0), error: String(error.cause?.code ?? error.message) }
      await sleep(2000 * i)
    }
  }
}

export const stripTracking = (url) => url.replace(/([?&])(utm_[a-z]+|mc_[a-z]+)=[^&#]*/g, '$1').replace(/\?&+/, '?').replace(/&{2,}/g, '&').replace(/[?&]+(?=#|$)/, '')

// Mailing-list machinery. Opening these can record a read, confirm a signup or unsubscribe, so they're never requested.
export const isListMachinery = (url) => /list-manage\.com|buttondown(-\d+)?\.(com|email)|mailchi\.mp|\/track\/|\/open\.php|unsubscribe/i.test(url)

// One copy of each image, font and stylesheet per collection, at a path that mirrors its address.
export class Assets {
  constructor(root) { this.root = root; this.seen = new Map(); this.failed = new Map() }
  localPath(url) {
    const u = new URL(url)
    let p = decodeURIComponent(u.pathname).split('/').filter((x) => x && x !== '.' && x !== '..').map((x) => x.replace(/[^\w.@ -]/g, '_').slice(-120)).join('/') || 'index'
    if (u.search) { const e = path.extname(p); p = `${p.slice(0, p.length - e.length)}.${sha(u.search).slice(0, 8)}${e}` }
    return path.join('assets', u.host, p)
  }
  async add(url) {
    if (!/^https?:/.test(url) || /^https?:\/\/[^/]*\.invalid\//.test(url) || isListMachinery(url)) return null
    url = url.replace(/#.*$/, '')
    if (!this.seen.has(url)) this.seen.set(url, this.#fetch(url))
    return this.seen.get(url)
  }
  async #fetch(url) {
    let rel
    try { rel = this.localPath(url) } catch { return null }
    const file = path.join(this.root, rel)
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return rel
    const r = await this.#find(url)
    if (r.status !== 200 || !r.body?.length || /^text\/html/.test(r.type)) { this.failed.set(url, r.error ?? (r.status === 200 ? 'not an asset' : r.status)); return null }
    let body = r.body
    if (/text\/css/.test(r.type) || /\.css$/.test(rel)) body = Buffer.from(await this.css(body.toString('utf8'), r.url, path.dirname(rel)))
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, body)
    return rel
  }
  // Where else to look for a file whose own address is dead: the same path on another of the author's sites
  // (`assetMirrors`), then copies kept by web archives.
  async #find(url) {
    const u = new URL(url), r = this.lost?.has(u.host) ? { status: 'site gone' } : await get(url, { gap: 120, tries: 2 })
    if (r.status === 200 && r.body.length && !/^text\/html/.test(r.type)) return r
    for (const m of this.mirrors?.[u.host] ?? []) { const x = await get(m + u.pathname, { gap: 120, tries: 2 }); if (x.status === 200 && x.body.length && !/^text\/html/.test(x.type)) return x }
    const body = await this.archived?.(url)
    return body?.length ? { status: 200, body, type: /\.css$/.test(u.pathname) ? 'text/css' : 'application/octet-stream', url } : r
  }
  async css(text, base, fromDir) {
    const out = new Map()
    for (const m of text.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)|@import\s+(['"])([^'"]+)\3/g)) {
      const ref = m[2] ?? m[4]
      if (/^(data:|#)/.test(ref) || out.has(ref)) continue
      let abs
      try { abs = new URL(ref, base).href } catch { continue }
      const local = await this.add(abs)
      out.set(ref, local ? path.relative(fromDir, local) : abs)
    }
    return text.replace(/(url\(\s*['"]?|@import\s+['"])([^'")]+)/g, (all, pre, ref) => (out.has(ref) ? pre + out.get(ref) : all))
  }
}

// Rewrites a page so it opens on its own: assets point into the pool, scripts and tracking are gone.
export async function makeViewable(html, base, dir, assets) {
  const $ = cheerio.load(html)
  $('script, noscript, link[rel~=preload], link[rel~=modulepreload], link[rel~=preconnect], link[rel~=dns-prefetch], link[rel~=prefetch], base').remove()
  const local = async (ref) => {
    if (!ref || /^(data:|#|cid:)/.test(ref)) return ref
    let abs
    try { abs = new URL(ref, base).href } catch { return ref }
    const p = await assets.add(abs)
    return p ? path.relative(dir, p).split('/').map(encodeURIComponent).join('/') : abs
  }
  for (const el of $('img, source, video, audio, track, input[type=image], link[rel~=stylesheet], link[rel~=icon], link[rel~=apple-touch-icon]').toArray()) {
    const $el = $(el)
    if ($el.is('img') && isListMachinery($el.attr('src') ?? '')) { $el.remove(); continue }
    for (const a of ['src', 'poster', ...($el.is('link') ? ['href'] : [])]) if ($el.attr(a)) $el.attr(a, await local($el.attr(a)))
    if ($el.attr('srcset')) {
      const parts = []
      for (const c of $el.attr('srcset').split(/,\s+/)) { const [u, d] = c.trim().split(/\s+/); parts.push([await local(u), d].filter(Boolean).join(' ')) }
      $el.attr('srcset', parts.join(', '))
    }
    $el.removeAttr('integrity crossorigin'); $el.removeAttr('crossorigin')
  }
  for (const el of $('style').toArray()) $(el).text(await assets.css($(el).text(), base, dir))
  for (const el of $('[style*="url("]').toArray()) $(el).attr('style', await assets.css($(el).attr('style'), base, dir))
  $('a[href]').each((_, el) => {
    const h = $(el).attr('href')
    if (h.startsWith('#')) return
    if (isListMachinery(h)) { $(el).removeAttr('href'); return }
    try { $(el).attr('href', new URL(h, base).href) } catch {}
  })
  $('form').removeAttr('action')
  if (!$('meta[charset]').length) $('head').prepend('<meta charset="utf-8">')
  return $.html()
}

const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*', hr: '---' })
td.remove(['script', 'style', 'noscript', 'form', 'title'])
td.addRule('figcaption', { filter: 'figcaption', replacement: (c) => (c.trim() ? `\n\n*${c.trim().replace(/^\*|\*$/g, '')}*\n\n` : '') })
export const toMarkdown = (html) => cleanText(td.turndown(html)).replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()

export const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch (e) { if (fallback !== undefined && e.code === 'ENOENT') return fallback; throw new Error(`${f}: ${e.message}`) } }
export const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(`${f}.tmp`, s); fs.renameSync(`${f}.tmp`, f) }

export class Items {
  constructor(root) {
    this.root = root; this.all = new Map()
    const base = path.join(root, 'items')
    for (const s of fs.existsSync(base) ? fs.readdirSync(base) : []) {
      if (s.startsWith('.')) continue
      for (const n of fs.readdirSync(path.join(base, s))) {
        const f = path.join(base, s, n, 'record.json')
        if (fs.existsSync(f)) this.all.set(`${s}/${n}`, readJson(f))
      }
    }
  }
  dir(id) { return path.join('items', id) }
  byUrl(url) { const k = urlKey(url); for (const r of this.all.values()) if ((r.url && urlKey(r.url) === k) || r.alsoAt?.some((u) => urlKey(u) === k)) return r }
  save(r) { this.all.set(r.id, r); write(path.join(this.root, this.dir(r.id), 'record.json'), JSON.stringify(r, null, 2) + '\n') }
  // Sets the current text aside before it's replaced, so an edit never loses the earlier wording.
  keepVersion(r) {
    const dir = path.join(this.root, this.dir(r.id))
    let stamp = r.captured, n = 1
    while (fs.existsSync(path.join(dir, 'versions', stamp))) stamp = `${r.captured}-${++n}`
    for (const f of ['item.md', 'web.html', 'web.original.html']) {
      const from = path.join(dir, f)
      if (!fs.existsSync(from)) continue
      let s = fs.readFileSync(from, 'utf8')
      if (f !== 'web.original.html') s = s.replaceAll('../../../assets/', '../../../../../assets/')
      write(path.join(dir, 'versions', stamp, f), s)
    }
    ;(r.versions ??= []).push(stamp)
  }
}
// On Tumblr the words after a post's number are optional: /post/123456/some-title is /post/123456.
export const urlKey = (u) => { const x = new URL(u); return x.host.replace(/^www\./, '') + x.pathname.replace(/index\.html$/, '').replace(/^(\/post\/\d{6,})\/.*$/, '$1').replace(/\/+$/, '') }

export function frontmatter(r) {
  const v = { title: r.title, date: r.date, series: r.series, url: r.url, description: r.description, also_at: r.alsoAt, emailed: r.emails?.map((e) => e.date.slice(0, 10)), related: r.related, original_missing: r.missing, found_in: r.foundIn, recovered_from: r.recovered, removed_from_web: r.removed, words: r.words, captured: r.captured, versions: r.versions }
  return '---\n' + Object.entries(v).filter(([, x]) => x != null && x !== '' && !(Array.isArray(x) && !x.length)).map(([k, x]) => `${k}: ${JSON.stringify(x)}`).join('\n') + '\n---\n\n'
}
