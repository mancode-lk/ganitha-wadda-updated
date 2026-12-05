// The menu stage is MenuScene now (DESIGN §16.5, §17.5: the live home diorama, the crew studio and
// the result framing). ShowcaseScene stays as its old name for callers and tools that import it.
export { MenuScene as ShowcaseScene, fitSegment, menuPixelRatio } from './MenuScene';
export type { MenuBand as ShowcaseBand, MenuFraming as ShowcaseFraming, MenuPose as ShowcasePose } from './MenuScene';
