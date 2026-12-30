#!/usr/bin/env node
// Brings the collections in Warp Core's archives folder up to date. Run it whenever you like: it adds what's new,
// keeps the earlier version of anything edited, notes what's been taken down, and leaves the rest alone.
//   node update.mjs                  every collection
//   node update.mjs robin-sloan      just that one
//   node update.mjs robin-sloan --source='Year of the Meteor'   just one of its sources, and its mail
//   node update.mjs robin-sloan --rebuild   make the text again from the saved originals, visiting no pages
import fs from 'node:fs'
import path from 'node:path'
import { Assets, Items, readJson, write, today } from './lib.mjs'
import { rebuildPages, updatePages, updateSite } from './web.mjs'
import { mailHints, updateMail } from './mail.mjs'
import { adoptEmails, fetchCapture, updateCaptures, updateFeedCaptures } from './captures.mjs'
import { writeIndexes } from './indexes.mjs'

const ARCHIVES = process.env.COLLECTIONS_DIR ?? '/Volumes/Warp Core/archives'
const args = process.argv.slice(2), only = args.filter((a) => !a.startsWith('--'))
const source = args.find((a) => a.startsWith('--source='))?.slice(9)
const log = (s) => console.log(`${new Date().toLocaleString('sv')}  ${s}`)

if (!fs.existsSync(ARCHIVES)) { console.error(`${ARCHIVES} isn't there. Is Warp Core connected?`); process.exit(2) }
const names = only.length ? only : fs.readdirSync(ARCHIVES).filter((n) => fs.existsSync(path.join(ARCHIVES, n, 'collection.json')))
const problems = []

for (const name of names) {
  const root = path.join(ARCHIVES, name), lock = path.join(root, '.updating')
  try {
    const config = readJson(path.join(root, 'collection.json')), state = readJson(path.join(root, 'state.json'), {})
    if (fs.existsSync(lock)) {
      const pid = Number(fs.readFileSync(lock, 'utf8'))
      let alive = true
      try { process.kill(pid, 0) } catch { alive = false }
      if (alive) { log(`${name}: already being updated`); continue }
    }
    fs.writeFileSync(lock, String(process.pid))
    log(`${name}: checking every source`)
    const items = new Items(root), assets = new Assets(root), failed = []
    assets.mirrors = config.assetMirrors
    // Sites that only web archives still have. Their old addresses may belong to someone else now, so they're never visited.
    assets.lost = new Set(config.sources.filter((s) => s.gone).flatMap((s) => s.hosts))
    const copies = new Map(readJson(path.join(root, 'captures.json'), []).filter((c) => !/html/.test(c.mime)).map((c) => [c.url.replace(/^https?:/, ''), c]))
    assets.archived = async (url) => { const c = copies.get(url.replace(/^https?:/, '')); return c && fetchCapture(c) }
    if (args.includes('--rebuild')) {
      for (const s of config.sources.filter((s) => s.type !== 'mail' && (!source || s.name === source))) log(`${s.name}: ${await rebuildPages(s, { items, assets, root, log })} pieces made again`)
      writeIndexes(root, config, items)
      continue
    }
    const mail = []
    for (const s of config.sources.filter((s) => s.type === 'mail')) mail.push([s, await mailHints(s, state)])
    const hints = mail.flatMap(([, m]) => m.links)
    for (const s of config.sources.filter((s) => s.type !== 'mail' && (!source || s.name === source))) {
      // A site that's finished, like a closed blog, is read once from end to end and then left alone.
      if (s.once && state.finished?.[s.name]) continue
      const r = await ({ pages: updatePages, captures: updateCaptures, 'feed-captures': updateFeedCaptures }[s.type] ?? updateSite)(s, { items, assets, root, hints, log, state })
      if (s.once && !r.failed.length) (state.finished ??= {})[s.name] = today()
      failed.push(...r.failed)
      log(`${s.name}: ${r.pages} pages read, ${r.added} added, ${r.changed} edited, ${r.removed} gone, ${r.failed.length} failed`)
      if (r.unavailable?.length) log(`${s.name}: can't be saved automatically\n  ${r.unavailable.join('\n  ')}`)
    }
    adoptEmails({ items, root, log })
    for (const [s, m] of mail) { const r = await updateMail(s, m, { items, assets, root, state, log }); log(`${s.name}: ${r.added} email-only, ${r.attached} matched to a page`) }
    writeIndexes(root, config, items)
    state.lastRun = new Date().toISOString()
    // A stray page or two that won't load is normal. They're listed in state.json and tried again next time.
    const bad = failed.length > 5
    state.failed = failed
    state.missingAssets = Object.fromEntries(assets.failed)
    write(path.join(root, 'state.json'), JSON.stringify(state, null, 2) + '\n')
    if (bad) problems.push(`${name}: couldn't read ${failed.length} pages`)
    if (failed.length) log(`${name}: couldn't read\n  ${failed.join('\n  ')}`)
    if (assets.failed.size) log(`${name}: ${assets.failed.size} images or files are no longer available`)
    log(`${name}: ${items.all.size} pieces`)
  } catch (error) { problems.push(`${name}: ${error.message}`); log(`${name}: ${error.stack}`) } finally { fs.rmSync(lock, { force: true }) }
}
process.exitCode = problems.length ? 1 : 0
