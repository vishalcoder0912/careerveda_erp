// Run from repository root: node --env-file=.env scripts/import-mock-interviews.mjs <data.tsv|data.json> [--dry-run]
import { readFile } from "node:fs/promises";
const HEADERS=["S.No","Name","Phn no","Email id","Course","Month","Calling date","Message","Calling status","Calling remark","Booked Date","Time slot","Interview status","Pending/cancellation reason","Feedback","CV received"];
const normalize=v=>String(v??"").normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g,"");
const file=process.argv[2];
if(!file||file.startsWith("--"))throw new Error("Provide a TSV or JSON file path");
const raw=await readFile(file,"utf8");
const table=file.toLowerCase().endsWith(".json")?JSON.parse(raw):raw.replace(/^\uFEFF/,"").split(/\r?\n/).map(line=>line.split("\t")).filter(row=>row.some(v=>v.trim()));
if(!Array.isArray(table)||!Array.isArray(table[0])||HEADERS.some((h,i)=>normalize(table[0][i])!==normalize(h))||table[0].slice(16).some(v=>String(v??"").trim()))throw new Error("Unexpected header; use the 16-column Sheet9 format");
const seen=new Set();
const docs=table.slice(1).filter(row=>row.some(v=>String(v??"").trim())).map((row,index)=>{
 if(!Array.isArray(row)||row.slice(16).some(v=>String(v??"").trim()))throw new Error("Unexpected extra cells at row "+(index+2));
 const cells=Array.from({length:16},(_,i)=>String(row[i]??"").trim());
 const serial=cells[0];
 if(!/^[1-9][0-9]{0,8}$/.test(serial)||seen.has(serial)||!cells.slice(1,4).some(v=>v&&!/^(na|n\/a|[-—–])$/i.test(v))||cells.some(v=>v.length>2000))throw new Error("Invalid or duplicate record at row "+(index+2));
 seen.add(serial);
 return {_id:"Sheet9:"+serial,serial,cells,version:1,updatedAt:new Date(),updatedBy:"local-import"};
});
if(!docs.length||docs.length>5000)throw new Error("Expected 1 to 5000 candidate rows");
console.log("Validated "+docs.length+" records; collection crm_mock_interviews.");
if(process.argv.includes("--dry-run"))process.exit(0);
if(!process.env.MONGODB_URI)throw new Error("MONGODB_URI missing. Use the app's .env or set it in your shell.");
const {MongoClient}=await import("mongodb");
const client=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:10000});
try{
 await client.connect();
 const db=client.db(process.env.MONGODB_DB||"simple_system");
 const collection=db.collection("crm_mock_interviews");
 let inserted=0,existing=0;
 for(let i=0;i<docs.length;i+=100){
   const result=await collection.bulkWrite(docs.slice(i,i+100).map(doc=>({updateOne:{filter:{_id:doc._id},update:{$setOnInsert:doc},upsert:true}})),{ordered:true});
   inserted+=result.upsertedCount;existing+=result.matchedCount;
 }
 const count=await collection.countDocuments({_id:{$in:docs.map(doc=>doc._id)}});
 console.log(JSON.stringify({database:db.databaseName,collection:"crm_mock_interviews",inserted,existing,verifiedImportedIds:count,expected:docs.length},null,2));
 if(count!==docs.length)throw new Error("Import verification failed");
}finally{await client.close();}
