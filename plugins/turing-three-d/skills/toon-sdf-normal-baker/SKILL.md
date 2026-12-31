---
name: toon-sdf-normal-baker
description: 从多角度手绘脸部明暗图构建 NPR SDF 形状预览、拟合可编辑法线，或排查转光变灰、左右镜像错误和跨引擎法线不一致时使用。适用于有明确水平角度和脸部对应关系的角色资产。
---

先用 `turing_pack_resolve` 核对当前 projectId、root 和 `pluginId=turing-three-d`。仅在 status 为 ready 且 items 中包含本技能时继续。遵守当前项目权限，只读取本任务所需资料。涉及其他技能时单独核对授权。

SDF Normal Baker · Blender 脸部阴影制作与跨引擎法线交接。先明确交付 SDF 图集或拟合法线，再记录角度、镜像、UV 和暗侧误差。

- [算法、操作与停止条件](references/process.md)
- [离线数值自测](scripts/check.py)
- [手册与插件源码](references/source.md)
