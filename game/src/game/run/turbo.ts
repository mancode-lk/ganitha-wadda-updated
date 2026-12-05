export const TURBO = { streak: 3, duration: 4.5, boost: .25, easeIn: .3, easeOut: .65 } as const;
const smooth = (v:number) => { const x=Math.max(0,Math.min(1,v));return x*x*(3-2*x); };
export function turboWeight(left:number):number {
  if(left<=0)return 0;
  return smooth((TURBO.duration-left)/TURBO.easeIn)*smooth(left/TURBO.easeOut);
}
