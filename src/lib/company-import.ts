import { readDelimited } from "./mock-import";
import { headerKey, normalizePhone, normalizeSheetText } from "./sheet-quality";
import { isMissingMockValue } from "./mock-sheet";

export const COMPANY_IMPORT_HEADERS=["Company Name","Interview Status","Feedback If Any","Timestamp","Email address","Registration Number ( Refer to LMS)","Full Name","Registered Mobile Number","Current Location (City)","Highest Qualification","Are you a fresher or experienced candidate?","Resume","Passport Size Photograph"] as const;
export const companyFields=["company","status","feedback","timestamp","email","registrationNumber","name","phone","city","qualification","experienceType","resumeRaw","photographRaw","interviewDate","interviewTime"] as const;
export type CompanyField=typeof companyFields[number];
export type CompanyImportRow=Record<CompanyField,string>;
const aliases:Record<CompanyField,string[]>={
 company:["Company Name","Column 1","Company","Employer"],
 status:["Interview Status","Status","Interview Stage","Application Status"],
 feedback:["Feedback If Any","Feedback","Interview Feedback","Remarks"],
 timestamp:["Timestamp","Submitted At","Application Timestamp","Applied Date"],
 email:["Email address","Email","Candidate Email","Registered Email"],
 registrationNumber:["Registration Number ( Refer to LMS)","Registration Number","LMS Registration Number","LMS ID"],
 name:["Full Name","Candidate Name","Student Name","Name"],
 phone:["Registered Mobile Number","Mobile Number","Phone","Phn no","Candidate Phone"],
 city:["Current Location (City)","City","Location"],
 qualification:["Highest Qualification","Qualification","Education"],
 experienceType:["Are you a fresher or experienced candidate?","Experience Type","Candidate Type"],
 resumeRaw:["Resume","Resume Raw"],photographRaw:["Passport Size Photograph","Photograph Raw"],
 interviewDate:["Interview Date","Scheduled Date"],interviewTime:["Interview Time","Time Slot"]
};
export const cleanCompanyValue=(s:string)=>isMissingMockValue(s)?"":s.trim();
export const companyKeyFor=(s:string)=>normalizeSheetText(s);
export const applicationIdentity=(r:CompanyImportRow)=>JSON.stringify([companyKeyFor(r.company),normalizeSheetText(r.email),normalizePhone(r.phone),r.timestamp.trim()||JSON.stringify(companyFields.map(k=>r[k]))]);
export function validateCompanyRow(r:CompanyImportRow){
 if(!cleanCompanyValue(r.company)||!cleanCompanyValue(r.name))throw new Error("Company name and candidate name are required.");
 const email=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email.trim());
 const phone=normalizePhone(r.phone);
 if(!email&&(phone.length<10||phone.length>15))throw new Error("A valid email or phone is required.");
 if(companyFields.some(k=>r[k].length>(k==="feedback"||k==="resumeRaw"||k==="photographRaw"?2000:300)))throw new Error("A field exceeds its supported length.");
}
function mapping(headers:string[]){
 const keys=headers.map(headerKey);
 const result:Partial<Record<CompanyField,number>>={};
 for(const field of companyFields){
  const matches=keys.map((k,i)=>aliases[field].some(a=>headerKey(a)===k)?i:-1).filter(i=>i>=0);
  if(matches.length>1)return null;
  if(matches.length===1)result[field]=matches[0];
 }
 return result.company!==undefined&&result.name!==undefined&&(result.email!==undefined||result.phone!==undefined)?result:null;
}
export function prepareCompanyImport(input:string){
 if(new TextEncoder().encode(input).byteLength>4000000)throw new Error("File exceeds 4 MB.");
 const body=input.replace(/^\uFEFF/,"");
 let source:string[][]|undefined,map:Partial<Record<CompanyField,number>>|null=null,header=-1;
 for(const delimiter of ["\t",",",";"]){
  try{
   const table=readDelimited(body,delimiter);
   const i=table.findIndex(r=>r.some(v=>v.trim()));
   if(i<0)continue;
   const m=mapping(table[i]!);
   if(m){source=table;map=m;header=i;break;}
  }catch{/* Try another delimiter. */}
 }
 if(!source||!map)throw new Error("Expected company, candidate name, and email or phone headers. Column 1 is accepted as Company Name.");
 const rows:CompanyImportRow[]=[],seen=new Map<string,string>();let duplicates=0;
 for(let i=header+1;i<source.length;i++){
  const row=source[i]!;
  if(!row.some(v=>v.trim()))continue;
  const repeated=mapping(row);if(repeated){map=repeated;continue;}
  const known=new Set(Object.values(map));
  if(row.some((v,j)=>!known.has(j)&&v.trim()))throw new Error("Row "+(i+1)+": unrecognized populated column; rename or remove it before import.");
  const record=Object.fromEntries(companyFields.map(k=>[k,cleanCompanyValue(row[map![k]??-1]??"")])) as CompanyImportRow;
  try{validateCompanyRow(record);}catch(error){throw new Error("Row "+(i+1)+": "+(error instanceof Error?error.message:"Invalid row"));}
  const id=applicationIdentity(record),fingerprint=JSON.stringify(record);
  if(seen.has(id)){
   if(seen.get(id)!==fingerprint)throw new Error("Row "+(i+1)+": conflicting submissions with the same company, contact and timestamp.");
   duplicates++;continue;
  }
  seen.set(id,fingerprint);rows.push(record);
  if(rows.length>5000)throw new Error("Maximum 5,000 submissions per file.");
 }
 if(!rows.length)throw new Error("No application rows found.");
 return {rows,duplicates,companies:new Set(rows.map(r=>companyKeyFor(r.company))).size};
}
