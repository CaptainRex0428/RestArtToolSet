# 一份索引怎样支持多项目、多版本和增量更新

每个项目先确定一个稳定编号。文章改标题、移动文件、重新部署，都沿用原知识编号。只有内容变了才追加一个版本。把源文件、文章编号和历史版本保存在一起，不能靠重新扫描标题来推断身份。

| 要回答的问题 | 使用的键 | 处理方式 |
| --- | --- | --- |
| 两篇文章是不是同一篇 | `projectId` 和 `knowledgeId` | 跨项目同名分开，项目内取最大版本作为当前文章 |
| 两次写入是不是同一版 | 上述两项和 `version` | 相同内容重试只保留一条，同号异文停下人工核对 |
| 链接指向哪次定稿 | `id` | 对规范化后的整条记录计算 SHA-256，保留旧版本直达链接 |
| 新版从哪里来 | `supersedes` | 第一版为空串，第二版起填写上一版的 64 位十六进制 `id` |
| 哪些条目相关 | `related`、`capabilities` | 前者按项目内知识编号关联，后者存能力编号供检索 |

## 写入前的检查

- 原生输入见[本地样例](kit.md)。`section` 表示去哪类资料里找，`scenario` 表示在哪种任务里用，`assetType` 表示资料描述什么对象。允许值见插件根目录 `knowledge-contract.mjs` 中的 `catalog`。对不确定的内容保留草稿，不凭空填写已核验。
- 标题最多 120，摘要最多 500，正文最多 6000，按 JavaScript 字符串长度计算。正文或来源至少有一项。公开条目限 `reviewed` 或 `reusable`，验证状态为 `verified` 或 `adopted`。真实审核不能用改字段代替。
- 用记录实际定稿时间的 UTC ISO 字符串。构建时不要重新取当前时间，也不要自行重排字段。`id` 只证明内容一致，无法证明谁批准了发布。
- 追加前先读取并校验全部旧记录。原生输入要保留历史，上一版和相关知识都要能在合并结果中找到。外来增补可能只包含部分历史，不能凭空生成缺失版本。
- 最终文件是紧凑的 `{"schema":2,"items":[...],"catalog":{...}}`，每条记录按 `id, projectId, entry` 的顺序生成，行间按 `id` 严格升序。不超过 5000 条和 4 MiB，历史也计入。超限先规划拆分和旧链接迁移。

## 同一份文件里的目录和标签

旧库可直接读取。只有获准写入新内容时才在原路径生成新版，不另存旧文件或第二份目录。保留所有历史记录与内容编号。目录只列各项目内的最新知识版本，以及每条记录和资产。手工修正优先，未知主题保留“待归类”。

目录使用 `catalog.schema=1`。`indexSha256` 按 UTF-8 计算 `SHA256(JSON.stringify({schema:1,items}))`。`tags` 是分组词表，`entries` 用内容编号引用条目，分别保存方向、板块、资产类型、主题、专题、内容形式、标签、项目和作者。来源版本和验证依据有证据才填。离线网页清单另校验整个新版文件。插件只从获准的库读取具体目录，不在包内维护项目映射。

## 复用包里的校验代码

下面是 Node.js 模块示例，相对路径以 Sync 包根目录为准。只演示如何给**增补文件**追加一条已获准的记录，返回字符串，不写文件。实际建站使用 `template/hub-kit.mjs`，它还会检查未知字段、重复键、引用、历史和网页的读取规则。

```js
import { canonicalKnowledge, validKnowledge, contentId } from './knowledge-contract.mjs'
import { decode, encodeHub, siteEntries } from './hub-git.mjs'

export function appendApproved(raw, projectId, record) {
  const rows = decode(raw)
  siteEntries(rows)
  const entry = canonicalKnowledge(record, record.createdAt)
  if (!validKnowledge(entry) || entry.visibility !== 'public') throw Error('invalid')
  const id = contentId(projectId, entry)
  if (rows.some(row => row.id === id)) return raw
  const same = rows.filter(r => r.projectId === projectId &&
    r.entry.type === 'knowledge' && r.entry.knowledgeId === entry.knowledgeId)
  const last = same.sort((a, b) => b.entry.version - a.entry.version)[0]
  if (entry.version !== (last?.entry.version ?? 0) + 1 ||
      entry.supersedes !== (last?.id ?? '')) throw Error('version conflict')
  rows.push({id, projectId, entry})
  rows.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const next = encodeHub(rows, rows.catalog)
  siteEntries(decode(next))
  return next
}
```

写回时再次核对读取时的目标版本，发生并发更新就重新读取并比较。相同内容命中、已排队和本次远端推送成功要分开记录。正式写入走[逐条授权和回执](publish.md)。

## 接入已有个人站的例外

[个人站导出器](https://github.com/CaptainRex0428/CaptainRex0428.github.io/blob/85efd4a/src/data/hub-export.mjs)仅输出公开资源和 `published=true` 的文章。既有知识卡与文章编号和网址都一致时，保留文章。其余重复编号或重复网址报错。允许的 GitHub 行号锚点拆到正文，来源保留不带锚点的地址。

示例站原生内容属于可重建快照，使用保留的 `captainrex-hub`。不把该编号用于其他项目或增补文件。站点保持 `public/hub/entries.json` 中的历史版本，合并快照后生成 `/hub/index.json`。普通 Git 仓库的可写入口是 `hub/index.json`。只给一个文件安排一种写入流程，防止下次构建覆盖后来追加的记录。
