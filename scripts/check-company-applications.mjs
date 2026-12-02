import { MongoClient } from "mongodb";
const uri=process.env.MONGODB_URI;
if(!uri){console.error("MONGODB_URI is missing. Load the same environment files as the application.");process.exit(1);}
const client=new MongoClient(uri,{serverSelectionTimeoutMS:10000});
try{
 await client.connect();
 const db=client.db(process.env.MONGODB_DB||"simple_system");
 const col=db.collection("crm_company_applications");
 const [total,companies,mockRows]=await Promise.all([
  col.countDocuments({}),
  col.aggregate([{$group:{_id:"$companyKey",count:{$sum:1}}},{$count:"companies"}]).toArray(),
  db.collection("crm_mock_interviews").countDocuments({})
 ]);
 console.log(JSON.stringify({database:db.databaseName,companyApplications:total,companies:companies[0]?.companies??0,mockInterviewRecords:mockRows},null,2));
}catch{console.error("Unable to read MongoDB. Check the application environment and database connection.");process.exitCode=1;}
finally{await client.close();}
