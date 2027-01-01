// v0.1.0 keeps the 51 starter clips separate and hides some source takes.
// Read its data and two literal tables, never evaluate third-party JS in Node.
import { readFileSync } from 'node:fs'

const words = JSON.parse(readFileSync(new URL('../skills/turing-animation-rigging/references/crayon-keywords.json', import.meta.url), 'utf8'))
const aliases = Object.keys(words).sort((a, b) => b.length - a.length)
const normalize = s => s.toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]+/g, ' ').trim()

export function library(app, starter, moves) {
  const homeText = app.match(/const HOME = Object\.fromEntries\(Object\.entries\(\{([^}]+)\}/)?.[1]
  const hiddenText = app.match(/const HIDDEN = new Set\('([^']+)'\.split/)?.[1]
  if (!homeText || !hiddenText) throw new Error('CRAYON_LIBRARY_LAYOUT')
  const home = new Map(), hidden = new Set(hiddenText.split(' '))
  for (const [, pack, ids] of homeText.matchAll(/'?([a-zA-Z ]+)'?: '([^']+)'/g)) {
    for (const id of ids.split(' ')) home.set(id, pack.trim())
  }
  const items = new Map()
  for (const c of [...starter.clips, ...moves.clips]) {
    if (hidden.has(c.id)) continue
    items.set(c.id, {
      id: c.id, name: c.name, pack: home.get(c.id) || c.pack, loop: Boolean(c.loop),
      seconds: c.dur, source: c.src || 'unknown'
    })
  }
  return items
}

function preferred(value) {
  // Preserve request order and consume compound phrases before short ones.
  const ids = []
  for (let i = 0; i < value.length;) {
    const word = aliases.find(k => (k.length > 1 || value === k) && value.startsWith(k, i))
    if (!word) { i++; continue }
    ids.push(...words[word])
    i += word.length
  }
  return ids
}

export function search(items, query, offset = 0) {
  const q = normalize(query)
  const priority = preferred(q)
  const matches = []
  for (const item of items.values()) {
    const id = normalize(item.id), name = normalize(item.name), pack = normalize(item.pack)
    const k = priority.indexOf(item.id)
    const rank = !q ? 0 : item.id === query || id === q ? -2 : name === q ? -1 : k >= 0 ? k :
      [id, name, pack].some(x => x.startsWith(q)) ? priority.length :
      [id, name, pack, normalize(item.source)].some(x => x.includes(q)) ? priority.length + 1 : null
    if (rank !== null) matches.push({ rank, item })
  }
  matches.sort((a, b) => a.rank - b.rank)
  return { total: items.size, count: matches.length, offset, items: matches.slice(offset, offset + 40).map(m => m.item) }
}

export function resolveClips(items, clips) {
  const ids = clips.map(text => {
    const q = text.trim().toLowerCase()
    if (items.has(q)) return q
    if (Object.hasOwn(words, q) && items.has(words[q][0])) return words[q][0]
    const candidates = [...items.values()].filter(c => normalize(c.name) === normalize(q) || normalize(c.id) === normalize(q))
    if (candidates.length !== 1) throw new Error(candidates.length ? 'CRAYON_AMBIGUOUS_CLIP' : 'CRAYON_UNKNOWN_CLIP')
    return candidates[0].id
  })
  if (new Set(ids).size !== ids.length) throw new Error('CRAYON_DUPLICATE_CLIP')
  return ids.map(id => items.get(id))
}

// Third-party display names can contain punctuation rejected by engines.
// Imported motion IDs may also contain a timestamp. Use content + take for those.
export function stableMoves(moves, motionDigest) {
  const used = new Set()
  return moves.map((move, index) => {
    const id = motionDigest ? 'custom-' + motionDigest.slice(0, 12) + '-' + (index + 1) : move.id
    let base = id.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    if (!/^[a-z]/.test(base)) base = 'clip_' + (base || String(index + 1))
    base = base.slice(0, 44)
    const tail = move.loop ? '_loop' : ''
    let clipName = base + tail
    for (let n = 2; used.has(clipName); n++) clipName = base + '_' + n + tail
    used.add(clipName)
    return { ...move, id, clipName }
  })
}
