import { authenticate } from "./authentication.js";
import { authorize } from "./authrization.js";

const admin = authorize(["admin"]);
/** Public discovery stays readable; only staff may mutate teaching content. */
export function adminContentWrites(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  authenticate(req, res, (error) => error ? next(error) : admin(req, res, next));
}
