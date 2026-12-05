export function progressFixture() {
  return { version: 2, runner: "navi", runnerChosen: true, companion: "mithu", language: "en", sound: true, music: true,
    haptics: true, pace: "runner", stars: {}, bestScore: {}, unlocked: 1, coins: 0, seenTutorial: false,
    graphics: "auto", reduceMotion: false, colorAssist: false, answerHelper: "auto",
    stats: { runs: 0, wins: 0, questions: 0, correct: 0, ops: { add: { asked: 0, correct: 0 }, sub: { asked: 0, correct: 0 }, mul: { asked: 0, correct: 0 }, div: { asked: 0, correct: 0 } }, bestCombo: 0, perfectRuns: 0, powerUps: { shield: 0, book: 0, saves: 0 } } };
}
export function resultFixture() {
  const progress = progressFixture();
  progress.stars = { 1: 2 }; progress.bestScore = { 1: 900 }; progress.unlocked = 2; progress.coins = 12;
  progress.stats = { ...progress.stats, runs: 1, wins: 1, questions: 10, correct: 9, bestCombo: 7 };
  progress.stats.ops.add = { asked: 10, correct: 9 };
  return { runId: "session-test:1", levelNumber: 1,
    result: { success: true, stars: 2, score: 900, coins: 12, correct: 9, mistakes: 1, total: 10, heartsLeft: 2,
      bestCombo: 7, review: [{ prompt: "3 + 4 =", answer: "7" }], ops: structuredClone(progress.stats.ops), powerUps: { shield: 0, book: 0, saves: 0 } }, progress };
}
