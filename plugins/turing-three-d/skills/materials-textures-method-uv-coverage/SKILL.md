---
name: materials-textures-method-uv-coverage
description: "UV 覆盖率。UV 三角形裁剪、重叠面积并集和跨格贴图利用率。需要判断贴图格子的实际利用率，尤其存在镜像重叠或跨格三角形时使用。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-three-d`。仅在 `status=ready` 且 `items` 含 `materials-textures-method-uv-coverage` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 逐格计算 UV 覆盖面积

需要判断贴图格子的实际利用率，尤其存在镜像重叠或跨格三角形时使用。

1. 校验每个坐标，跳过共线面。对每个候选格依次沿四边裁剪，交点用线性插值计算。
2. 收集格内多边形顶点及边交点的横坐标。相邻横坐标之间，边的上下次序固定。
3. 在每条竖带的中线求各多边形覆盖的纵向区间。合并区间后乘以带宽，累加到该格。

按[UV 覆盖率 · UV 三角形裁剪、重叠面积并集和跨格贴图利用率](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
