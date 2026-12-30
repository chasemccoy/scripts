// A site built from its own source, read the same way as the Wayback Machine's copies, so a snapshot of it is made by the same code.
import fs from 'node:fs'
import path from 'node:path'
import { readJson, sha, write } from './wayback.mjs'

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2' }

/** A file a page loads that isn't among the saved copies. Asked for once, from the live web. */
export async function live(at, url) {
  const base = path.join(at.root, 'live', sha(url)), had = readJson(`${base}.json`, null)
  if (had) return had.status === 200 ? { body: fs.readFileSync(base), type: had.type, from: url } : null
  let status = 0, type = '', body
  try {
    at.requests++
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36' }, signal: AbortSignal.timeout(20000) })
    status = r.status; type = r.headers.get('content-type') ?? ''; body = Buffer.from(await r.arrayBuffer())
  } catch (error) { at.log(`no answer: ${url} (${error.cause?.code ?? error.message})`) }
  if (status === 200 && body.length) write(base, body); else status ||= 404
  write(`${base}.json`, JSON.stringify({ url, status, type }))
  return status === 200 && body.length ? { body, type, from: url } : null
}

export class LocalSite {
  constructor(root, dir, { host, at, log = () => {} }) { Object.assign(this, { root, dir: path.resolve(dir), host, at, log, files: new Map(), requests: 0 }) }
  list() {
    const out = []
    for (const e of fs.readdirSync(this.dir, { recursive: true, withFileTypes: true })) {
      if (!e.isFile() || e.name.startsWith('.')) continue
      const f = path.join(e.parentPath, e.name), rel = path.relative(this.dir, f).split(path.sep).join('/'), ext = path.extname(rel).toLowerCase()
      // Hosts serve /about.html at /about, and /about/index.html at /about/.
      const urls = ext === '.html' ? [rel.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '')] : [rel]
      for (const u of urls) { const url = `http://${this.host}/${u.split('/').map(encodeURIComponent).join('/')}`; this.files.set(url, f); out.push({ timestamp: this.at, url, status: '200', mime: MIME[ext] ?? 'application/octet-stream', digest: '' }) }
    }
    return out
  }
  async fetch(timestamp, url) {
    const f = this.files.get(url)
    if (f) return { body: fs.readFileSync(f), type: MIME[path.extname(f).toLowerCase()] ?? '', served: this.at, from: url }
    return live(this, url)
  }
}
