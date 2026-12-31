# EYE-003 · 蒙皮参考帧眼球折射

转头时让虹膜稳定地留在眼球内，保留深度感和可控的手绘亮点。表面直接高光跟随真实光源与遮挡。

原始方案编号 `rendering.eye.pre-skin-refraction`。SeaSun-SDC-Game · 定制 UE 5.8.4 · 44b3202566ef。

## 数据流

```mermaid
flowchart TD
    N0["眼球 UV0 和蒙皮前位置"] --> N1
    N1["导数构造参考基与世界基"] --> N2
    N2["视线变换和有界虹膜折射"] --> N3
    N3["眼白遮罩、内光和手绘亮点"] --> N4
    N4["ToonEye 逐灯镜面和可见性"]
```

## 渲染目标和验收

|特性|目标画面|通过条件|检查方法|
|---|---|---|---|
|蒙皮前与世界空间双参考帧|转身时纹理跟随眼球|相同相对视角下虹膜不滑动，眼白边界没有突跳。|先对齐角色正面和整体旋转 91° 的镜头，再看真实骨骼动画的五个时刻。|
|有界折射与掠射角回退|侧面保留虹膜深度|视差不跨出约定 UV 边界，退化时能定位无效方向。|单独归零深度，与原深度比较。检查 q≤0 和 UV 边缘。|
|手绘层与逐灯镜面双输出|眼白、内光与亮点可分开调节|全遮挡时直接镜面为零，作者底色仍可保留笔触。|分别隔离 Custom 默认输出、输出 1 和整眼遮罩，固定曝光。|

## 迁移顺序

1. 按 [资产表](assets.txt) 核对对象、LOD、Section、实例与贴图，按 [参数表](parameters.txt) 对齐静态开关、默认值、UV、通道和空间。
2. 对照 [技术原文](technical.txt) 和 [源码定位](source.txt) 核对每个 Custom 节点输入输出、编译条件、写入和读取。保留旧路径，以实际引擎版本为准。
3. 在本目录执行 `python -B reference.py` 复验数学例子。按 [回放步骤](replay.txt) 分离视角、光源和材质变量。逐灯检查合成前后结果。
4. 未通过时恢复原材质和开关，保留基线和异常区域。引擎资源位于完整资料包 `source-companions/solutions/rendering/Eye/pre-skin-refraction/`。原文中的相对引用按该目录读取。取对应版本的原始文件，不混用其他目录中的历史实验。
5. 如需检查原始材料，在完整方案目录执行 `python -B verify.py --probe`，依赖 ffprobe。记录验证器输出，另核定目标平台着色器编译与实机结果。

## 证据和限制

历史 Role001 同相对视角眼区平均绝对误差 41.4512 → 0.0230。沿用历史遮罩统计，动作图逐张核对摘要。自然转头画面不要求逐帧相同。

图集内部边界和非均匀蒙皮需要另验。最终保存版未重新拍摄。

## 随包原始文本

- [reference.py](reference.py) · reference.py
- [technical.txt](technical.txt) · technical.md
- [parameters.txt](parameters.txt) · parameters.md
- [assets.txt](assets.txt) · assets.md
- [source.txt](source.txt) · source.md
- [replay.txt](replay.txt) · replay.md
- [node-01.hlsl](node-01.hlsl) · private/Custom/node-01.hlsl
- [node-02.hlsl](node-02.hlsl) · private/Custom/node-02.hlsl
- [EyeNPR.ush](EyeNPR.ush) · private/UE/project/Plugins/GameMaterials/Shaders/Materials/EyeNPR.ush
- [SubstrateToonEyeBSDF.ush](SubstrateToonEyeBSDF.ush) · private/UE/engine/Engine/Shaders/Private/Substrate/SubstrateToonEyeBSDF.ush
- [ParallaxMappingFormTexture.ush](ParallaxMappingFormTexture.ush) · private/UE/project/Plugins/GameMaterials/Shaders/ParallaxMapping/ParallaxMappingFormTexture.ush
- [PathTracingSubstrateToonEye.ush](PathTracingSubstrateToonEye.ush) · private/UE/engine/Engine/Shaders/Private/PathTracing/Material/PathTracingSubstrateToonEye.ush
- [profile.txt](profile.txt) · profile.md
- [roles.txt](roles.txt) · roles.md
- [versions.txt](versions.txt) · versions.md
