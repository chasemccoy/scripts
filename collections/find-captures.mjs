#!/usr/bin/env node
// Asks two public web archives, Common Crawl and Arquivo.pt, what they hold for some sites, and adds it to the
// collection's captures.json. Slow (about ten seconds for each of Common Crawl's crawls) and safe to stop and run again.
//   node find-captures.mjs robin-sloan 2015 2022 desert.glass society.robinsloan.com
// Leave off "www.": Common Crawl treats a site with and without it as the same one.
import fs from 'node:fs'
import path from 'node:path'
import { openIndex } from './common-crawl.mjs'
import { readJson, write } from './lib.mjs'

const [name, from, to, ...hosts] = process.argv.slice(2)
if (!hosts.length) { console.error('usage: node find-captures.mjs <collection> <first year> <last year> <host>…'); process.exit(1) }
const root = path.join(process.env.COLLECTIONS_DIR ?? '/Volumes/Warp Core/archives', name), file = path.join(root, 'captures.json'), doneFile = path.join(root, '.captures-done.json')
if (!fs.existsSync(root)) { console.error(`${root} isn't there.`); process.exit(2) }
const found = new Map(readJson(file, []).map((c) => [c.service + c.timestamp + c.url, c])), done = new Set(readJson(doneFile, []))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const save = () => { write(file, JSON.stringify([...found.values()], null, 1) + '\n'); write(doneFile, JSON.stringify([...done])) }
const keep = (service, copies) => { for (const { url, timestamp, status, mime, filename, offset, length } of copies) { if (status === '200' && /html|image|css|font|xml/.test(mime)) found.set(service + timestamp + url, { service, url, timestamp, mime, ...(service === 'commoncrawl' && { filename, offset, length }) }) } }

const patiently = async (url, ms) => { for (let i = 1; ; i++) { try { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); if (r.ok || i > 7) return r } catch (error) { if (i > 7) throw error } await wait(5000 * i) } }

for (const h of hosts) {
  const r = await patiently(`https://arquivo.pt/wayback/cdx?url=${h}&matchType=host&output=json&limit=50000`, 120000)
  if (r.ok) keep('arquivo', (await r.text()).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))); else console.log(`Arquivo.pt: ${h} ${r.status}`)
}
save()
const crawls = (await (await patiently('https://index.commoncrawl.org/collinfo.json', 60000)).json()).filter((c) => { const y = c.id.match(/20\d\d/)?.[0]; return y >= from && y <= to })
let row = 0
for (const c of crawls) {
  const left = hosts.filter((h) => !done.has(`${c.id} ${h}`))
  if (!left.length) continue
  try {
    const lookUp = await openIndex(c.id)
    for (const h of left) { const copies = await lookUp(h); keep('commoncrawl', copies); done.add(`${c.id} ${h}`); save(); console.log(`${c.id}: ${copies.length} for ${h}`) }
    row = 0
  } catch (error) {
    console.log(`${c.id}: failed, ${error.message}`)
    // Three crawls in a row means the trouble is with Common Crawl, so leave it alone and pick up here another day.
    if (++row >= 3) { console.log(`Common Crawl isn't answering. ${found.size} copies found so far; run this again another day for the rest.`); process.exit(1) }
  }
}
const left = crawls.length * hosts.length - crawls.flatMap((c) => hosts.filter((h) => done.has(`${c.id} ${h}`))).length
console.log(`${found.size} copies found${left ? `, ${left} lookups failed; run this again for those` : ''}`)
