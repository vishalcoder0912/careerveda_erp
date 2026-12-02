import fs from "node:fs";
import { MongoClient } from "mongodb";

const env = Object.fromEntries(
  fs.readFileSync(".env", "utf8")
    .split(/\r?\n/)
    .filter((line) => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    }),
);

const client = new MongoClient(env.MONGODB_URI);
try {
  await client.connect();
  const collection = client.db().collection("candidate_callings");

  console.log("Total:", await collection.countDocuments());
  console.log("Distinct serial numbers:", (await collection.distinct("serialNo")).length);

  for (const serialNo of [1, 2, 33, 35, 46, 57, 270]) {
    const doc = await collection.findOne({ serialNo });
    console.log(serialNo, JSON.stringify({
      name: doc.name,
      phone: doc.phone,
      course: doc.course,
      month: doc.month,
      callingDateISO: doc.callingDateISO,
      message: doc.message,
      status: doc.callingStatus,
      remark: doc.callingRemark,
      booked: doc.bookedDateISO,
      slot: doc.timeSlot,
    }));
  }

  for (const field of ["month", "course", "callingStatus"]) {
    const groups = await collection
      .aggregate([{ $group: { _id: `$${field}`, count: { $sum: 1 } } }, { $sort: { count: -1 } }])
      .toArray();
    console.log(`${field}:`, JSON.stringify(groups));
  }
} finally {
  await client.close();
}
