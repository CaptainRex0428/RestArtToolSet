# 先把链接收为待审项

用真实的项目参数提交 catalog_preview。下列内容只示范 record 的结构。

```json
{
  "action": "collect",
  "record": {
    "id": "mesh-notes",
    "kind": "workflow",
    "name": "网格检查步骤",
    "source": "https://example.org/mesh",
    "author": "待确认",
    "license": "待确认",
    "version": "待确认",
    "purpose": "在模型交付前检查网格。",
    "features": ["给出检查顺序", "列出异常示例"]
  }
}
```

有内置同名来源时用 id 代替 record，二者只传一个。只接受无登录信息、查询参数和片段的 HTTPS 来源。禁止把密码、私有路径或运行命令写进说明。

展示 changes。若返回 unchanged，复用当前记录。用户同意后，向 catalog_apply 传原参数、原 previewId 和 expiresAt，并加 confirm=true。保存到该项目的本机目录后停止，不发起下载或入库。

如果用户要求从项目提取工具，请先核对 Distill 的安装和授权。用 catalog_preview 传 action=extract、projectId、root、id 和 paths，选择工具说明及实际引用文件。按来源、版本、作者和许可核对已登记资产与目录。单凭同名不能合并。资料不足的条目留待核实，已收录的复用。不要执行引用里的命令。

查看 structure.effective 和方向匹配。关闭整理时只提取，开启时检查预览里新增的分类入口。把待审工具、原文件指纹和分类入口放在一起给用户看。确认后只调用一次 catalog_apply。后续可用 distill_inspect 和 groupId 复核原件。整次提取需要撤回时用 distill_preview 的 action=rollback 和原 id，另行确认。
