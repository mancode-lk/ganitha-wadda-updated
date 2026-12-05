// BackdropMaterial (DESIGN §8.2, §9.4 L4, §19.3): the 360 deg horizon strips on camera-centred
// cylinders at 700 and 900 m. ShaderMaterial, alpha blended over the sky. The strips are rendered
// in Blender under the world's sky with the aerial haze baked in: no fog (a horizon-haze blend
// uniform only), never bent, exposure + tone mapping + the Direct grade apply. Central cylindrical
// projection: rows are linear in tan(elevation), so on a cylinder of radius R centred on the
// camera, v is linear in height (world/pack PackBackdropLayer).
//
// CONTRACT (WP08 Backdrop): backdropCylinderGeometry(layer) for a PackBackdropLayer-like
// { radius, elMin, elMax, azimuthStart }; the mesh follows the camera (x, z and y = cameraY of the
// render), renderOrder below transparents, depthWrite false.
import * as THREE from 'three';
import { getGradeUniforms } from '../../gfx/Pipeline';
import { SharedUniforms } from '../../gfx/SharedUniforms';
import type { FamilyContext, MaterialFamilyDef } from '../MaterialFactory';
import { GRADE_FRAGMENT, GRADE_PARS } from '../chunks';
import { blackTexture } from '../uniforms';

export interface BackdropParams {
  map?: THREE.Texture | null;
  /** 0..1: blend of the strip's bottom toward the fog colour (horizon haze). */
  haze?: number;
}

const VERTEX = /* glsl */ `
#include <common>
varying vec2 vUv;
varying vec3 vDir;
void main() {
	vUv = uv;
	vDir = ( modelMatrix * vec4( position, 0.0 ) ).xyz;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const FRAGMENT = /* glsl */ `
#include <common>
uniform sampler2D uStrip;
uniform sampler2D uFogSky;
uniform float uFogExposure;
uniform float uHaze;
${GRADE_PARS}
varying vec2 vUv;
varying vec3 vDir;
void main() {
	vec4 t = texture2D( uStrip, vUv );
	vec3 fog = textureLod( uFogSky, equirectUv( normalize( vDir ) ), 0.0 ).rgb * uFogExposure;
	vec3 rgb = mix( t.rgb, fog, uHaze * smoothstep( 0.6, 1.0, vUv.y ) );
	gl_FragColor = vec4( rgb, t.a );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	${GRADE_FRAGMENT}
}
`;

function createBackdrop(p: BackdropParams, ctx: FamilyContext): THREE.ShaderMaterial {
  const s = SharedUniforms;
  const g = getGradeUniforms();
  const m = new THREE.ShaderMaterial({
    name: 'BackdropMaterial',
    uniforms: {
      uStrip: { value: p.map ?? blackTexture() },
      uFogSky: s.uFogSky as THREE.IUniform,
      uFogExposure: s.uFogExposure,
      uHaze: { value: p.haze ?? 0.25 },
      uResolution: s.uResolution,
      uSatPulse: s.uSatPulse,
      uLut: g.uLut,
      uLutSize: g.uLutSize,
      uVignette: g.uVignette,
      uVignetteOffset: g.uVignetteOffset,
      uDither: g.uDither,
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    fog: false,
    toneMapped: true,
  });
  return ctx.finish(m, 'strip');
}

/** An open cylinder strip for one backdrop layer (v linear in height = linear in tan(elevation)). */
export function backdropCylinderGeometry(o: { radius: number; elMin: number; elMax: number; azimuthStart?: number; segments?: number }): THREE.BufferGeometry {
  const seg = o.segments ?? 96;
  const r = o.radius;
  const y0 = r * Math.tan((o.elMin * Math.PI) / 180);
  const y1 = r * Math.tan((o.elMax * Math.PI) / 180);
  const az0 = ((o.azimuthStart ?? -180) * Math.PI) / 180;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const az = az0 + (i / seg) * Math.PI * 2;
    // Azimuth from -z, + to the right (+x).
    const x = Math.sin(az) * r;
    const z = -Math.cos(az) * r;
    pos.push(x, y1, z, x, y0, z);
    uv.push(i / seg, 0, i / seg, 1);
    if (i < seg) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), r * 2);
  return g;
}

export const BackdropMaterialFamily: MaterialFamilyDef<BackdropParams> = {
  tags: ['backdrop'],
  worldSpace: false,
  description: 'L4 horizon strips on camera-centred cylinders, haze baked, never bent or fogged',
  create: createBackdrop,
  precompile: () => [{ params: {}, geometry: () => backdropCylinderGeometry({ radius: 10, elMin: -6, elMax: 10, segments: 8 }) }],
};
