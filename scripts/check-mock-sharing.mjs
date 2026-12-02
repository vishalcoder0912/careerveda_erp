import { MongoClient } from "mongodb";

// Read-only diagnostic: no candidate names, phone numbers, credentials or messages.
const uri=process.env.MONGODB_URI;
if(!uri){console.error("Missing MONGODB_URI. Run with the same environment as the app.");process.exit(1);}
const client=new MongoClient(uri,{serverSelectionTimeoutMS:10000});
try{
 await client.connect();
 const db=client.db(process.env.MONGODB_DB||"simple_system");
 const rows=db.collection("crm_mock_interviews");
 const grants=db.collection("crm_mock_interview_access");
 const users=db.collection("users");
 const requested=process.argv.slice(2).map(s=>s.trim().toLowerCase()).filter(Boolean);
 const names=requested.length?requested:["trivani","tamanna"];
 console.log("Database:",db.databaseName);
 console.log("Total mock candidate records:",await rows.countDocuments({}));
 const members=await users.find({role:"member"},{projection:{fullName:1,department:1,active:1}}).toArray();
 for(const name of names){
  const matches=members.filter(u=>String(u.fullName??"").toLowerCase().includes(name));
  if(!matches.length){console.log(name+": no matching member account");continue;}
  for(const user of matches){
   const id=String(user._id);
   const grant=await grants.findOne({_id:id},{projection:{permission:1}});
   const sheet=grant?.permission==="edit"||grant?.permission==="view"?grant.permission:"none";
   const [assigned,view,edit,legacy]=await Promise.all([
     rows.countDocuments({"assignments.userId":id}),
     rows.countDocuments({assignments:{$elemMatch:{userId:id,permission:"view"}}}),
     rows.countDocuments({assignments:{$elemMatch:{userId:id,permission:"edit"}}}),
     rows.countDocuments({assignments:{$elemMatch:{userId:id,permission:{$nin:["view","edit"]}}}})
   ]);
   const active=user.active!==false;
   const visible=active?(sheet==="none"?await rows.countDocuments({assignments:{$elemMatch:{userId:id,permission:{$in:["view","edit"]}}}}):assigned):0;
   console.log(JSON.stringify({employee:user.fullName,department:user.department,active,sheetAccess:sheet,assigned,explicitViewer:view,explicitEditor:edit,legacyAssignments:legacy,expectedVisible:visible},null,2));
  }
 }
}catch{console.error("Unable to check MongoDB. Verify the application environment and network connection.");process.exitCode=1;}
finally{await client.close();}
