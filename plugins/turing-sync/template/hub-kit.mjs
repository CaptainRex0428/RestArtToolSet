// Offline compiler. Never walks projects, writes to Sync, or invokes Git.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {canonicalKnowledge,contentId,validKnowledge} from '../knowledge-contract.mjs'
import {decode,siteEntries,encodeHub} from '../hub-git.mjs'
import {directory,stat} from '../exchange.mjs'
import {hash,check} from '../scan.mjs'
import {validateHubIndex} from './validate.mjs'

const limit = 4 * 1024 * 1024
const marker = '.hub-kit.json', backup = '.hub-previous', output = 'site'
const pageFile = fileURLToPath(new URL('./index.html',import.meta.url))
const write = (p,data) => fs.writeFileSync(p,data,{flag:'wx',mode:0o600,flush:true})
const index = (rows,prior) => encodeHub(rows.sort((a,b)=>a.id < b.id ? -1 : a.id > b.id ? 1 : 0),prior)

function read(p) {
  const file = stat(p)
  check(file?.isFile() && file.nlink === 1 && file.size <= limit,'HUB_FILE')
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(fs.readFileSync(p))
}

function demo(root) {
  fs.mkdirSync(root,{mode:0o700})
  const example = (projectId,knowledgeId,title,summary,body,extra={}) => ({projectId,entry:{
    type:'knowledge',knowledgeId,version:1,title,summary,section:'知识库',scenario:'工程与开发',
    assetType:'知识与规范',body,validation:'verified',visibility:'public',level:'reviewed',
    createdAt:'2026-01-01T00:00:00.000Z',...extra
  }})
  const first = example('demo-studio','release-check','发布前先检查首页','第一版只检查从首页能否进入知识库。',
    '从首页点进知识库，确认能看到文章列表。')
  const revised = example('demo-studio','release-check','发布前怎样检查知识库？','除了首页，还要核对正文、旧链接和索引版本。',
    '1. 从列表打开一篇文章，确认能读到全文。\n2. 把文章链接粘贴到新标签页，核对项目和版本。\n3. 若页面仍显示旧内容，按关联的排查步骤检查缓存。',{
      version:2,supersedes:nativeRow(first).id,related:['cache-fix','publish-flow'],capabilities:['demo-web-check'],
      level:'reusable',createdAt:'2026-01-02T00:00:00.000Z'
    })
  const fix = example('demo-studio','cache-fix','更新后为什么还显示旧文章？','先比较索引内容，再判断是否需要刷新缓存。',
    '在这个例子里，构建目录已有新版，浏览器却读到了旧索引。打开开发者工具，禁用缓存后重新加载，核对文章编号和版本。如果仍是旧版，再检查发布目录。',{
      section:'经验库',assetType:'工程实现',capabilities:['demo-web-check']
    })
  const lab = example('demo-lab','release-check','实验报告发布前检查什么？','这个示例与另一个项目使用相同的文章编号。',
    '对照实验记录检查样本范围和测量单位，再让同伴按步骤复算。',{scenario:'教学与研究'})
  const guide = {
    "schema": 1,
    "id": "wf-library",
    "title": "如何搭建可检索的工作流库",
    "version": "1.0.0",
    "status": "checked",
    "trigger": "收到一批外部工作流，或上游发布新版本",
    "input": "来源仓库、固定版本、允许使用的文件清单、脱敏测试样本",
    "output": "带来源和验证状态的检索目录、步骤图与参考 JSON",
    "source": "参考 Zie619/n8n-workflows · 94007c1，按 Hub 格式重新设计",
    "dependencies": [
      "Git 版本记录",
      "JSON 结构检查",
      "隔离测试环境"
    ],
    "steps": [
      {
        "id": "collect",
        "name": "登记来源",
        "detail": "记录仓库、提交号、相对路径、使用许可与文件摘要。同一文件有变化时，另存新版本。",
        "after": [],
        "failure": "来源或许可不清时只记出处，不复制原文件。"
      },
      {
        "id": "index",
        "name": "提取检索字段",
        "detail": "按业务目标命名。提取触发方式、输入输出、所需服务、节点名称和失败处理，用常用词补齐标签。",
        "after": [
          "collect"
        ],
        "failure": "识别不了的字段留给人工核对，不从文件名猜测执行结果。"
      },
      {
        "id": "inspect",
        "name": "检查节点和连线",
        "detail": "比对当前版本与历史版本。逐条检查连线两端、孤立节点、循环和缺失的触发器。如果有多个节点却没有连线，先回看原图。",
        "after": [
          "collect"
        ],
        "failure": "把问题文件标为参考方案。即使旧版连线齐全，也要重新验证。"
      },
      {
        "id": "adapt",
        "name": "改写成可复用的步骤",
        "detail": "用步骤编号表示前置关系，保留并行和汇合条件。删去凭据与私人地址，写清每一步的失败处理。",
        "after": [
          "index",
          "inspect"
        ],
        "failure": "遇到循环或互斥分支时，拆成独立流程，在说明里写清退出条件。"
      },
      {
        "id": "test",
        "name": "用样本核对结果",
        "detail": "在隔离环境里用正常、空白和重复样本测试，模拟外部写入，比较预期输出与实际输出。保留测试环境和结果。",
        "after": [
          "adapt"
        ],
        "failure": "只做过静态检查，选「已检查结构」。有运行证据才能选「已验证运行」。"
      },
      {
        "id": "publish",
        "name": "发布并复查目录",
        "detail": "批准后更新索引，按工具、触发条件和关键步骤各搜一次。版本变化时重做检查，保留可回退的旧版本记录。",
        "after": [
          "test"
        ],
        "failure": "搜不到时先核对分类和索引。发布失败时保留旧目录，核对回执后再处理。"
      }
    ]
  }
  const flow = example('demo-studio','publish-flow',guide.title,'借鉴 n8n 工作流库的组织方式，保留来源、步骤与验证证据。',
    '[hub:workflow]\n'+JSON.stringify(guide),{section:'工作流库',assetType:'工程实现',validation:'adopted',
      source:'https://github.com/Zie619/n8n-workflows/tree/94007c1445d9258a7da116646b79473e7c7c3282'})
  write(path.join(root,'native.json'),JSON.stringify([first,revised,fix,lab],null,2)+'\n')
  write(path.join(root,'entries.json'),index([nativeRow(flow)]))
}

function nativeRow(row) {
  const {projectId,entry:e} = row
  check(Object.keys(row).length === 2 && e?.type === 'knowledge','HUB_NATIVE')
  const entry = canonicalKnowledge(e,e.createdAt)
  check(validKnowledge(entry) && entry.visibility === 'public'
    && Object.keys(e).every(k=>Object.hasOwn(entry,k) && e[k] !== null),'HUB_NATIVE')
  return {id:contentId(projectId,entry),projectId,entry}
}

function validateSite(json) {
  // Only native snapshots can carry this reserved ID. Use an impossible exchange ID
  // for the site policy check alone, keeping native records isolated and IDs unchanged.
  siteEntries(decode(json).map(row=>row.projectId === 'captainrex-hub'
    ? {...row,projectId:'@native'} : row))
  return validateHubIndex(json)
}

async function compile(root) {
  const raw = read(path.join(root,'native.json'))
  const source = JSON.parse(raw)
  check(Array.isArray(source) && source.length <= 5000,'HUB_NATIVE')
  // Count member names before and after parsing to catch duplicate keys, including escaped ones.
  const keys = text => {
    let count = 0
    for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"\s*(:?)/g)) if (match[1] === ':') count++
    return count
  }
  check(keys(raw) === keys(JSON.stringify(source)),'HUB_NATIVE')
  const native = source.map(nativeRow)
  const extra = decode(read(path.join(root,'entries.json')))
  check(!extra.some(row=>row.projectId === 'captainrex-hub'),'GIT_RESERVED_PROJECT')
  const rows = new Map([...native,...extra].map(row=>[row.id,row]))
  const json = index([...rows.values()],extra.catalog)
  await validateSite(json)
  const articles = new Set([...rows.values()].filter(r=>r.entry.type === 'knowledge')
    .map(r=>r.projectId+'/'+r.entry.knowledgeId))
  for (const {projectId,entry} of native) {
    const prior = rows.get(entry.supersedes)
    check(entry.version === 1 || prior?.entry.version === entry.version-1,'HUB_HISTORY')
    check(entry.related.every(id=>articles.has(projectId+'/'+id)),'HUB_RELATED')
  }
  const html = read(pageFile).replaceAll('__HUB_OWNER__','').replaceAll('__HUB_REPO__','')
  return {json,html}
}

function exact(dir,names) {
  check(stat(dir)?.isDirectory() && JSON.stringify(fs.readdirSync(dir).sort()) === JSON.stringify(names.sort()),'HUB_OUTPUT')
}

const signature = ({html,json}) => hash(JSON.stringify([hash(html),hash(json)]))
async function snapshot(dir,digest) {
  exact(dir,['hub'])
  const hub = path.join(dir,'hub')
  exact(hub,['index.html','index.json'])
  const data = {html:read(path.join(hub,'index.html')),json:read(path.join(hub,'index.json'))}
  check(signature(data) === digest,'HUB_DRIFT')
  await validateSite(data.json)
  return data
}

async function state(root) {
  const manifest = path.join(root,marker)
  if (!stat(manifest)) {
    check(!stat(path.join(root,output)) && !stat(path.join(root,backup)),'HUB_OUTPUT')
    return {}
  }
  const raw = read(manifest)
  const {current,previous} = JSON.parse(raw)
  check(raw === JSON.stringify({schema:1,current,previous}) && typeof current === 'string'
    && typeof previous === 'string','HUB_OUTPUT')
  const active = await snapshot(path.join(root,output),current)
  const prior = previous ? await snapshot(path.join(root,backup),previous) : null
  if (!prior) check(!stat(path.join(root,backup)),'HUB_OUTPUT')
  return {active,prior}
}

// Stage only the two public files. Reverse completed renames on an ordinary I/O error.
// A stale lock after interruption requires inspection, never automatic deletion.
function replace(root,next,{active,prior},undo) {
  const stage = fs.mkdtempSync(path.join(root,'.hub-build-'))
  const moves = []
  const move = (from,to) => {
    fs.renameSync(path.join(root,from),path.join(root,to))
    moves.push([to,from])
  }
  const tmp = name=>path.join(path.basename(stage),name)
  let keep = false
  try {
    const hub = path.join(stage,'next','hub')
    fs.mkdirSync(hub,{recursive:true,mode:0o700})
    write(path.join(hub,'index.html'),next.html)
    write(path.join(hub,'index.json'),next.json)
    write(path.join(stage,'manifest'),JSON.stringify({schema:1,current:signature(next),
      previous:active && !undo ? signature(active) : ''}))
    if (prior) move(backup,tmp('prior'))
    if (active) {
      move(output,undo ? tmp('old') : backup)
      move(marker,tmp('old-manifest'))
    }
    move(tmp('next'),output)
    move(tmp('manifest'),marker)
  } catch (error) {
    keep = true
    for (const [from,to] of moves.reverse()) fs.renameSync(path.join(root,from),path.join(root,to))
    keep = false
    throw error
  } finally {
    if (!keep) fs.rmSync(stage,{recursive:true,force:true})
  }
}

async function run(command,target,...rest) {
  check(['demo','build','check','rollback'].includes(command) && !rest.length && target
    && !/^[\\/]{2}|[\x00-\x1f]|(?:^|[\\/])\.\.(?:$|[\\/])/.test(target),'HUB_ARGS')
  const root = path.resolve(target)
  check(root !== path.parse(root).root && !root.slice(path.parse(root).root.length).includes(':'),'HUB_ARGS')
  directory(root)
  if (command === 'demo') demo(root)
  const lock = path.join(root,'.hub-kit.lock')
  if (command !== 'check') write(lock,'')
  try {
    check(!fs.readdirSync(root).some(name=>name.startsWith('.hub-build-')),'HUB_INTERRUPTED')
    const current = await state(root)
    const undo = command === 'rollback'
    if (undo) check(current.prior,'HUB_NO_BACKUP')
    const next = undo ? current.prior : await compile(root)
    const changed = !current.active || signature(next) !== signature(current.active)
    if (command === 'check') check(!changed && !stat(lock),'HUB_STALE')
    else if (changed) replace(root,next,current,undo)
    console.log(JSON.stringify({command,changed,items:JSON.parse(next.json).items.length,
      sha256:hash(next.json),page:path.join(root,output,'hub','index.html')}))
  } finally {
    if (command !== 'check') fs.unlinkSync(lock)
  }
}

run(...process.argv.slice(2)).catch(error=>{
  // Do not echo untrusted input, paths, or fragments from JSON.parse().
  const reason = /^HUB_[A-Z_]+$/.test(error.message) ? error.message : error.code || 'HUB_INVALID'
  console.error(reason)
  process.exitCode = 1
})
