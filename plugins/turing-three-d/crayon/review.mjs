// Reopen the actual binary, not the editor scene. Called inside the isolated page.
export async function review(moves, mapping, render) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const T = window.__app.THREE
  const manager = new T.LoadingManager()
  manager.setURLModifier(url => {
    if (!/^(?:blob:|data:)/.test(url)) throw new Error('CRAYON_EXTERNAL_RESOURCE')
    return url
  })
  const gltf = await new GLTFLoader(manager).parseAsync(this.glb.buffer, '')
  const { scene, animations } = gltf
  if (animations.length !== moves.length) throw new Error('CRAYON_MISSING_CLIP')
  let bones = 0, skinned = 0
  scene.traverse(node => {
    if (node.isBone) bones++
    if (node.isSkinnedMesh && node.geometry.attributes.skinWeight && node.geometry.attributes.skinIndex) skinned++
  })
  if (!bones || !skinned) throw new Error('CRAYON_SKIN_REQUIRED')
  const mixer = new T.AnimationMixer(scene)
  const joint = name => {
    const raw = mapping ? mapping[name] : name
    return raw && scene.getObjectByName(T.PropertyBinding.sanitizeNodeName(raw))
  }
  const feet = [joint('foot_l'), joint('foot_r')], pelvis = joint('pelvis')
  const world = bone => bone.getWorldPosition(new T.Vector3())
  const at = seconds => { mixer.setTime(seconds); scene.updateMatrixWorld(true) }
  const play = anim => {
    mixer.stopAllAction()
    const action = mixer.clipAction(anim)
    action.clampWhenFinished = true
    action.reset().setLoop(T.LoopOnce, 1).play()
  }
  const round = n => Math.round(n * 10000) / 10000
  const clips = animations.map((anim, i) => {
    const duration = anim.duration, metadata = gltf.parser.json.animations[i].extras || {}
    if (!(duration > 0 && duration <= 121) || !anim.validate() || !anim.tracks.some(t => t.name.endsWith('.quaternion'))) {
      throw new Error('CRAYON_INVALID_ANIMATION')
    }
    for (const track of anim.tracks) {
      if (!track.values.every(Number.isFinite) || !track.times.every(Number.isFinite)) throw new Error('CRAYON_NONFINITE_ANIMATION')
    }
    play(anim)
    const n = Math.min(900, Math.max(2, Math.ceil(duration * 30)))
    const samples = feet.map(() => [])
    let first, last
    for (let k = 0; k <= n; k++) {
      at(duration * k / n)
      if (pelvis && k === 0) first = world(pelvis)
      if (pelvis && k === n) last = world(pelvis)
      feet.forEach((bone, index) => { if (bone) samples[index].push(world(bone)) })
    }
    // Ankle-height proxy, not a pass/fail test. In-place tracks require scene velocity.
    const lowTravel = points => {
      if (!points.length) return null
      const low = Math.min(...points.map(p => p.y))
      let sum = 0, pairs = 0, longest = 0, run = 0
      for (let j = 1; j < points.length; j++) {
        const a = points[j - 1], b = points[j]
        if (Math.max(a.y, b.y) - low > .02) { run = 0; continue }
        const d = Math.hypot(b.x - a.x, b.z - a.z)
        if (!Number.isFinite(d)) throw new Error('CRAYON_INVALID_POSE')
        sum += d
        pairs++
        run += d
        longest = Math.max(longest, run)
      }
      return { pairs, horizontalMetres: round(sum), longestRunMetres: round(longest), minHeightMetres: round(low) }
    }
    return {
      id: moves[i].id, name: anim.name, seconds: round(duration), tracks: anim.tracks.length,
      movement: metadata.movement || 'guest-baked', metresPerSecond: metadata.metresPerSecond ?? null,
      pelvisXZMetres: first ? round(Math.hypot(last.x - first.x, last.z - first.z)) : null,
      contactEstimate: { method: 'ankle-within-2cm-of-minimum', space: 'exported-scene', samples: n + 1,
        sceneSpeedRequired: metadata.movement ? metadata.movement !== 'root' && !!metadata.metresPerSecond : null,
        left: lowTravel(samples[0]), right: lowTravel(samples[1]) }
    }
  })
  const result = { bones, skinned, clips }
  if (!render) return result

  play(animations[0])
  const sec = animations[0].duration * .4
  at(sec)
  const box = new T.Box3().setFromObject(scene, true)
  const center = box.getCenter(new T.Vector3()), size = box.getSize(new T.Vector3())
  const width = 480, height = 640, aspect = width / height
  const half = Math.max(size.y, size.x / aspect, size.z / aspect) * .58
  if (!(half > 0 && Number.isFinite(half))) throw new Error('CRAYON_INVALID_BOUNDS')
  const camera = new T.OrthographicCamera(-half * aspect, half * aspect, half, -half, .001, half * 12)
  const light = new T.DirectionalLight(0xfff5e8, 2.6)
  scene.add(light, new T.HemisphereLight(0xe7efff, 0x858899, 2.0))
  const renderer = new T.WebGLRenderer({ antialias: true })
  renderer.setSize(width, height)
  renderer.setClearColor(0x212734)
  const sheet = document.createElement('canvas')
  sheet.width = width * 3
  sheet.height = height
  const ctx = sheet.getContext('2d')
  for (let k = 0; k < 3; k++) {
    const a = k * Math.PI / 2
    camera.position.copy(center).add(new T.Vector3(Math.sin(a), 0, Math.cos(a)).multiplyScalar(half * 4))
    camera.lookAt(center)
    light.position.copy(camera.position).add(new T.Vector3(-half, half * 2, 0))
    light.target.position.copy(center)
    light.target.updateMatrixWorld()
    renderer.render(scene, camera)
    ctx.drawImage(renderer.domElement, k * width, 0)
  }
  renderer.dispose()
  this.jpeg = new Uint8Array(await (await new Promise(resolve => sheet.toBlob(resolve, 'image/jpeg', .92))).arrayBuffer())
  return { ...result, view: { id: moves[0].id, seconds: round(sec), axes: ['+Z', '+X', '-Z'], bytes: this.jpeg.length } }
}
