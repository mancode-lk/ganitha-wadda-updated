import * as THREE from 'three';
import type { BloomEffect } from 'postprocessing';

// The same bright-pass, 13-tap downsample and 9-tap upsample kernels used by
// postprocessing, selected with a uniform. Targets, mip levels and HDR stay intact.
const VERTEX = 'varying vec2 vUv; void main(){vUv=position.xy*0.5+0.5;gl_Position=vec4(position.xy,1.0,1.0);}';
const FRAGMENT = `
#include <common>
uniform sampler2D inputBuffer;
uniform sampler2D supportBuffer;
uniform vec2 texelSize;
uniform float threshold;
uniform float smoothing;
uniform float radius;
uniform float bloomMode;
varying vec2 vUv;
vec4 tap(vec2 offset) {
 vec2 uv=vUv+offset*texelSize;
 return texture2D(inputBuffer,uv)*float(uv.x>=0.0&&uv.x<=1.0&&uv.y>=0.0&&uv.y<=1.0);
}
void main(){
 if(bloomMode<0.5){
  vec4 c=texture2D(inputBuffer,vUv);
  gl_FragColor=c*smoothstep(threshold,threshold+smoothing,luminance(c.rgb));
 } else if(bloomMode<1.5){
  gl_FragColor=(tap(vec2(-1,1))+tap(vec2(1,1))+tap(vec2(-1,-1))+tap(vec2(1,-1)))*0.125
   +(tap(vec2(-2,2))+tap(vec2(0,2))+tap(vec2(2,2))+tap(vec2(-2,0))+tap(vec2(2,0))
    +tap(vec2(-2,-2))+tap(vec2(0,-2))+tap(vec2(2,-2))+texture2D(inputBuffer,vUv))*0.05556;
 } else {
  vec4 c=vec4(0);
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
   float w=(x==0?0.5:0.25)*(y==0?0.5:0.25);
   c+=texture2D(inputBuffer,vUv+vec2(float(x),float(y))*texelSize)*w;
  }
  gl_FragColor=mix(texture2D(supportBuffer,vUv),c,radius);
 }
 #include <colorspace_fragment>
}`;

export function shareBloomProgram(bloom: BloomEffect): void {
 const mip=bloom.mipmapBlurPass as unknown as {downsamplingMaterial:THREE.ShaderMaterial;upsamplingMaterial:THREE.ShaderMaterial};
 const materials=[bloom.luminanceMaterial,mip.downsamplingMaterial,mip.upsamplingMaterial];
 materials.forEach((m,mode)=>{
  m.vertexShader=VERTEX;m.fragmentShader=FRAGMENT;
  m.defines={FRAMEBUFFER_PRECISION_HIGH:'1'};
  m.uniforms.bloomMode=new THREE.Uniform(mode);
  m.uniforms.texelSize??=new THREE.Uniform(new THREE.Vector2());
  m.uniforms.supportBuffer??=new THREE.Uniform(null);
  m.uniforms.threshold??=new THREE.Uniform(1);
  m.uniforms.smoothing??=new THREE.Uniform(0.3);
  m.uniforms.radius??=new THREE.Uniform(0.75);
  m.name='BloomPyramid';m.needsUpdate=true;
 });
}
