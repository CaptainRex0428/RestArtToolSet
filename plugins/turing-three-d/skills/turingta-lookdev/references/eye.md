# 眼部折射、图案高光与逐灯响应

**版本提示**　原文保留旧实现。转头时虹膜漂移或出现 EyeReferencePosition 输入，请先读新旧配对表（配套资料 portable/eye-frame/README.md），再按参考坐标方法（另查授权技能 turingta-payload · toon-eye-frame）检查。

TuringTA 私有 · v006 · 摘录沿用 v003 · 桌面 Substrate 延迟光照 · 会话 01a0c30b-65d7-7580-a70f-6e213c07a237。仅供获准的本机只读复核。项目定制片段保留原工程及 Epic Games 等原权利人的许可限制，缺少上下文，不可直接编译。

## 坐标与层次

固定眼球朝向，再沿 EyeNPR.ush 的输入查到实际材质连线。原 UV 供表面高光采样。中心坐标加深度折射偏移后旋转 −90°，缩放 0.5 再加 0.5。重采样的红通道给出虹膜半径，极角来自折射坐标。虹膜内阴影乘到底色，眼球遮挡在最终出口生效。不要用到屏幕圆心的距离代替属性图。

## 从作者输出到灯光

把内层引导、假高光和假灯的和记作 A，表面色与透明度的乘积记作 S。反射仅补正差 max(反射预乘色 − EyeColor, 0)。镜面出口为三者之和再乘眼球可见性。颜色出口另有 0.2 混合。核实材质确实将镜面出口接到 ToonEye，才能把这两段程序连成同一条路径。

ToonEye 把非负 RGB 暂存在 VGPRs[5].xyz，延迟解码读取 R11G11B10F。实际逐灯响应还乘表面阴影、带下限的 NoL、衰减、配置强度和灯光衰减色。矩形光重算照度，球形光按视地平线修正。下限不能抵消全遮挡。

## 验证设计

固定曝光，分别绕眼移动视点和固定视点转灯。先核对原 UV 与折射 UV 的采样位置，再比材质出口、量化后 RGB 和单灯积分。把表面透明度归零只应去掉对应层及它对反射差值的影响。未回读实例时不推断实际通道绑定。不能把该响应外推到路径追踪。

## 工作树摘录

行号从 1 开始。SHA-256 覆盖原文件全部字节。提交号给出仓库基线，忽略项只以本机哈希为准。

**dev** · `Plugins/GameMaterials/Shaders/Materials/EyeNPR.ush` · !! Plugins/GameMaterials/Shaders/ · HEAD `45bf4e826932fbcf32f7e55ff5281e81f782f859`

SHA-256 `c74b10d2db80ec4d1875e31bfdb26bad6c9baef0886a4e930a719b08d8c883b3`

L321–322

```hlsl
    float2 RefractUVs = RefractOffset(MaterialParameters, refractIndex, Attr.r, depthCurveExponent, depthLocalScale) + CenterUVs;
    RefractUVs = Rotate2D(RefractUVs,radians(-90)) * 0.5 + 0.5;
```

L331–332

```hlsl
    float IrisRadius = saturate(AttrRefract.r);
    float2 PolarUVs = float2(PolarUV(RefractUVs * 2 - 1).y, IrisRadius);
```

L445–458

```hlsl
    float3 AdditiveSpecular = InnerSpecularGuide * AlbedoBrightness
                            + FakeHighlight
                            + FakeLight;
    float3 SurfaceSpecular = SurfaceHighlight.rgb * SurfaceHighlight.a;
    float3 BaseEyeColor = Albedo * IrisShadowVisibility;
    float3 EyeColor = lerp(BaseEyeColor, SurfaceHighlight.rgb, SurfaceHighlight.a)
                    + AdditiveSpecular;

    float3 ReflectionColor = Reflection.rgb * Reflection.a;
    float3 ReflectionSpecular = max(ReflectionColor - EyeColor, 0.f);

    Specular = (AdditiveSpecular + SurfaceSpecular + ReflectionSpecular) * EyeShadowVisibility;

    return lerp(BaseEyeColor, max(ReflectionColor, EyeColor), 0.2f) * EyeShadowVisibility;
```

**unrealengine** · `Engine/Shaders/Private/Substrate/Substrate.ush` · clean · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `871d486ee0a50e9f09067df3430880c70a61b1526895d36c9c32d3112676f6c0`

L1999–1999

```hlsl
	TOONEYE_SPECULAR(SubstrateData.InlinedBSDF) = max(Specular, 0.0f);
```

L5533–5533

```hlsl
			TOONEYE_SPECULAR(OutBSDF) = UnpackR11G11B10F(SubstrateLoadUint1(SubstrateBuffer, SubstrateAddressing));
```

**unrealengine** · `Engine/Shaders/Private/Substrate/SubstrateEvaluation.ush` · clean · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `2cd21142317640e38a14c368ac6a79d6e428816da3fe31b7297b413d8de4535b`

L997–1006

```hlsl
			if (BSDF_GETISTOONEYE(BSDFContext.BSDF))
			{
				const FToonProfileEyeSettings ToonEyeSettings = GetToonProfileEyeSettings(SLABTOON_PROFILEID(BSDFContext.BSDF));
				Sample.IntegratedSpecularValue = ToonEyeEvaluateDirectSpecular(
					TOONEYE_SPECULAR(BSDFContext.BSDF),
					BSDFContext.N,
					AreaLight,
					ShadowTerms.SurfaceShadow,
					ToonEyeSettings.SpecularNoLMin,
					ToonEyeSettings.SpecularScale);
```

**unrealengine** · `Engine/Shaders/Private/Substrate/SubstrateToonEyeBSDF.ush` · clean · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `71c16647928f8afe3ed3c2c9f2b5bb1f2459c62fc16bcfd23505e3224899bf2d`

L56–63

```hlsl
	const float SpecularNoL = max(saturate(NoL), SpecularNoLMin);

	return max(AuthoredSpecular, 0.0f)
		* saturate(SurfaceShadow)
		* SpecularNoL
		* max(Falloff, 0.0f)
		* max(SpecularScale, 0.0f)
		* AreaLight.FalloffColor;
```

配套资料指 SeaSun-SDC-Game 的独立证据包。未取得对应版本时按本文重新取证，保留待验项。
