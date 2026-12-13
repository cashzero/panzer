// Adapted from three-hex-tiling 0.1.5 (MIT). See three-hex-tiling.LICENSE.
// Three r183 decodes sRGB albedo in hardware and leaves normals linear.
// Both scans share the same triangle, jitter and weights.
struct GroundSample {
    vec3 color;
    vec3 normal;
};

vec2 hexOffset(vec2 cell) {
    return fract(sin(cell * mat2(127.1, 311.7, 269.5, 183.3)) * 43758.5453);
}

GroundSample sampleGround(sampler2D albedo, sampler2D normals, vec2 uv, vec2 uvDx, vec2 uvDy) {
    const float patchScale = 2.0;
    vec2 U = uv * patchScale / 8.0 * exp2(4.0 * 0.2 + 1.0);
    vec2 V = inverse(mat2(1.0, 0.0, 0.5, sqrt(3.0) / 2.0)) * U;
    vec2 cell = floor(V);
    vec2 f = fract(V);
    float z = 1.0 - f.x - f.y;
    // Reflect the upper triangle so both halves use the same three lookups.
    vec3 weights = z > 0.0 ? vec3(z, f.y, f.x) : vec3(-z, 1.0 - f.y, 1.0 - f.x);
    weights = pow(weights, vec3(8.0));
    weights /= dot(weights, vec3(1.0));
    vec2 corner = z > 0.0 ? cell : cell + 1.0;
    float stepToEdge = z > 0.0 ? 1.0 : -1.0;
    vec2 dx = uvDx * 0.4352752816, dy = uvDy * 0.4352752816;
    vec3 color = vec3(0.0), normalTexel = vec3(0.0);
    for (int i = 0; i < 3; ++i) {
        if (weights[i] <= 0.01) continue;
        vec2 vertex = corner + vec2(i == 2 ? stepToEdge : 0.0, i == 1 ? stepToEdge : 0.0);
        vec2 coord = U / patchScale - hexOffset(vertex);
        color += textureGrad(albedo, coord, dx, dy).rgb * weights[i];
        normalTexel += textureGrad(normals, coord, dx, dy).xyz * weights[i];
    }
    return GroundSample(clamp(color, 0.0, 1.0), clamp(normalTexel, 0.0, 1.0));
}
