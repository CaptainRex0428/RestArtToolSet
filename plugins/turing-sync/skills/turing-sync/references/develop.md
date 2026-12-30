# 知识库网站开发手册

**交付目标**　读者能从目录找到一条资料，查看依据、关联和版本。Manager 在离线时能打开同一份已校验的索引。用户可以独立维护网站，换掉同步工具后，页面和内容仍可使用。

## 先决定改哪里

| 现状 | 开始动作 | 验收位置 |
| --- | --- | --- |
| 只想试一下 | 在新目录运行[本机样例](kit.md)，只使用合成数据 | 本机 HTML 和 JSON 文件 |
| 已有博客、作品集或资料站 | 保留现有页面和永久链接，加一个静态索引出口 | 构建结果中的 `hub/index.json` |
| 只有普通空 Git 仓库 | 先走[目标接入](providers.md)的只读测试。确认空库、获准后才初始化 | 远端首个分支和索引，另验页面是否部署 |
| 已有可读索引 | 先比较字段和条目编号，不重建或覆盖旧文件 | [数据合并规则](index-contract.md)和原始版本 |

### 图 1　同一份内容如何抵达网站和本机

```mermaid
flowchart LR
  A["已发布文章与资源"] --> C["筛选、分类、保留原始编号"]
  K["用户逐条批准的定稿"] --> S["Sync 追加并核对 Git 回执"]
  S --> B["public/hub/entries.json"]
  C --> D["站点构建，校验和合并"]
  B --> D
  D --> J["/hub/index.json"]
  J --> V["目录、搜索、详情与关系图"]
  J -->|手动刷新| M["Manager 的本机镜像"]
  M --> L["离线浏览"]
  M -->|按项目核对授权| Q["Turing MCP 检索"]
```

这张图描述 GitHub 个人站点。站内原文仍在原页面，索引只导出允许公开的内容与出处。站内原生文章的修改走网站原有编辑流程。只有新增的、已批准的项目记录才经过 Sync。普通 Git 仓库可直接维护 `hub/index.json`，无需多建一条分支。WebDAV 等目录存放 `hub.json`，需要页面时另接只读前端。

## 将已有网站接进来

1. **盘点公开来源**。记下站点的构建命令、部署根、文章是否发布的判据、资源 ID 和已有收藏链接。只选明确公开的记录。别导出内部清单、提示词、浏览器收藏、登录凭据、聊天或作者电脑路径。拿不准就暂停该条。
2. **做一张对照表**。记录原编号、项目编号、知识编号、永久链接、分类和发布时间。文章与资源指向同一内容时，保留原编号与可访问的原文。已发布的 URL 和内部 ID 即便拼写不同也不要擅自统一。按[核心实现](index-contract.md)生成记录。
3. **接入额外条目**。已使用 Sync 的个人站点保留 `public/hub/entries.json`。首次接入且目标文件不存在时，经确认才创建紧凑的 `{"schema":1,"items":[]}`。文件为空、格式不对或内容未知时停下检查，禁止清空重置。只有准备公开的内容才能放入公共目录。
4. **构建一个出口**。例如 Astro 的静态路由可采用下方实现。它依赖示例站自己的适配函数，不要把示例站域名、原文或账号带入另一个项目。其他站点构建器只需保证同样的输出路径和数据格式。
5. **接入页面**。已有卡片保留图片、原文和收藏编号。用同一份合并结果驱动[分类、检索和关系网络](interface.md)。若索引暂时不可用，允许继续显示站内原生卡片，并明确标出远端读取失败。
6. **先本机验收**。按下方检查表运行，再交付可部署目录和验证记录。部署、联网刷新、追加定稿各自按用户授权执行。

### Astro 静态出口

以下代码取自[公开站点的静态路由](https://github.com/CaptainRex0428/CaptainRex0428.github.io/blob/85efd4a/src/pages/hub/%5Bname%5D.json.ts)，省略重复注释。文件名为 `src/pages/hub/[name].json.ts`，在 Astro 中设置自己的 `site` 和路径别名。页面可位于 `src/pages/hub/index.astro`。

```ts
import type { APIRoute } from 'astro'
import { items } from '@/data/hub'
import { getHubContent } from '@/data/hub-content'
import { siteCatalog, mergePublic } from '@/data/hub-export.mjs'
import { readFileSync } from 'node:fs'
import { approved, publishable } from '@/scripts/hub-public'

export function getStaticPaths() {
  return [{ params: { name: 'index' } }]
}

export const GET: APIRoute = async ({ site }) => {
  const native = siteCatalog(items, await getHubContent(), site)
  const extra = readFileSync('public/hub/entries.json', 'utf8')
  const json = await mergePublic(native, extra, approved, publishable)
  return new Response(json, { headers: { 'Content-Type': 'application/json; charset=utf-8' } })
}
```

只想生成一套新网页时，可以跳过 Astro，直接用本包中的模板。两条路径择一，避免两个生成器写同一个文件。

## 构建、上线与恢复

- [ ] 本机保留上一份已通过检查的输出。用同一批输入连续构建两遍，比较索引原始字节和编号集合。空输入、重复编号、冲突版本、越权内容和失效关系分别试一次。
- [ ] 桌面和手机检查搜索、清空条件、打开详情、切换历史版本和返回目录。断开网络后用已保存的 JSON 打开本地页面。
- [ ] 核对公开范围、仓库、分支和部署地址，得到上线授权后再发布。静态站部署只提供生成结果。使用已有网站自动构建时按原有流程提交审核，不提交测试输入或本机镜像。
- [ ] 等部署完成，分别核对页面与同源索引。索引应直接返回 HTTPS 200 和 `application/json`，无登录页或跳转。GitHub 个人站在根域的 `/hub/`，普通项目站常有仓库名前缀，按实际部署地址测试。
- [ ] Manager 选择正确目标，获准后刷新镜像。对个人站比对远端文件 SHA-256、镜像 `head`、`received` 和一条具体编号。其他 Git 目标的 `head` 是提交编号。检索和回执验收见[分项核验](troubleshoot.md)。
- [ ] 站点异常时保留错误输出和上次成功版本。用已批准的发布流程还原生成逻辑，再用当前获准记录重建，避免丢失后来新增的版本。不回写未经核实的旧镜像。写入结果不明时先核对[逐条回执](publish.md)，不要重发。

交付时说明本机产生了什么、哪些检查已通过、线上是否已验证、下一步是否需要授权。遇到真实故障可按[症状查修复经验](experience.md)。
