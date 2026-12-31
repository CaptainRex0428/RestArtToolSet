# 发片的散射、背光透射与高光位移

TuringTA 私有 · v006 · 摘录沿用 v003 · 桌面 Substrate 延迟光照 · 会话 01a0c30a-7930-7870-a52f-716991d6edae。仅供获准的本机只读复核。项目定制片段保留原工程及 Epic Games 等原权利人的许可限制，缺少上下文，不可直接编译。

## 分开追踪三个控制量

1. 先检查 ToonHairCard 标志，再确认当前灯是否为径向灯。动态散射只改逐灯上下文副本。Fill 计入灯色、光函数、衰减、遮罩、镜面倍率和透射阴影。令 x = sat(1 − 0.43 Sun / max(Scatter × Fill, 10⁻⁶))，压缩因子取 min(0.40, x²/(x + 0.05))。太阳背光、正面补灯、发片内部、暗侧和太阳占比共同控制压缩。间接光仍用原始输入。下方 M 文件中的这个函数已在 HEAD，工作树差异在脸部逻辑。
2. 透射 TT 的角度窗口由发片法线控制。用 |N·V| 算边缘权重，再乘 smoothstep(0, 0.5, −V·L)。BacklitRange 为零时窗口关闭。BacklitRoughness 存入头部 R8，解码后交给直接光求值。零值复用主粗糙度，正值单独控制 TT 宽度项 Area + r²/2。投影、AO 和角度窗口仍会影响亮度。合成时先给总量乘普通可见度，再按差额恢复 TRT 和散射。
3. 历史高光控制把 HighlightShift 与 HighlightStagger 分开，范围均为 [−1,1]，零值为基准。前者正向移到发根，负向移到发梢。后者按束错位并受粗糙度限幅。会话 L32223 记录 R 与 TRT 同移，未提交。下方 Python 只证明历史接线意图。本机 dev 的 Plugins/GameMaterials/Shaders/Materials/HairPBR.ush 未找到 HairHighlightOffset，不能确认当前偏移公式或实例生效。

## 验证设计

会话 L30495、L31062 分别记录动态散射和 TT 的 62、33 组历史对照。重验时固定相机、光源和曝光，先关动态压缩比较局部散射，再固定窗口扫 TT 粗糙度，最后单独扫两项偏移并追踪 R、TRT 峰位和 TT 峰宽。缺少分量图时，屏幕亮度只能支持外观比较。发丝模型、移动端与环境光另验。

## 工作树摘录

行号从 1 开始。SHA-256 覆盖原文件全部字节。提交号给出仓库基线，忽略项只以本机哈希为准。

**unrealengine** · `Engine/Shaders/Private/Substrate/SubstrateDeferredLighting.ush` · M Engine/Shaders/Private/Substrate/SubstrateDeferredLighting.ush · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `911e1b659887bbe33c6776195ad111f24fb3d8185ed34876972e2ce093529981`

L97–97

```hlsl
	if (BSDF_GETISTOONHAIRCARD(Context.BSDF) && LightData.bRadialLight && Substrate.ToonHairCardAdaptiveScatter > 0.0f)
```

L113–119

```hlsl
		const float Scatter = HAIR_SCATTER(Context.BSDF);
		const float Excess = saturate(1.0f - 0.43f * Sun / max(Scatter * Fill, 1.e-6f));
		const float Reduction = min(0.40f, Excess * Excess / (Excess + 0.05f));
		const float SunWeight = smoothstep(0.31f, 0.45f, Sun / max(Sun + Fill, 1.e-6f));

		// Only the per-light BSDF copy feeds Kajiya-Kay here. Keep the authored scatter for indirect lighting.
		HAIR_SCATTER(Context.BSDF) *= 1.0f - Substrate.ToonHairCardAdaptiveScatter * Backlight * FrontFill * Interior * DarkSide * Reduction * SunWeight;
```

**unrealengine** · `Engine/Shaders/Private/Substrate/Substrate.ush` · clean · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `871d486ee0a50e9f09067df3430880c70a61b1526895d36c9c32d3112676f6c0`

L2087–2087

```hlsl
	HAIR_BACKLITROUGHNESS(SubstrateData.InlinedBSDF) = saturate(BacklitRoughness);
```

L2096–2098

```hlsl
	return BSDF_GETISTOONHAIRCARD(BSDF)
		? HEADER_HAIR_TOONHAIRCARD_MASK | (PackR8(HAIR_BACKLITROUGHNESS(BSDF)) << HEADER_HAIR_BACKLIT_ROUGHNESS_SHIFT)
		: 0u;
```

L5664–5664

```hlsl
			HAIR_BACKLITROUGHNESS(OutBSDF) = UnpackR8(Data0 >> HEADER_HAIR_BACKLIT_ROUGHNESS_SHIFT);
```

**unrealengine** · `Engine/Shaders/Private/Substrate/SubstrateEvaluation.ush` · clean · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `2cd21142317640e38a14c368ac6a79d6e428816da3fe31b7297b413d8de4535b`

L1325–1325

```hlsl
				Sample.SpecularPathValue = SubstrateToonHairCardEvaluateDirect(GBuffer, BSDFContext.L, BSDFContext.V, BSDFContext.N, ToonWorldNormal, HAIR_SHADOWINTENSITY(BSDFContext.BSDF), ShadowTerms.TransmissionShadow, HairTransmittance, BacklitEnabled, Area, Random, HAIR_BACKLITRANGE(BSDFContext.BSDF), HAIR_AMBIENTOCCLUSION(BSDFContext.BSDF), HAIR_BACKLITROUGHNESS(BSDFContext.BSDF));
```

**unrealengine** · `Engine/Shaders/Private/Substrate/SubstrateToonHairCardBSDF.ush` · clean · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `cd88e70ae36d1e3aae066813b76a39e9d0ff29764bd463c8f6960829e800a728`

L28–33

```hlsl
	const float AbsNoV = saturate(abs(dot(WorldNormal, V)));
	const float EdgeWidth = saturate(BacklitRange);
	const float SafeEdgeWidth = max(EdgeWidth, 1e-4f);
	const float ViewEdge = EdgeWidth > 0.0f ? 1.0f - smoothstep(0.3f * SafeEdgeWidth, SafeEdgeWidth, AbsNoV) : 0.0f;
	const float BackLight = smoothstep(0.0f, 0.5f, -dot(V, L));
	const float TTVisibility = ViewEdge * BackLight;
```

L41–43

```hlsl
	const float3 HairLighting = HairShadingWithComponents(GBuffer, L, V, Tangent, Shadow, Transmittance, ToonBacklit, Area, Random, TRT, Scatter, 1.0f, ToonBacklit, TTVisibility, BacklitRoughness);
	// Restore each component only up to its own visibility; AO and actual light shadows remain intact.
	return HairLighting * CombinedVisibility + TRT * (AOVisibility - CombinedVisibility) + Scatter * (ScatterVisibility - CombinedVisibility);
```

**unrealengine** · `Engine/Shaders/Private/HairBsdf.ush` · clean · HEAD `44b3202566efd0fcc8d1168c4ed6a8292034fefd`

SHA-256 `15ac7cbdef6b36ea4aa795defcf3a9802b528b309af22e1330a6dd21ae64a744`

L321–321

```hlsl
	const float TTRoughness = BacklitRoughness > 0.0f ? clamp(BacklitRoughness, 1.0f / 255.0f, 1.0f) : ClampedRoughness;
```

L325–325

```hlsl
		Area + Pow2(TTRoughness) / 2,
```

**dev** · `Saved/Codex/MaterialJobs/hair-highlight-controls-20261222/gpu2/step01.py` · !! Saved/ · HEAD `45bf4e826932fbcf32f7e55ff5281e81f782f859`

SHA-256 `e3ba6d4f0a03eef5e315776bcf8907ac22f7d7d20a2d5d6d8aa25cfdc7419547`

L144–144

```python
names=('HighlightShift','HighlightStagger')
```

L148–148

```python
customcall='return HairHighlightOffset(AttrTex, AttrTexSampler, Coord, Roughness, HighlightShift, HighlightStagger);'
```

L156–156

```python
    return dict(Coord=es[original['Coord']],AttrTex=es[original['AttrTex']],Roughness=getpar('Roughness'),HighlightShift=getpar(names[0]),HighlightStagger=getpar(names[1]))
```

## 历史源码 · 已不在当前工作树

仅供比对，不能独立编译。HairPBR.ush 历史差异块 @@ -78,6 +78,26 @@，会话 L31881，turn 01a29c5d-5e94-7a82-a511-795708364714，exec-943bab66-1d7a-4d2e-9800-31160835f836。无对应已提交版本证据。下列新增行去掉差异标记，以 LF 连接、末尾无换行的 SHA-256 为 `c2861ce4832bcff5e98075c8bd0560accc0fa9032b37dd85ee3f6fc306791f67`。

整体位移上限为 0.12。错位开启时，用纹理宽度选取约 64 像素尺度的绿色通道，在 0.20 到 0.58 间映射出双向遮罩。每束的错位幅度不超过 min(0.02, 0.6 × 饱和粗糙度²)。发根朝向的切线约定决定返回值的负号。

```hlsl
float HairHighlightOffset(Texture2D AttrTex, SamplerState AttrTexSampler, float2 Coord,
    float Roughness, float HighlightShift, float HighlightStagger)
{
    float Offset = 0.12f * clamp(HighlightShift, -1.0f, 1.0f);
    BRANCH
    if (HighlightStagger != 0.0f)
    {
        // Sample bundles at a consistent UV scale across texture streaming and per-asset LOD bias.
        uint Width, Height;
        AttrTex.GetDimensions(Width, Height);
        float Mip = max(log2(float(Width)) - 6.0f, 0.0f);
        float Bundle = Texture2DSampleLevel(AttrTex, AttrTexSampler, Coord, Mip).g;
        float Mask = 2.0f * smoothstep(0.20f, 0.58f, Bundle) - 1.0f;
        float Limit = min(0.02f, 0.6f * Pow2(saturate(Roughness)));
        Offset += Limit * clamp(HighlightStagger, -1.0f, 1.0f) * Mask;
    }
    // Positive artist values move the band toward the roots on root-facing tangents.
    return -Offset;
}
```

同一会话 L32214，exec-abda4227-5d1c-48d1-a24f-dd1f0f3f6f02，历史 Engine/Shaders/Private/HairBsdf.ush 的 L336、L385 分别消费 R、TRT 位移。两行不相邻，哈希口径同上，`b8a2ecc359bdb15408a68c892c4a25446c81dad780cfac0613157b2588481922`。当前 HEAD 的函数没有该入参。

```hlsl
		float Mp = Hair_g(B[0] * BScale, SinThetaL + SinThetaV - (ShiftR + HighlightOffset), HairTransmittance.bClampBSDFValue);
		float Mp = Hair_g( B[2], SinThetaL + SinThetaV - (Alpha[2] + HighlightOffset), HairTransmittance.bClampBSDFValue);
```
