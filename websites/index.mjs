// The page to browse from: every site, and a picture of each version of it.
import fs from 'node:fs'
import path from 'node:path'
import { readJson, write } from './wayback.mjs'

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const day = (t) => new Date(Date.UTC(t.slice(0, 4), t.slice(4, 6) - 1, t.slice(6, 8))).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export function writeIndex(library) {
  const sites = fs.readdirSync(library, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(library, e.name, 'site.json'))).map((e) => {
    const site = readJson(path.join(library, e.name, 'site.json'))
    const versions = (site.versions ?? []).map((v) => readJson(path.join(library, e.name, 'versions', v.name, 'version.json'), null)).filter(Boolean).sort((a, b) => a.at.localeCompare(b.at))
    return { dir: e.name, title: site.title ?? e.name, versions }
  }).filter((s) => s.versions.length).sort((a, b) => a.versions[0].at.localeCompare(b.versions[0].at))
  const card = (s, v) => {
    const home = (v.pages.find((p) => p.file === 'index.html') ?? v.pages[0]).file, shot = path.join(s.dir, 'screenshots', v.name, 'home.jpg')
    return `<li><a href="${esc(encodeURI(`${s.dir}/versions/${v.name}/${home}`))}">${fs.existsSync(path.join(library, shot)) ? `<img src="${esc(encodeURI(shot))}" alt="" loading="lazy">` : '<span></span>'}<strong>${esc(day(v.at))}</strong></a><p>${esc(v.about)}</p><p>${v.pages.length} pages, ${v.built ? `rebuilt from ${esc(v.built)} on GitHub` : v.archive === 'commoncrawl' ? 'from Common Crawl' : 'from the Wayback Machine'}</p></li>`
  }
  write(path.join(library, 'index.html'), `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Past websites</title>
<style>
:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;max-width:72rem;margin:3rem auto;padding:0 1.5rem}
h1{font-size:1.75rem;margin:0 0 2.5rem}h2{font-size:1.125rem;margin:2.5rem 0 1rem}
ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(17rem,1fr));gap:2rem 1.5rem}
a{color:inherit;text-decoration:none}a:hover strong{text-decoration:underline}
img,li span{display:block;width:100%;aspect-ratio:64/45;object-fit:cover;object-position:top;border-radius:6px;outline:1px solid color-mix(in srgb,currentColor 18%,transparent);margin-bottom:.75rem}
p{margin:0;font-size:.875rem;color:color-mix(in srgb,currentColor 65%,transparent)}
</style>
<h1>Past websites</h1>
${sites.map((s) => `<h2>${esc(s.title)}</h2>\n<ul>\n${s.versions.map((v) => card(s, v)).join('\n')}\n</ul>`).join('\n')}
</html>
`)
}
