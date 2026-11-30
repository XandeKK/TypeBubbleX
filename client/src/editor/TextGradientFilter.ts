import {
  Filter,
  type FilterSystem,
  GlProgram,
  Matrix,
  type RenderSurface,
  type Sprite,
  UniformGroup,
} from 'pixi.js';
import type { GradientConfig } from '../../../shared/types/editor.ts';
import { computePointsFromAngle, normalizeGradient } from './RichTextRenderer.ts';

export const MAX_GRADIENT_STOPS = 16;

export interface TextBoundsRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const VERTEX_SHADER = `
in vec2 aPosition;
out vec2 vTextureCoord;
out vec2 vSpriteUv;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;
uniform mat3 uFilterMatrix;

vec4 filterVertexPosition(void)
{
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord(void)
{
  return aPosition * (uOutputFrame.zw * uInputSize.zw);
}

void main(void)
{
  gl_Position = filterVertexPosition();
  vec2 uv = filterTextureCoord();
  vTextureCoord = uv;
  vSpriteUv = (uFilterMatrix * vec3(uv, 1.0)).xy;
}
`;

const FRAGMENT_SHADER = `
in vec2 vTextureCoord;
in vec2 vSpriteUv;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uTextBoundsNorm;
uniform vec2 uTextBoundsSize;
uniform float uGradType;
uniform vec4 uPoints;
uniform vec2 uCenter;
uniform vec2 uRadii;
uniform float uMasterOpacity;
uniform float uStopCount;
uniform vec4 uStopColors[${MAX_GRADIENT_STOPS}];
uniform float uStopOffsets[${MAX_GRADIENT_STOPS}];

vec4 evaluateStops(float t)
{
  int count = int(uStopCount + 0.5);
  if (count <= 0) {
    return vec4(1.0);
  }
  vec4 result = uStopColors[0];
  if (t <= uStopOffsets[0] || count == 1) {
    return result;
  }
  for (int i = 0; i < ${MAX_GRADIENT_STOPS - 1}; i++) {
    if (i + 1 >= count) {
      break;
    }
    float o0 = uStopOffsets[i];
    float o1 = uStopOffsets[i + 1];
    vec4 c1 = uStopColors[i + 1];
    if (t <= o1) {
      float span = max(1e-5, o1 - o0);
      float localT = clamp((t - o0) / span, 0.0, 1.0);
      return mix(uStopColors[i], c1, localT);
    }
    result = c1;
  }
  return result;
}

void main(void)
{
  vec4 tex = texture(uTexture, vTextureCoord);
  if (tex.a <= 0.0001) {
    finalColor = vec4(0.0);
    return;
  }

  vec2 tbSizeNorm = max(uTextBoundsNorm.zw, vec2(1e-5));
  vec2 tbPos = (vSpriteUv - uTextBoundsNorm.xy) / tbSizeNorm;

  float t = 0.0;
  if (uGradType < 0.5) {
    vec2 pxSize = max(uTextBoundsSize, vec2(1.0));
    vec2 p0 = uPoints.xy * pxSize;
    vec2 p1 = uPoints.zw * pxSize;
    vec2 tbPx = tbPos * pxSize;
    vec2 delta = p1 - p0;
    float denom = dot(delta, delta);
    if (denom <= 1e-6) {
      t = 0.0;
    } else {
      t = clamp(dot(tbPx - p0, delta) / denom, 0.0, 1.0);
    }
  } else {
    vec2 safeRadii = max(uRadii, vec2(1e-4));
    vec2 rel = (tbPos - uCenter) / safeRadii;
    t = clamp(length(rel), 0.0, 1.0);
  }

  vec4 grad = evaluateStops(t);
  float finalAlpha = tex.a * clamp(grad.a, 0.0, 1.0) * clamp(uMasterOpacity, 0.0, 1.0);
  finalColor = vec4(grad.rgb * finalAlpha, finalAlpha);
}
`;

function parseHexToRgbNorm(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace('#', '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return [
      parseInt(cleaned.slice(0, 2), 16) / 255,
      parseInt(cleaned.slice(2, 4), 16) / 255,
      parseInt(cleaned.slice(4, 6), 16) / 255,
    ];
  }
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return [
      parseInt(cleaned[0] + cleaned[0], 16) / 255,
      parseInt(cleaned[1] + cleaned[1], 16) / 255,
      parseInt(cleaned[2] + cleaned[2], 16) / 255,
    ];
  }
  return [1, 1, 1];
}

/**
 * GPU Filter for real-time gradient rendering on white text / outline alpha masks.
 * Maps gradient coordinates strictly to the actual rendered glyph bounding box (`textBounds`),
 * supporting linear angles/endpoints and elliptical radial gradients without Canvas re-rasterization.
 */
export class TextGradientFilter extends Filter {
  private targetSprite: Sprite | null = null;
  private readonly gradUniforms: UniformGroup<{
    uFilterMatrix: { value: Matrix; type: 'mat3x3<f32>' };
    uTextBoundsNorm: { value: Float32Array; type: 'vec4<f32>' };
    uTextBoundsSize: { value: Float32Array; type: 'vec2<f32>' };
    uGradType: { value: number; type: 'f32' };
    uPoints: { value: Float32Array; type: 'vec4<f32>' };
    uCenter: { value: Float32Array; type: 'vec2<f32>' };
    uRadii: { value: Float32Array; type: 'vec2<f32>' };
    uMasterOpacity: { value: number; type: 'f32' };
    uStopCount: { value: number; type: 'f32' };
    uStopColors: { value: Float32Array; type: 'vec4<f32>'; size: number };
    uStopOffsets: { value: Float32Array; type: 'f32'; size: number };
  }>;

  constructor(targetSprite?: Sprite | null) {
    const glProgram = GlProgram.from({
      vertex: VERTEX_SHADER,
      fragment: FRAGMENT_SHADER,
      name: 'typebubblex-text-gradient-v1',
      preferredFragmentPrecision: 'highp',
    });

    const gradUniforms = new UniformGroup({
      uFilterMatrix: { value: new Matrix(), type: 'mat3x3<f32>' },
      uTextBoundsNorm: { value: new Float32Array([0, 0, 1, 1]), type: 'vec4<f32>' },
      uTextBoundsSize: { value: new Float32Array([100, 40]), type: 'vec2<f32>' },
      uGradType: { value: 0, type: 'f32' },
      uPoints: { value: new Float32Array([0, 0.5, 1, 0.5]), type: 'vec4<f32>' },
      uCenter: { value: new Float32Array([0.5, 0.5]), type: 'vec2<f32>' },
      uRadii: { value: new Float32Array([0.55, 0.55]), type: 'vec2<f32>' },
      uMasterOpacity: { value: 1, type: 'f32' },
      uStopCount: { value: 2, type: 'f32' },
      uStopColors: {
        value: new Float32Array(MAX_GRADIENT_STOPS * 4),
        type: 'vec4<f32>',
        size: MAX_GRADIENT_STOPS,
      },
      uStopOffsets: {
        value: new Float32Array(MAX_GRADIENT_STOPS),
        type: 'f32',
        size: MAX_GRADIENT_STOPS,
      },
    });

    super({
      glProgram,
      resources: {
        gradUniforms,
      },
      padding: 0,
      clipToViewport: false,
    });

    this.gradUniforms = gradUniforms;
    this.targetSprite = targetSprite ?? null;
  }

  public setTargetSprite(sprite: Sprite | null): void {
    this.targetSprite = sprite;
  }

  public updateGradient(
    rawGradient: GradientConfig,
    textBounds: TextBoundsRect,
    totalWidth: number,
    totalHeight: number
  ): void {
    const gradient = normalizeGradient(rawGradient);
    const u = this.gradUniforms.uniforms;

    const safeTotalW = Math.max(1, totalWidth);
    const safeTotalH = Math.max(1, totalHeight);
    const tbW = Math.max(1, textBounds.width);
    const tbH = Math.max(1, textBounds.height);

    u.uTextBoundsNorm[0] = textBounds.x / safeTotalW;
    u.uTextBoundsNorm[1] = textBounds.y / safeTotalH;
    u.uTextBoundsNorm[2] = tbW / safeTotalW;
    u.uTextBoundsNorm[3] = tbH / safeTotalH;
    u.uTextBoundsSize[0] = tbW;
    u.uTextBoundsSize[1] = tbH;

    u.uGradType = gradient.type === 'radial' ? 1 : 0;

    const computed = computePointsFromAngle(gradient.angle);
    const sp = gradient.startPoint ?? computed.startPoint;
    const ep = gradient.endPoint ?? computed.endPoint;
    u.uPoints[0] = sp.x;
    u.uPoints[1] = sp.y;
    u.uPoints[2] = ep.x;
    u.uPoints[3] = ep.y;

    u.uCenter[0] = gradient.center?.x ?? 0.5;
    u.uCenter[1] = gradient.center?.y ?? 0.5;
    u.uRadii[0] = Math.max(1e-4, gradient.radiusX ?? gradient.radius ?? 0.55);
    u.uRadii[1] = Math.max(1e-4, gradient.radiusY ?? gradient.radius ?? 0.55);
    u.uMasterOpacity = Math.max(0, Math.min(1, gradient.opacity));

    const sorted = [...gradient.stops].sort((a, b) => a.offset - b.offset);
    let stops = sorted;
    if (sorted.length > MAX_GRADIENT_STOPS) {
      stops = [];
      for (let i = 0; i < MAX_GRADIENT_STOPS; i++) {
        const idx = Math.round((i / (MAX_GRADIENT_STOPS - 1)) * (sorted.length - 1));
        stops.push(sorted[idx]);
      }
    }

    const count = Math.min(MAX_GRADIENT_STOPS, stops.length);
    u.uStopCount = count;
    for (let i = 0; i < count; i++) {
      const s = stops[i];
      const [r, g, b] = parseHexToRgbNorm(s.color);
      const base = i * 4;
      u.uStopColors[base] = r;
      u.uStopColors[base + 1] = g;
      u.uStopColors[base + 2] = b;
      u.uStopColors[base + 3] = Math.max(0, Math.min(1, s.opacity));
      u.uStopOffsets[i] = Math.max(0, Math.min(1, s.offset));
    }

    this.gradUniforms.update();
  }

  public override apply(
    filterManager: FilterSystem,
    input: Parameters<Filter['apply']>[1],
    output: RenderSurface,
    clearMode: boolean
  ): void {
    if (
      this.targetSprite &&
      this.targetSprite.texture &&
      !this.targetSprite.texture.destroyed &&
      this.targetSprite.texture.orig.width > 0 &&
      this.targetSprite.texture.orig.height > 0
    ) {
      filterManager.calculateSpriteMatrix(this.gradUniforms.uniforms.uFilterMatrix, this.targetSprite);
      this.gradUniforms.update();
    }
    filterManager.applyFilter(this, input, output, clearMode);
  }
}
