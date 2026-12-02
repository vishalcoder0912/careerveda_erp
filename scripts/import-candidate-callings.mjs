/**
 * Imports the candidate calling / interview tracking sheet into MongoDB.
 *
 * Usage (from the project root):
 *   node scripts/import-candidate-callings.mjs
 *
 * Optional environment variables:
 *   MONGODB_DB          database name (defaults to the one in MONGODB_URI)
 *   MONGO_COLLECTION    collection name (defaults to candidate_callings)
 *
 * Re-running is safe: documents are upserted by their original S.No.
 */
import fs from "node:fs";
import { MongoClient } from "mongodb";
import { HEADERS, ROWS } from "./data/candidate-callings.mjs";

const env = Object.fromEntries(
  fs
    .readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .filter((line) => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line))
    .map((line) => {
      const i = line.indexOf("=");
      return [
        line.slice(0, i).trim(),
        line
          .slice(i + 1)
          .trim()
          .replace(/^["']|["']$/g, ""),
      ];
    }),
);

const uri = env.MONGODB_URI;
if (!uri) throw new Error("MONGODB_URI is missing from .env");

const dbName = env.MONGODB_DB;
const collectionName = env.MONGO_COLLECTION || "candidate_callings";

/** dd/mm/yyyy -> yyyy-mm-dd; returns "" when the source cell is blank. */
function toIsoDate(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return "";
  const [, day, month, year] = match;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

const clean = (value) => String(value ?? "").trim();

const documents = ROWS.map((row) => {
  if (row.length !== HEADERS.length) {
    throw new Error(`Row ${row[0]} has ${row.length} columns; expected ${HEADERS.length}`);
  }
  const [serialNo, name, phone, email, course, month, callingDate, message,
    callingStatus, callingRemark, bookedDate, timeSlot, interviewStatus,
    pendingCancellationReason, feedback, cvReceived] = row.map(clean);

  return {
    serialNo: Number(serialNo),
    name,
    phone,
    email,
    course,
    month,
    callingDate,
    callingDateISO: toIsoDate(callingDate),
    message,
    callingStatus,
    callingRemark,
    bookedDate,
    bookedDateISO: toIsoDate(bookedDate),
    timeSlot,
    interviewStatus,
    pendingCancellationReason,
    feedback,
    cvReceived,
    source: "candidate-calling-sheet",
    importedAt: new Date(),
  };
});

if (documents.length !== 270) {
  throw new Error(`Expected 270 rows, found ${documents.length}`);
}

const client = new MongoClient(uri);
try {
  await client.connect();
  const db = client.db(dbName || client.db().databaseName);
  const collection = db.collection(collectionName);

  await collection.createIndex({ serialNo: 1 }, { unique: true });

  const result = await collection.bulkWrite(
    documents.map((doc) => ({
      updateOne: {
        filter: { serialNo: doc.serialNo },
        update: { $set: doc },
        upsert: true,
      },
    })),
    { ordered: false },
  );

  const total = await collection.countDocuments();
  console.log(`Database: ${db.databaseName}`);
  console.log(`Collection: ${collectionName}`);
  console.log(
    `Upserted ${result.upsertedCount} new, modified ${result.modifiedCount} existing, matched ${result.matchedCount}.`,
  );
  console.log(`Total documents now in collection: ${total}`);

  const byStatus = await collection
    .aggregate([
      { $group: { _id: "$callingStatus", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ])
    .toArray();
  console.log("Calling status breakdown:");
  for (const row of byStatus) console.log(`  ${row._id || "(blank)"}: ${row.count}`);
} finally {
  await client.close();
}
