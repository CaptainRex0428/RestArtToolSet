float3 totalRGB = 0.0f;
LightDirectionWS = 0.0f;
#if PIXELSHADER && GM_BASEPASS_FORWARD_LIGHT_ACCESS && FEATURE_LEVEL >= FEATURE_LEVEL_SM5
struct FEquivalentLight
{
    void Accumulate(float3 position, uint channels, uint eye, bool fromGrid, uint startIndex, uint count,
                    out float3 rgbSum, out float3 vectorSum, out float inverseRangeSum)
    {
        rgbSum = 0.0f;
        vectorSum = 0.0f;
        inverseRangeSum = 0.0f;
        FDirectionalLightData sun = GetDirectionalLightData();
        if (sun.HasDirectionalLight && (UnpackLightingChannelMask(sun.DirectionalLightSceneInfoExtraDataPacked) & channels) != 0u)
        {
            rgbSum = sun.DirectionalLightColor * sun.DirectionalLightDiffuseScale;
            vectorSum = sun.DirectionalLightDirection * Luminance(rgbSum);
        }
        LOOP
        for (uint i = 0; i < count; ++i)
        {
            uint index = fromGrid ? GetCulledLightDataGrid(startIndex + i) : i;
            FLocalLightData entry = GetLocalLightData(index, eye);
            if ((UnpackLightingChannelMask(entry) & channels) == 0u)
                continue;
            FDeferredLightData light = ConvertToDeferredLight(entry.Internal);
            if (!fromGrid && !light.bRadialLight)
                continue;
            float3 L = light.Direction;
            float attenuation = 1.0f;
            float inverseRange = 0.0f;
            if (light.bRadialLight)
            {
                float3 offset = light.TranslatedWorldPosition - position;
                float distanceSq = dot(offset, offset);
                inverseRange = rsqrt(max(distanceSq, 1.e-8f));
                L = offset * inverseRange;
                float radiusFractionSq = distanceSq * light.InvRadius * light.InvRadius;
                if (radiusFractionSq >= 1.0f)
                    continue;
                attenuation = light.bInverseSquared
                    ? Square(saturate(1.0f - Square(radiusFractionSq)))
                    : pow(saturate(1.0f - radiusFractionSq), light.FalloffExponent);
                if (light.bRectLight)
                {
                    float irradiance = GM_GetBasePassRectIrradiance(light, offset, L);
                    if (!(irradiance > 0.0f))
                        continue;
                    attenuation *= irradiance;
                }
                else if (light.bInverseSquared)
                {
                    attenuation /= 1.0f + distanceSq;
                }
                if (light.bSpotLight)
                    attenuation *= Square(saturate((dot(L, light.Direction) - light.SpotAngles.x) * light.SpotAngles.y));
            }
            float3 rgb = light.Color * (light.DiffuseScale * attenuation);
            rgbSum += rgb;
            float weight = Luminance(rgb);
            vectorSum += L * weight;
            inverseRangeSum += inverseRange * weight;
        }
    }
};
FEquivalentLight lights;
uint channels = GetPrimitive_LightingChannelMask_FromFlags(GetPrimitiveData(Parameters).Flags);
uint eye = GM_GetBasePassForwardEyeIndex(Parameters);
FCulledLightsGridHeader pixelCell = GetCulledLightsGridHeader(GM_GetForwardLightGridIndex(Parameters));
float3 pixel = GetTranslatedWorldPosition(Parameters);
float3 unusedVector;
float unusedInverseRange;
lights.Accumulate(pixel, channels, eye, true, pixelCell.DataStartIndex,
                  min(pixelCell.NumLights, GetMaxLightsPerCell()), totalRGB, unusedVector, unusedInverseRange);

float3 center = GetObjectTranslatedWorldPosition(Parameters);
float3 centerRGB, positionNumerator;
float positionDenominator;
// r.Forward.LightBuffer.Mode=1 packs all visible lights contiguously, including directionals.
uint count = GM_GetBasePassVisibleLightCount();
lights.Accumulate(center, channels, eye, false, 0u, count,
                  centerRGB, positionNumerator, positionDenominator);
// Relative homogeneous position (sum(w*L), sum(w/r)). Directional lights have zero inverse range.
// Keep the virtual emitter at least five bounds radii from the object center.
float minEmitterDistance = max(5.0f * GetPrimitiveData(Parameters).ObjectRadius, 1.e-4f);
positionDenominator = min(positionDenominator, length(positionNumerator) / minEmitterDistance);
float3 toEmitter = positionNumerator + (center - pixel) * positionDenominator;
float magnitude = length(toEmitter);
if (magnitude > max(1.e-8f, 1.e-6f * Luminance(centerRGB)))
    LightDirectionWS = toEmitter / magnitude;
#endif
LightIntensity = Luminance(totalRGB);
LightColor = LightIntensity > 0.0f ? totalRGB / max(LightIntensity, 1.e-20f) : 0.0f;
return totalRGB;
