# 面部分界、逆光补光与侧光约束

TuringTA 私有 · v006 · 摘录沿用 v003 · 桌面 Substrate 延迟光照 · 会话 01a0c309-cb14-7050-9253-cc746955f37e。仅供获准的本机只读复核。项目定制片段保留原工程及 Epic Games 等原权利人的许可限制，缺少上下文，不可直接编译。

## 先固定分界

按 toonskin-substrate/08-face-backlight.md 的作者约定，方向图四点解码插值后归一化，切线空间转世界空间。主灯与等效光分别取水平方向并按固定 45° 仰角判侧。先核对方向图、头部局部轴与左右约定。亮区面积和区内亮度分开量。下文只调光照权重。

## 解码与权重

检查 TOONSKIN_FACE_FORWARD 标志。该位成立且满足 ToonSkin 条件时，Payload 承载压缩面朝向，普通 TOON_PAYLOAD 清零。记解码朝向为 F，等效光方向为 E，当前灯为 L。投影 p = E·L 独立保留。逆光程度 b = smoothstep(0,1,−F·E)，先把 p 向 F·L 插值，再按 (结果 + 0.5)/2.25 饱和。完全正对时 Wrap 为 2/3，侧向为 2/9。这只是权重，最终亮度还取决于灯光和遮挡。

## 主光限制与复验

HEAD 已有逆光过渡。M 工作树新增主光侧向限制和对应调用参数。只有主光漫反射倍率为正且亮侧标志成立才继续。用遮挡前的总照度和太阳照度估计补光比例。水平夹角余弦加 0.5 与该比例取较大值，再除 1.5 饱和作为上限。最多以 0.75 权重向受限值靠近，近垂直方向逐渐退出。逐灯阴影另算一次。

固定分界对照正、侧、逆光，再加一盏正面补灯，记录原投影、Wrap、受限值和阴影后漫反射。分别检查标志关闭和垂直极限。不能用旧分支实测证明这段未提交改动。暗面多灯合成另查[角色投影](lighting.md)。

## 工作树摘录

行号从 1 开始。SHA-256 覆盖原文件全部字节。提交号给出仓库基线，忽略项只以本机哈希为准。

**unrealengine** · `Engine/Shaders/Private/Substrate/Substrate.ush` · clean · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `871d486ee0a50e9f09067df3430880c70a61b1526895d36c9c32d3112676f6c0`

L5587–5592

```hlsl
			const uint Payload = SubstrateLoadUint1(SubstrateBuffer, SubstrateAddressing);
			const bool bFaceForward = BSDF_GETISTOONSKIN(OutBSDF) && (OutBSDF.ToonSkinEquivalentLight.x & TOONSKIN_FACE_FORWARD) != 0u;
			TOON_PAYLOAD(OutBSDF) = bFaceForward ? 0u : Payload;
			#if TOONSKIN_FACE_IRRADIANCE
			OutBSDF.ToonSkinFaceForward = bFaceForward ? Payload : 0u;
			#endif
```

**unrealengine** · `Engine/Shaders/Private/Substrate/SubstrateDeferredLighting.ush` · M Engine/Shaders/Private/Substrate/SubstrateDeferredLighting.ush · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `911e1b659887bbe33c6776195ad111f24fb3d8185ed34876972e2ce093529981`

L63–74

```hlsl
	const float3 EquivalentDirectionWS = SubstrateGetToonSkinEquivalentLightDirectionWS(BSDF);
	const float3 FaceForwardWS = SubstrateUnpackNormal24(BSDF.ToonSkinFaceForward);
	const float FaceWrap = 0.5f;
	Projection = dot(EquivalentDirectionWS, LightDirectionWS);
	// Restore frontal fill gradually across the rear hemisphere without moving the SDF terminator.
	const float Backlight = smoothstep(0.0f, 1.0f, -dot(FaceForwardWS, EquivalentDirectionWS));
	const float FaceNoL = lerp(Projection, dot(FaceForwardWS, LightDirectionWS), Backlight);
	const float WrappedNoL = saturate((FaceNoL + FaceWrap) / Square(1.0f + FaceWrap));
	if (MainLightDiffuseScale <= 0.0f || (BSDF.ToonSkinEquivalentLight.x & TOONSKIN_FACE_DIFFUSE_LIT) == 0u)
	{
		return WrappedNoL;
	}
```

L77–87

```hlsl
	const float Sun = Luminance(View.AtmosphereLightIlluminanceOnGroundPostTransmittance[0].rgb) * MainLightDiffuseScale;
	const float Total = Luminance(SubstrateGetToonSkinEquivalentLightRGB(BSDF));
	const float FillToSun = Total > 0.0f && Sun > 0.0f ? saturate((Total - Sun) / max(Sun, 1.0e-6f)) : 1.0f;

	// Fade out near vertical directions where azimuth is unstable.
	const float HorizontalLengthSq = dot(FaceForwardWS.xy, FaceForwardWS.xy) * dot(LightDirectionWS.xy, LightDirectionWS.xy);
	const float AzimuthCos = dot(FaceForwardWS.xy, LightDirectionWS.xy) * rsqrt(max(HorizontalLengthSq, 1.0e-6f));
	// Protect up to the peak wrapped response of the fill when the sun is already grazing the face.
	const float SunLimit = saturate(max(AzimuthCos + FaceWrap, FillToSun) / (1.0f + FaceWrap));
	const float Strength = 0.75f * smoothstep(0.0f, 0.25f, HorizontalLengthSq);
	return lerp(WrappedNoL, min(WrappedNoL, SunLimit), Strength);
```

L210–210

```hlsl
				Settings.ToonSkinFaceNoL = ToonSkinWrappedFaceNoL(BSDF, AreaLight.DiffuseL, Settings.bToonSkinMainLight ? LightData.DiffuseScale : 0.0f, FaceProjection);
```
