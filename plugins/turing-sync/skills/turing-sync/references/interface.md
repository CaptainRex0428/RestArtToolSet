# 从查资料到看关联

读者打开页面，先按项目缩小范围，再用关键词找到具体文章。读完可以回到原来的结果，或沿着有依据的关系继续查。插件的单文件模板用按钮和 SVG 表示当前文章的直接关系。已有站点如果需要全局三维视图，可单独扩展。

```mermaid
flowchart TD
  A["选择本地文件或读取同目录索引"] --> B{"格式、内容指纹和版本是否通过校验"}
  B -->|否| C["显示原因，保留上次结果"]
  B -->|是| D["保留全部版本，按项目与知识编号分组"]
  D --> E["每组取最高版本，生成目录与检索文本"]
  D --> F["按内容编号直达指定版本"]
  E --> G["项目、分区、场景、资产类型与关键词"]
  G --> H["分页列表"]
  H --> I["详情"]
  F --> I
  E --> J["从当前版本建立反向引用表"]
  J --> I
  I --> K["本版引用、当前引用它的文章和未解析编号"]
```

## 对照单文件模板改页面

- **读取**　查看 `template/index.html` 中的 `fetch('./index.json'` 和本地文件选择器。站点只读同源文件，不带凭据、不跟随重定向。双击打开时由用户选择本地索引。先验证再替换页面数据。网络失败、无条目、筛选无结果需要分别提示。
- **检索**　先在内存里为每个当前条目组合项目、类型、标题、正文、摘要、来源和能力编号。`matches` 会将查询按空白拆词，忽略大小写，所有词都要匹配。切换筛选后从第一页开始。用项目、分区、场景、资产类型和记录类型组合过滤，避免为每种组合建立固定栏目。
- **链接**　目录以最新版本为准。直达链接使用 `#entry=` 加完整内容编号，读取历史时保留原始日期和版本。失效链接明确提示，不把旧链接自动换成同名文章。不要把路径、访问密钥或搜索内容写进链接。
- **关系**　`related` 在同一项目查找当前文章这一版提到的编号。反向索引只取各篇最新版的引用。找不到对象时保留编号，不能根据标题猜测。能力编号方便查找，出现编号不能证明用户实际调用过某个工具。
- **安全显示**　单文件模板用 `textContent` 将来源字段显示为纯文本，不自动转为链接。普通 Git 索引正文里的 HTML 示例也只显示文字，浏览器不会执行。公开建站器的校验更严格，会拒绝含 `<script>`、`<iframe>` 等标签的正文。

以下代码提取了模板中最小的反向索引逻辑。`current` 只包含已校验的当前知识条目。`byKey` 存在时才绘制连线。

```js
const key = (project, name) => JSON.stringify([project, name])
const byKey = new Map(current.map(row => [key(row.projectId, row.entry.knowledgeId), row]))
const incoming = new Map()
for (const row of current) {
  for (const ref of row.entry.related) {
    const target = key(row.projectId, ref)
    if (!byKey.has(target)) continue
    if (!incoming.has(target)) incoming.set(target, [])
    incoming.get(target).push(row)
  }
}
const button = document.createElement('button')
button.textContent = selected.entry.title
button.onclick = () => { location.hash = 'entry=' + selected.id }
```

## 需要全局图时再扩展

参考[个人站关系图](https://github.com/CaptainRex0428/CaptainRex0428.github.io/blob/85efd4a/src/scripts/hub-graph.ts)的节点、连线与三维坐标。以项目为中心，节点按稳定编号布局。文章、工具、工作流和插件用不同图例。每条线保留方向、关系类型和证据。区分项目归属、目录收录、配置引用和实际调用。只有本机授权的调用证据才能说明真实使用，不能从公开目录反推。

选中文章时高亮相邻节点，保留相机位置。缩放或旋转时复用节点坐标，避免连线突然切换。即使无法绘制图，也要能通过文字列表和键盘打开同样的详情。公开图只读取已确认公开的数据，不引用 Manager 的本机星图。

## 交付前实际走一遍

- [ ] 打开[本机示例](kit.md)，查两个项目中编号同为 `release-check` 的文章，核对结果和关联均未串到另一个项目。
- [ ] 从列表进入历史版，复制链接再打开。确认版本不变，按浏览器后退键可回到上一状态。
- [ ] 用 Tab 和回车访问筛选、列表和关联按钮。手机上检查长标题、长编号和正文是否换行，确保不用横向拖动整页。
- [ ] 在有正常数据时打开错误文件，确认旧数据仍能使用。切换为空索引后应展示空库提示。
