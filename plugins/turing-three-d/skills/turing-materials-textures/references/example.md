# H1 机械臂 · 一张 ORM 纹理的两处读数

虚构色块的输入是三组 8 位数值。外壳和金属轴各占一列。遮蔽分别是 204、51，粗糙度为 153、64，金属度为 0、255。按 R、G、B 交错排列。取两个像素中心，假设最近邻、无压缩、无坐标变换，遮蔽强度与材质乘数均为 1。

以下使用 glTF 2.0 的字段组织材质片段。images 中的 bytes 是模拟解码后的原始 RGB 数据，linear 是本例的读取配置，两者都不是 glTF 文件字段。这里只检查样件约定，两种用途共用索引 0 和编号为 1 的坐标集。其他模型可以合法地使用不同贴图或坐标集。

```js
import assert from 'node:assert/strict'

function pack(ao,rough,metal) {
  const all = [ao,rough,metal]
  for (const channel of all) {
    assert.equal(channel.length,2,'size')
    for (const v of channel)
      assert(Number.isInteger(v) && v >= 0 && v <= 255,'byte')
  }
  return Uint8Array.from([0,1].flatMap(i => all.map(c => c[i])))
}

const bytes = pack([204,51],[153,64],[0,255])
assert.deepEqual([...bytes],[204,153,0,51,64,255])
const sample = {
  material: {
    pbrMetallicRoughness: {
      metallicRoughnessTexture:{index:0,texCoord:1},
      roughnessFactor:1, metallicFactor:1
    },
    occlusionTexture:{index:0,texCoord:1,strength:1}
  },
  textures:[{source:0}],
  images:[{bytes,linear:true}],
  uv:[[0.75,0.5],[0.25,0.5]]
}

function read(s,uv) {
  const mr = s.material.pbrMetallicRoughness
  const a = s.material.occlusionTexture
  const b = mr.metallicRoughnessTexture
  assert(a && b,'binding')
  assert(a.index === 0 && b.index === 0,'index')
  assert(a.texCoord === 1 && b.texCoord === 1,'uv')
  assert(a.strength === 1 && mr.roughnessFactor === 1 && mr.metallicFactor === 1,'factor')
  const image = s.images[s.textures[b.index].source]
  assert(image?.linear === true,'encoding')
  assert(image.bytes instanceof Uint8Array && image.bytes.length === 6,'pixels')
  const [u,v] = uv[b.texCoord]
  assert(u >= 0 && u < 1 && v === 0.5,'sample')
  const i = Math.floor(u*2)*3
  const [r,g,m] = [...image.bytes.slice(i,i+3)].map(n => n/255)
  return {ao:r,roughness:g,metallic:m}
}
function check(s) {
  assert.deepEqual(read(s,s.uv), {ao:0.8,roughness:0.6,metallic:0}, 'shell')
  assert.deepEqual(read(s,[[0.25,0.5],[0.75,0.5]]),
    {ao:0.2,roughness:64/255,metallic:1}, 'shaft')
}
check(sample)
function reject(edit, reason) {
  const s = structuredClone(sample)
  edit(s)
  assert.throws(()=>check(s),reason)
}
reject(s=>{ delete s.material.occlusionTexture }, /binding/)
reject(s=>{ s.material.occlusionTexture.index = 1 }, /index/)
reject(s=>{ s.material.occlusionTexture.texCoord = 0 }, /uv/)
reject(s=>{ s.material.pbrMetallicRoughness.roughnessFactor = 0.5 }, /factor/)
reject(s=>{ s.images[0].linear = false }, /encoding/)
reject(s=>{ s.images[0].bytes = pack([204,51],[0,255],[153,64]) }, /shell/)
reject(s=>{ s.images[0].bytes[3] = 255 }, /shaft/)
assert.throws(()=>pack([256,51],[153,64],[0,255]), /byte/)
```

用 Node.js 22.13 或以上版本按 ES 模块运行。第二列粗糙度应为 64 ÷ 255，约 0.251。故障样本分别检查遮蔽未绑定、索引错误、坐标集不符、乘数变化、读取模式、通道互换、单点损坏和越界输入。数值演练无法验证真实图像解码、渲染或远景滤波。
