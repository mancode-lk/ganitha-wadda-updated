import { Color } from 'three';
import type { ProbeSample } from './types';

/** Neutral reusable storage; the active pack supplies its lighting each frame. */
export function createProbeSample(): ProbeSample {
  return { sunVis: 1, skyVis: 1, local: new Color(0, 0, 0), bounce: new Color(0, 0, 0) };
}
