float3 RightWS = TransformLocalVectorToWorld(Parameters, float3(1, 0, 0));
float3 UpWS = TransformLocalVectorToWorld(Parameters, float3(0, 0, 1));
float3 ForwardWS = TransformLocalVectorToWorld(Parameters, float3(0, 1, 0));
float2 Offset = ToonSkinSpecularViewOffset(RightWS, UpWS, ForwardWS, 0.03f, ViewStrength, min(MaxUVOffset, 0.01f));
return saturate(UV + float2(Offset.x, -Offset.y));
