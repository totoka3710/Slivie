/**
 * GLSL 300 es Shaders for Slivie WebGL2 Multi-Pass Compositor:
 * 1. Background Fill Shader (solid / linearGradient / radialGradient)
 * 2. Dual-Kawase / Multi-Tap Blur Shader (Ping-Pong FBO down/up filter)
 * 3. Object & Multi-Layer Liquid Glass Fragment Shader (analytic SDF shapes,
 *    3D bevel normal refraction, chromatic aberration, backdrop saturation /
 *    brightness / contrast grading, gradient/solid/image fill, directional
 *    specular rim light, frost grain, stroke, and stencil mask discard mode)
 */

export const FULLSCREEN_VERT_GLSL = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_pos;
out vec2 v_uv;

void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

export const BACKGROUND_FRAG_GLSL = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

// 0 = none, 1 = solid, 2 = linearGradient, 3 = radialGradient
uniform int u_fillType;
uniform vec4 u_solidColor;
uniform float u_gradAngleRad;
uniform vec3 u_radialParams; // centerX, centerY, radius
uniform int u_stopCount;
uniform vec4 u_stopColors[4];
uniform float u_stopOffsets[4];

vec4 sampleGradient(float t) {
  float tc = clamp(t, 0.0, 1.0);
  if (u_stopCount <= 1) {
    return u_stopColors[0];
  }
  vec4 col = u_stopColors[0];
  for (int i = 0; i < 3; i++) {
    if (i + 1 >= u_stopCount) break;
    float o0 = u_stopOffsets[i];
    float o1 = max(o0 + 0.0001, u_stopOffsets[i + 1]);
    if (tc >= o0) {
      float f = clamp((tc - o0) / (o1 - o0), 0.0, 1.0);
      col = mix(u_stopColors[i], u_stopColors[i + 1], f);
    }
  }
  return col;
}

void main() {
  // Canvas UV where y=0 is top, y=1 is bottom
  vec2 canvasUv = vec2(v_uv.x, 1.0 - v_uv.y);

  if (u_fillType == 0) {
    outColor = vec4(0.05, 0.07, 0.11, 1.0);
    return;
  }
  if (u_fillType == 1) {
    outColor = vec4(u_solidColor.rgb * u_solidColor.a, 1.0);
    return;
  }
  if (u_fillType == 2) {
    vec2 dir = vec2(cos(u_gradAngleRad), sin(u_gradAngleRad));
    float proj = dot(canvasUv - vec2(0.5), dir) + 0.5;
    vec4 g = sampleGradient(proj);
    outColor = vec4(g.rgb * g.a, 1.0);
    return;
  }
  float d = length(canvasUv - u_radialParams.xy) / max(0.001, u_radialParams.z);
  vec4 g = sampleGradient(d);
  outColor = vec4(g.rgb * g.a, 1.0);
}
`;

export const BLUR_FRAG_GLSL = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform vec2 u_texelSize;
uniform float u_offset;

void main() {
  vec2 d = u_texelSize * u_offset;
  // 9-tap symmetrical Kawase-Gaussian hybrid kernel for artifact-free large blur radii
  vec4 sum = texture(u_tex, v_uv) * 0.25;
  sum += texture(u_tex, v_uv + vec2( d.x,  d.y)) * 0.125;
  sum += texture(u_tex, v_uv + vec2(-d.x,  d.y)) * 0.125;
  sum += texture(u_tex, v_uv + vec2( d.x, -d.y)) * 0.125;
  sum += texture(u_tex, v_uv + vec2(-d.x, -d.y)) * 0.125;
  sum += texture(u_tex, v_uv + vec2( d.x * 1.5, 0.0)) * 0.0625;
  sum += texture(u_tex, v_uv + vec2(-d.x * 1.5, 0.0)) * 0.0625;
  sum += texture(u_tex, v_uv + vec2(0.0,  d.y * 1.5)) * 0.0625;
  sum += texture(u_tex, v_uv + vec2(0.0, -d.y * 1.5)) * 0.0625;
  outColor = sum;
}
`;

export const OBJECT_VERT_GLSL = `#version 300 es
precision highp float;

// Unit quad [-0.5 .. 0.5]
layout(location = 0) in vec2 a_unitPos;

uniform vec2 u_objSize;
uniform float u_padPx;
// Full 3D Model-View-Projection matrix (Perspective for World space, Orthographic for HUD space)
uniform mat4 u_mvpMat;

out vec2 v_localPx;
out vec2 v_localUv;
out vec2 v_expandedUv;

void main() {
  vec2 expandedSize = u_objSize + vec2(u_padPx * 2.0);
  v_localPx = a_unitPos * expandedSize;
  v_localUv = (v_localPx / max(vec2(1.0), u_objSize)) + vec2(0.5);
  v_expandedUv = a_unitPos + vec2(0.5);

  // Convert local canvas coords (X right, Y down) to right-handed 3D local coords (X right, Y up, Z=0)
  vec4 localPos3D = vec4(v_localPx.x, -v_localPx.y, 0.0, 1.0);
  gl_Position = u_mvpMat * localPos3D;
}
`;

export const OBJECT_FRAG_GLSL = `#version 300 es
precision highp float;

in vec2 v_localPx;
in vec2 v_localUv;
in vec2 v_expandedUv;
out vec4 outColor;

uniform vec2 u_fboSize;
uniform vec2 u_objSize;
// Upper-left 3x3 of (View * Model) matrix for transforming local SDF normals into screen space
uniform mat3 u_viewModelDirMat;

// Stencil mask-only mode: 1 = discard outside silhouette
uniform int u_stencilMaskOnly;

// Custom vector mask & trimmed stroke mode:
// 0 = analytic SDF only
// 1 = full custom Bezier / morphed silhouette (R=fill, G=SDF, B=trimmed stroke)
// 2 = analytic SDF fill/glass + trimmed stroke from u_maskTex.b
uniform int u_customMaskMode;
uniform sampler2D u_maskTex;
uniform float u_maskSdfRangePx;
uniform vec2 u_maskTexelSize;

// Rich foreground content overlay (Text / LaTeX Math / Code Block / 9-Type Charts)
// Uploaded premultiplied for zero-halo linear filtering in 3D perspective
uniform int u_overlayEnabled;
uniform sampler2D u_overlayTex;

// Shape primitive:
// 0 = rect / roundedRect, 1 = ellipse, 2 = polygon, 3 = star, 4 = arrow, 5 = line
uniform int u_shapeKind;
uniform float u_cornerRadius;
uniform int u_polySides;
uniform float u_starInnerRatio;

// Fill specification:
// 0 = none, 1 = solid, 2 = linearGradient, 3 = radialGradient, 4 = imageTexture
uniform int u_fillType;
uniform vec4 u_solidColor;
uniform float u_gradAngleRad;
uniform vec3 u_radialParams;
uniform int u_stopCount;
uniform vec4 u_stopColors[4];
uniform float u_stopOffsets[4];
uniform float u_opacity;

// Image / video texture, grading & chroma key
uniform sampler2D u_imageTex;
uniform vec4 u_imageCrop; // top, right, bottom, left (0..0.49)
uniform vec4 u_imageGrade; // brightness, contrast, saturation, grayscale
uniform float u_imageHueRad; // hue rotation in radians
uniform int u_chromaKeyEnabled;
uniform vec3 u_chromaKeyColor;
uniform float u_chromaKeyTolerance;

// Stroke
uniform int u_strokeEnabled;
uniform vec4 u_strokeColor;
uniform float u_strokeWidth;

// Liquid Glass & Backdrop Blur
uniform int u_glassEnabled;
uniform sampler2D u_backdropTex;
uniform vec3 u_backdropGrade; // saturation, brightness, contrast
uniform float u_refractionStrength;
uniform float u_bevelWidth;
uniform float u_chromaticAberration;
uniform float u_specularIntensity;
uniform float u_specularAngleRad;
uniform float u_specularWidth;
uniform float u_grainIntensity;

const float PI = 3.14159265359;

float sdRoundedBox(vec2 p, vec2 b, float r) {
  float rClamped = min(r, min(b.x, b.y));
  vec2 q = abs(p) - b + vec2(rClamped);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - rClamped;
}

float sdEllipse(vec2 p, vec2 r) {
  vec2 safeR = max(r, vec2(1.0));
  float k0 = length(p / safeR);
  float k1 = length(p / (safeR * safeR));
  return k0 * (k0 - 1.0) / max(k1, 1e-5);
}

float sdRegularPolygon(vec2 p, float radius, int n) {
  int sides = max(3, n);
  float fn = float(sides);
  float an = PI / fn;
  // Rotate so vertex points upward (-Y in canvas coords)
  vec2 pr = vec2(p.x, -p.y);
  float bn = mod(atan(pr.x, pr.y), 2.0 * an) - an;
  pr = length(pr) * vec2(cos(bn), abs(sin(bn)));
  pr -= radius * vec2(cos(an), sin(an));
  pr.y += clamp(-pr.y, 0.0, radius * sin(an));
  return length(pr) * sign(pr.x);
}

float sdStar(vec2 p, float rOuter, int nPoints, float innerRatio) {
  int n = max(3, nPoints);
  float fn = float(n);
  float an = PI / fn;
  float rInner = rOuter * clamp(innerRatio, 0.1, 0.95);

  vec2 pr = vec2(p.x, -p.y);
  float bn = mod(atan(pr.x, pr.y), 2.0 * an) - an;
  vec2 q = length(pr) * vec2(cos(bn), abs(sin(bn)));

  vec2 v0 = vec2(rOuter, 0.0);
  vec2 v1 = rInner * vec2(cos(an), sin(an));
  vec2 e = v1 - v0;
  vec2 w = q - v0;
  float h = clamp(dot(w, e) / max(dot(e, e), 1e-5), 0.0, 1.0);
  vec2 b = w - e * h;
  float s = sign(e.x * w.y - e.y * w.x);
  return length(b) * (-s);
}

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

float sdArrow(vec2 p, vec2 halfSize) {
  float headLen = min(halfSize.x * 0.85, halfSize.y * 1.4);
  float shaftRight = halfSize.x - headLen;
  float shaftHalfH = halfSize.y * 0.36;

  // Shaft box [-halfSize.x .. shaftRight]
  vec2 shaftCenter = vec2((-halfSize.x + shaftRight) * 0.5, 0.0);
  vec2 shaftHalf = vec2(max(1.0, (shaftRight + halfSize.x) * 0.5), shaftHalfH);
  float dShaft = sdRoundedBox(p - shaftCenter, shaftHalf, 0.0);

  // Triangle head [shaftRight .. halfSize.x], height [-halfSize.y .. halfSize.y]
  vec2 q = vec2(p.x - shaftRight, abs(p.y));
  vec2 a = vec2(0.0, halfSize.y);
  vec2 b = vec2(headLen, 0.0);
  vec2 e = b - a;
  vec2 w = q - a;
  float h = clamp(dot(w, e) / max(dot(e, e), 1e-5), 0.0, 1.0);
  float dEdge1 = length(w - e * h);
  float dEdge2 = abs(q.x);
  bool insideTri = (q.x >= 0.0) && (q.x <= headLen) && (q.y <= halfSize.y * (1.0 - q.x / max(headLen, 1.0)));
  float dHead = insideTri ? -min(dEdge1, dEdge2) : min(dEdge1, (q.x < 0.0 && q.y <= halfSize.y) ? -q.x : length(q - vec2(0.0, min(q.y, halfSize.y))));

  return min(dShaft, dHead);
}

float evalShapeSDF(vec2 p) {
  vec2 halfSize = max(vec2(1.0), u_objSize * 0.5);
  if (u_shapeKind == 0) {
    return sdRoundedBox(p, halfSize, u_cornerRadius);
  }
  if (u_shapeKind == 1) {
    return sdEllipse(p, halfSize);
  }
  if (u_shapeKind == 2) {
    float r = min(halfSize.x, halfSize.y);
    vec2 scaledP = p * (r / halfSize);
    return sdRegularPolygon(scaledP, r, u_polySides);
  }
  if (u_shapeKind == 3) {
    float r = min(halfSize.x, halfSize.y);
    vec2 scaledP = p * (r / halfSize);
    return sdStar(scaledP, r, u_polySides, u_starInnerRatio);
  }
  if (u_shapeKind == 4) {
    return sdArrow(p, halfSize);
  }
  // Line
  float thickness = max(2.0, min(halfSize.y, 12.0));
  return sdSegment(p, vec2(-halfSize.x + thickness, 0.0), vec2(halfSize.x - thickness, 0.0)) - thickness;
}

vec4 sampleGradient(float t) {
  float tc = clamp(t, 0.0, 1.0);
  if (u_stopCount <= 1) {
    return u_stopColors[0];
  }
  vec4 col = u_stopColors[0];
  for (int i = 0; i < 3; i++) {
    if (i + 1 >= u_stopCount) break;
    float o0 = u_stopOffsets[i];
    float o1 = max(o0 + 0.0001, u_stopOffsets[i + 1]);
    if (tc >= o0) {
      float f = clamp((tc - o0) / (o1 - o0), 0.0, 1.0);
      col = mix(u_stopColors[i], u_stopColors[i + 1], f);
    }
  }
  return col;
}

vec3 rotateHue(vec3 color, float angleRad) {
  float c = cos(angleRad);
  float s = sin(angleRad);
  vec3 k = vec3(0.57735027);
  return color * c + cross(k, color) * s + k * dot(k, color) * (1.0 - c);
}

vec4 evalBaseFill(vec2 uv) {
  if (u_fillType == 0) {
    return vec4(0.0);
  }
  if (u_fillType == 1) {
    return u_solidColor;
  }
  if (u_fillType == 2) {
    vec2 dir = vec2(cos(u_gradAngleRad), sin(u_gradAngleRad));
    float proj = dot(uv - vec2(0.5), dir) + 0.5;
    return sampleGradient(proj);
  }
  if (u_fillType == 3) {
    float d = length(uv - u_radialParams.xy) / max(0.001, u_radialParams.z);
    return sampleGradient(d);
  }
  // Image / Video texture with crop, chroma key & color grading
  vec2 cropMin = vec2(u_imageCrop.w, u_imageCrop.x);
  vec2 cropMax = vec2(1.0 - u_imageCrop.y, 1.0 - u_imageCrop.z);
  vec2 mappedUv = mix(cropMin, max(cropMin + vec2(0.001), cropMax), clamp(uv, 0.0, 1.0));
  vec4 texCol = texture(u_imageTex, mappedUv);

  float keyAlpha = 1.0;
  if (u_chromaKeyEnabled == 1) {
    float tol = clamp(u_chromaKeyTolerance, 0.0, 1.0);
    if (tol > 0.0001) {
      float keyDist = length(texCol.rgb - u_chromaKeyColor) / 1.7320508;
      float feather = max(0.015, tol * 0.22);
      keyAlpha = smoothstep(max(0.0, tol - feather), tol + feather * 0.5, keyDist);
    }
  }

  vec3 rgb = texCol.rgb;
  if (abs(u_imageHueRad) > 0.0001) {
    rgb = rotateHue(rgb, u_imageHueRad);
  }
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  rgb = mix(vec3(luma), rgb, u_imageGrade.z); // saturation
  rgb = (rgb - 0.5) * u_imageGrade.y + 0.5 + u_imageGrade.x; // contrast & brightness
  float grayLuma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  rgb = mix(rgb, vec3(grayLuma), clamp(u_imageGrade.w, 0.0, 1.0)); // grayscale
  return vec4(clamp(rgb, 0.0, 1.0), texCol.a * keyAlpha);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  float dist = 0.0;
  float aa = 1.0;
  float fillMask = 0.0;
  vec4 customMaskSample = vec4(0.0, 0.5, 0.0, 1.0);

  if (u_customMaskMode == 1) {
    customMaskSample = texture(u_maskTex, clamp(v_expandedUv, 0.0, 1.0));
    fillMask = customMaskSample.r;
    dist = ((customMaskSample.g * 255.0 - 128.0) / 127.0) * max(1.0, u_maskSdfRangePx);

    if (u_stencilMaskOnly == 1) {
      if (fillMask < 0.5) {
        discard;
      }
      outColor = vec4(1.0);
      return;
    }

    if (fillMask <= 0.002 && (u_strokeEnabled == 0 || customMaskSample.b <= 0.002)) {
      discard;
    }
  } else {
    dist = evalShapeSDF(v_localPx);

    if (u_stencilMaskOnly == 1) {
      if (dist > 0.0) {
        discard;
      }
      outColor = vec4(1.0);
      return;
    }

    aa = max(0.55, min(3.5, fwidth(dist) * 0.75));
    float strokeHalf = (u_strokeEnabled == 1) ? u_strokeWidth * 0.5 : 0.0;
    float outerLimit = strokeHalf + max(1.25, aa + 0.5);
    if (u_customMaskMode == 2) {
      customMaskSample = texture(u_maskTex, clamp(v_expandedUv, 0.0, 1.0));
      if (dist > outerLimit && customMaskSample.b <= 0.002) {
        discard;
      }
    } else if (dist > outerLimit) {
      discard;
    }

    fillMask = 1.0 - smoothstep(-aa, aa, dist);
  }

  vec4 baseFill = evalBaseFill(v_localUv);

  vec3 compositedRgb = baseFill.rgb;
  float compositedAlpha = baseFill.a;

  if (u_glassEnabled == 1 && fillMask > 0.001) {
    vec2 localNormal;
    if (u_customMaskMode == 1) {
      vec2 stepUv = max(u_maskTexelSize * 1.5, vec2(0.0015));
      float gx1 = texture(u_maskTex, clamp(v_expandedUv + vec2(stepUv.x, 0.0), 0.0, 1.0)).g;
      float gx0 = texture(u_maskTex, clamp(v_expandedUv - vec2(stepUv.x, 0.0), 0.0, 1.0)).g;
      float gy1 = texture(u_maskTex, clamp(v_expandedUv + vec2(0.0, stepUv.y), 0.0, 1.0)).g;
      float gy0 = texture(u_maskTex, clamp(v_expandedUv - vec2(0.0, stepUv.y), 0.0, 1.0)).g;
      localNormal = normalize(vec2(gx1 - gx0, gy1 - gy0) + vec2(1e-6));
    } else {
      // Compute local analytic normal via central differences on SDF
      float eps = 1.0;
      float dx = evalShapeSDF(v_localPx + vec2(eps, 0.0)) - evalShapeSDF(v_localPx - vec2(eps, 0.0));
      float dy = evalShapeSDF(v_localPx + vec2(0.0, eps)) - evalShapeSDF(v_localPx - vec2(0.0, eps));
      localNormal = normalize(vec2(dx, dy) + vec2(1e-6));
    }

    // Transform outward normal through 3D View*Model into canvas screen space (X right, Y down)
    vec3 viewDir = u_viewModelDirMat * vec3(localNormal.x, -localNormal.y, 0.0);
    vec2 screenNormal = normalize(vec2(viewDir.x, -viewDir.y) + vec2(1e-6));

    float inward = max(0.0, -dist);
    float bevelW = max(1.0, u_bevelWidth);
    float bevelFactor = 1.0 - smoothstep(0.0, bevelW, inward);
    float bevelCurve = pow(bevelFactor, 1.65);

    // Subtle interior convex dome magnification + strong bevel edge curvature
    vec2 normCenter = v_localPx / max(vec2(1.0), u_objSize * 0.5);
    vec2 domeDir = normCenter * 0.22;
    vec2 refractDirCanvas = -(screenNormal * bevelCurve + domeDir * (1.0 - bevelCurve * 0.5));

    // Convert canvas direction (Y down) to WebGL FBO texture UV (Y up)
    vec2 refractUvOffset = vec2(refractDirCanvas.x, -refractDirCanvas.y) *
      (u_refractionStrength * (bevelW * 1.35 + 18.0)) / max(vec2(1.0), u_fboSize);

    vec2 screenUv = gl_FragCoord.xy / max(vec2(1.0), u_fboSize);

    // Chromatic aberration RGB wavelength dispersion
    float ca = u_chromaticAberration * 0.65;
    vec2 uvR = clamp(screenUv + refractUvOffset * (1.0 + ca), vec2(0.001), vec2(0.999));
    vec2 uvG = clamp(screenUv + refractUvOffset, vec2(0.001), vec2(0.999));
    vec2 uvB = clamp(screenUv + refractUvOffset * (1.0 - ca), vec2(0.001), vec2(0.999));

    vec3 backdropRgb = vec3(
      texture(u_backdropTex, uvR).r,
      texture(u_backdropTex, uvG).g,
      texture(u_backdropTex, uvB).b
    );

    // Backdrop saturation, contrast & brightness grading
    float luma = dot(backdropRgb, vec3(0.2126, 0.7152, 0.0722));
    backdropRgb = mix(vec3(luma), backdropRgb, u_backdropGrade.x);
    backdropRgb = (backdropRgb - 0.5) * u_backdropGrade.z + 0.5 + u_backdropGrade.y;
    backdropRgb = clamp(backdropRgb, 0.0, 1.0);

    // Blend base tint/gradient over the refracted & blurred backdrop
    vec3 tintedGlass = mix(backdropRgb, baseFill.rgb, clamp(baseFill.a, 0.0, 1.0));

    // Specular rim light (primary light direction + subtle opposite Fresnel bounce)
    vec2 lightDir = vec2(cos(u_specularAngleRad), sin(u_specularAngleRad));
    float ndotlPrimary = max(0.0, dot(screenNormal, -lightDir));
    float ndotlRimBounce = max(0.0, dot(screenNormal, lightDir)) * 0.32;
    float rimFalloff = exp(-inward / max(1.0, u_specularWidth));
    float fresnelBase = 0.14 * rimFalloff;
    float spec = (pow(ndotlPrimary, 2.2) + pow(ndotlRimBounce, 3.0) + fresnelBase) *
      rimFalloff * u_specularIntensity;

    // Frosted glass micro-grain
    float grain = (hash12(gl_FragCoord.xy) - 0.5) * u_grainIntensity * 0.35;

    compositedRgb = clamp(tintedGlass + vec3(spec) + vec3(grain), 0.0, 1.0);
    // Glass surface replaces background inside silhouette with object opacity (respecting chroma-keyed pixels)
    compositedAlpha = (u_fillType == 4 && u_chromaKeyEnabled == 1) ? baseFill.a : 1.0;
  }

  float finalFillAlpha = fillMask * compositedAlpha * u_opacity;
  vec3 finalRgb = compositedRgb;
  float finalAlpha = finalFillAlpha;

  // Composite rich foreground content overlay (Text / LaTeX Math / Code / Chart) over card/Liquid Glass
  if (u_overlayEnabled == 1 &&
      v_localUv.x >= 0.0 && v_localUv.x <= 1.0 &&
      v_localUv.y >= 0.0 && v_localUv.y <= 1.0) {
    vec4 ov = texture(u_overlayTex, clamp(v_localUv, 0.0, 1.0));
    float ovMask = fillMask * u_opacity;
    vec3 ovPremul = ov.rgb * ovMask;
    float ovA = ov.a * ovMask;
    float outA = ovA + finalAlpha * (1.0 - ovA);
    if (outA > 1e-5) {
      finalRgb = (ovPremul + finalRgb * finalAlpha * (1.0 - ovA)) / outA;
    }
    finalAlpha = outA;
  }

  if (u_strokeEnabled == 1 && u_strokeWidth > 0.0) {
    float strokeMask = 0.0;
    if (u_customMaskMode == 1 || u_customMaskMode == 2) {
      strokeMask = customMaskSample.b * u_strokeColor.a * u_opacity;
    } else {
      float strokeDist = abs(dist) - u_strokeWidth * 0.5;
      strokeMask = (1.0 - smoothstep(-aa, aa, strokeDist)) * u_strokeColor.a * u_opacity;
    }
    // Composite stroke over fill + overlay
    float outA = strokeMask + finalAlpha * (1.0 - strokeMask);
    if (outA > 1e-5) {
      finalRgb = (u_strokeColor.rgb * strokeMask + finalRgb * finalAlpha * (1.0 - strokeMask)) / outA;
    }
    finalAlpha = outA;
  }

  outColor = vec4(finalRgb, clamp(finalAlpha, 0.0, 1.0));
}
`;
