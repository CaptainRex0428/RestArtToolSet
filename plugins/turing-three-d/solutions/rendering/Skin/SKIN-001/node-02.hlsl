struct FToonSkinNormal
{
    float3 UnitOr(float3 value, float3 fallback)
    {
        float lengthSq = dot(value, value);
        return lengthSq > 1.0e-8f ? value * rsqrt(lengthSq) : fallback;
    }

    float3 Decode(Texture2D tex, int2 pixel)
    {
        return UnpackNormalMap(tex.Load(int3(pixel, 0))).xyz;
    }

    float3 ReadFaceDirection(Texture2D tex, float2 uv)
    {
        uint width, height;
        tex.GetDimensions(width, height);
        int2 last = int2(width, height) - 1;
        precise float2 pos = saturate(uv) * float2(width, height) - 0.5f;
        int2 cell = int2(floor(pos));
        precise float2 f = pos - float2(cell);
        int2 lo = clamp(cell, 0, last);
        int2 hi = clamp(cell + 1, 0, last);
        precise float3 top = lerp(Decode(tex, lo), Decode(tex, int2(hi.x, lo.y)), f.x);
        precise float3 bottom = lerp(Decode(tex, int2(lo.x, hi.y)), Decode(tex, hi), f.x);
        return UnitOr(lerp(top, bottom, f.y), float3(0, 0, 1));
    }
};

FToonSkinNormal field;
float3 vertexWS = field.UnitOr(VertexNormal, float3(0, 0, 1));
float3 n = field.ReadFaceDirection(NormalMap, UV);
// The map stores character right, up, front along local -X, +Z, +Y.
float3x3 normalToWorld = transpose(DFToFloat3x3(GetPrimitiveData(Parameters).WorldToLocal));
float3 faceWS = field.UnitOr(mul(float3(-n.x, n.z, n.y), normalToWorld), vertexWS);
float weight = saturate(IsFace);
float3x3 objectToWorld = GetLocalToWorld3x3(Parameters);
FaceMainLightMask = ToonSkinFaceMainLightMask(faceWS, objectToWorld[2], objectToWorld[1], ResolvedView.AtmosphereLightDirection[0].xyz, weight);
FaceDiffuseLightSide = any(EquivalentDirectionWS) ? ToonSkinFaceMainLightMask(faceWS, objectToWorld[2], objectToWorld[1], EquivalentDirectionWS, weight) : 0.0f;

float3 blended = lerp(vertexWS, faceWS, weight);
// Opposite directions need a path through a perpendicular normal.
if (dot(vertexWS, faceWS) < -0.999f)
{
    float3 axis = abs(vertexWS.z) < 0.9f ? float3(0, 0, 1) : float3(1, 0, 0);
    float3 mid = field.UnitOr(vertexWS + faceWS, normalize(cross(vertexWS, axis)));
    blended = weight < 0.5f ? lerp(vertexWS, mid, 2.0f * weight) : lerp(mid, faceWS, 2.0f * weight - 1.0f);
}
return field.UnitOr(blended, vertexWS);
