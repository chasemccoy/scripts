// Common Crawl's copies of a site, read the same way as the Wayback Machine's. It keeps pages but hardly any styles, fonts or images,
// so those come from the live web where they're still up, or from the site's own source.
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { live } from './local.mjs'
import { readJson, sha, write } from './wayback.mjs'

/** The page inside one saved record: the crawl's own headers, then the site's, then what it sent. */
export function unpack(record) {
  const b = gunzipSync(record), a = b.indexOf('\r\n\r\n'), z = b.indexOf('\r\n\r\n', a + 4)
  const type = b.subarray(a + 4, z).toString('latin1').match(/^content-type:\s*(.+?)\r?$/im)?.[1] ?? ''
  // Records end with a blank line of their own.
  const length = Number(b.subarray(0, a).toString('latin1').match(/^content-length:\s*(\d+)/im)?.[1])
  return { type, body: b.subarray(z + 4, length ? a + 4 + length : undefined) }
}

export class CommonCrawl {
  constructor(root, { base = process.env.CRAWL_BASE ?? 'https://data.commoncrawl.org', gap = Number(process.env.CRAWL_GAP ?? 500), log = () => {} } = {}) { Object.assign(this, { root, base, gap, log, requests: 0, at: new Map() }) }
  /** What `website-archive crawl` found, kept in the site's captures folder. */
  list() {
    const { found } = readJson(path.join(this.root, 'captures', 'commoncrawl.json'))
    for (const c of found) this.at.set(`${c.timestamp} ${c.url}`, c)
    return found.map(({ timestamp, url, status, mime }) => ({ timestamp, url, status, mime, digest: '' }))
  }
  async fetch(timestamp, url) {
    const c = this.at.get(`${timestamp} ${url}`)
    if (!c) return live(this, url)
    const f = path.join(this.root, 'raw', 'commoncrawl', `${sha(`${timestamp} ${url}`)}.gz`)
    if (!fs.existsSync(f)) write(f, await this.#part(c))
    return { ...unpack(fs.readFileSync(f)), served: timestamp, from: url }
  }
  async #part({ filename, offset, length }) {
    for (let i = 1; ; i++) {
      await new Promise((r) => setTimeout(r, i === 1 ? this.gap : this.gap * 10 * i))
      this.requests++
      let why
      try {
        const r = await fetch(`${this.base}/${filename}`, { headers: { range: `bytes=${offset}-${Number(offset) + Number(length) - 1}` }, signal: AbortSignal.timeout(60000) })
        if (r.status === 206) return Buffer.from(await r.arrayBuffer())
        await r.body?.cancel(); why = r.status
      } catch (error) { why = error.cause?.code ?? error.message }
      if (i >= 4) throw new Error(`Common Crawl isn't answering (${why}). What was fetched is kept; try again later.`)
    }
  }
}

/** Adds what each crawl holds for a site to its captures folder. Slow, and safe to stop and run again. */
export async function search(root, hosts, { from = 2008, to = 2100, log = () => {} } = {}) {
  const { openIndex } = await import('../collections/common-crawl.mjs')
  const f = path.join(root, 'captures', 'commoncrawl.json'), had = readJson(f, { done: [], found: [] })
  const crawls = (await (await fetch('https://index.commoncrawl.org/collinfo.json', { signal: AbortSignal.timeout(60000) })).json()).map((c) => c.id).filter((id) => { const y = Number(id.match(/20\d\d/)?.[0]); return y >= from && y <= to })
  for (const id of crawls) {
    if (had.done.includes(id)) continue
    const look = await openIndex(id)
    let n = 0
    for (const h of hosts) for (const c of await look(h)) { n++; had.found.push({ timestamp: c.timestamp, url: c.url, status: c.status, mime: c['mime-detected'] ?? c.mime, filename: c.filename, offset: c.offset, length: c.length }) }
    had.done.push(id); write(f, JSON.stringify(had, null, 1) + '\n'); log(`${id}: ${n}`)
  }
  return had.found
}
