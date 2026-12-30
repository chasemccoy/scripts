// Everything that talks to the Wayback Machine. It allows few requests, so this makes one at a time with a long gap, keeps
// every answer so nothing is asked for twice, and stops the whole run the first time it's refused.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const sha = (s) => createHash('sha256').update(s).digest('hex')
export const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(`${f}.tmp`, s); fs.renameSync(`${f}.tmp`, f) }
export const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch (e) { if (fallback !== undefined && e.code === 'ENOENT') return fallback; throw new Error(`${f}: ${e.message}`) } }

export class Refused extends Error {}

export class Wayback {
  constructor(root, { base = process.env.WAYBACK_BASE ?? 'https://web.archive.org', gap = Number(process.env.WAYBACK_GAP ?? 6000), log = () => {} } = {}) {
    Object.assign(this, { root, base, gap, log, last: 0, requests: 0 })
  }
  async #ask(url, ms) {
    for (let i = 1; ; i++) {
      await new Promise((r) => setTimeout(r, Math.max(0, this.last + this.gap * i - Date.now())))
      this.last = Date.now()
      this.requests++
      let r
      try {
        r = await fetch(url, { headers: { 'user-agent': 'personal-website-archive/1.0' }, signal: AbortSignal.timeout(ms) })
        const body = Buffer.from(await r.arrayBuffer())
        this.last = Date.now()
        if (r.status !== 429 && r.status < 500) return { status: r.status, url: r.url, headers: r.headers, body }
      } catch (error) {
        // A dropped connection is how it turns away visitors who ask too quickly, so it counts as a refusal if it goes on.
        if (i >= 3) throw new Refused(`The Wayback Machine isn't answering (${error.cause?.code ?? error.message}).`)
        continue
      }
      if (r.status === 429) throw new Refused('The Wayback Machine is refusing requests (429). Wait at least an hour before running this again.')
      // An archived page that was itself an error has this header. Without it, the trouble is the Wayback Machine's own.
      if (r.headers.get('memento-datetime')) return { status: r.status, url: r.url, headers: r.headers, body: Buffer.alloc(0) }
      if (i >= 3) return { status: r.status, url: r.url, headers: r.headers, body: Buffer.alloc(0), trouble: true }
    }
  }
  /** Every copy it holds for a host and its subdomains, from one request. */
  async list(host) {
    const r = await this.#ask(`${this.base}/cdx/search/cdx?url=${host}&matchType=domain&output=json&fl=timestamp,original,statuscode,mimetype,digest`, 180000)
    if (r.status !== 200) throw new Refused(`The Wayback Machine couldn't list ${host} (${r.status}).`)
    const text = r.body.toString().trim()
    return text ? JSON.parse(text).slice(1).map(([timestamp, url, status, mime, digest]) => ({ timestamp, url, status, mime, digest })) : []
  }
  /** What the site sent, byte for byte, at or nearest to a time. Null if there's no good copy. */
  async fetch(timestamp, url) {
    const key = sha(`${timestamp} ${url}`), dir = path.join(this.root, 'raw', key.slice(0, 2)), meta = path.join(dir, `${key}.json`)
    const had = readJson(meta, null)
    if (had) return had.status === 200 ? { ...had, body: fs.readFileSync(path.join(dir, key)) } : null
    const r = await this.#ask(`${this.base}/web/${timestamp}id_/${url}`, 90000)
    if (r.trouble) { this.log(`trouble (${r.status}), will try again next time: ${url}`); return null }
    const served = r.url.match(/\/web\/(\d{14})id_\/(.+)$/)
    const saved = { url, asked: timestamp, served: served?.[1] ?? timestamp, from: served?.[2] ?? url, status: r.status === 200 && r.body.length ? 200 : r.status || 0, type: r.headers.get('content-type') ?? '' }
    if (r.status === 200 && !r.body.length) saved.status = 204
    if (saved.status === 200) write(path.join(dir, key), r.body)
    write(meta, JSON.stringify(saved))
    return saved.status === 200 ? { ...saved, body: r.body } : null
  }
}
