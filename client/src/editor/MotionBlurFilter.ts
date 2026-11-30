import {
  Filter,
  type FilterSystem,
  GlProgram,
  type RenderSurface,
  TexturePool,
  UniformGroup,
} from 'pixi.js';
import type { MotionBlurConfig } from '../../../shared/types/editor.ts';

const VERTEX_SHADER = `
in vec2 aPosition;
out vec2 vTextureCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

vec4 filterVertexPosition( void )
{
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord( void )
{
  return aPosition * (uOutputFrame.zw * uInputSize.zw);
}

void main(void)
{
  gl_Position = filterVertexPosition();
  vTextureCoord = filterTextureCoord();
}
`;

const FRAGMENT_SHADER = `
in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uInputClamp;
uniform vec2 uStepDirection;
uniform float uDistance;
uniform float uIntensity;
uniform float uMode;

vec4 sampleClamped(vec2 uv)
{
  if (uv.x < uInputClamp.x || uv.x > uInputClamp.z || uv.y < uInputClamp.y || uv.y > uInputClamp.w) {
    return vec4(0.0);
  }
  return texture(uTexture, uv);
}

void main(void)
{
  vec4 base = sampleClamped(vTextureCoord);
  if (uIntensity <= 0.001 || uDistance <= 0.05) {
    finalColor = base;
    return;
  }

  vec2 stepUv = uStepDirection * uDistance * uInputSize.zw;
  vec4 acc = vec4(0.0);
  float totalWeight = 0.0;

  const int SAMPLES = 25;
  for (int i = 0; i < SAMPLES; i++) {
    float norm = float(i) / float(SAMPLES - 1);
    float t = 0.0;
    if (uMode > 0.5 && uMode < 1.5) {
      // Bidirectional (-0.5 .. 0.5)
      t = norm - 0.5;
    } else if (uMode >= 1.5) {
      // Backward (-1.0 .. 0.0)
      t = -norm;
    } else {
      // Forward (0.0 .. 1.0)
      t = norm;
    }

    float weight = 1.0 - abs(t) * 0.45;
    vec2 uv = vTextureCoord + stepUv * t;
    acc += sampleClamped(uv) * weight;
    totalWeight += weight;
  }

  vec4 blurred = acc / max(0.0001, totalWeight);
  finalColor = mix(base, blurred, clamp(uIntensity, 0.0, 1.0));
}
`;

interface BlurPassSpec {
  dirX: number;
  dirY: number;
  distance: number;
  mode: number;
}

/**
 * Multi-pass GPU motion blur filter for PixiJS v8.
 * Supports directional blur (forward/bidirectional/backward + angle + distance)
 * as well as independent horizontal and vertical blur passes with proper uInputClamp bounds.
 */
export class MotionBlurFilter extends Filter {
  private motionUniforms: UniformGroup<{
    uStepDirection: { value: Float32Array; type: 'vec2<f32>' };
    uDistance: { value: number; type: 'f32' };
    uIntensity: { value: number; type: 'f32' };
    uMode: { value: number; type: 'f32' };
  }>;

  private config: MotionBlurConfig = {
    enabled: true,
    intensity: 65,
    direction: 'bidirectional',
    angle: 0,
    distance: 24,
    horizontalBlur: 0,
    verticalBlur: 0,
  };

  private renderScale = 1;

  constructor(config?: Partial<MotionBlurConfig>, renderScale = 1) {
    const glProgram = GlProgram.from({
      vertex: VERTEX_SHADER,
      fragment: FRAGMENT_SHADER,
      name: 'typebubblex-motion-blur-v2',
      preferredFragmentPrecision: 'highp',
    });

    const motionUniforms = new UniformGroup({
      uStepDirection: { value: new Float32Array([1, 0]), type: 'vec2<f32>' },
      uDistance: { value: 24, type: 'f32' },
      uIntensity: { value: 0.65, type: 'f32' },
      uMode: { value: 1, type: 'f32' },
    });

    super({
      glProgram,
      resources: {
        motionUniforms,
      },
      padding: 32,
      clipToViewport: false,
    });

    this.motionUniforms = motionUniforms;
    this.renderScale = Math.max(0.05, renderScale);
    if (config) {
      this.updateConfig(config, renderScale);
    }
  }

  public updateConfig(config: Partial<MotionBlurConfig>, renderScale?: number): void {
    if (renderScale !== undefined) {
      this.renderScale = Math.max(0.05, renderScale);
    }
    this.config = {
      enabled: config.enabled ?? this.config.enabled,
      intensity: Math.max(0, Math.min(100, config.intensity ?? this.config.intensity)),
      direction: config.direction ?? this.config.direction,
      angle: config.angle ?? this.config.angle,
      distance: Math.max(0, Math.min(200, config.distance ?? this.config.distance)),
      horizontalBlur: Math.max(0, Math.min(200, config.horizontalBlur ?? this.config.horizontalBlur)),
      verticalBlur: Math.max(0, Math.min(200, config.verticalBlur ?? this.config.verticalBlur)),
    };

    const effectiveScale = this.renderScale;
    const maxRadius =
      (this.config.distance + this.config.horizontalBlur + this.config.verticalBlur) *
      effectiveScale *
      Math.max(0.25, this.config.intensity / 100);
    this.padding = Math.ceil(maxRadius) + 8;

    const rad = (this.config.angle * Math.PI) / 180;
    const dirVec = this.motionUniforms.uniforms.uStepDirection;
    dirVec[0] = Math.cos(rad);
    dirVec[1] = Math.sin(rad);
    this.motionUniforms.uniforms.uDistance = this.config.distance * effectiveScale;
    this.motionUniforms.uniforms.uIntensity = this.config.intensity / 100;
    this.motionUniforms.uniforms.uMode =
      this.config.direction === 'bidirectional' ? 1 : this.config.direction === 'backward' ? 2 : 0;
    this.motionUniforms.update();
  }

  private buildPasses(): BlurPassSpec[] {
    const passes: BlurPassSpec[] = [];
    const scale = this.renderScale;

    if (this.config.distance > 0.05) {
      const rad = (this.config.angle * Math.PI) / 180;
      const mode =
        this.config.direction === 'bidirectional' ? 1 : this.config.direction === 'backward' ? 2 : 0;
      passes.push({
        dirX: Math.cos(rad),
        dirY: Math.sin(rad),
        distance: this.config.distance * scale,
        mode,
      });
    }

    if (this.config.horizontalBlur > 0.05) {
      passes.push({
        dirX: 1,
        dirY: 0,
        distance: this.config.horizontalBlur * scale * 2,
        mode: 1,
      });
    }

    if (this.config.verticalBlur > 0.05) {
      passes.push({
        dirX: 0,
        dirY: 1,
        distance: this.config.verticalBlur * scale * 2,
        mode: 1,
      });
    }

    return passes;
  }

  public override apply(
    filterManager: FilterSystem,
    input: Parameters<Filter['apply']>[1],
    output: RenderSurface,
    clearMode: boolean
  ): void {
    const passes = this.buildPasses();
    const intensityNorm = Math.max(0, Math.min(1, this.config.intensity / 100));

    if (passes.length === 0 || intensityNorm <= 0.001) {
      this.motionUniforms.uniforms.uDistance = 0;
      this.motionUniforms.uniforms.uIntensity = 0;
      this.motionUniforms.update();
      filterManager.applyFilter(this, input, output, clearMode);
      return;
    }

    if (passes.length === 1) {
      const p = passes[0];
      this.motionUniforms.uniforms.uStepDirection[0] = p.dirX;
      this.motionUniforms.uniforms.uStepDirection[1] = p.dirY;
      this.motionUniforms.uniforms.uDistance = p.distance;
      this.motionUniforms.uniforms.uIntensity = intensityNorm;
      this.motionUniforms.uniforms.uMode = p.mode;
      this.motionUniforms.update();
      filterManager.applyFilter(this, input, output, clearMode);
      return;
    }

    const tempA = TexturePool.getSameSizeTexture(input);
    const tempB = passes.length > 2 ? TexturePool.getSameSizeTexture(input) : null;
    let src = input;

    for (let i = 0; i < passes.length; i++) {
      const p = passes[i];
      const isLast = i === passes.length - 1;
      const dst: RenderSurface = isLast ? output : i % 2 === 0 ? tempA : tempB!;

      this.motionUniforms.uniforms.uStepDirection[0] = p.dirX;
      this.motionUniforms.uniforms.uStepDirection[1] = p.dirY;
      this.motionUniforms.uniforms.uDistance = p.distance;
      this.motionUniforms.uniforms.uIntensity = intensityNorm;
      this.motionUniforms.uniforms.uMode = p.mode;
      this.motionUniforms.update();

      const prevBlend = this._state.blend;
      this._state.blend = isLast ? prevBlend : false;
      filterManager.applyFilter(this, src, dst, isLast ? clearMode : true);
      this._state.blend = prevBlend;

      if (!isLast) {
        src = dst as Parameters<Filter['apply']>[1];
      }
    }

    TexturePool.returnTexture(tempA);
    if (tempB) {
      TexturePool.returnTexture(tempB);
    }
  }
}
