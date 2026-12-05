// Layout files (art/layouts) against art/layouts/_schema.json, with the same JSON Schema subset the Blender side uses.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM helper without type declarations
import { validateSchema } from '../../scripts/assets/pack/jsonschema.mjs';

const LAYOUTS = path.resolve(__dirname, '../../art/layouts');
const schema = JSON.parse(fs.readFileSync(path.join(LAYOUTS, '_schema.json'), 'utf8'));
const read = (rel: string) => JSON.parse(fs.readFileSync(path.join(LAYOUTS, rel), 'utf8'));

describe('layout schema', () => {
  const world = read('testbed/world.json');

  it('accepts the testbed world file', () => {
    expect(validateSchema(schema, world, 'world')).toEqual([]);
    expect(validateSchema(schema, world)).toEqual([]); // via the top-level oneOf
  });

  it('accepts every chunk of the testbed loop and their joins start and end on the join profile', () => {
    expect(world.loop.length).toBeGreaterThanOrEqual(2);
    for (const id of world.loop) {
      const chunk = read(`testbed/${id}.json`);
      expect(validateSchema(schema, chunk, 'chunk'), id).toEqual([]);
      expect(chunk.id).toBe(id);
      const secs = chunk.terrain.sections;
      expect(secs[0]).toMatchObject({ d: 0, profile: 'join' });
      expect(secs[secs.length - 1]).toMatchObject({ d: 48, profile: 'join' });
    }
  });

  it('keeps the join profile flat across the track band (|x| <= 14 m)', () => {
    const prof: [number, number][] = world.joinProfile;
    expect(prof[0][0]).toBeLessThanOrEqual(-60);
    expect(prof[prof.length - 1][0]).toBeGreaterThanOrEqual(60);
    for (const [x, h] of prof) if (Math.abs(x) <= 14) expect(h).toBe(0);
  });

  it('points the testbed skies at another world and never at a sky folder', () => {
    for (const slot of ['main', 'finale']) {
      expect(world.skies[slot].sky).toMatch(/^\.\.\/[a-z-]+\/sky\/(main|finale)\/sky\.json$/);
    }
  });

  it('rejects malformed layouts with readable paths', () => {
    const chunk = read('testbed/tb_a.json');
    const noTerrain = { ...chunk };
    delete (noTerrain as Record<string, unknown>).terrain;
    expect(validateSchema(schema, noTerrain, 'chunk').join('\n')).toMatch(/missing 'terrain'/);
    expect(validateSchema(schema, { ...chunk, colour: 'red' }, 'chunk').join('\n')).toMatch(/unknown property 'colour'/);
    expect(validateSchema(schema, { ...chunk, length: 50 }, 'chunk').join('\n')).toMatch(/length: must be 48/);
    expect(validateSchema(schema, { ...chunk, atlas: [4096, 1024] }, 'chunk').join('\n')).toMatch(/atlas\[0\]/);
    const badScatter = { ...chunk, scatter: [{ species: 'fern_02', count: 3, band: 'L3' }] };
    expect(validateSchema(schema, badScatter, 'chunk').join('\n')).toMatch(/band: must be one of/);
    const badKit = { ...chunk, kit: [{ asset: 'pole', pos: [1, 2] }] };
    expect(validateSchema(schema, badKit, 'chunk').join('\n')).toMatch(/pos: needs at least 3 items/);
    expect(validateSchema(schema, { ...world, gateSkin: 'gold' }, 'world').join('\n')).toMatch(/gateSkin/);
    expect(validateSchema(schema, { ...world, loop: [] }, 'world').join('\n')).toMatch(/loop: needs at least 1 items/);
  });
});
