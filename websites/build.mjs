// Turns the Wayback Machine's copies into a folder for each version of the site, with every page, style, font and image local.
import fs from 'node:fs'
import path from 'node:path'
import * as cheerio from 'cheerio'
import { sha, write } from './wayback.mjs'

const clean = (u) => u.replace(/#.*$/, '').replace(/^(https?:\/\/[^/]+):(80|443)(?=\/|$)/, '$1')
/** The same address, however it was written: with or without www, https, a port or a last slash. */
export const keyOf = (u) => { const x = new URL(clean(u)); return x.host.replace(/^www\d?\./, '') + x.pathname.replace(/\/{2,}/g, '/').replace(/\/(index\.(html?|php))?$/, '') + x.search }
const seconds = (t) => Date.UTC(t.slice(0, 4), (t.slice(4, 6) || 1) - 1, t.slice(6, 8) || 1, t.slice(8, 10) || 0, t.slice(10, 12) || 0, t.slice(12, 14) || 0) / 1000
export const pad = (d) => d.replace(/\D/g, '').padEnd(14, '0').replace(/^(\d{4})00/, '$101').replace(/^(\d{6})00/, '$101')
const isPage = (c) => /html/.test(c.mime)
const TRACKERS = /google-analytics|googletagmanager|gtag\/js|gaug\.es|stats\.wp\.com|quantserve|scorecardresearch|segment\.(com|io)|mixpanel|fathom|plausible|pixel\.wp|disqus|carbonads|buysellads|platform\.twitter|connect\.facebook|\/mint\//i

/** Finds the copy of an address closest to a time, looking inside the version's own dates first. */
export class Copies {
  constructor(list) { this.by = new Map(); this.loose = new Map(); for (const c of list) { let k; try { k = keyOf(c.url) } catch { continue } push(this.by, k, c); push(this.loose, k.replace(/\?.*$/, ''), c) } }
  find(url, v, { strict } = {}) {
    let k
    try { k = keyOf(url) } catch { return null }
    const good = (l) => (l ?? []).filter((c) => c.status === '200' && isPage(c) === !!strict)
    const near = (l) => l.sort((a, b) => Math.abs(seconds(a.timestamp) - seconds(v.at)) - Math.abs(seconds(b.timestamp) - seconds(v.at)))[0]
    const inside = (l) => l.filter((c) => c.timestamp >= v.from && c.timestamp <= v.to)
    for (const l of [good(this.by.get(k)), ...(strict ? [] : [good(this.loose.get(k.replace(/\?.*$/, '')))])]) { const c = near(inside(l)) ?? (strict ? null : near(l)); if (c) return c }
    return null
  }
}
const push = (m, k, v) => (m.has(k) ? m.get(k).push(v) : m.set(k, [v]))

/** The addresses and sizes in a srcset, including minified ones with no space after the comma. */
export const srcset = (s) => [...s.matchAll(/(\S*[^,\s])(?:\s+([\d.]+[wxh]))?\s*(?:,|$)/g)].map((m) => [m[1], m[2]])

/** The name of each page's picture. Long names are cut, and pages whose names would then be the same (to a disk that ignores case) get a code. */
export function pictures(files) {
  const name = (f) => (f.replace(/\/?index\.html$/, '').replace(/[^\w.-]+/g, '-') || 'home').slice(0, 100), count = new Map()
  for (const f of files) { const k = name(f).toLowerCase(); count.set(k, (count.get(k) ?? 0) + 1) }
  return new Map(files.map((f) => [f, `${name(f)}${f !== 'index.html' && count.get(name(f).toLowerCase()) > 1 ? `-${sha(f).slice(0, 8)}` : ''}.jpg`]))
}

export function decode(body, type) {
  const label = (type.match(/charset=["']?([\w-]+)/i) ?? body.subarray(0, 2048).toString('latin1').match(/charset=["']?([\w-]+)/i))?.[1] ?? 'utf-8'
  try { return new TextDecoder(label).decode(body) } catch { return body.toString('utf8') }
}

const EXT = { 'text/css': '.css', 'application/javascript': '.js', 'text/javascript': '.js', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'image/webp': '.webp', 'font/woff2': '.woff2', 'font/woff': '.woff' }

export class Version {
  constructor({ site, v, copies, wayback, out, shots, sources = [], log = () => {} }) {
    Object.assign(this, { site, copies, wayback, out, shots, sources, log, assets: new Map(), pages: new Map(), missing: new Map(), borrowed: [], drift: [] })
    this.v = { ...v, at: pad(v.at), from: pad(v.from), to: pad(v.to).replace(/000000$/, '235959') }
    this.hosts = new Set(site.hosts.map((h) => h.replace(/^www\d?\./, '')))
  }
  ours(u) { try { return this.hosts.has(new URL(u).host.replace(/^www\d?\./, '').replace(/:\d+$/, '')) } catch { return false } }
  file(url, page, type = '') {
    const u = new URL(clean(url)), safe = (s) => { try { s = decodeURIComponent(s) } catch {} return s.replace(/[^\w.@ -]/g, '_').slice(-120) }
    let parts = u.pathname.split('/').filter((x) => x && x !== '.' && x !== '..').map(safe)
    if (page) { if (/\.(html?|php)$/i.test(parts.at(-1) ?? '')) { const l = parts.pop(); if (!/^index\./i.test(l)) parts.push(l.replace(/\.php$/i, '.html')); else parts.push('index.html') } else parts.push(u.search ? `index.${sha(u.search).slice(0, 8)}.html` : 'index.html') }
    else {
      let l = parts.pop() ?? 'index', e = path.extname(l)
      const want = EXT[type.split(';')[0].trim()]
      if (u.search) l = `${l.slice(0, l.length - e.length)}.${sha(u.search).slice(0, 8)}${e}`
      if (want && !/^\.(css|js|png|jpe?g|gif|svg|webp|woff2?|ttf|otf|eot|ico)$/i.test(e)) l += want
      parts.push(l)
      if (!this.ours(url)) parts = ['_other', safe(u.host), ...parts]
      else parts = ['_files', ...parts]
    }
    return parts.join('/')
  }
  async asset(url) {
    url = clean(url)
    if (!/^https?:/.test(url)) return null
    if (!this.assets.has(url)) this.assets.set(url, await this.#asset(url))
    return this.assets.get(url)
  }
  async #asset(url) {
    const c = this.copies.find(url, this.v), listed = this.ours(url)
    let got = c ? await this.wayback.fetch(c.timestamp, c.url) : listed ? null : await this.wayback.fetch(this.v.at, url)
    if (got && /^text\/html/.test(got.type) && !/\.html?$/.test(url)) got = null
    if (!got) got = this.#borrow(url)
    if (!got) { this.missing.set(url, listed && !c ? 'never saved' : 'no good copy'); return null }
    if (got.served && (got.served < this.v.from || got.served > this.v.to)) this.drift.push({ url, served: got.served })
    const css = /text\/css/.test(got.type) || /\.css$/i.test(new URL(url).pathname), rel = this.file(url, false, got.type)
    // Known before its contents are read, so two stylesheets that load each other don't go round forever.
    this.assets.set(url, rel)
    write(path.join(this.out, rel), css ? await this.css(decode(got.body, got.type), url, path.dirname(rel)) : got.body)
    return rel
  }
  /** The site's own source, for a file nobody saved. Always listed in the report. */
  #borrow(url) {
    let p
    // Files from other hosts are looked for in _other/<host>.
    try { const u = new URL(url); p = path.join(this.ours(url) ? '' : `_other/${u.host}`, decodeURIComponent(u.pathname)) } catch { return null }
    for (const dir of this.sources) {
      const f = path.join(dir, p)
      if (f.startsWith(dir + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) { this.borrowed.push({ url, from: f }); return { body: fs.readFileSync(f), type: '' } }
    }
    return null
  }
  async css(text, base, fromDir) {
    const out = new Map()
    for (const m of text.matchAll(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^'")\s]+))\s*\)|@import\s+(?:"([^"]+)"|'([^']+)')/g)) {
      const ref = m.slice(1).find(Boolean)
      if (/^(data:|#|about:)/.test(ref) || out.has(ref)) continue
      let abs
      try { abs = new URL(ref, base).href } catch { continue }
      const local = await this.asset(abs), hash = ref.match(/#.*$/)?.[0] ?? ''
      out.set(ref, local ? encodeURI(path.relative(fromDir, local)) + hash : 'data:,')
    }
    return text.replace(/(url\(\s*["']?|@import\s+["'])([^'")\s]+)/g, (all, pre, ref) => (out.has(ref) ? pre + out.get(ref) : all))
      // Browsers refuse to load a mask from a page opened as a file, and then hide what it covers, so masks go inside the styles.
      .replace(/(mask(?:-image)?\s*:\s*url\()\s*["']?([^'")]+\.svg)["']?\s*\)/g, (all, pre, ref) => { const f = path.join(this.out, fromDir, decodeURI(ref)); return fs.existsSync(f) ? `${pre}"data:image/svg+xml;base64,${fs.readFileSync(f).toString('base64')}")` : all })
  }
  async page(url) {
    const c = this.copies.find(url, this.v, { strict: true })
    if (!c) return null
    const got = await this.wayback.fetch(c.timestamp, c.url)
    if (!got) return null
    const rel = this.file(c.url, true), dir = path.dirname(rel), links = [], $ = cheerio.load(decode(got.body, got.type)), drop = (this.v.drop ?? []).map((r) => new RegExp(r, 'i'))
    const base = new URL($('base[href]').attr('href') ?? '', clean(c.url)).href
    const local = async (ref) => {
      if (!ref || /^(data:|#|about:|javascript:)/.test(ref)) return ref
      let abs
      try { abs = new URL(ref.trim(), base).href } catch { return ref }
      const p = await this.asset(abs)
      return p ? encodeURI(path.relative(dir, p)) : null
    }
    $('base').remove()
    $('script').each((_, e) => { const what = $(e).attr('src') ?? $(e).text(); if (!this.v.scripts || TRACKERS.test(what) || drop.some((r) => r.test(what))) $(e).remove() })
    $('link[rel~=preload], link[rel~=modulepreload], link[rel~=preconnect], link[rel~=dns-prefetch], link[rel~=prefetch], link[rel=manifest], meta[http-equiv=Content-Security-Policy], meta[http-equiv=refresh]').remove()
    if (!this.v.scripts) $('noscript').each((_, e) => { TRACKERS.test($(e).html()) || !/&lt;|</.test($(e).html()) ? $(e).remove() : $(e).replaceWith($(e).html().replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')) })
    for (const e of $('img, source, video, audio, track, embed, object[data], input[type=image], script[src], image, use, link[rel~=stylesheet], link[rel~=icon], link[rel~=apple-touch-icon], link[rel~=apple-touch-icon-precomposed], body[background], table[background], td[background]').toArray()) {
      const $e = $(e)
      if (TRACKERS.test($e.attr('src') ?? '')) { $e.remove(); continue }
      // Pictures that waited for a script to load them.
      if (!this.v.scripts) for (const [lazy, real] of [['data-src', 'src'], ['data-srcset', 'srcset']]) if ($e.attr(lazy)) $e.attr(real, $e.attr(lazy)).removeAttr(lazy)
      const attrs = $e.is('link') ? ['href'] : $e.is('image, use') ? ['href', 'xlink:href'] : ['src', 'poster', 'data', 'background']
      for (const a of attrs) if ($e.attr(a)) { const was = $e.attr(a), p = await local(was); p === null ? $e.attr(`data-missing-${a.replace(':', '-')}`, was).removeAttr(a) : $e.attr(a, p) }
      if ($e.attr('srcset')) {
        const parts = []
        for (const [u, d] of srcset($e.attr('srcset'))) { const p = await local(u); if (p) parts.push([p, d].filter(Boolean).join(' ')) }
        parts.length ? $e.attr('srcset', parts.join(', ')) : $e.removeAttr('srcset')
        if (!$e.attr('src') && parts.length && $e.is('img')) $e.attr('src', parts.at(-1).split(' ')[0])
      }
      $e.removeAttr('integrity').removeAttr('crossorigin').removeAttr('loading')
    }
    for (const e of $('style').toArray()) $(e).text(await this.css($(e).text(), base, dir))
    for (const e of $('[style*="url("]').toArray()) $(e).attr('style', await this.css($(e).attr('style'), base, dir))
    $('iframe').each((_, e) => { const s = $(e).attr('src'); if (s) $(e).attr('data-was', s).removeAttr('src') })
    $('form').removeAttr('action')
    $('a[href], area[href]').each((_, e) => { try { const u = new URL($(e).attr('href').trim(), base); if (/^https?:/.test(u.protocol) && !$(e).attr('href').startsWith('#')) links.push([e, u.href]) } catch {} })
    $('meta[charset], meta[http-equiv=Content-Type]').remove()
    $('head').prepend('<meta charset="utf-8">')
    return { url: clean(c.url), timestamp: c.timestamp, rel, $, links, title: $('title').first().text().trim() }
  }
  async build() {
    const queue = ['/', ...(this.v.start ?? [])].map((p) => new URL(p, `http://${this.site.hosts[0]}`).href)
    // Pages nothing links to, such as old posts, still belong to the version if they were saved during it.
    for (const [, l] of this.copies.by) { const c = l.find((x) => isPage(x) && x.status === '200' && x.timestamp >= this.v.from && x.timestamp <= this.v.to && this.ours(x.url)); if (c) queue.push(c.url) }
    const skip = [...(this.site.exclude ?? []), ...(this.v.exclude ?? [])].map((r) => new RegExp(r)), seen = new Set()
    while (queue.length) {
      const url = queue.shift(), k = keyOf(url), u = new URL(url)
      if (seen.has(k) || !this.ours(url) || skip.some((r) => r.test(u.pathname + u.search))) continue
      seen.add(k)
      const p = await this.page(url)
      if (!p) continue
      this.pages.set(k, p)
      this.log(`${this.v.name}  ${p.timestamp.slice(0, 8)}  ${p.url}`)
      for (const [, href] of p.links) queue.push(href)
    }
    for (const p of this.pages.values()) {
      for (const [e, href] of p.links) {
        const to = this.ours(href) && this.pages.get(keyOf(href)), a = p.$(e)
        if (to) a.attr('href', encodeURI(path.relative(path.dirname(p.rel), to.rel) || path.basename(to.rel)) + new URL(href).hash)
        else { const f = this.assets.get(clean(href)) ?? (this.ours(href) && this.copies.find(href, this.v) ? await this.asset(href) : null); a.attr('href', f ? encodeURI(path.relative(path.dirname(p.rel), f)) : `https://web.archive.org/web/${p.timestamp}/${href}`) }
      }
      write(path.join(this.out, p.rel), p.$.html())
    }
    const names = pictures([...this.pages.values()].map((p) => p.rel)), picture = (f) => (this.shots && fs.existsSync(path.join(this.shots, names.get(f))) ? names.get(f) : null)
    const report = { name: this.v.name, built: this.v.built, archive: this.v.archive, label: this.v.label, about: this.v.about, at: this.v.at, from: this.v.from, to: this.v.to, pages: [...this.pages.values()].map(({ url, timestamp, rel, title }) => ({ url, timestamp, file: rel, title, picture: picture(rel) })), files: [...this.assets.values()].filter(Boolean).length, missing: Object.fromEntries(this.missing), borrowed: this.borrowed.map(({ url, from }) => ({ url, from: path.basename(path.dirname(from)) + '/' + path.basename(from) })), drift: this.drift }
    write(path.join(this.out, 'version.json'), JSON.stringify(report, null, 1) + '\n')
    return report
  }
}
