# 角色分组、分区投影与多灯能量

TuringTA 私有 · v006 · 摘录沿用 v003 · 桌面 Substrate 延迟光照 · 会话 01a143c4-aced-7521-bf48-bb872931dd99。仅供获准的本机只读复核。项目定制片段保留原工程及 Epic Games 等原权利人的许可限制，缺少上下文，不可直接编译。

## 从输入分层到投影配对

先在同一姿态下拆出 UV0 脸部方向遮罩、连续受光法线、Renderer 几何阴影和 UV1 手绘高光。方向遮罩决定图案分界，连续法线控制明暗渐变。手绘高光要核对 UV1 是否实际存在及采样节点是否使用它。会话 L24035 的临时 UV1 副本不能证明正式资产具备该通道。

以附件根归组，建立接收对象到 ToonShadowGroup 的映射，再按灯、接收对象和 LOD 解析 Section。检查投射分区排除、矩形光替换和 Inset 独立阴影是否同时生效。记录同角色与跨角色配对，不能仅凭同一材质或骨架推断同组。屏幕投影和 Inset 的实际路径要分别有证据。

同分区的屏幕投影使用接收平面修正后的深度差，在 0.02 到 0.1 间平滑过渡。跨分区且启用深度顺序时改用反向深度差和平面修正上限 2。抖动阈值把过渡覆盖率写成单比特选择。对照相邻帧时先消除覆盖波动的干扰。

## 暗侧合成

开启脸部辐照度且暗侧标志成立时，各灯的非负 RGB 贡献记作 e，方向投影记作 p。写入两张目标 T = Σe，R = Σ[e × (1 − clamp(p,−1,1))]。合成逐通道取 min(T,R)，保留次表面分流标志。等强反向两灯的投影相消，R = T。先对各灯截断正投影会丢掉这项抵消。亮侧主光限制见[面部权重](skin.md)，不能将其再乘到合成结果上。

## 验证设计

固定曝光与后处理，依次查看单灯、反向双灯、侧光和跨角色遮挡。先比阴影覆盖，再读 T、R 和合成前后的线性 RGB。若更换 Section 后仅一个角色变化，继续检查配对索引与原生投影替换。实际走哪条路径、耗时多少、画面是否达标，都需要运行证据。M 文件中的累计段与 HEAD 一致，行号受前面新增的侧光逻辑影响。

## 工作树摘录

行号从 1 开始。SHA-256 覆盖原文件全部字节。提交号给出仓库基线，忽略项只以本机哈希为准。

**unrealengine** · `Engine/Source/Runtime/Renderer/Private/ShadowSetup.cpp` · clean · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `dfe3eb35939ef739774f8b578d24d4ac031539e9ef74ab60630da97476de5c8c`

L3894–3902

```cpp
	const auto GetToonGroupRoot = [&](FPrimitiveSceneInfo* Primitive)
	{
		FPrimitiveSceneInfo* Root = GetGroupRoot(Primitive);
		if (FPrimitiveSceneInfo* const* Attached = AttachedRoots.Find(Root))
		{
			return *Attached;
		}
		return Root;
	};
```

L3904–3910

```cpp
	ResolveToonShadowGroups(*this, GetToonGroupRoot, ToonShadowGroups);
	TMap<const FPrimitiveSceneInfo*, FToonShadowGroup*, SceneRenderingSetAllocator> ToonShadowGroupsByReceiver;
	for (FToonShadowGroup& Group : ToonShadowGroups)
	{
		for (const FPrimitiveSceneInfo* Receiver : Group.Receivers)
		{
			ToonShadowGroupsByReceiver.Add(Receiver, &Group);
```

L4031–4032

```cpp
					Section.bReceiveToonShadows &= bReplaceToonCasterShadows && (!SkinSections || SkinSections->Contains(Section.SectionIndex));
					if (bRectLightSkinReplacement && Section.bReceiveToonShadows && Section.ExcludedSourceSection == INDEX_NONE)
```

**unrealengine** · `Engine/Shaders/Private/ToonShadowProjection.usf` · clean · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `e3cc6d43ff9fe7eeadb18a0b7b8d6e6aedb5232d8420af1bfc1827ebd4356d28`

L76–77

```hlsl
	const bool SameSection = ToonShadowSectionParameter != 0.0f;
	if (SameSection || ToonShadowProjection.DepthOrder != 0u)
```

L84–89

```hlsl
		float PlaneDelta = dot(-PixelOffset, Gradient);
		float Coverage = SameSection ? smoothstep(0.02f, 0.1f, ReceiverDepth + min(PlaneDelta, 0.0f) - CasterDepth)
			: 1.0f - smoothstep(0.0f, 1.0f, CasterDepth - ReceiverDepth - clamp(PlaneDelta, 0.0f, 2.0f));
		// Stencil stores one coverage bit. Dither only the narrow depth transition.
		float Threshold = frac(dot(floor(SvPosition.xy), float2(0.754877666f, 0.569840296f)));
		clip(Coverage - max(Threshold, 1e-5f));
```

**unrealengine** · `Engine/Shaders/Private/Substrate/SubstrateDeferredLighting.ush` · M Engine/Shaders/Private/Substrate/SubstrateDeferredLighting.ush · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `911e1b659887bbe33c6776195ad111f24fb3d8185ed34876972e2ce093529981`

L237–243

```hlsl
	#if TOONSKIN_FACE_IRRADIANCE
		if (bFaceIrradiance && (BSDF.ToonSkinEquivalentLight.x & TOONSKIN_FACE_DIFFUSE_SHADOW) != 0u)
		{
			const float3 Energy = max(0.0f, BSDFEvaluate.ToonSkinFaceShadowDiffuse * LightData.DiffuseScale * CommonMultiplier);
			// Accumulate T and T-P in non-negative targets. Opposing lights must cancel before clamping P.
			SubstrateLighting.ToonSkinFaceTotal += float4(Energy, BSDFEvaluate.bPostProcessSubsurface ? 1.0f : 0.0f);
			SubstrateLighting.ToonSkinFaceResidual += Energy * (1.0f - clamp(FaceProjection, -1.0f, 1.0f));
```

**unrealengine** · `Engine/Shaders/Private/Substrate/ToonSkinFaceIrradiance.usf` · clean · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `8420ca8d0edf3b7164eed9ac003b114ed42879568632a7fbe927f1486bf06770`

L17–20

```hlsl
	// Clamp the signed directional moment only after all lights have contributed.
	const float3 Diffuse = min(Total.rgb, FaceResidual.Load(Address));
	FLightAccumulator Light = (FLightAccumulator)0;
	LightAccumulator_AddSplit(Light, Diffuse, 0.0f, Diffuse, 1.0f, Total.a > 0.0f);
```
