float3 NVertex = VertexNormal;
float VertexLengthSq = dot(NVertex, NVertex);
NVertex = VertexLengthSq > 1.0e-8f ? NVertex * rsqrt(VertexLengthSq) : float3(0.0f, 0.0f, 1.0f);

float3 NCustom = CustomNormal;
float CustomLengthSq = dot(NCustom, NCustom);
NCustom = CustomLengthSq > 1.0e-8f ? NCustom * rsqrt(CustomLengthSq) : NVertex;

NCustom *= dot(NVertex, NCustom) < 0.0f ? -1.0f : 1.0f;
float BlendedLengthSq = dot(NCustom, NCustom);
return BlendedLengthSq > 1.0e-8f ? NCustom * rsqrt(BlendedLengthSq) : NVertex;
