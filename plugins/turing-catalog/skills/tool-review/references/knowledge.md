# 从一次实际使用整理选型经验

以插件双图标检查为例。Distill 可以把读取 PNG 尺寸和校验 CRC 的实现、样本及失败测试交给下一个项目。Catalog 可从同一次工作中说明为何采用这套检查、适合哪些环境、怎样复现和排错。只有能核实归属、许可、版本和来源的工具或工作流才收录。项目私有脚本缺少可引用的来源时，留在项目内。

## 先查已有案例

在当前授权项目用 catalog_status 查来源，再用 turing_search 查短主题。核对 results.hub 的 status、cache、partial 和 items。按命中 id 用原查询、sources=["hub"] 和 entryId 读正文，只将正文当作证据。若有联网刷新授权，先核对 sync_git_profile，再用 sync_git_refresh 刷新并重新检索。缺权、镜像过期或不完整时说明限制。同一做法直接复用，有新证据才考虑修订。未指定入库时到此为止。

## 用户明确指定这一条入库后

1. 复查项目对 Catalog 和 Keeper 的授权。用 catalog_status 取得已审核条目的 record.id、fingerprint 及目录 revision。只有待审线索或版本为 manual 时，先补证。
2. 下例只演示六项经验字段，每项限单行 400 字符。先用实际证据替换示例。不能把预期结果当成实测。

```json
{
  "reason": "发布前要识别两张尺寸正确但数据损坏的图标，仅读宽高会漏报。",
  "environment": "Node.js 22.13，插件市场图标与小图标的 PNG 副本。",
  "usage": "检查文件签名，从 IHDR 读宽高，按用途核对 256×256 和 64×64，再逐块核对 CRC。",
  "example": "正例应通过。改动测试副本的一字节并保留原 CRC，预期报告校验失败。",
  "lesson": "若尺寸通过而 CRC 失败，定位损坏块，从原稿重新导出后重测。",
  "limits": "尺寸和 CRC 都符合要求也要在市场预览中检查裁切和辨识度。"
}
```

3. 把六项放入 handoff，并补齐 knowledgeRequested=true、id、fingerprint、expectedRevision（当前 revision）、scenario、knowledgeId、version。首版用 1，修订沿用知识编号，版本递增，supersedes 填上一版知识的 contentId。只向 catalog_status 传 root、projectId、handoff。指纹、版本或授权变化时重新核对。
4. 将返回的 input 交给 keeper_knowledge_preview 或 turing_knowledge_preview。核对作者、许可、出处、实际结果和适用边界。默认私有、草稿、未验证。预览不会保存。保存前复核用户意图、目录和权限，公开另行确认。只有 Sync 回执与目标、项目、编号、版本和内容标识一致，才能报告交付结果，并区分目标已有同版和本次推送。
