import { describe, expect, it } from 'vitest';
import { EventBus, createRunBus, type RunEventMap } from '../../src/game/events';
import { createRegisteredWorld, createRunExtensions, registerRunExtension, registerWorldProvider, registryCounts } from '../../src/game/run/registry';
import type { RunContext, WorldAdapter } from '../../src/game/run/types';

describe('event bus', () => {
  it('delivers typed payloads to listeners and unsubscribes', () => {
    const bus = createRunBus();
    const got: number[] = [];
    const off = bus.on('coin', (e) => got.push(e.count));
    const payload: RunEventMap['coin'] = { x: 0, y: 0, z: 0, count: 3 };
    bus.emit('coin', payload);
    off();
    bus.emit('coin', payload);
    expect(got).toEqual([3]);
    expect(bus.count('coin')).toBe(0);
  });

  it('a throwing listener does not stop the others; self-removal during emit is safe', () => {
    const bus = new EventBus<RunEventMap>();
    const seen: string[] = [];
    bus.on('jump', () => {
      throw new Error('boom');
    });
    const offSelf = bus.on('jump', () => {
      seen.push('a');
      offSelf();
    });
    bus.on('jump', () => seen.push('b'));
    const errors = console.error;
    console.error = () => {};
    bus.emit('jump', { x: 0, z: 0 });
    bus.emit('jump', { x: 0, z: 0 });
    console.error = errors;
    expect(seen).toEqual(['a', 'b', 'b']);
  });
});

describe('run registry', () => {
  const ctx = {} as RunContext;
  const fakeWorld = (name: string): WorldAdapter => ({
    load: async () => undefined,
    update: () => undefined,
    sampleProbe: (_x, _y, _z, out) => out,
    overheadAt: () => null,
    setKeepBehind: () => undefined,
    dispose: () => undefined,
    ...{ name },
  });

  it('the first provider that returns a world wins; null passes to the next', () => {
    const before = registryCounts();
    const offA = registerWorldProvider(() => null);
    const offB = registerWorldProvider(() => fakeWorld('b'));
    const offC = registerWorldProvider(() => fakeWorld('c'));
    const w = createRegisteredWorld(ctx) as WorldAdapter & { name: string };
    expect(w.name).toBe('b');
    offA();
    offB();
    offC();
    expect(registryCounts()).toEqual(before);
  });

  it('creates every extension, skipping factories that fail', () => {
    const made: string[] = [];
    const offs = [
      registerRunExtension(() => ({ update: () => made.push('u1'), dispose: () => undefined })),
      registerRunExtension(() => {
        throw new Error('nope');
      }),
      registerRunExtension(() => null),
      registerRunExtension(() => ({ update: () => made.push('u2'), dispose: () => undefined })),
    ];
    const warn = console.warn;
    console.warn = () => {};
    const exts = createRunExtensions(ctx);
    console.warn = warn;
    for (const e of exts) e.update({} as never);
    expect(made).toEqual(['u1', 'u2']);
    for (const off of offs) off();
  });

  it('no world provider registered: the run falls back to the legacy World (null here)', () => {
    expect(createRegisteredWorld(ctx)).toBeNull();
  });
});
