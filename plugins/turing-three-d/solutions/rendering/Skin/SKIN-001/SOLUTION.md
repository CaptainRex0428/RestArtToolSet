# SKIN-001 · NPR SDF 脸部阴影方案

脸部保留干净的手绘明暗分界与高光笔触，身体保留连续的 GGX 高光。多灯下保持脸部造型并保留真实遮挡。

原始方案编号 `rendering.skin.sdf-painted-ggx`。SeaSun-SDC-Game · 定制 UE 5.8.4 · 44b3202566ef。

## 数据流

```mermaid
flowchart TD
    N0["UV0 方向场、IsFace.G 与 UV1 高光"] --> N1
    N1["主光判定与法线混合"] --> N2
    N2["闭包写入与读取"] --> N3
    N3["逐灯投影和等效方向"] --> N4
    N4["脸部手绘高光与身体 GGX"] --> N5
    N5["暗侧能量结算与合成"]
```

## 渲染目标和验收

|特性|目标画面|通过条件|检查方法|
|---|---|---|---|
|BC5 方向场与共享 SDF 分界|灯移动时脸部明暗形状稳定|多灯使用一致的脸部分界，真实发影与脸部着色可以分开核对。|看方向场符号与水平光向，先关轮廓投影，再逐灯恢复。|
|UV1 手绘高光与身体 GGX 分流|脸上按笔触出高光，腹部与腿部按微表面响应|脸部黑色遮罩不应回到 GGX，身体负哨兵保留常规 GGX。|保持 F0 和视角不变，对比黑图、白图、原图及脸身交界。|
|逐灯可见性与暗侧能量合成|侧逆光下保留正面补光，避免暗面重复累加|反向双灯样例中两个单位贡献最终合成为 2。实际遮挡不因补光丢失。|只开太阳、只开补光、双灯三次检查，区分线性直接光与最终色调映射。|

## 迁移顺序

1. 按 [资产表](assets.txt) 核对对象、LOD、Section、实例与贴图，按 [参数表](parameters.txt) 对齐静态开关、默认值、UV、通道和空间。
2. 对照 [技术原文](technical.txt) 和 [源码定位](source.txt) 核对每个 Custom 节点输入输出、编译条件、写入和读取。保留旧路径，以实际引擎版本为准。
3. 在本目录执行 `python -B reference.py` 复验数学例子。按 [回放步骤](replay.txt) 分离视角、光源和材质变量。逐灯检查合成前后结果。
4. 未通过时恢复原材质和开关，保留基线和异常区域。引擎资源位于完整资料包 `source-companions/solutions/rendering/Skin/sdf-painted-ggx/`。原文中的相对引用按该目录读取。取对应版本的原始文件，不混用其他目录中的历史实验。
5. 如需检查原始材料，在完整方案目录执行 `python -B verify.py --probe`，依赖 ffprobe。记录验证器输出，另核定目标平台着色器编译与实机结果。

## 证据和限制

历史钟楼 97° 的两种景别中，半身脸颊直接光由 3.0000 到 1.6230，近景显示由 251.37 到 246.29。两种量纲不能互换。

侧逆光限幅仍为实验，最终发白待复测。淡出函数有原始资产，内部节点未导出。

## 随包原始文本

- [reference.py](reference.py) · reference.py
- [technical.txt](technical.txt) · technical.md
- [parameters.txt](parameters.txt) · parameters.md
- [assets.txt](assets.txt) · assets.md
- [source.txt](source.txt) · source.md
- [replay.txt](replay.txt) · replay.md
- [node-01.hlsl](node-01.hlsl) · private/Custom/node-01.hlsl
- [node-02.hlsl](node-02.hlsl) · private/Custom/node-02.hlsl
- [node-03.hlsl](node-03.hlsl) · private/Custom/node-03.hlsl
- [node-04.hlsl](node-04.hlsl) · private/Custom/node-04.hlsl
- [ToonSkinShadow.ush](ToonSkinShadow.ush) · private/UE/project/Plugins/GameMaterials/Shaders/Materials/ToonSkinShadow.ush
- [SubstrateToonSkinBSDF.ush](SubstrateToonSkinBSDF.ush) · private/UE/engine/Engine/Shaders/Private/Substrate/SubstrateToonSkinBSDF.ush
- [SubstrateToonSkinFaceShadow.ush](SubstrateToonSkinFaceShadow.ush) · private/UE/engine/Engine/Shaders/Private/Substrate/SubstrateToonSkinFaceShadow.ush
- [SubstrateToonSkinSpecular.ush](SubstrateToonSkinSpecular.ush) · private/UE/engine/Engine/Shaders/Private/Substrate/SubstrateToonSkinSpecular.ush
- [SubstrateToonSkinViewOffset.ush](SubstrateToonSkinViewOffset.ush) · private/UE/engine/Engine/Shaders/Private/Substrate/SubstrateToonSkinViewOffset.ush
- [ToonSkinFaceIrradiance.usf](ToonSkinFaceIrradiance.usf) · private/UE/engine/Engine/Shaders/Private/Substrate/ToonSkinFaceIrradiance.usf
