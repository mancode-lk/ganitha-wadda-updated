const DEV_PORTS = [5173, 5174, 5175, 5180, 8081, 8082, 8083];

export function allowedOriginsFor(env = process.env) {
  const configured = [env.FRONTEND_URL, env.ADMIN_URL, env.LOCAL_WEB_URL, env.LOCAL_ADMIN_URL,
    ...(env.ALLOWED_ORIGINS || "").split(",")].filter(Boolean);
  if (env.NODE_ENV !== "production") {
    for (const host of ["localhost", "127.0.0.1"]) for (const port of DEV_PORTS) configured.push(`http://${host}:${port}`);
  }
  return [...new Set(configured.map((origin) => {
    const url = new URL(String(origin).trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new Error("Configured web origins must be HTTP(S) origins without paths or credentials");
    }
    return url.origin;
  }))];
}

export function jwtSecret(env = process.env) {
  const value = env.JWT_SECRET;
  if (typeof value !== "string" || value.length < 32) throw new Error("JWT_SECRET must contain at least 32 characters");
  return value;
}

export function loadConfig(env = process.env) {
  if (!/^mongodb(?:\+srv)?:\/\//.test(env.MONGODB_URL || "")) throw new Error("MONGODB_URL must be a MongoDB connection URI");
  jwtSecret(env);
  const port = Number(env.PORT || 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be an integer from 1 to 65535");
  return { port, host: env.HOST || "127.0.0.1", mongoUrl: env.MONGODB_URL, databaseName: env.MONGODB_DB_NAME || undefined, origins: allowedOriginsFor(env) };
}
