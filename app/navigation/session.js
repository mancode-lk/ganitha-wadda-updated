// Persist only the active screen. Signup/OTP/reset state and game sessions are transient.
export const NAV_PERSISTENCE_KEY = "NAV_STATE_V1";
const PUBLIC_ROUTES = new Set(["Splash", "SelectLanguage", "Signup", "Signin", "ResetPassword1"]);
const PRIVATE_ROUTES = new Set([
  "Notice", "ChooseAvatar", "home", "shortz", "live", "recording", "game", "parent", "result",
  "attendance", "ViewShortLessons", "ShortVideo", "ActivityFlow", "viewrecording", "profile",
  "Leaderboard", "DailyPapers", "DailyQuizz", "FiveHundredPapers", "LessonByLesson", "PastPaper",
  "DailyQuizzMenu", "FiveHundredPaperMenu", "LessonByLessonMenu", "PastPaperMenu", "paperpage",
  "reviewpage", "chooseavatarpage", "battle", "GanithaRun",
]);
const TRANSIENT_ROUTES = { Otp: "Signin", ForgotPasswordOtp: "ResetPassword1", ResetPasswordScreen2: "ResetPassword1", GanithaRun: "game" };

function safeParams(value, depth = 0) {
  if (depth > 8) return undefined;
  if (value == null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(item => safeParams(item, depth + 1));
  if (typeof value !== "object") return undefined;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/password|token|secret|otp|(^code$)/i.test(key))
    .map(([key, item]) => [key, safeParams(item, depth + 1)]));
}

export function safeNavigationState(state, authenticated) {
  const routes = state?.routes;
  if (!Array.isArray(routes) || !routes.length) return undefined;
  const index = Number.isInteger(state.index) ? state.index : routes.length - 1;
  const route = routes[index];
  if (!route || typeof route.name !== "string") return undefined;
  let name = TRANSIENT_ROUTES[route.name] || route.name;
  if (!PUBLIC_ROUTES.has(name) && !PRIVATE_ROUTES.has(name)) return undefined;
  if (!authenticated && PRIVATE_ROUTES.has(name)) name = "Signin";
  if (authenticated && PUBLIC_ROUTES.has(name)) name = "home";
  const params = name === route.name ? safeParams(route.params) : undefined;
  return { index: 0, routes: [{ name, ...(params ? { params } : {}) }] };
}
