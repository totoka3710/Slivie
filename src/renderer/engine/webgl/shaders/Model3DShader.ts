/**
 * GLSL 300 es Shaders for Real-Time .glb / .gltf 3D Model Rendering inside Slivie WebGL2Compositor.
 * Shares exact camera viewProjMat, worldMat, HUD ortho projection, hardware depth testing,
 * stencil clipping masks, and keyframable ambient + directional lighting.
 */

export const MODEL3D_VERT_GLSL = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec4 a_color;

uniform mat4 u_mvpMat;
uniform mat4 u_modelMat;
uniform mat3 u_normalMat;

out vec3 v_worldPos;
out vec3 v_worldNormal;
out vec2 v_uv;
out vec4 v_color;

void main() {
  vec4 wp = u_modelMat * vec4(a_pos, 1.0);
  v_worldPos = wp.xyz;
  v_worldNormal = normalize(u_normalMat * a_normal);
  v_uv = a_uv;
  v_color = a_color;
  gl_Position = u_mvpMat * vec4(a_pos, 1.0);
}
`;

export const MODEL3D_FRAG_GLSL = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_worldNormal;
in vec2 v_uv;
in vec4 v_color;

out vec4 outColor;

uniform vec4 u_baseColorFactor;
uniform int u_hasBaseColorTex;
uniform sampler2D u_baseColorTex;
uniform vec2 u_metallicRoughness; // x = metallic (0..1), y = roughness (0..1)
uniform vec3 u_emissiveFactor;
uniform float u_opacity;

uniform vec3 u_cameraPos;
uniform vec3 u_ambientColor;
uniform float u_ambientIntensity;
uniform vec3 u_directionalColor;
uniform float u_directionalIntensity;
uniform vec3 u_lightDir; // Unit vector pointing toward directional light source

void main() {
  vec4 texColor = (u_hasBaseColorTex == 1)
    ? texture(u_baseColorTex, v_uv)
    : vec4(1.0);
  vec4 albedo = u_baseColorFactor * v_color * texColor;
  float alpha = clamp(albedo.a * u_opacity, 0.0, 1.0);
  if (alpha <= 0.002) {
    discard;
  }

  vec3 N = normalize(v_worldNormal);
  if (!gl_FrontFacing) {
    N = -N;
  }

  vec3 L = normalize(u_lightDir);
  vec3 V = normalize(u_cameraPos - v_worldPos);
  vec3 H = normalize(L + V);

  float metallic = clamp(u_metallicRoughness.x, 0.0, 1.0);
  float roughness = clamp(u_metallicRoughness.y, 0.05, 1.0);

  float ndotl = max(dot(N, L), 0.0);
  float ndoth = max(dot(N, H), 0.0);

  // Ambient + subtle hemisphere lift so shadowed facets retain 3D readability
  float hemi = 0.85 + 0.15 * clamp(N.y, -1.0, 1.0);
  vec3 ambient = albedo.rgb * u_ambientColor * max(0.0, u_ambientIntensity) * hemi;

  // Diffuse Lambert (attenuated by metallic factor)
  vec3 diffuseColor = albedo.rgb * (1.0 - metallic * 0.65);
  vec3 diffuse = diffuseColor * u_directionalColor * max(0.0, u_directionalIntensity) * ndotl;

  // Blinn-Phong specular scaled by roughness & metallic
  float shininess = mix(96.0, 6.0, roughness);
  vec3 specTint = mix(vec3(0.35), albedo.rgb, metallic);
  float specFactor = pow(ndoth, shininess) * (1.0 - roughness * 0.72) * (ndotl > 0.0 ? 1.0 : 0.0);
  vec3 specular = specTint * u_directionalColor * max(0.0, u_directionalIntensity) * specFactor;

  vec3 finalRgb = clamp(ambient + diffuse + specular + u_emissiveFactor, 0.0, 1.0);
  outColor = vec4(finalRgb, alpha);
}
`;
