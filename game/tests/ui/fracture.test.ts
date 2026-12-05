import { describe,expect,it } from 'vitest';
import { buildFracture,shardPose,windPaths } from '../../src/ui/hud/fractureGeometry';

describe('simulation-clock glass and readable turbo wind',()=>{
  it('anchors every primary crack at the supplied contact and varies each impact',()=>{
    const a=buildFracture(38,62,1),b=buildFracture(38,62,2);
    expect(a.center).toEqual([38,62]);
    expect(a.spokes.match(/M38\.000 62\.000/g)).toHaveLength(12);
    expect(a).toEqual(buildFracture(38,62,1));expect(a.spokes).not.toBe(b.spokes);
    expect(a.rings).toContain('L');expect(a.crater.endsWith('Z')).toBe(true);
  });
  it('handles edge impacts without invalid geometry',()=>{
    for(const [x,y] of [[0,0],[100,100],[0,100],[100,0],[NaN,Infinity]]) {
      const glass=buildFracture(x,y,8);
      expect(JSON.stringify(glass)).not.toMatch(/NaN|Infinity/);
      expect(glass.shards).toHaveLength(6);
    }
  });
  it('holds paused shards exactly, accelerates their fall and fades them completely',()=>{
    const shard=buildFracture(50,55,4).shards[0];
    const start=shardPose(shard.delay,shard),a=shardPose(shard.delay+.2,shard),b=shardPose(shard.delay+.4,shard);
    expect(start.y).toBe(0);expect(a).toEqual(shardPose(shard.delay+.2,shard));
    expect(b.y-a.y).toBeGreaterThan(a.y-start.y);
    expect(shardPose(shard.delay+1.25,shard).opacity).toBe(0);
  });
  it('confines all wind origins and ends to the outer nine percent',()=>{
    for(let t=0;t<4;t+=.07)for(const path of windPaths(t)) {
      const segments=[...path.matchAll(/M([\d.-]+) ([\d.-]+)l([\d.-]+) ([\d.-]+)/g)];
      for(const m of segments){const x=Number(m[1]),end=x+Number(m[3]);expect(x<9||x>91).toBe(true);expect(end<9||end>91).toBe(true);}
    }
    expect(windPaths(1)).toEqual(windPaths(1));expect(windPaths(1)).not.toEqual(windPaths(1.1));
  });
});
