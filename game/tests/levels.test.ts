import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseLevels, ZONES } from '../src/data/levels';

const raw = JSON.parse(readFileSync(new URL('../public/data/sample-levels.json', import.meta.url), 'utf8'));
const levels = parseLevels(raw);

describe('level data', () => {
  it('has 50 levels in order across the five zones', () => {
    expect(levels).toHaveLength(50);
    expect(levels.map((l) => l.number)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(new Set(levels.map((l) => l.zone))).toEqual(new Set(ZONES));
  });

  it('gives every question its answer among the options', () => {
    for (const level of levels) {
      expect(level.questions.length).toBeGreaterThanOrEqual(level.questionCount);
      for (const q of level.questions) {
        expect(q.options).toContain(q.answer);
        expect(q.options.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('keeps speeds and timers in a sensible range', () => {
    for (const level of levels) {
      expect(level.speed).toBeGreaterThan(5);
      expect(level.speed).toBeLessThan(30);
      expect(level.timeLimit).toBeGreaterThanOrEqual(0);
    }
  });
});
