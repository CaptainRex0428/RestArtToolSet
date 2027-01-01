---
name: turing-materials-textures
description: "三维材质与贴图制作。为模型展开和布局 UV，配置纹素密度、烘焙扩边、PBR 图层、切线法线和 ORM 打包，导出后按采样位置验证。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `turing-materials-textures` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

# 先把一块表面做对

确认模型版本、物理尺寸、镜头距离、使用端和输出要求。选一块能看清材质变化的代表区域，先用自制测试图验证坐标与通道，再制作整套纹理。保留原件和可编辑图层。

- 排布图岛、检查对称和留边时看[实际采样页与纹素预算](references/layout.md)。
- 制作材质和排查交付差异时看[颜色、数据与切线](references/surface.md)。
- 需要验证打包和读取时看[机械臂材质演练](references/example.md)。

图岛面积统计、独立材质复核、专用烘焙器和技术美术写入分别授权，不自动调用。组合交付仅核对获准材料中共有的部件、版本和采样约定，发现冲突只暂停受影响的部分。无工具或素材时交付制作方案，标明未做的烘焙、复导和实机检查。
