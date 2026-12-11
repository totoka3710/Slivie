/**
 * GLSL 300 es Shaders for Phase 3 Camera Transitions & 3D Free-View Scene Helpers:
 * 1. Multi-Pass FBO Camera Transition Fragment Shader:
 *    - 0: Crossfade
 *    - 1: Slide (left / right / up / down)
 *    - 2: Push (left / right / up / down)
 *    - 3: Wipe (left / right / up / down)
 *    - 4: Zoom Blur (radial multi-tap zoom blur + crossfade)
 *    - 5: Dip to Black (blackout transition)
 *    - 6: Dip to White (whiteout transition)
 * 2. 3D Wireframe Line Shader (Camera Frustums, Canvas Frame, 3D Reference Grid & Axes)
 */

export const CAMERA_TRANSITION_FRAG_GLSL = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_fromTex;
uniform sampler2D u_toTex;

// 0 = crossfade, 1 = slide, 2 = push, 3 = wipe, 4 = zoomBlur, 5 = dipToBlack, 6 = dipToWhite
uniform int u_transitionType;
// Normalized eased progress [0..1]
uniform float u_progress;
// 0 = left, 1 = right, 2 = up, 3 = down
uniform int u_direction;

const float PI = 3.14159265359;

vec4 sampleClamped(sampler2D tex, vec2 uv) {
  return texture(tex, clamp(uv, vec2(0.0005), vec2(0.9995)));
}

void main() {
  float p = clamp(u_progress, 0.0, 1.0);

  if (p <= 0.0001) {
    outColor = texture(u_fromTex, v_uv);
    return;
  }
  if (p >= 0.9999) {
    outColor = texture(u_toTex, v_uv);
    return;
  }

  // 0: Crossfade
  if (u_transitionType == 0) {
    vec4 a = texture(u_fromTex, v_uv);
    vec4 b = texture(u_toTex, v_uv);
    outColor = mix(a, b, p);
    return;
  }

  // 1: Slide (incoming camera slides over stationary outgoing camera)
  if (u_transitionType == 1) {
    if (u_direction == 0) {
      // Left: incoming enters from right edge
      float edge = 1.0 - p;
      if (v_uv.x >= edge) {
        outColor = sampleClamped(u_toTex, vec2(v_uv.x - edge, v_uv.y));
      } else {
        outColor = texture(u_fromTex, v_uv);
      }
      return;
    }
    if (u_direction == 1) {
      // Right: incoming enters from left edge
      if (v_uv.x <= p) {
        outColor = sampleClamped(u_toTex, vec2(v_uv.x + (1.0 - p), v_uv.y));
      } else {
        outColor = texture(u_fromTex, v_uv);
      }
      return;
    }
    if (u_direction == 2) {
      // Up: incoming enters from bottom edge (GL UV y=0 is bottom)
      if (v_uv.y <= p) {
        outColor = sampleClamped(u_toTex, vec2(v_uv.x, v_uv.y + (1.0 - p)));
      } else {
        outColor = texture(u_fromTex, v_uv);
      }
      return;
    }
    // Down: incoming enters from top edge (GL UV y=1 is top)
    float edge = 1.0 - p;
    if (v_uv.y >= edge) {
      outColor = sampleClamped(u_toTex, vec2(v_uv.x, v_uv.y - edge));
    } else {
      outColor = texture(u_fromTex, v_uv);
    }
    return;
  }

  // 2: Push (incoming camera pushes outgoing camera off-screen)
  if (u_transitionType == 2) {
    if (u_direction == 0) {
      float edge = 1.0 - p;
      if (v_uv.x >= edge) {
        outColor = sampleClamped(u_toTex, vec2(v_uv.x - edge, v_uv.y));
      } else {
        outColor = sampleClamped(u_fromTex, vec2(v_uv.x + p, v_uv.y));
      }
      return;
    }
    if (u_direction == 1) {
      if (v_uv.x <= p) {
        outColor = sampleClamped(u_toTex, vec2(v_uv.x + (1.0 - p), v_uv.y));
      } else {
        outColor = sampleClamped(u_fromTex, vec2(v_uv.x - p, v_uv.y));
      }
      return;
    }
    if (u_direction == 2) {
      if (v_uv.y <= p) {
        outColor = sampleClamped(u_toTex, vec2(v_uv.x, v_uv.y + (1.0 - p)));
      } else {
        outColor = sampleClamped(u_fromTex, vec2(v_uv.x, v_uv.y - p));
      }
      return;
    }
    float edge = 1.0 - p;
    if (v_uv.y >= edge) {
      outColor = sampleClamped(u_toTex, vec2(v_uv.x, v_uv.y - edge));
    } else {
      outColor = sampleClamped(u_fromTex, vec2(v_uv.x, v_uv.y + p));
    }
    return;
  }

  // 3: Wipe (clean directional reveal, neither camera frame translates)
  if (u_transitionType == 3) {
    float feather = 0.008;
    float mask = 0.0;
    if (u_direction == 0) {
      mask = smoothstep(1.0 - p - feather, 1.0 - p + feather, v_uv.x);
    } else if (u_direction == 1) {
      mask = 1.0 - smoothstep(p - feather, p + feather, v_uv.x);
    } else if (u_direction == 2) {
      mask = 1.0 - smoothstep(p - feather, p + feather, v_uv.y);
    } else {
      mask = smoothstep(1.0 - p - feather, 1.0 - p + feather, v_uv.y);
    }
    vec4 a = texture(u_fromTex, v_uv);
    vec4 b = texture(u_toTex, v_uv);
    outColor = mix(a, b, clamp(mask, 0.0, 1.0));
    return;
  }

  // 4: Zoom Blur (radial multi-tap zoom blur peaking at p=0.5)
  if (u_transitionType == 4) {
    float peak = sin(p * PI);
    vec2 center = vec2(0.5, 0.5);
    vec2 radial = v_uv - center;

    // Outgoing zooms in slightly; incoming zooms out into focus
    float zoomScaleFrom = 1.0 - p * 0.28;
    float zoomScaleTo = 1.0 + (1.0 - p) * 0.28;
    float blurSpan = peak * 0.36;

    vec4 accFrom = vec4(0.0);
    vec4 accTo = vec4(0.0);
    float totalWeight = 0.0;

    const int SAMPLES = 16;
    for (int i = 0; i < SAMPLES; i++) {
      float f = float(i) / float(SAMPLES - 1);
      float w = 1.0 - abs(f - 0.5) * 0.85;
      float sFrom = max(0.2, zoomScaleFrom - blurSpan * (f - 0.5));
      float sTo = max(0.2, zoomScaleTo + blurSpan * (f - 0.5));
      vec2 uvFrom = center + radial * sFrom;
      vec2 uvTo = center + radial * sTo;
      accFrom += sampleClamped(u_fromTex, uvFrom) * w;
      accTo += sampleClamped(u_toTex, uvTo) * w;
      totalWeight += w;
    }

    vec4 colFrom = accFrom / max(0.001, totalWeight);
    vec4 colTo = accTo / max(0.001, totalWeight);
    float blend = smoothstep(0.12, 0.88, p);
    outColor = mix(colFrom, colTo, blend);
    return;
  }

  // 5: Dip to Black (Blackout transition)
  if (u_transitionType == 5) {
    vec4 blackCol = vec4(0.0, 0.0, 0.0, 1.0);
    if (p < 0.5) {
      outColor = mix(texture(u_fromTex, v_uv), blackCol, p * 2.0);
    } else {
      outColor = mix(blackCol, texture(u_toTex, v_uv), (p - 0.5) * 2.0);
    }
    return;
  }

  // 6: Dip to White (Whiteout transition)
  vec4 whiteCol = vec4(1.0, 1.0, 1.0, 1.0);
  if (p < 0.5) {
    outColor = mix(texture(u_fromTex, v_uv), whiteCol, p * 2.0);
  } else {
    outColor = mix(whiteCol, texture(u_toTex, v_uv), (p - 0.5) * 2.0);
  }
}
`;

export const LINE_3D_VERT_GLSL = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
uniform mat4 u_viewProjMat;

void main() {
  gl_Position = u_viewProjMat * vec4(a_pos, 1.0);
}
`;

export const LINE_3D_FRAG_GLSL = `#version 300 es
precision highp float;

uniform vec4 u_color;
out vec4 outColor;

void main() {
  outColor = u_color;
}
`;
