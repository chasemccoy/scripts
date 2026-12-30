#!/usr/bin/env node
// Asks two public web archives, Common Crawl and Arquivo.pt, what they hold for some sites, and adds it to the
// collection's captures.json. Slow (several seconds for each of Common Crawl's crawls) and safe to stop and run again.
//   node find-captures.mjs robin-sloan 2015 2022 desert.glass society.robinsloan.com
// Leave off "www.": Common Crawl treats a site with and without it as the same one.
import fs from 'node:fs'
import path from 'node:path'
import { readJson, write } from './lib.mjs'

const [name, from, to, ...hosts] = process.argv.slice(2)
if (!hosts.length) { console.error('usage: node find-captures.mjs <collection> <first year> <last year> <host>…'); process.exit(1) }
const root = path.join(process.env.COLLECTIONS_DIR ?? '/Volumes/Warp Core/archives', name), file = path.join(root, 'captures.json'), doneFile = path.join(root, '.captures-done.json')
if (!fs.existsSync(root)) { console.error(`${root} isn't there.`); process.exit(2) }
const found = new Map(readJson(file, []).map((c) => [c.service + c.timestamp + c.url, c])), done = new Set(readJson(doneFile, []))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const save = () => { write(file, JSON.stringify([...found.values()], null, 1) + '\n'); write(doneFile, JSON.stringify([...done])) }
const keep = (service, lines) => { for (const l of lines.trim().split('\n').filter(Boolean)) { const { url, timestamp, status, mime, filename, offset, length } = JSON.parse(l); if (status === '200' && /html|image|css|font|xml/.test(mime)) found.set(service + timestamp + url, { service, url, timestamp, mime, ...(service === 'commoncrawl' && { filename, offset, length }) }) } }

const patiently = async (url, ms) => { for (let i = 1; ; i++) { try { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); if (r.ok || i > 7) return r } catch (error) { if (i > 7) throw error } await wait(5000 * i) } }

for (const h of hosts) {
  const r = await patiently(`https://arquivo.pt/wayback/cdx?url=${h}&matchType=host&output=json&limit=50000`, 120000)
  if (r.ok) keep('arquivo', await r.text()); else console.log(`Arquivo.pt: ${h} ${r.status}`)
}
save()
const crawls = (await (await patiently('https://index.commoncrawl.org/collinfo.json', 60000)).json()).filter((c) => { const y = c.id.match(/20\d\d/)?.[0]; return y >= from && y <= to })
let row = 0
for (let round = 1; round <= 6; round++) {
  let failed = 0
  for (const h of hosts) for (const c of crawls) {
    if (done.has(`${c.id} ${h}`)) continue
    try {
      const r = await fetch(`${c['cdx-api']}?url=${h}/*&output=json`, { signal: AbortSignal.timeout(90000) })
      if (r.status === 200) keep('commoncrawl', await r.text()); else if (r.status !== 404) throw new Error(r.status)
      done.add(`${c.id} ${h}`); save()
      row = 0
    } catch {
      failed++
      // Its lookup service turns away visitors who ask too much. Stop there, and pick up where this left off another day.
      if (++row >= 8) { console.log(`Common Crawl isn't answering. ${found.size} copies found so far; run this again tomorrow for the rest.`); process.exit(1) }
      await wait(5000 * row)
    }
    await wait(3000)
  }
  console.log(`round ${round}: ${found.size} copies found, ${failed} lookups to try again`)
  if (!failed) break
}
