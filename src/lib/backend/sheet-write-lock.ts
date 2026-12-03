import { getCollection } from "./mongo";
import { AppError } from "./security";

/** MongoDB's unique _id serializes ERP writes across Vercel instances.
 * A crashed request leaves a bounded lease, longer than a Vercel invocation.
 * External edits made directly in Google Sheets do not acquire this lease.
 */
export async function withSheetWriteLock<T>(key: string, write: () => Promise<T>): Promise<T> {
  const { randomUUID } = await import("node:crypto");
  const locks = await getCollection<{ _id: string; owner: string; expiresAt: Date }>("crm_sheet_write_locks");
  const owner = randomUUID();
  const now = new Date();
  try {
    await locks.updateOne(
      { _id: key, expiresAt: { $lte: now } },
      { $set: { owner, expiresAt: new Date(now.getTime() + 30 * 60 * 1000) } },
      { upsert: true },
    );
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      throw new AppError("Another candidate save is in progress. Please retry shortly.", 409);
    }
    throw error;
  }
  try {
    return await write();
  } finally {
    // Never release a different request's lease.
    await locks.deleteOne({ _id: key, owner }).catch(() => {
      console.warn("[candidate save] write lease cleanup failed");
    });
  }
}
