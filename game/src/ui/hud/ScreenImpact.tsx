import { memo, useMemo } from 'react';
import { RECOVERY, screenCrack } from '../../game/run/recoveryTimeline';
import { buildFracture, shardPose } from './fractureGeometry';

// Geometry is generated once for each actual contact, not a fixed fracture image. Refraction is
// represented by paired dark/bright edges instead of a costly full-screen scene-copy pass.

export const ScreenImpact = memo(function ScreenImpact({time,reduce,contactX=50,contactY=55,seed=0}:{time:number;reduce:boolean;contactX?:number;contactY?:number;seed?:number}) {
  const glass=useMemo(()=>buildFracture(contactX,contactY,seed),[contactX,contactY,seed]);
  const opacity=screenCrack(time,reduce);
  if(reduce||time<RECOVERY.impactAt||(opacity<=0&&time>=RECOVERY.screenAt))return null;
  const age=time-RECOVERY.screenAt;
  const punch=Math.max(0,1-(time-RECOVERY.impactAt)/.22);
  const fringe=age>=0?Math.max(0,1-age/.24):0;
  const flash=age>=0?Math.max(0,1-age/.16)*.2:punch*.16;
  const growth=Math.min(1,Math.max(0,age/.12));
  const cracks=glass.spokes+glass.rings;
  return <svg className="screen-impact cinematic-glass" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <rect width="100" height="100" fill="white" opacity={flash}/>
    {punch>0&&<path d="M0 12 8 20M0 36 7 40M0 65 8 61M0 92 8 84M100 12 92 20M100 36 93 40M100 65 92 61M100 92 92 84" fill="none" stroke="#f5edce" strokeWidth="1.1" opacity={punch*.5}/>}
    <g opacity={opacity} strokeLinejoin="bevel">
      <path d={glass.facets} fill="#dcecff" opacity=".07"/>
      {fringe>0&&<path d={cracks} fill="none" stroke="#ffbd9d" strokeWidth=".28" opacity={fringe*.6} transform="translate(-.32 0)"/>}
      {fringe>0&&<path d={cracks} fill="none" stroke="#a9c6ff" strokeWidth=".28" opacity={fringe*.6} transform="translate(.32 0)"/>}
      <path d={cracks} fill="none" stroke="#101924" strokeWidth=".66" opacity=".65" pathLength="1" strokeDasharray="1" strokeDashoffset={1-growth}/>
      <path d={cracks} fill="none" stroke="#f2fbff" strokeWidth=".2" pathLength="1" strokeDasharray="1" strokeDashoffset={1-growth}/>
      <path d={glass.crater} fill="#131c2a" fillOpacity=".08" stroke="#101724" strokeWidth="1.0"/>
      <path d={glass.crater} fill="none" stroke="#f7fdff" strokeWidth=".24" transform="translate(.18 -.08)"/>
      {glass.shards.map((shard,i)=>{const p=shardPose(age,shard);return <path key={i} d={shard.path} fill="#dcecff" fillOpacity=".12" stroke={i%2?'#fff3d4':'#f4faff'} strokeWidth=".16" opacity={p.opacity} transform={`translate(${p.x} ${p.y}) rotate(${p.rotation} ${shard.cx} ${shard.cy})`}/>;})}
    </g>
  </svg>;
});
