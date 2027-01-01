# 用单文件模板试建知识库

在获准的本机开发目录打开终端。把下方的 `<Sync目录>` 换成已安装的 Turing Sync 0.12.0 包根目录，或仓库的 `plugins/turing-sync`。要求 Node.js ≥ 22.13.0，模板不需要另装依赖。不要在插件安装目录中存放自己的内容。

```sh
node --version
node "<Sync目录>/template/hub-kit.mjs" demo hub-demo
node "<Sync目录>/template/hub-kit.mjs" check hub-demo
```

`hub-demo` 必须尚不存在。演示只用合成数据，不调用 Git，不读本机项目，不保存知识库配置。成功时终端显示 `items`、`sha256` 和 `page`，两次指纹相同，检查结果为 `changed: false`。双击 `page` 对应的 `site/hub/index.html`，点「打开本地索引」，选择旁边的 `index.json`。

1. 两个示例项目共五条记录。目录显示四篇，另有一个旧版。
2. 搜 `release-check` 会看到两个项目的不同文章。选择 `demo-studio`，切换版本，确认第一版可读。
3. 在第二版中查看关联，应该能分别找到缓存修复和[建库流程](workflows.md)。点开其中一篇，再返回原文。
4. 换成格式错误的文件，页面应说明失败，保留上一次成功读取的数据。

## 换成自己的公开内容

在新的空目录 `my-hub` 创建以下两个输入文件。演示目录只用来试验。若已有站点，先看[站点改造](develop.md)，避免覆盖已有目录。

`native.json` 存放原生文章，可缩进，无文章时填 `[]`。以下是合成示例，真实资料需逐条确认内容、依据与公开范围。

```json
[
  {
    "projectId": "example-site",
    "entry": {
      "type": "knowledge",
      "knowledgeId": "check-index",
      "version": 1,
      "title": "如何检查网站索引",
      "summary": "分别核对文件路径和记录数量。",
      "section": "经验库",
      "scenario": "工程与开发",
      "assetType": "工程实现",
      "body": "先检查构建结果是否包含索引，再核对目录中的当前条目与各篇历史版本。",
      "validation": "verified",
      "visibility": "public",
      "level": "reviewed",
      "createdAt": "2026-01-01T00:00:00.000Z"
    }
  }
]
```

`entries.json` 只放已批准的增补记录，按[索引约定](index-contract.md)校验。还没有增补记录时，文件内容用 `hub-git.mjs` 的 `encodeHub([])` 生成，UTF-8 无 BOM，末尾不加换行。已有文件不能清空。

```sh
node "<Sync目录>/template/hub-kit.mjs" build my-hub
node "<Sync目录>/template/hub-kit.mjs" check my-hub
```

每次只改输入，再构建和检查。保留 `.hub-kit.json` 和 `.hub-previous` 用于校验与恢复。发现产物被改过、目录有未知文件或上次构建中断时，先保留现场和输入，查清差异后在新目录重建，勿强行覆盖。

如需撤销最近一次有变化的构建，确认目标有上一版后运行 `node "<Sync目录>/template/hub-kit.mjs" rollback my-hub`。这只恢复上一版 `site`，输入仍是新内容，`check` 可能报告 `HUB_STALE`。核对并修正输入后再构建。它无法回滚远端或找回删除的源文件。

获准发布时只交付 `site` 目录中的内容。模板在网站上从同目录读取 `./index.json`，可以部署在子路径。静态网页不提供写接口，后续改动需要重建并重新部署。不要把构建目录直接当成可写的同步目标。
