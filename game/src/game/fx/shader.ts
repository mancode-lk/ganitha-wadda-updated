// The one VFX program (DESIGN §15, §8.2): stateless GPU particles and shader-animated ambient life.
// Registered as the factory family 'FxParticleMaterial' (one program per session for every particle
// system, both blend modes and the life layer: blending is material state, the mode is per instance).
//
// Instance attributes (an InstancedInterleavedBuffer, 32 floats per particle, written once at spawn):
//   aP  x, y, z, t0           spawn position (unbent world; offset from the anchor) and spawn time
//   aV  vx, vy, vz, life      initial velocity (m/s) and lifetime (s)
//   aS  size, sizeEnd, rot0, spin     size (m) at birth, multiplier at death, rotation (rad), spin (rad/s)
//   aF  gravityY, drag, sway, flutterHz   (orbit: sway = radius, flutterHz = rev/s)
//   aC0 start colour rgba (linear, HDR allowed for additive)
//   aC1 end colour rgba
//   aT  cell, frames, seed, mode    atlas cell (8 x 8), flipbook frames over life (1 = fixed), seed 0..1
//   aE  fadeIn, fadeOut, stretch, anchor + 10 * soft
// Age-based modes: 0 camera billboard, 1 ground-flat, 2 velocity-stretched, 3 screen (NDC), 4 y-axis
// billboard, 5 orbit (camera billboard circling the anchor).
// Life modes (looping, clock uLifeTime, wrapped into a window around the runner, never in the
// camera-to-gate volume: see lifePaths.ts, the CPU mirror the tests sample):
//   8 flyer   aP x0 y0 z0 -; aV vx - vz halfWidth; aF - ampY freq flapHz
//   9 flutter aP x0 y0 z0 -; aF ampX ampY freq flapHz
//  10 fall    aP x0 y0 z0 -; aV - fallSpeed - height; aF ampX - freq -
//  11 drift   aP x0 y0 z0 -; aF ampX ampY freq blinkHz
//   life aE = window ahead L, behind B, far fade, soft
import { CURVE_GLSL, FOG_PARS, GRADE_FRAGMENT, GRADE_PARS, uniformDecl } from '../materials/chunks';

export const FX_VERTEX = /* glsl */ `
#include <common>
${CURVE_GLSL.header}
${FOG_PARS}
uniform float uFxTime;
uniform float uLifeTime;
uniform vec3 uAnchorRunner;
uniform float uAnchorGateZ;
uniform float uLifeOriginZ;
uniform vec4 uGateVol;
attribute vec4 aP;
attribute vec4 aV;
attribute vec4 aS;
attribute vec4 aF;
attribute vec4 aC0;
attribute vec4 aC1;
attribute vec4 aT;
attribute vec4 aE;
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vWorld;
varying vec4 vFog;
varying float vFlags;
varying float vUnbentY;

vec2 cellUv( float cell, vec2 q ) {
	float col = mod( cell, 8.0 );
	float row = floor( cell / 8.0 );
	vec2 uv = vec2( q.x + 0.5, 0.5 - q.y );
	return ( vec2( col, row ) + clamp( uv, 0.004, 0.996 ) ) / 8.0;
}

void collapse() {
	gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
	vColor = vec4( 0.0 );
}

float wrapAhead( float z, float L, float B ) {
	// distance ahead of the runner (d = originZ - z), wrapped into [-B, L - B)
	return mod( uLifeOriginZ - z + B, L ) - B;
}

void main() {
	float mode = aT.w;
	float seed = aT.z;
	vec2 q = position.xy;
	vec3 center;
	float size;
	float rot;
	float alpha = 1.0;
	float cell = aT.x;
	vec4 col;
	float softFlag = 0.0;
	float stretch = 1.0;
	vec3 vel = vec3( 0.0, 1.0, 0.0 );
	float screen = 0.0;
	if ( mode < 7.5 ) {
		float age = uFxTime - aP.w;
		float life = aV.w;
		if ( age < 0.0 || age >= life || life <= 0.0 ) { collapse(); return; }
		float u = age / life;
		float drag = aF.y;
		float k = drag > 1e-4 ? ( 1.0 - exp( - drag * age ) ) / drag : age;
		center = aP.xyz + aV.xyz * k + vec3( 0.0, 0.5 * aF.x * age * age, 0.0 );
		vel = aV.xyz * ( drag > 1e-4 ? exp( - drag * age ) : 1.0 ) + vec3( 0.0, aF.x * age, 0.0 );
		float anchor = mod( aE.w, 10.0 );
		softFlag = step( 9.5, aE.w );
		if ( mode > 4.5 ) {
			// orbit: sway = radius, flutterHz = revolutions per second
			float ph = seed * 6.2831853 + age * aF.w * 6.2831853;
			center += vec3( cos( ph ) * aF.z, sin( ph * 2.0 ) * 0.05, sin( ph ) * aF.z );
		} else if ( aF.z > 0.0 ) {
			float f = max( aF.w, 0.5 );
			center.x += aF.z * sin( age * f * 3.1415927 + seed * 6.2831853 );
			center.z += aF.z * 0.6 * cos( age * f * 2.3 + seed * 12.0 );
		}
		if ( anchor > 1.5 ) center.z += uAnchorGateZ;
		else if ( anchor > 0.5 ) center += uAnchorRunner;
		// fully faded this close to the camera (fragment near fade): skip the fill (overdraw, §3.6)
		if ( mode < 2.5 || mode > 3.5 ) { if ( distance( center, cameraPosition ) < 0.9 ) { collapse(); return; } }
		size = aS.x * mix( 1.0, aS.y, u );
		rot = aS.z + aS.w * age;
		col = mix( aC0, aC1, u );
		float fin = aE.x > 1e-4 ? smoothstep( 0.0, aE.x, u ) : 1.0;
		alpha = fin * ( 1.0 - smoothstep( aE.y, 1.0, u ) );
		if ( aT.y > 1.5 ) cell = aT.x + floor( min( u * aT.y, aT.y - 0.001 ) );
		if ( aF.w > 0.0 && mode < 0.5 && aF.z > 0.0 ) q.x *= max( 0.2, abs( cos( age * aF.w * 6.2831853 + seed * 9.0 ) ) );
		stretch = aE.z > 0.0 ? aE.z : 1.0;
		screen = step( 2.5, mode ) * step( mode, 3.5 );
	} else {
		// ---- ambient life: looping paths, no CPU state
		float t = uLifeTime;
		float L = aE.x;
		float B = aE.y;
		float ph = seed * 6.2831853;
		vec3 p = aP.xyz;
		float flapHz = aF.w;
		if ( mode < 8.5 ) {
			float W = aV.w;
			p.x = mod( p.x + aV.x * t + W, 2.0 * W ) - W;
			p.y += aF.y * sin( aF.z * t + ph );
			p.z += aV.z * t;
			alpha *= smoothstep( W, W - 12.0, abs( p.x ) );
		} else if ( mode < 9.5 ) {
			p.x += aF.x * sin( aF.z * t + ph ) + 0.5 * aF.x * sin( aF.z * 2.3 * t + ph * 1.7 );
			p.y += aF.y * ( 0.5 + 0.5 * sin( aF.z * 1.7 * t + ph * 3.0 ) );
			p.z += aF.x * cos( aF.z * 0.8 * t + ph * 2.0 );
		} else if ( mode < 10.5 ) {
			float H = aV.w;
			float dropped = mod( t * aV.y + seed * H, H );
			p.y -= dropped;
			p.x += aF.x * sin( aF.z * t + ph );
			p.z += aF.x * 0.6 * cos( aF.z * 0.7 * t + ph * 2.0 );
			alpha *= smoothstep( 0.0, 0.12 * H, dropped ) * smoothstep( 0.0, 0.5, p.y );
		} else {
			p.x += aF.x * sin( aF.z * t + ph );
			p.y += aF.y * sin( aF.z * 1.3 * t + ph * 2.0 );
			p.z += aF.x * cos( aF.z * 0.9 * t + ph * 3.0 );
			if ( flapHz > 0.0 ) alpha *= 0.35 + 0.65 * smoothstep( -0.2, 0.8, sin( t * flapHz + ph ) );
			flapHz = 0.0;
		}
		float d = wrapAhead( p.z, L, B );
		p.z = uLifeOriginZ - d;
		alpha *= 1.0 - smoothstep( L - B - aE.z, L - B, d );
		// R4 guard (paths are built outside it; this only protects against bad data)
		float inGate = uGateVol.w * step( abs( p.x ), uGateVol.x ) * step( p.y, 5.5 ) * step( uGateVol.z, p.z ) * step( p.z, uGateVol.y );
		alpha *= 1.0 - inGate;
		center = p;
		size = aS.x;
		rot = aS.z + aS.w * t;
		col = aC0;
		if ( flapHz > 0.0 && aT.y > 1.5 ) cell = aT.x + floor( mod( t * flapHz + seed * aT.y, aT.y ) );
		softFlag = step( 0.5, aE.w );
		mode = 0.0;
	}
	if ( alpha * col.a <= 0.0 ) { collapse(); return; }
	vFlags = softFlag + 2.0 * screen;
	vUv = cellUv( cell, q );
	vColor = vec4( col.rgb, col.a * alpha );
	float c = cos( rot );
	float s = sin( rot );
	vec2 rq = vec2( c * q.x - s * q.y, s * q.x + c * q.y );
	if ( screen > 0.5 ) {
		// NDC streak: aP.xy (+ velocity in NDC/s) and size in NDC height units, stretched along the velocity
		float aspect = projectionMatrix[ 1 ][ 1 ] / projectionMatrix[ 0 ][ 0 ];
		float age = uFxTime - aP.w;
		vec2 pos = aP.xy + aV.xy * age;
		vec2 ax = normalize( aV.xy + vec2( 1e-5 ) );
		vec2 sd = vec2( - ax.y, ax.x );
		vec2 p2 = pos + ( sd * q.x * size + ax * q.y * size * stretch ) * vec2( 1.0 / aspect, 1.0 );
		vWorld = cameraPosition;
		vUnbentY = 1.0;
		vFog = vec4( 0.0 );
		gl_Position = vec4( p2, 0.0, 1.0 );
		return;
	}
	vUnbentY = center.y;
	center.y -= ganithaCurveDrop( center.z );
	vec3 right = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
	vec3 up = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
	vec3 w;
	if ( mode < 0.5 || mode > 4.5 ) {
		w = center + right * rq.x * size + up * rq.y * size;
	} else if ( mode < 1.5 ) {
		w = center + vec3( rq.x * size, 0.0, rq.y * size * stretch );
	} else {
		vec3 axis = mode < 2.5 ? normalize( vel + vec3( 0.0, 1e-4, 0.0 ) ) : vec3( 0.0, 1.0, 0.0 );
		vec3 toCam = normalize( cameraPosition - center );
		vec3 side = normalize( cross( axis, toCam ) + vec3( 1e-4, 0.0, 0.0 ) );
		w = center + side * q.x * size + axis * q.y * size * stretch;
	}
	vUnbentY += w.y - center.y;
	vWorld = w;
	vFog = ganithaFog( w );
	gl_Position = projectionMatrix * viewMatrix * vec4( w, 1.0 );
}
`;

export const FX_FRAGMENT = /* glsl */ `
#include <common>
uniform sampler2D uAtlas;
uniform float uGroundY;
uniform float uFxIntensity;
uniform sampler2D uSoftDepth;
uniform float uSoftDepthEnabled;
uniform vec2 uSoftCamera;
${uniformDecl('vec2', 'uResolution')}
${GRADE_PARS}
precision mediump float;
varying vec2 vUv;
varying vec4 vColor;
varying highp vec3 vWorld;
varying vec4 vFog;
varying float vFlags;
varying highp float vUnbentY;
void main() {
	vec4 tex = texture2D( uAtlas, vUv );
	vec3 rgb = vColor.rgb * tex.rgb * uFxIntensity;
	float a = vColor.a * tex.a;
	if ( vFlags < 1.5 ) {
		float camDist = distance( vWorld, cameraPosition );
		a *= smoothstep( 0.9, 2.0, camDist );
        if ( vFlags > 0.5 ) {
            if ( uSoftDepthEnabled > 0.5 ) {
                float d = texture2D( uSoftDepth, gl_FragCoord.xy / uResolution ).r;
                float near = uSoftCamera.x, far = uSoftCamera.y;
                float sceneZ = near * far / (far - d * (far - near));
                float particleZ = near * far / (far - gl_FragCoord.z * (far - near));
                a *= clamp((sceneZ - particleZ) / 0.2, 0.0, 1.0);
            } else a *= smoothstep( uGroundY, uGroundY + 0.2, vUnbentY );
        }
		a *= 1.0 - vFog.a;
	}
	if ( a <= 0.003 ) discard;
	gl_FragColor = vec4( rgb, a );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	${GRADE_FRAGMENT}
}
`;

/** Floats per particle in the interleaved instance buffer. */
export const FX_STRIDE = 32;

/** Attribute offsets (floats) in a particle record. */
export const FX_OFFSET = { aP: 0, aV: 4, aS: 8, aF: 12, aC0: 16, aC1: 20, aT: 24, aE: 28 } as const;

export const FX_MODE = { camera: 0, ground: 1, stretched: 2, screen: 3, y_axis: 4, orbit: 5, flyer: 8, flutter: 9, fall: 10, drift: 11 } as const;
export const FX_ANCHOR = { world: 0, runner: 1, gate: 2 } as const;
