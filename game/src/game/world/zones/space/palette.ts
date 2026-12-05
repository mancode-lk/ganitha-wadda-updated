// Space palette (WP13): every emissive colour the Space zone module and its shader add, in one pure module so
// the R3 test (tests/world/tea-space-packs.test.ts) can check them without a renderer. Linear RGB.
// Violet, magenta and warm amber only: never the reserved gate cyan (#5AD7FF), the correct mint (#3EE6A0) or
// the wrong coral (#FF6B5A) (DESIGN §1.2 R3).
import * as THREE from 'three';

/** Lane strips (LaneStripMaterial colour). */
export const LANE_STRIP_COLOR = new THREE.Color(0.54, 0.36, 1.0);
/** Hologram arches: violet at the base, magenta at the top. */
export const HOLO_COLORS = { a: new THREE.Color(0.42, 0.22, 1.0), b: new THREE.Color(0.85, 0.3, 0.95) };
/** Rocket flame body (warm amber; the flame sits at x >= 26 m). */
export const FLAME_COLOR = new THREE.Color(1.0, 0.62, 0.22);
/** Emissive colours the zone adds to the world. */
export const SPACE_ZONE_EMISSIVES: readonly THREE.Color[] = [LANE_STRIP_COLOR, HOLO_COLORS.a, HOLO_COLORS.b, FLAME_COLOR];
