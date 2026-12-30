// Finds what one of Common Crawl's crawls holds for a site by reading its published index files. Its lookup service
// (index.commoncrawl.org) answers the same question, but is often too busy to reply before its own 30-second limit.
// Each index is hundreds of sorted, compressed files, with cluster.idx listing the first address in every 3,000 lines.
// So this narrows down on the right place in cluster.idx, then downloads only the few parts it points to.
import { gunzipSync } from 'node:zlib'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const PROBE = 8192, WINDOW = 1 << 19

// The index writes addresses back to front: blog.example.com becomes "com,example,blog)/". It drops "www.".
export const indexKey = (host) => `${host.toLowerCase().replace(/^www\d*\./, '').split('.').reverse().join(',')})/`

// Reads part of a file on data.commoncrawl.org. When it fails, the error says why.
export async function readPart(file, from, to, { pause = 500, tries = 4 } = {}) {
  for (let i = 1; ; i++) {
    await wait(pause)
    let why
    try {
      const r = await fetch(`https://data.commoncrawl.org/${file}`, { headers: { Range: `bytes=${from}-${to - 1}` }, signal: AbortSignal.timeout(60000) })
      if (r.status === 206) return { data: Buffer.from(await r.arrayBuffer()), size: Number(r.headers.get('content-range').split('/')[1]) }
      await r.body?.cancel()
      why = `${r.status} ${r.statusText}`.trim()
    } catch (error) { why = error.cause?.code ?? error.message }
    if (i >= tries) throw new Error(`${why} from ${file}`)
    await wait(pause * 10 * i)
  }
}

// One crawl's index. Returns a function that gives the index lines for a site, as { url, timestamp, status, … }.
export async function openIndex(crawl, read = readPart) {
  const dir = `cc-index/collections/${crawl}/indexes/`, seen = new Map()
  const part = (file, from, to) => { const k = `${file} ${from} ${to}`; if (!seen.has(k)) seen.set(k, read(dir + file, from, to)); return seen.get(k) }
  const { size } = await part('cluster.idx', 0, 1)
  const text = async (from, to) => (await part('cluster.idx', from, Math.min(to, size))).data.toString('latin1')

  return async (host) => {
    const key = indexKey(host)
    // The first whole line after `low` always sorts before the site, and the one after `high` never does.
    let low = 0, high = size
    while (high - low > WINDOW) {
      const middle = Math.floor((low + high) / 2), probe = await text(middle, middle + PROBE), start = probe.indexOf('\n') + 1
      if (probe.slice(start) < key) low = middle; else high = middle
    }
    // Read on from there until a line sorts after the site.
    let window = '', lines, end = low
    do {
      window += await text(end, end + WINDOW + PROBE)
      end = Math.min(end + WINDOW + PROBE, size)
      lines = window.split('\n').slice(low ? 1 : 0, end < size ? -1 : undefined).filter(Boolean)
    } while (end < size && !(lines.at(-1) > key && !lines.at(-1).startsWith(key)))
    // The site can begin partway through the part before the first one named after it.
    const first = lines.findIndex((l) => l >= key), from = first < 0 ? lines.length - 1 : Math.max(first - 1, 0)
    const found = []
    for (const l of lines.slice(from)) {
      if (l >= key && !l.startsWith(key)) break
      const [, file, offset, length] = l.split('\t')
      const { data } = await part(file, Number(offset), Number(offset) + Number(length))
      for (const line of gunzipSync(data).toString('utf8').split('\n')) {
        if (!line.startsWith(key)) continue
        const [, timestamp] = line.split(' ', 2)
        found.push({ timestamp, ...JSON.parse(line.slice(line.indexOf('{'))) })
      }
    }
    return found
  }
}
