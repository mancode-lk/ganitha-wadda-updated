import jwt from "jsonwebtoken";
import { jwtSecret } from "../config.js";

export function requestToken(req) {
  const header = String(req.headers?.authorization || "").trim();
  if (/^bearer\s/i.test(header)) return header.replace(/^bearer\s+/i, "").trim();
  return req.cookies?.token || "";
}

export function verifySessionToken(token) {
  const decoded = jwt.verify(token, jwtSecret(), { algorithms: ["HS256"] });
  if (typeof decoded !== "object" || !/^[a-f\d]{24}$/i.test(String(decoded.id || "")) || (decoded.purpose && decoded.purpose !== "access")) throw new Error("Invalid session");
  return decoded;
}

export function sessionMatchesUser(decoded, user) {
  return Number(decoded.v || 0) === Number(user.tokenVersion || 0);
}
