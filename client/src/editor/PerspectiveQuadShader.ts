import { Geometry, GlProgram, Matrix, Mesh, Shader, Texture, UniformGroup } from 'pixi.js';
import type { EditorPoint2D } from '../../../shared/types/editor.ts';

const PERSP_VERTEX_SHADER = `
in vec2 aPosition;
in vec2 aUV;

out vec4 vColor;
out vec2 vQuadPos;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform vec4 uWorldColorAlpha;
uniform vec2 uResolution;

uniform mat3 uTransformMatrix;
uniform vec4 uColor;
uniform float uRound;

vec2 roundPixels(vec2 position, vec2 targetSize) {
  return (floor(((position * 0.5 + 0.5) * targetSize) + 0.5) / targetSize) * 2.0 - 1.0;
}

void main(void) {
  vQuadPos = aPosition;
  vColor = uColor * uWorldColorAlpha;
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  if (uRound == 1.0) {
    gl_Position.xy = roundPixels(gl_Position.xy, uResolution);
  }
}
`;

const PERSP_FRAGMENT_SHADER = `
in vec4 vColor;
in vec2 vQuadPos;

out vec4 finalColor;

uniform sampler2D uTexture;
uniform mat3 uTextureMatrix;
uniform vec2 uCornerTL;
uniform vec2 uCornerTR;
uniform vec2 uCornerBR;
uniform vec2 uCornerBL;
uniform vec2 uFlip;

float cross2d(vec2 a, vec2 b) {
  return a.x * b.y - a.y * b.x;
}

// Inverse bilinear interpolation mapping quad position p inside [a(TL), b(TR), c(BR), d(BL)] -> [0,1]^2
vec2 invBilinear(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  vec2 res = vec2(-1.0);
  vec2 e = b - a;
  vec2 f = d - a;
  vec2 g = a - b + c - d;
  vec2 h = p - a;

  float k2 = cross2d(g, f);
  float k1 = cross2d(e, f) + cross2d(h, g);
  float k0 = cross2d(h, e);

  // Near-parallelogram / rectangle fallback avoids quadratic precision loss & 0/0 singularities
  if (abs(k2) < 1e-4) {
    if (abs(k1) < 1e-6) {
      return res;
    }
    float v = -k0 / k1;
    vec2 denomVec = e + g * v;
    float denomSq = dot(denomVec, denomVec);
    if (denomSq < 1e-8) {
      return res;
    }
    float u = dot(h - f * v, denomVec) / denomSq;
    return vec2(u, v);
  }

  float disc = k1 * k1 - 4.0 * k2 * k0;
  if (disc < 0.0) {
    return res;
  }

  float w = sqrt(disc);
  float ik2 = 0.5 / k2;

  float v = (-k1 - w) * ik2;
  vec2 denomVec = e + g * v;
  float denomSq = dot(denomVec, denomVec);
  float u = denomSq > 1e-8 ? dot(h - f * v, denomVec) / denomSq : -1.0;

  if (u < 0.0 || u > 1.0 || v < 0.0 || v > 1.0) {
    v = (-k1 + w) * ik2;
    denomVec = e + g * v;
    denomSq = dot(denomVec, denomVec);
    u = denomSq > 1e-8 ? dot(h - f * v, denomVec) / denomSq : -1.0;
  }

  return vec2(u, v);
}

void main(void) {
  vec2 uv = invBilinear(vQuadPos, uCornerTL, uCornerTR, uCornerBR, uCornerBL);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    finalColor = vec4(0.0);
    return;
  }

  vec2 flippedUv = vec2(
    uFlip.x > 0.5 ? (1.0 - uv.x) : uv.x,
    uFlip.y > 0.5 ? (1.0 - uv.y) : uv.y
  );
  vec2 texUv = (uTextureMatrix * vec3(clamp(flippedUv, vec2(0.0), vec2(1.0)), 1.0)).xy;
  vec4 sampled = texture(uTexture, texUv);

  // Subtle 0.4% inner edge feathering for crisp anti-aliased warped quad boundaries
  float edgeX = smoothstep(0.0, 0.004, uv.x) * smoothstep(0.0, 0.004, 1.0 - uv.x);
  float edgeY = smoothstep(0.0, 0.004, uv.y) * smoothstep(0.0, 0.004, 1.0 - uv.y);
  float edgeMask = edgeX * edgeY;

  finalColor = sampled * vColor * edgeMask;
}
`;

export type PerspectiveCorners = [EditorPoint2D, EditorPoint2D, EditorPoint2D, EditorPoint2D];

/**
 * PixiJS v8 GPU Mesh implementing four-corner inverse bilinear perspective warping
 * for both text and image layers.
 */
export class PerspectiveQuadNode {
  public readonly mesh: Mesh<Geometry, Shader>;
  private readonly geometry: Geometry;
  private readonly shader: Shader;
  private readonly perspUniforms: UniformGroup<{
    uTextureMatrix: { value: Matrix; type: 'mat3x3<f32>' };
    uCornerTL: { value: Float32Array; type: 'vec2<f32>' };
    uCornerTR: { value: Float32Array; type: 'vec2<f32>' };
    uCornerBR: { value: Float32Array; type: 'vec2<f32>' };
    uCornerBL: { value: Float32Array; type: 'vec2<f32>' };
    uFlip: { value: Float32Array; type: 'vec2<f32>' };
  }>;

  constructor() {
    const glProgram = GlProgram.from({
      vertex: PERSP_VERTEX_SHADER,
      fragment: PERSP_FRAGMENT_SHADER,
      name: 'typebubblex-perspective-inv-bilinear',
      preferredFragmentPrecision: 'highp',
    });

    const perspUniforms = new UniformGroup({
      uTextureMatrix: { value: new Matrix(), type: 'mat3x3<f32>' },
      uCornerTL: { value: new Float32Array([-50, -50]), type: 'vec2<f32>' },
      uCornerTR: { value: new Float32Array([50, -50]), type: 'vec2<f32>' },
      uCornerBR: { value: new Float32Array([50, 50]), type: 'vec2<f32>' },
      uCornerBL: { value: new Float32Array([-50, 50]), type: 'vec2<f32>' },
      uFlip: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
    });

    const shader = new Shader({
      glProgram,
      resources: {
        uTexture: Texture.EMPTY.source,
        perspUniforms,
      },
    });

    const geometry = new Geometry({
      attributes: {
        aPosition: {
          buffer: new Float32Array([-50, -50, 50, -50, 50, 50, -50, 50]),
          format: 'float32x2',
          stride: 8,
          offset: 0,
        },
        aUV: {
          buffer: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
          format: 'float32x2',
          stride: 8,
          offset: 0,
        },
      },
      indexBuffer: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });

    this.geometry = geometry;
    this.shader = shader;
    this.perspUniforms = perspUniforms;
    this.mesh = new Mesh({
      geometry,
      shader,
      texture: Texture.EMPTY,
    });
    this.mesh.visible = false;
  }

  public setTexture(texture: Texture): void {
    const resolved = texture || Texture.EMPTY;
    if (this.mesh.texture !== resolved) {
      this.mesh.texture = resolved;
    }
    this.shader.resources.uTexture = resolved.source;
    this.perspUniforms.uniforms.uTextureMatrix = resolved.textureMatrix.mapCoord;
    this.perspUniforms.update();
  }

  public updateQuad(
    corners: PerspectiveCorners,
    flipX = false,
    flipY = false
  ): void {
    const u = this.perspUniforms.uniforms;
    u.uCornerTL[0] = corners[0].x;
    u.uCornerTL[1] = corners[0].y;
    u.uCornerTR[0] = corners[1].x;
    u.uCornerTR[1] = corners[1].y;
    u.uCornerBR[0] = corners[2].x;
    u.uCornerBR[1] = corners[2].y;
    u.uCornerBL[0] = corners[3].x;
    u.uCornerBL[1] = corners[3].y;
    u.uFlip[0] = flipX ? 1 : 0;
    u.uFlip[1] = flipY ? 1 : 0;
    this.perspUniforms.update();

    const margin = 2;
    const minX = Math.min(corners[0].x, corners[1].x, corners[2].x, corners[3].x) - margin;
    const maxX = Math.max(corners[0].x, corners[1].x, corners[2].x, corners[3].x) + margin;
    const minY = Math.min(corners[0].y, corners[1].y, corners[2].y, corners[3].y) - margin;
    const maxY = Math.max(corners[0].y, corners[1].y, corners[2].y, corners[3].y) + margin;

    const posBuffer = this.geometry.getBuffer('aPosition');
    const data = posBuffer.data as Float32Array;
    data[0] = minX;
    data[1] = minY;
    data[2] = maxX;
    data[3] = minY;
    data[4] = maxX;
    data[5] = maxY;
    data[6] = minX;
    data[7] = maxY;
    posBuffer.update();
  }
}
