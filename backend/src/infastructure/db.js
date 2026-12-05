import mongoose from "mongoose";
export default async function connectDB({ mongoUrl = process.env.MONGODB_URL, databaseName = process.env.MONGODB_DB_NAME } = {}) {
  if (!mongoUrl) throw new Error("MONGODB_URL is not set");
  // Fail before listening rather than accepting requests that hang in Mongoose's buffer.
  await mongoose.connect(mongoUrl, { dbName: databaseName || undefined, serverSelectionTimeoutMS: 10000, bufferCommands: false, autoIndex: false, autoCreate: false });
}
