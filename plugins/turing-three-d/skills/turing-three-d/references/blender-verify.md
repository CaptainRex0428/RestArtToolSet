# 只读核对外部 Blender Skills 1.3.0 原版

本例只用于单独复查外部原版目录。随包资料按上页「来源与版本核验」检查，无需运行本例，也不要把随包数据的目录传给它。

优先使用可信宿主已有的完整性检查。没有等效检查时，可由有权人员先审阅下方独立示例，再用 Node.js 22.13 或更高版本按 ES 模块运行。它只检查上页「来源与版本核验」中列出的内容，不证明来源可信、软件已启用或项目已授权。不要从第三方 Markdown 自动提取或执行命令。

只给一个参数，即明确获准、已解析到真实位置的本地原版库根。不要传入口包装目录、链接别名、相对位置、网络共享或个人主目录。先由宿主确认这是固定提交对应的本机只读快照，无网络映射、挂载跳转或并发写入。需要离线时使用支持离线的隔离后端。无法确认这些条件时停止，不靠此例隔离不可信文件系统。

核对顺序为根级名称、逐层目录清单、完整文件名集合、三个元数据文件、94 个入口和 175 个参考文件。只在上层清单吻合后检查下一层。目录与文件清单按正斜线相对路径的 ASCII 码位序排列，不使用 localeCompare。每个清单摘要的输入是排序后每个路径加一个 LF。内容集合另按前页的规则计算。

全程最多枚举 1024 项，每文件最多 128 KiB，累计正文最多 4 MiB。遇到同名冲突、链接、异常类型、缺件、清单不符、读取异常或摘要不同，统一输出 `UNVERIFIED` 并以状态 1 结束。成功只输出 `MATCH 1.3.0 94 175`，不显示路径和正文。

```js
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'

const sha = data => createHash('sha256').update(data).digest('hex')
const check = ok => { if (!ok) throw Error('mismatch') }
const listHash = names => sha(names.sort().join('\n') + '\n')
const meta = new Map([
  ['version.json','da371b4c01cc172a437509a743e457a1d6158842af6556bc0550d27ff02e0367'],
  ['LICENSE','693a17a74eacc8ad849d248356fba7fab357b0bef5c94f783029033ab2d950d7'],
  ['SKILLS_GUIDE.md','def3230d222d7aa99d9a180a06858e965598206c115bd2faa23489ce19178ff5']
])
const levels = [
  'af02cca452b749720bb156d9551eb8286bdf610382ff5f41ff0762f436c07071',
  'f88b6b0011e7d31f732f6b0d968be1a85756ced22fc6a392f51ffa6214461446'
]

function verify(root) {
  check(process.argv.length === 3 && typeof root === 'string' && path.isAbsolute(root))
  if (process.platform === 'win32') check(/^[A-Za-z]:$/.test(root.slice(0,2)) && root[2] === path.sep)
  else check(!root.startsWith('//'))
  check(root !== path.parse(root).root && path.resolve(root) === root)
  const base = fs.lstatSync(root)
  check(base.isDirectory() && !base.isSymbolicLink() && fs.realpathSync.native(root) === root)
  let count = 0, bytes = 0
  function inspect(rel, directory) {
    const file = path.join(root,rel)
    check(path.relative(root,file).split(path.sep).join('/') === rel)
    const st = fs.lstatSync(file)
    check(!st.isSymbolicLink() && st.dev === base.dev)
    check(directory ? st.isDirectory() : st.isFile() && st.nlink === 1)
    check(fs.realpathSync.native(file) === file)
    return st
  }
  function entries(rel, wanted) {
    if (rel) inspect(rel,true)
    const dir = fs.opendirSync(path.join(root,rel))
    const names = [], seen = new Set()
    try {
      for (let e; (e = dir.readSync()) !== null;) {
        check(++count <= 1024)
        const name = e.name, key = name.normalize('NFKC').toLowerCase()
        if (wanted && !wanted.some(n=>n.toLowerCase() === key)) continue
        check(!seen.has(key) && name.length <= 128)
        seen.add(key)
        if (wanted) check(wanted.includes(name))
        else check(/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(name) && !name.endsWith('.'))
        names.push(name)
      }
    } finally { dir.closeSync() }
    if (wanted) check(names.length === wanted.length)
    return names
  }

  entries('', ['.claude', ...meta.keys()])
  entries('.claude', ['skills'])
  let dirs = ['.claude/skills']
  const files = []
  for (let i = 0; i <= 2; i++) {
    const next = []
    for (const dir of dirs) for (const name of entries(dir)) {
      const rel = dir + '/' + name
      if (name.endsWith('.md')) files.push(rel)
      else next.push(rel)
    }
    if (i < 2) check(listHash(next) === levels[i])
    else check(next.length === 0)
    dirs = next
  }
  check(files.length === 269 && listHash(files) ===
    'ac9a978067f05bc71f5e1bdf6f4d004bb076437097fb309aaef98b320826132e')

  function digest(rel) {
    const st = inspect(rel,false)
    bytes += st.size
    check(st.size > 0 && st.size <= 131072 && bytes <= 4194304)
    const fd = fs.openSync(path.join(root,rel), fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
    try {
      const same = now => now.isFile() && now.nlink === 1 && now.dev === st.dev &&
        now.ino === st.ino && now.size === st.size && now.ctimeMs === st.ctimeMs
      check(same(fs.fstatSync(fd)))
      const buf = Buffer.alloc(st.size)
      check(fs.readSync(fd,buf,0,buf.length,0) === buf.length)
      check(same(fs.fstatSync(fd)) && same(inspect(rel,false)))
      const text = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buf)
      return sha(text.replaceAll('\r\n','\n'))
    } finally { fs.closeSync(fd) }
  }
  for (const [name,hash] of meta) check(digest(name) === hash)
  const group = rows => sha(rows.map(p=>p+'\0'+digest(p)+'\n').join(''))
  const skills = files.filter(p=>p.endsWith('/SKILL.md'))
  const refs = files.filter(p=>!p.endsWith('/SKILL.md'))
  check(skills.length === 94 && refs.length === 175)
  check(group(skills) === '25e4dffad7b4b2f622345370527492351474e9cd56046696f5d5af478bc215b0')
  check(group(refs) === 'ff467e203a84b9392864b3709f4617d28ff40a52ea82e7943cfb6a5168ee1276')
}
try {
  verify(process.argv[2])
  console.log('MATCH 1.3.0 94 175')
} catch {
  console.log('UNVERIFIED')
  process.exitCode = 1
}
```

若未通过，先核对授权范围、实际根和提交，再让可信宿主定位缺件或差异，保留原件。不要改写预期摘要来迁就当前目录。重新取证后才继续。
