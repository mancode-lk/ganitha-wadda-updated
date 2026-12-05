import { memo } from 'react';
import { windPaths } from './fractureGeometry';

/** Edge-only wind avoids the central rails/answers; simulation time also freezes it on pause. */
export const TurboWind = memo(function TurboWind({time,weight,reduce}:{time:number;weight:number;reduce:boolean}) {
  if(reduce||weight<=.01)return null;
  const [white,gold]=windPaths(time);
  return <svg className="turbo-wind" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style={{opacity:weight*.45}}>
    <path d={white} fill="none" stroke="#ffffff" strokeWidth=".22"/>
    <path d={gold} fill="none" stroke="#fff2cc" strokeWidth=".12"/>
  </svg>;
});
