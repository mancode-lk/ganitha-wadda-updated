// Level and question data, loaded from public/data/sample-levels.json (shared with the web game).

export type Zone = 'Jungle' | 'Beach' | 'City' | 'Tea Hills' | 'Space';
export const ZONES: Zone[] = ['Jungle', 'Beach', 'City', 'Tea Hills', 'Space'];

export interface Question {
  id: number;
  text: string; // e.g. "3 + 1 = ?"
  answer: string;
  options: string[]; // always contains the answer
}

export interface Level {
  id: number;
  number: number; // 1-based position on the map
  zone: Zone;
  topic: string;
  questionCount: number;
  timeLimit: number; // seconds per question, 0 = relaxed (no timer)
  speed: number; // forward run speed in world units per second
  questions: Question[];
}

interface RawQuestion {
  id: number;
  question_text: string;
  correct_answer: string;
  option_1?: string;
  option_2?: string;
  option_3?: string;
  option_4?: string;
  status?: number;
}

interface RawLevel {
  id: number;
  level_no: number;
  zone: Zone;
  topic: string;
  question_count: number;
  time_limit: number;
  speed: number;
  status?: number;
  questions: RawQuestion[];
}

export function parseLevels(raw: { levels: RawLevel[] }): Level[] {
  return raw.levels
    .filter((l) => l.status !== 0)
    .map((l) => ({
      id: l.id,
      number: l.level_no,
      zone: l.zone,
      topic: l.topic,
      questionCount: l.question_count,
      timeLimit: l.time_limit,
      speed: l.speed,
      questions: l.questions
        .filter((q) => q.status !== 0)
        .map((q) => {
          const options = [q.option_1, q.option_2, q.option_3, q.option_4].filter(
            (o): o is string => o != null && o !== '',
          );
          if (!options.includes(q.correct_answer)) options.push(q.correct_answer);
          return { id: q.id, text: q.question_text, answer: q.correct_answer, options };
        }),
    }))
    .sort((a, b) => a.number - b.number);
}

export async function fetchLevels(): Promise<Level[]> {
  const response = await fetch('./data/sample-levels.json');
  if (!response.ok) throw new Error(`Could not load levels (${response.status})`);
  return parseLevels(await response.json());
}
