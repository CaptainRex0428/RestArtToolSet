// These named functions are sent verbatim to a fresh, local Chromium page.
// All inputs are passed via CDP values, never concatenated into script source.
export function receive(key, name, type, text) {
  const slot = this.input[key] ??= { name, type, chunks: [] }
  slot.chunks.push(Uint8Array.from(atob(text), c => c.charCodeAt(0)))
}

export async function prepare({ person, joints }) {
  const { builder, CrayonCharacter } = window
  await builder.ready(150000)
  const app = window.__app
  for (const [key, slot] of Object.entries(this.input)) {
    this.input[key] = new File(slot.chunks, slot.name, { type: slot.type })
  }
  if (person) {
    await builder.do('person:' + person)
    await builder.ready(120000)
  }
  if (this.input.character) {
    let report
    try { report = await CrayonCharacter.open(this.input.character) }
    catch { if (!joints) throw new Error('CRAYON_RIG_IMPORT_FAILED') }
    if (joints) {
      try { report = await CrayonCharacter.match(joints) }
      catch { throw new Error('CRAYON_JOINT_MATCH_FAILED') }
    }
    if (!report || !report.found) throw new Error('CRAYON_RIG_REQUIRED')
    if (app.guest.gone.size) throw new Error('CRAYON_MISSING_TEXTURES')
    const { bones, found, of, known, triangles, height, notes, joints: matched } = report
    return { kind: 'project', bones, found, of, known, triangles, height, notes, joints: matched }
  }
  const chosen = app.st.tpl + '-' + app.st.sex
  if (person && person !== chosen) throw new Error('CRAYON_PERSON_MISMATCH')
  return { kind: 'builtin', person: chosen, bones: app.C.bones.length, lod: app.st.lod }
}

export async function fitMotion() {
  const file = this.input.motion
  const { CrayonMoves, __app: editor } = window
  if (file.name.endsWith('.json')) {
    try { return [(await CrayonMoves.load(await file.text())).id] }
    catch { throw new Error('CRAYON_MOTION_JSON_INVALID') }
  }
  const { Fitting } = await import('./fitting.js')
  const store = await import('./store.js')
  const { bones, rest } = editor.LIB.meta
  const fit = new Fitting({ bones, rest }), clips = []
  await fit.file(file.name, new Uint8Array(await file.arrayBuffer()), c => {
    if (clips.length >= 12) throw new Error('CRAYON_CLIP_LIMIT')
    clips.push(c)
  })
  await fit.settle()
  if (fit.bad.length || !clips.length || !clips.every(c => /^in-[\w-]+$/.test(c.id))) throw new Error('CRAYON_MOTION_UNSUPPORTED')
  await store.keep(clips)
  editor.addBrought(clips.map(({ z, ...clip }) => clip))
  return clips.map(c => c.id)
}

export async function captureMotion() {
  const file = this.input.motion
  const { openTake } = await import('./take.js')
  const stage = document.createElement('div')
  const el = (tag, attrs, ...children) => {
    const node = Object.assign(document.createElement(tag), attrs)
    node.append(...children)
    return node
  }
  const a = await new Promise((resolve, reject) => {
    const close = openTake({
      el, stage, rig: window.__app.rig, pause() {},
      async load(url) {
        const response = await fetch(url)
        if (!response.ok) throw new Error('CRAYON_MISSING_READER')
        return new Uint8Array(await response.arrayBuffer())
      },
      done(animation, ref) { clearInterval(timer); URL.revokeObjectURL(ref.url); resolve(animation) }
    }, file)
    let clicked = false
    const timer = setInterval(() => {
      const fail = code => { clearInterval(timer); close(); reject(new Error(code)) }
      const note = stage.querySelector('[role=status]')?.textContent || ''
      if (/no person|could not|cannot|was not/i.test(note)) return fail('CRAYON_NO_POSE_OR_CODEC')
      const go = stage.querySelector('button.big'), end = stage.querySelector('#tkb')
      if (clicked || !end || go?.disabled || go?.hidden) return
      if (Number(end.max) > 20) return fail('CRAYON_VIDEO_OVER_20_SECONDS')
      end.value = end.max
      end.dispatchEvent(new Event('input'))
      clicked = true
      go.click()
    }, 100)
  })
  return [(await window.CrayonMoves.load(JSON.stringify({ animation: a }))).id]
}

export async function bake(ids, rootMotion) {
  const { __app: app, CrayonCharacter } = window
  const { withNotice } = await import('./ui/notice.js')
  if (!ids.length || ids.length > 12) throw new Error('CRAYON_CLIP_LIMIT')
  await Promise.all(ids.map(id => app.needClip(id)))
  const moves = ids.map(id => {
    const clip = app.clipOf(id)
    if (!(clip.dur > 0 && clip.dur <= 120)) throw new Error('CRAYON_INVALID_DURATION')
    return { id, name: clip.name, loop: !!clip.loop, seconds: clip.dur }
  })
  if (moves.reduce((sum, c) => sum + c.seconds, 0) > 180) throw new Error('CRAYON_TOTAL_DURATION_LIMIT')
  app.st.root = rootMotion ? 'root' : 'still'
  const bytes = app.guest
    ? await CrayonCharacter.file(ids)
    : new Uint8Array(await (await app.buildGLB(() => {}, app.st.lod, ids.map(id => [id, id]))).arrayBuffer())
  if (bytes.length > 190 * 1024 * 1024) throw new Error('CRAYON_GLB_TOO_LARGE')
  this.glb = withNotice(bytes)
  return { bytes: this.glb.length, moves }
}

// Rewrite the JSON envelope only. The animation curves, skin and binary payload stay intact.
export function nameAnimations(names) {
  const input = this.glb
  const n = new DataView(input.buffer, input.byteOffset).getUint32(12, true)
  const doc = JSON.parse(new TextDecoder().decode(input.subarray(20, 20 + n)))
  if (doc.animations?.length !== names.length) throw new Error('CRAYON_MISSING_CLIP')
  doc.animations.forEach((animation, index) => { animation.name = names[index] })
  const json = new TextEncoder().encode(JSON.stringify(doc))
  const size = Math.ceil(json.length / 4) * 4
  const output = new Uint8Array(input.length - n + size)
  output.set(input.subarray(0, 20))
  const head = new DataView(output.buffer)
  head.setUint32(8, output.length, true)
  head.setUint32(12, size, true)
  output.set(json, 20)
  output.fill(32, 20 + json.length, 20 + size)
  output.set(input.subarray(20 + n), 20 + size)
  this.glb = output
  return output.length
}

export function bytesAt(key, start, end) {
  const bytes = this[key].subarray(start, end)
  let result = ''
  for (let i = 0; i < bytes.length; i += 8192) result += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(result)
}
