// Writes each collection's index.md (for agents and grep), index.html (for people) and README.md.
import path from 'node:path'
import { write } from './lib.mjs'

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const enc = (p) => p.split('/').map(encodeURIComponent).join('/')

export function writeIndexes(root, config, items) {
  const all = [...items.all.values()].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.id.localeCompare(b.id))
  const counts = Object.entries(Object.groupBy(all, (r) => r.series)).map(([s, l]) => [s, l.length]).sort((a, b) => b[1] - a[1])
  write(path.join(root, 'index.md'), `# ${config.title}\n\n${all.length} pieces, newest first. Dates are as precise as the source gave.\n\n| Date | Series | Title | Words | Folder |\n|---|---|---|---|---|\n${all.map((r) => `| ${r.date ?? ''} | ${r.series} | ${r.title.replace(/\|/g, '\\|')}${r.removed ? ' (removed from the web)' : ''}${r.missing ? ' (web original missing)' : ''} | ${r.words ?? ''} | items/${r.id} |`).join('\n')}\n`)
  write(path.join(root, 'README.md'), `# ${config.title}

${config.about}

This folder is complete on its own: plain files, no database, nothing to install.

- \`index.md\` lists every piece with its date, series, title and folder. \`index.html\` is the same list to click through.
- \`items/<series>/<name>/\` holds one piece:
  - \`item.md\`: the text, with details at the top. Search these.
  - \`web.html\`: the page as it looked, working offline. \`web.original.html\` is exactly what the site sent.
  - \`email-<date>.eml\` and \`.html\`: the original email and a viewable copy. \`email-<date>.md\` is there when the email says something the page doesn't.
  - \`versions/<date>/\`: earlier wording, when a piece was edited later. The date is when that wording was saved.
- \`assets/\` holds images, fonts and styles, shared by every piece.

In \`item.md\`, \`removed_from_web\` means the page has since been taken down, \`found_in\` means the post's own page was already gone, so it was cut out of a page listing several, \`recovered_from\` means the page is gone and this copy came from a public web archive, saved there on that date, and \`original_missing\` means only the email pointing to it was ever saved.

Series: ${counts.map(([s, n]) => `${s} (${n})`).join(', ')}.

Search the text, not the HTML, where words are split by invisible hyphens:

\`\`\`sh
grep -ril --include='*.md' "some phrase" items
\`\`\`

\`~/Repositories/scripts/collections\` on voyager built it. Run \`node update.mjs ${path.basename(root)}\` there to add anything new. Don't edit files here by hand, apart from \`collection.json\`.
`)
  write(path.join(root, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(config.title)}</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui;max-width:52rem;margin:3rem auto;padding:0 1rem}h1{font-size:1.5rem}input{font:inherit;width:100%;box-sizing:border-box;padding:.5rem;margin:1rem 0}li{display:grid;grid-template-columns:6.5rem 1fr auto;gap:1rem;padding:.25rem 0}ul{list-style:none;padding:0}li[hidden]{display:none}span,small{opacity:.65}small a{color:inherit}</style>
<h1>${esc(config.title)}</h1><p>${esc(config.about)}</p><input type="search" placeholder="Filter by title, series or year" aria-label="Filter">
<ul>${all.map((r) => { const d = enc(`items/${r.id}`), mails = r.emails ?? []; return `<li><span>${esc(r.date)}</span><a href="${d}/${r.url ? 'web.html' : `${mails[0].file}.html`}">${esc(r.title)}</a><small>${esc(r.series)}${r.url ? mails.map((e) => ` · <a href="${d}/${e.file}.html">email</a>`).join('') : ''} · <a href="${d}/item.md">text</a></small></li>` }).join('\n')}</ul>
<script>document.querySelector('input').oninput=e=>{const q=e.target.value.toLowerCase();for(const l of document.querySelectorAll('li'))l.hidden=!l.textContent.toLowerCase().includes(q)}</script></html>
`)
}
