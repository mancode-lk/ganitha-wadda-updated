import User from "../../infastructure/schemas/user.js";
import { requestToken, verifySessionToken, sessionMatchesUser } from "../../application/session.js";

export const authenticate = async (req, res, next) => {
  try {
    const token = requestToken(req);

    if (!token) {
      return res.status(401).json({
        message: "Unauthorized. Please login first",
      });
    }

    let decoded;
    try { decoded = verifySessionToken(token); }
    catch { return res.status(401).json({ message: "Invalid or expired token" }); }

    let user = null;

    try {
      user = await User.findById(decoded.id)
        .select("-password +tokenVersion")
        .populate("grade")
        .lean();
    } catch (err) {
      // Fallback for schemas that store grade as a plain number/string.
      if (err?.name !== "CastError" && err?.name !== "StrictPopulateError") throw err;
      user = await User.findById(decoded.id).select("-password +tokenVersion").lean();
    }

    if (!user) {
      return res.status(401).json({
        message: "Unauthorized. User not found",
      });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        message: "Your account is inactive",
      });
    }

    if (!user.isVerified || !sessionMatchesUser(decoded, user)) {
      return res.status(401).json({ message: "Session is no longer valid. Please sign in again." });
    }

    req.user = {
      ...user,
      id: user._id.toString(),
      role: user.role,
    };

    next();
  } catch (err) {
    next(err);
  }
};
