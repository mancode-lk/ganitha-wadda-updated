// Game progress is separate from assessment/reward balances. It is a bounded client save, not
// proof of competitive scores; none of these values can credit the application's wallet.
const MAX_COUNT = 1_000_000_000;
const OPS = ["add", "sub", "mul", "div"];
const PROGRESS_KEYS = ["version", "runner", "runnerChosen", "companion", "language", "sound", "music", "haptics", "pace", "stars", "bestScore", "unlocked", "coins", "seenTutorial", "graphics", "reduceMotion", "colorAssist", "answerHelper", "stats"];
export const GAME_PREFERENCE_KEYS = ["runner", "runnerChosen", "companion", "language", "sound", "music", "haptics", "pace", "seenTutorial", "graphics", "reduceMotion", "colorAssist", "answerHelper"];

export class GameInputError extends Error {
  constructor(message) { super(message); this.name = "GameInputError"; this.status = 400; }
}
const bad = field => { throw new GameInputError(`Invalid game field: ${field}`); };

export function checkGameBody(body) {
  let encoded;
  try { encoded = JSON.stringify(body); } catch { bad("body"); }
  if (!encoded || Buffer.byteLength(encoded) > 128 * 1024) bad("body size");
  function walk(value, depth = 0) {
    if (depth > 12) bad("body depth");
    if (!value || typeof value !== "object") return;
    for (const key of Object.keys(value)) {
      if (["__proto__", "constructor", "prototype"].includes(key) || key.startsWith("$") || key.includes(".")) bad("object key");
      walk(value[key], depth + 1);
    }
  }
  walk(body);
}

function object(value, keys, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) bad(field);
  if (Object.keys(value).some(key => !keys.includes(key)) || keys.some(key => !Object.hasOwn(value, key))) bad(field);
  return value;
}
function number(value, field, max = MAX_COUNT, min = 0, fractional = false) {
  if (typeof value !== "number" || !Number.isFinite(value) || (!fractional && !Number.isInteger(value)) || value < min || value > max) bad(field);
  return value;
}
function bool(value, field) { if (typeof value !== "boolean") bad(field); return value; }
function choice(value, options, field) { if (!options.includes(value)) bad(field); return value; }
function counts(value, keys, field) {
  object(value, keys, field);
  return Object.fromEntries(keys.map(key => [key, number(value[key], `${field}.${key}`)]));
}
function ops(value, field) {
  object(value, OPS, field);
  return Object.fromEntries(OPS.map(op => {
    const v = counts(value[op], ["asked", "correct"], `${field}.${op}`);
    if (v.correct > v.asked) bad(field);
    return [op, v];
  }));
}
function levelMap(value, field, max) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length > 50) bad(field);
  const output = {};
  for (const [key, count] of Object.entries(value)) {
    if (!/^(?:[1-9]|[1-4][0-9]|50)$/.test(key)) bad(field);
    output[key] = number(count, field, max);
  }
  return output;
}

export function validateGameProgress(input) {
  checkGameBody(input);
  const p = object(input, PROGRESS_KEYS, "progress");
  const rawStats = object(p.stats, ["runs", "wins", "questions", "correct", "ops", "bestCombo", "perfectRuns", "powerUps"], "stats");
  const stats = {
    runs: number(rawStats.runs, "stats.runs"), wins: number(rawStats.wins, "stats.wins"),
    questions: number(rawStats.questions, "stats.questions"), correct: number(rawStats.correct, "stats.correct"),
    ops: ops(rawStats.ops, "stats.ops"), bestCombo: number(rawStats.bestCombo, "stats.bestCombo"),
    perfectRuns: number(rawStats.perfectRuns, "stats.perfectRuns"),
    powerUps: counts(rawStats.powerUps, ["shield", "book", "saves"], "stats.powerUps"),
  };
  if (stats.wins > stats.runs || stats.correct > stats.questions) bad("stats totals");
  // v1 migrations infer perfectRuns from existing stars while historical run counts remain zero.
  return {
    version: choice(p.version, [2], "version"), runner: choice(p.runner, ["navi", "tharu", "kavi"], "runner"),
    runnerChosen: bool(p.runnerChosen, "runnerChosen"), companion: choice(p.companion, ["mithu", "ali", null], "companion"),
    language: choice(p.language, ["en", "si", "ta"], "language"), sound: bool(p.sound, "sound"), music: bool(p.music, "music"),
    haptics: bool(p.haptics, "haptics"), pace: choice(p.pace, ["runner", "explorer"], "pace"),
    stars: levelMap(p.stars, "stars", 3), bestScore: levelMap(p.bestScore, "bestScore", MAX_COUNT),
    unlocked: number(p.unlocked, "unlocked", 50, 1), coins: number(p.coins, "coins"), seenTutorial: bool(p.seenTutorial, "seenTutorial"),
    graphics: choice(p.graphics, ["auto", "battery", "balanced", "beautiful", "ultra"], "graphics"),
    reduceMotion: bool(p.reduceMotion, "reduceMotion"), colorAssist: bool(p.colorAssist, "colorAssist"),
    answerHelper: choice(p.answerHelper, ["auto", "on", "off"], "answerHelper"), stats,
  };
}

function validateResult(input) {
  const keys = ["success", "stars", "score", "coins", "correct", "mistakes", "total", "heartsLeft", "bestCombo", "review", "ops", "powerUps"];
  const r = object(input, keys, "result");
  const total = number(r.total, "result.total", 100, 1), correct = number(r.correct, "result.correct", total), mistakes = number(r.mistakes, "result.mistakes", total);
  const success = bool(r.success, "result.success"), stars = number(r.stars, "result.stars", 3);
  const expectedStars = success ? mistakes === 0 ? 3 : mistakes <= 2 ? 2 : 1 : 0;
  if (correct + mistakes > total || (success && correct + mistakes !== total) || stars !== expectedStars) bad("result totals");
  const operations = ops(r.ops, "result.ops");
  if (OPS.reduce((n, op) => n + operations[op].asked, 0) !== correct + mistakes || OPS.reduce((n, op) => n + operations[op].correct, 0) !== correct) bad("result operations");
  if (!Array.isArray(r.review) || r.review.length !== mistakes) bad("result.review");
  const review = r.review.map(item => {
    object(item, ["prompt", "answer"], "result.review");
    if (typeof item.prompt !== "string" || item.prompt.length > 256 || typeof item.answer !== "string" || item.answer.length > 32) bad("result.review");
    return { prompt: item.prompt, answer: item.answer };
  });
  return { success, stars, score: number(r.score, "result.score", 10_000_000), coins: number(r.coins, "result.coins", 1_000_000),
    correct, mistakes, total, heartsLeft: number(r.heartsLeft, "result.heartsLeft", 3, 0, true),
    bestCombo: number(r.bestCombo, "result.bestCombo", correct), review, ops: operations,
    powerUps: counts(r.powerUps, ["shield", "book", "saves"], "result.powerUps") };
}

export function validateGameProgressBody(body) {
  checkGameBody(body); object(body, ["progress"], "body");
  return validateGameProgress(body.progress);
}
export function validateGameResultBody(body) {
  checkGameBody(body); object(body, ["runId", "levelNumber", "result", "progress"], "body");
  if (typeof body.runId !== "string" || !/^[A-Za-z0-9_:-]{8,160}$/.test(body.runId)) bad("runId");
  const levelNumber = number(body.levelNumber, "levelNumber", 50, 1);
  const result = validateResult(body.result), progress = validateGameProgress(body.progress);
  if (result.success && ((progress.stars[levelNumber] ?? 0) < result.stars || (progress.bestScore[levelNumber] ?? 0) < result.score || progress.unlocked < Math.min(50, levelNumber + 1))) bad("result progress");
  if (progress.coins < result.coins || progress.stats.runs < 1 || progress.stats.questions < result.correct + result.mistakes || progress.stats.correct < result.correct) bad("result progress");
  return { runId: body.runId, levelNumber, result, progress };
}

export function gameMergeUpdate(progress, preferences = true) {
  const max = { "progress.unlocked": progress.unlocked, "progress.coins": progress.coins };
  for (const [map, values] of [["stars", progress.stars], ["bestScore", progress.bestScore]]) for (const [level, value] of Object.entries(values)) max[`progress.${map}.${level}`] = value;
  const flatten = (value, path) => { for (const [key, item] of Object.entries(value)) {
    if (typeof item === "number") max[`${path}.${key}`] = item;
    else flatten(item, `${path}.${key}`);
  } };
  flatten(progress.stats, "progress.stats");
  return { $max: max, ...(preferences ? { $set: Object.fromEntries(GAME_PREFERENCE_KEYS.map(key => [`progress.${key}`, progress[key]])) } : {}) };
}

/** Stable property order makes retries equal even when JSON clients reorder object keys. */
export function canonicalGameJSON(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalGameJSON).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalGameJSON(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
