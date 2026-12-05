import { Vector2, type Texture } from 'three';

export const PARTICLE_LAYER = 26;
export const SoftDepth = {
  uSoftDepth: { value: null as Texture | null },
  uSoftDepthEnabled: { value: 0 },
  uSoftCamera: { value: new Vector2(0.1, 260) },
};
