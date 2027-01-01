# 台式机械臂 · 首尾相同，中间真的动了吗

虚构样件 H1。底座固定，铰链位于原点，绕 +Z 转动。长度 1 米的臂在静置时指向 +X。护套的一个顶点初始在 (0.2, 0) 米，由底座与臂各影响一半，采用线性混合蒙皮。所有点均投影到同一世界 XY 平面，本例不检查深度。

24 帧/秒，臂在第 0、6、12、18、24 帧依次转到 0、45、90、45、0 度。第 12 帧臂端应到 (0, 1)，护套采样点为 (0.1, 0.1)。假设底座接触点位于 (0, -0.2)。以下手填坐标模拟读取已求值的几何，实际使用时须从场景逐点测量，不能拿期望值回填。

用 Node.js 22.13 或以上版本按 ES 模块运行。容差只供这组四舍五入的测试数值使用。输入每行依次是帧、臂端、护套、根、接触点。最后一行是连续播放跨过第 24 帧后再走 6 帧的独立采样。

```js
import assert from 'node:assert/strict'

const sample = {
  weights: { base: 0.5, arm: 0.5 },
  rows: [
    [0,  [1,0],          [0.2,0],        [0,0], [0,-0.2]],
    [6,  [0.7071,0.7071],[0.1707,0.0707],[0,0], [0,-0.2]],
    [12, [0,1],          [0.1,0.1],      [0,0], [0,-0.2]],
    [18, [0.7071,0.7071],[0.1707,0.0707],[0,0], [0,-0.2]],
    [24, [1,0],          [0.2,0],        [0,0], [0,-0.2]],
    [30, [0.7071,0.7071],[0.1707,0.0707],[0,0], [0,-0.2]]
  ]
}
function near(p,q) {
  return Array.isArray(p) && p.length === 2 &&
    p.every(Number.isFinite) && Math.hypot(p[0]-q[0], p[1]-q[1]) <= 0.0001
}
function check({weights:w, rows}) {
  assert.deepEqual(w, {base:0.5, arm:0.5}, 'weights')
  assert.deepEqual(rows.map(r=>r[0]), [0,6,12,18,24,30], 'frames')
  for (const [i,[f,tip,sleeve,root,foot]] of rows.entries()) {
    assert(near(root,[0,0]), 'anchor drift')
    assert(near(foot,[0,-0.2]), 'contact')
    if (f === 24 || f === 30) {
      const ref = rows[f === 24 ? 0 : 1]
      assert(near(tip,ref[1]) && near(sleeve,ref[2]), 'loop')
    }
    const a = [0,45,90,45,0,45][i] * Math.PI / 180
    const x = Math.cos(a), y = Math.sin(a)
    assert(near(tip,[x,y]), 'rigid')
    assert(near(sleeve,[0.1+0.1*x,0.1*y]), 'skin')
  }
}
check(sample)
function reject(edit, reason) {
  const s = structuredClone(sample)
  edit(s)
  assert.throws(()=>check(s),reason)
}
reject(s=>{ s.weights.arm = 0.7 }, /weights/)
reject(s=>{ s.rows[2][1] = [1,0] }, /rigid/)
reject(s=>{ s.rows[2][2] = [0.2,0] }, /skin/)
reject(s=>{ s.rows[1][3][0] = 0.03 }, /anchor drift/)
reject(s=>{ s.rows[3][4][0] = 0.01 }, /contact/)
reject(s=>{ s.rows[4][1] = [0,1] }, /loop/)
reject(s=>{ s.rows[5][1] = [1,0] }, /loop/)
reject(s=>{ s.rows.splice(2,1) }, /frames/)
```

正例通过，八个故障样本分别触发对应断言。这里只检查指定的一个顶点和几个时刻。真实交付还要核对完整权重、逐帧接触、姿态与速度连续性、复导和目标端播放。
