const GlobalErrorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  if (err?.name === "NotFoundError") return res.status(404).json({ message: err.message });
  if (err?.name === "ValidationError") return res.status(400).json({ message: err.message });
  if (err?.name === "forbiddenError") return res.status(403).json({ message: err.message });
  if (err?.name === "CastError") return res.status(400).json({ message: "Invalid identifier or field value" });
  if (err?.code === 11000) return res.status(409).json({ message: "This record already exists" });
  if (err?.type === "entity.parse.failed") return res.status(400).json({ message: "Request body must be valid JSON" });
  if (err?.type === "entity.too.large" || err?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ message: "Uploaded data is too large" });
  if (Number.isInteger(err?.status) && err.status >= 400 && err.status < 600) return res.status(err.status).json({ message: err.message });
  if (["MongooseServerSelectionError", "MongoServerSelectionError", "MongoNetworkError"].includes(err?.name)) return res.status(503).json({ message: "Database is temporarily unavailable" });

  console.error("Request failed:", err?.name || "Error");

  return res.status(500).json({ message: "Internal server error" });
};

export default GlobalErrorHandler;
