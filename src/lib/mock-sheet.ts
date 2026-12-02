import { headerKey, normalizeSheetText, normalizePhone } from "./sheet-quality";

const fields = {
  name: ["name","candidate name","student name","full name","customer name","student","candidate","customer","student full name"],
  email: ["email","email id","email address","candidate email","student email","customer email"],
  phone: ["phone","mobile","phone number","mobile number","contact number","customer phone","phn no","phone no","contact","contact no","mobile no","ph no","phn number","student phone","whatsapp number"],
  course: ["course","course name","program"],
  month: ["month","batch month","intake month"],
  callingStatus: ["calling status","call status"],
  whatsappStatus: ["whatsapp status","whatsapp message status"],
  message: ["message","message date"],
  callingDate: ["calling date","call date"],
  callingRemark: ["calling remark","calling remarks"],
  date: ["mock date","mock interview date","interview date","scheduled date","booked date","date","mock interview scheduled date","interview booked date","booking date"],
  timeSlot: ["time slot","interview time"],
  interviewer: ["mock interviewer","interviewer","interviewer name","hr","taken by"],
  score: ["mock score","mock interview score","score","rating","marks"],
  feedback: ["mock feedback","mock interview feedback","interview feedback","feedback","remarks","hr feedback","mock remarks","interview remarks"],
  status: ["mock status","mock interview status","hr mock interview status","hr mock status","interview status","status","result","mock interview","hr mock interview","mock round status","interview completion status"],
  cancellationReason: ["pending/cancellation reason","cancellation reason","pending reason"],
  cvReceived: ["cv received","resume received"],
  id: ["mock interview id","interview id"],
} as const;
export type MockField = keyof typeof fields;
type Field = MockField;
export const mockFieldNames = Object.keys(fields) as Field[];
const fieldNames = mockFieldNames;
export function isMissingMockValue(value:string) { return /^(?:na|n\/a|—|–|-)$/i.test(value.trim()) || !value.trim(); }
export function displayMockValue(value:string) { return isMissingMockValue(value) ? "NA" : value; }
export function mockRowSnapshot(row:string[]) { const cells=row.map(v=>String(v??"")); while(cells.length && cells[cells.length-1]==="") cells.pop(); return JSON.stringify(cells); }
export type MockRecord = Record<Field,string> & {
  sheetName:string; rowNumber:number; interviewState:string; attempt:string;
  rawStatus:string; issues:string[]; missingFields:Field[]; unavailableFields:Field[]; editableFields:Field[]; headerRow:number; sourceVersion:string;
};
const months=["January","February","March","April","May","June","July","August","September","October","November","December"];
export function normalizeIntakeMonth(value:string) {
  const key=normalizeSheetText(value).replace(/^feburary$/,"february");
  return months.find(month=>month.toLowerCase()===key) ?? value.trim();
}
export function normalizeInterviewDate(value:string) {
  const raw=value.trim();
  if(!raw) return "";
  const numeric=raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const named=raw.match(/^(\d{1,2})[- ]([a-z]{3,9})[- ](\d{4})$/i);
  const iso=raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let y=0,m=0,d=0;
  if(numeric){d=Number(numeric[1]);m=Number(numeric[2]);y=Number(numeric[3]);}
  else if(named){d=Number(named[1]);m=months.findIndex(month=>month.toLowerCase()===named[2]?.toLowerCase() || month.slice(0,3).toLowerCase()===named[2]?.toLowerCase())+1;y=Number(named[3]);}
  else if(iso){y=Number(iso[1]);m=Number(iso[2]);d=Number(iso[3]);}
  else return raw;
  const check=new Date(Date.UTC(y,m-1,d));
  if(check.getUTCFullYear()!==y||check.getUTCMonth()!==m-1||check.getUTCDate()!==d) return raw;
  return [String(y),String(m).padStart(2,"0"),String(d).padStart(2,"0")].join("-");
}
function stateOf(status:string, calling:string, date:string) {
  const s=normalizeSheetText(status), c=normalizeSheetText(calling);
  if(/\b(not done|not completed|incomplete)\b/.test(s)) return "Not completed";
  if(/\b(done|completed|passed)\b/.test(s)) return "Completed";
  if(/cancel/.test(s)) return "Cancelled";
  if(/reschedul/.test(s)) return "Rescheduled";
  if(/no.show|absent/.test(s)) return "No show";
  if(s) return status.trim();
  if(c==="closed"||c==="not interested") return "Closed / not interested";
  if(c==="booked"&&date) return "Booked (completion unknown)";
  return "Not recorded";
}
// The canonical workbook has a serial number followed by 15 editable fields.
export const SHEET9_HEADERS = ["S.No","Name","Phn no","Email id","Course","Month","Calling date","Message","Calling status","Calling remark","Booked Date","Time slot","Interview status","Pending/cancellation reason","Feedback","CV received"] as const;
function mockHeaderKey(value:string) {
  return headerKey(String(value??"").replace(/&(?:nbsp|#160|#x20|#32);/gi," "));
}
export function detectMockColumns(row:string[]): Partial<Record<Field,number>> {
  const keys=row.map(mockHeaderKey);
  const result:Partial<Record<Field,number>>={};
  for(const field of fieldNames){
    const matches=keys.map((key,i)=>fields[field].some(alias=>headerKey(alias)===key)?i:-1).filter(i=>i>=0);
    if(matches.length===1) result[field]=matches[0];
  }
  return result;
}
export function inspectMockHeaders(rows:string[][]) {
  // Report only recognized schema labels, not arbitrary private cell contents.
  let best={rowNumber:0,matchedFields:[] as string[],columns:0};
  for(const [index,row] of rows.entries()){
    const matchedFields=Object.keys(detectMockColumns(row));
    if(matchedFields.length>best.matchedFields.length) best={rowNumber:index+1,matchedFields,columns:row.length};
  }
  return best;
}
function sheet9Header(row:string[], mapping:Partial<Record<Field,number>>):boolean {
  const keys=row.map(mockHeaderKey);
  return keys.some(key=>["sno","serialno","srno","slno","serialnumber"].includes(key))
    && mapping.name!==undefined && mapping.phone!==undefined
    && mapping.course!==undefined && mapping.month!==undefined
    && Object.keys(mapping).length>=8;
}
export function parseMockSheet(sheetName:string, rows:string[][]) {
  const records:MockRecord[]=[];
  let mapping:Partial<Record<Field,number>>|undefined;
  let headerCount=0,skipped=0,headerRow=0;
  for(const [index,row] of rows.entries()){
    if(!row.some(v=>v.trim())) continue;
    const keys=row.map(mockHeaderKey);
    const next=detectMockColumns(row);
    if(sheet9Header(row,next)){mapping=next;headerRow=index+1;headerCount++;continue;}
    const explicitMock=keys.some(key=>/^(hr)?mock(interview)?(date|status|score|feedback|interviewer|id)$/.test(key));
    const outreach=next.course!==undefined&&next.month!==undefined&&next.callingStatus!==undefined&&(next.status!==undefined||next.date!==undefined);
    const mockTab=/mock/i.test(sheetName);
    const identity=next.name!==undefined||next.email!==undefined||next.phone!==undefined;
    const interviewEvidence = keys.some(key=>/^(?:hr)?mock(?:interview)?(?:status|date|feedback|score|interviewer|completionstatus|bookeddate)?$/.test(key)) || (next.date!==undefined && next.status!==undefined && (next.feedback!==undefined || next.timeSlot!==undefined || next.interviewer!==undefined));
    if(identity&&(outreach||interviewEvidence||((explicitMock||mockTab)&&[next.date,next.interviewer,next.score,next.feedback,next.status].filter(v=>v!==undefined).length>=2))){
      mapping=next;headerRow=index+1;headerCount++;continue;
    }
    if(!mapping){skipped++;continue;}
    // Stop at an unrelated table header rather than interpreting it as a candidate.
    if(identity&&Object.keys(next).length>=3){mapping=undefined;skipped++;continue;}
    const value=(field:Field)=>{ const v=(row[mapping?.[field]??-1]??"").replace(/&(?:nbsp|#160|#x20|#32);/gi," ").trim(); return isMissingMockValue(v)?"":v; };
    const record=Object.fromEntries(fieldNames.map(field=>[field,value(field)])) as Record<Field,string>;
    if(!(record.name||record.email||record.phone)){skipped++;continue;}
    const rawStatus=record.status;
    const issues:string[]=[];
    if(!record.name) issues.push("Missing name");
    if(record.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email)) issues.push("Invalid email");
    if(!record.email) issues.push("Missing email");
    if(!record.phone) issues.push("Missing phone");
    else if(normalizePhone(record.phone).length<10||normalizePhone(record.phone).length>15) issues.push("Check phone");
    record.month=normalizeIntakeMonth(record.month);
    record.course=({"business analytics":"Business Analytics","data analytics":"Data Analytics","product management":"Product Management","gen ai":"Gen AI"} as Record<string,string>)[normalizeSheetText(record.course)]??record.course;
    record.callingStatus=normalizeSheetText(record.callingStatus).replace(/\battemp\b/g,"attempt");
    record.whatsappStatus=normalizeSheetText(record.whatsappStatus);
    record.date=normalizeInterviewDate(record.date);
    record.callingDate=normalizeInterviewDate(record.callingDate);
    record.message=normalizeInterviewDate(record.message);
    if(record.date&&!/^\d{4}-\d{2}-\d{2}$/.test(record.date)) issues.push("Check interview date");
    const attempt=rawStatus.match(/\b(\d+)(?:st|nd|rd|th)\b/i)?.[1]??"";
    const editableFields=fieldNames.filter(field=>mapping?.[field]!==undefined && field!=="id");
    const missingFields=editableFields.filter(field=>!record[field]);
    const unavailableFields=fieldNames.filter(field=>mapping?.[field]===undefined);
    records.push({...record,rawStatus,attempt,interviewState:stateOf(rawStatus,record.callingStatus,record.date),issues,missingFields,unavailableFields,editableFields,headerRow,sourceVersion:mockRowSnapshot(row),sheetName,rowNumber:index+1});
  }
  return { records, headerCount, skipped };
}
export function uniqueMockRecords(records:MockRecord[]) {
  const seen=new Set<string>();
  return records.filter(record=>{
    // Preserve distinct enrollment months and conflicting observations.
    // Only collapse identical records with a stable interview ID.
    if(!record.id) return true;
    const key=JSON.stringify(fieldNames.map(field=>normalizeSheetText(record[field])));
    if(seen.has(key)) return false;
    seen.add(key);return true;
  });
}
export function summarizeMockRecords(records:MockRecord[]) {
  const people=new Set<string>();
  const emailsByPhone=new Map<string,Set<string>>();
  const validEmail=(v:string)=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)?normalizeSheetText(v):"";
  for(const r of records){
    const email=validEmail(r.email),phone=normalizePhone(r.phone);
    if(email&&phone){const set=emailsByPhone.get(phone)??new Set<string>();set.add(email);emailsByPhone.set(phone,set);}
  }
  for(const r of records){
    const email=validEmail(r.email),phone=normalizePhone(r.phone),linked=emailsByPhone.get(phone);
    people.add(email?"email:"+email:phone&&linked?.size===1?"email:"+[...linked][0]:phone?"phone:"+phone:"row:"+r.sheetName+":"+r.rowNumber);
  }
  return {records:records.length,estimatedPeople:people.size,completed:records.filter(r=>r.interviewState==="Completed").length,booked:records.filter(r=>r.callingStatus==="booked").length,notRecorded:records.filter(r=>r.interviewState==="Not recorded").length,needsReview:records.filter(r=>r.issues.length>0).length,missingFields:records.reduce((sum,r)=>sum+r.missingFields.length,0),incompleteRecords:records.filter(r=>r.missingFields.length>0).length};
}

export function resolveMockColumn(headers:string[], field:MockField) {
  return detectMockColumns(headers)[field]??-1;
}
