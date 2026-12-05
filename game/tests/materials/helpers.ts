// Test helpers for the material factory: run a material's onBeforeCompile against the real r187
// shader sources (no WebGL needed) and return the patched shader text.
import * as THREE from 'three';

export interface PatchedShader {
  vertexShader: string;
  fragmentShader: string;
  uniforms: Record<string, THREE.IUniform>;
}

const LIB: Record<string, keyof typeof THREE.ShaderLib> = {
  MeshStandardMaterial: 'physical',
  MeshPhysicalMaterial: 'physical',
  MeshDepthMaterial: 'depth',
  MeshBasicMaterial: 'basic',
  MeshLambertMaterial: 'lambert',
};

/** The shader a material compiles to (built-in source + onBeforeCompile, or ShaderMaterial source). */
export function compileText(material: THREE.Material): PatchedShader {
  const sm = material as THREE.ShaderMaterial;
  if (sm.isShaderMaterial) {
    return { vertexShader: sm.vertexShader, fragmentShader: sm.fragmentShader, uniforms: sm.uniforms };
  }
  const lib = THREE.ShaderLib[LIB[material.type] ?? 'physical'];
  const shader = {
    vertexShader: lib.vertexShader,
    fragmentShader: lib.fragmentShader,
    uniforms: THREE.UniformsUtils.clone(lib.uniforms),
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return { vertexShader: shader.vertexShader, fragmentShader: shader.fragmentShader, uniforms: shader.uniforms as Record<string, THREE.IUniform> };
}

/** Expands `#include <chunk>` recursively (what three does before compiling). */
export function resolveIncludes(src: string): string {
  return src.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (_m, name: string) => {
    const chunk = (THREE.ShaderChunk as Record<string, string>)[name];
    return chunk ? resolveIncludes(chunk) : '';
  });
}
