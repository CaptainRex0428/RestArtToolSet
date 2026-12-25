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
