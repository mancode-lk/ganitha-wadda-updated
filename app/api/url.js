export function normalizeApiUrl(value) {
  const clean = String(value || "").trim();
  if (!clean) throw new Error("Set EXPO_PUBLIC_API_URL to the backend's HTTP(S) address.");
  let url;
  try { url = new URL(clean); } catch { throw new Error("The backend URL must be a valid HTTP(S) address."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("The backend URL must use HTTP(S) without credentials, query parameters or a fragment.");
  }
  return clean.replace(/\/+$/, "").replace(/\/api$/i, "");
}
