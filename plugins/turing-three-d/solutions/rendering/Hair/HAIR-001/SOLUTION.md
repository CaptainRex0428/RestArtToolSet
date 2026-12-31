# HAIR-001 · 发片分层反射与透射

保留顺着发束的高光和逆光透光感，控制发片内部泛白与暗纹，让刘海在脸上只产生预期的投影。

原始方案编号 `rendering.hair.card-r-tt-trt`。SeaSun-SDC-Game · 定制 UE 5.8.4 · 44b3202566ef。

## 数据流

```mermaid
flowchart TD
    N0["发片与纤维切线"] --> N1
    N1["UV0、UV1 和遮蔽"] --> N2
    N2["R、TT、TRT 分层"] --> N3
    N3["补光散射与逐灯可见性"] --> N4
    N4["Section 投影和最终合成"]
```

## 渲染目标和验收

|特性|目标画面|通过条件|检查方法|
|---|---|---|---|
|R / TT / TRT 分量与独立透射粗糙度|改变透光带宽度，保留原有表面高光|基础粗糙度固定时，独立控制只改变 TT 的宽度项。|固定主光 +5°，比较跟随基础值与 0.32，核对 R8 回读。|
|双 UV 遮蔽与局部补光散射|逆光保留发束层次，减少大面积发白|AO 不重复变暗，正面补光不把鬓角冲成亮块。|分别检查直接光与环境光，单改 AO、Scatter，再比较背光与正光。|
|按灯和 Section 处理刘海投影|保留发投脸，避免同源重复暗边|发片仍能投向脸，排除指定自投后外部遮挡仍有效。|记录 LOD、角色组和投射段，以单灯、双灯和 A/B/A′ 核对。|

## 迁移顺序

1. 按 [资产表](assets.txt) 核对对象、LOD、Section、实例与贴图，按 [参数表](parameters.txt) 对齐静态开关、默认值、UV、通道和空间。
2. 对照 [技术原文](technical.txt) 和 [源码定位](source.txt) 核对每个 Custom 节点输入输出、编译条件、写入和读取。保留旧路径，以实际引擎版本为准。
3. 在本目录执行 `python -B reference.py` 复验数学例子。按 [回放步骤](replay.txt) 分离视角、光源和材质变量。逐灯检查合成前后结果。
4. 未通过时恢复原材质和开关，保留基线和异常区域。引擎资源位于完整资料包 `source-companions/solutions/rendering/Hair/card-r-tt-trt/`。原文中的相对引用按该目录读取。取对应版本的原始文件，不混用其他目录中的历史实验。
5. 如需检查原始材料，在完整方案目录执行 `python -B verify.py --probe`，依赖 ffprobe。记录验证器输出，另核定目标平台着色器编译与实机结果。

## 证据和限制

历史右侧发束采样区的 8 位亮度由 127.44 到 148.69。该读数只描述局部显示变化，不作为跨项目亮度目标。

适用于发片。帽檐亮边仍需带帽复测，发束偏移属于实验。

## 随包原始文本

- [reference.py](reference.py) · reference.py
- [technical.txt](technical.txt) · technical.md
- [parameters.txt](parameters.txt) · parameters.md
- [assets.txt](assets.txt) · assets.md
- [source.txt](source.txt) · source.md
- [replay.txt](replay.txt) · replay.md
- [node-01.hlsl](node-01.hlsl) · private/Custom/node-01.hlsl
- [HairPBR.ush](HairPBR.ush) · private/UE/project/Plugins/GameMaterials/Shaders/Materials/HairPBR.ush
- [SubstrateToonHairCardBSDF.ush](SubstrateToonHairCardBSDF.ush) · private/UE/engine/Engine/Shaders/Private/Substrate/SubstrateToonHairCardBSDF.ush
- [HairBsdf.ush](HairBsdf.ush) · private/UE/engine/Engine/Shaders/Private/HairBsdf.ush
- [PathTracingToonHairCard.ush](PathTracingToonHairCard.ush) · private/UE/engine/Engine/Shaders/Private/PathTracing/Material/PathTracingToonHairCard.ush
- [shadow.txt](shadow.txt) · shadow.md
- [backlight.txt](backlight.txt) · backlight.md
- [profile.txt](profile.txt) · profile.md
- [roles.txt](roles.txt) · roles.md
- [versions.txt](versions.txt) · versions.md
