import { detectMockColumns, isMissingMockValue, normalizeIntakeMonth } from "./mock-sheet";
import { headerKey, normalizePhone, normalizeSheetText } from "./sheet-quality";

export type StudentSourceRow={rowNumber:number;values:string[]};
export type StudentSourceRecord={sheetName:string;rowNumber:number;name:string;email:string;phone:string;course:string;month:string};
export const STUDENT_SOURCE_TAB="Sheet7";
export class StudentSourceError extends Error {}
export function selectStudentSource(tabs:{name:string}[]){
 const matches=tabs.filter(tab=>headerKey(tab.name)===headerKey(STUDENT_SOURCE_TAB));
 if(matches.length!==1)throw new StudentSourceError("Sheet7 "+(matches.length?"is ambiguous":"was not found")+" in the connected Google spreadsheet. Verify the workbook and tab name; no fallback data was loaded.");
 return matches[0]!.name;
}
const clean=(v:string)=>{const text=v.replace(/&(?:nbsp|#160|#x20|#32);/gi," ").replace(/[\u200B-\u200D\uFEFF]/g,"").trim();return isMissingMockValue(text)?"":text;};
type Columns={name:number;email:number;phone:number;course:number;month:number};
const labels:Record<keyof Columns,string[]>={
 name:["Name","Full Name","Student Name","Customer Name","Candidate Name","Name of Student","Name of Candidate","Name of Customer","Student Full Name","Candidate Full Name","Registered Name","Your Name","Name (as per LMS)"],
 email:["Email","Email ID","Email Address","Customer Email","Student Email","Candidate Email","Registered Email","Registered Email ID","Registered Email Address","Email ID (as per LMS)","Personal Email","Personal Email ID","Mail ID"],
 phone:["Phone","Phn no","Phone No","Phone Number","Mobile","Mobile No","Mobile Number","Contact","Contact No","Contact Number","Customer Phone","Student Phone","Candidate Phone","Registered Mobile Number","Registered Phone Number","Registered Mobile No","WhatsApp Number","WhatsApp No","Contact Details","Mobile Number (as per LMS)"],
 course:["Course","Course Name","Program","Program Name","Programme","Programme Name","Enrolled Course","Course Enrolled","Course Enrolled In","Course Selected","Course Purchased","Course Details"],
 month:["Month","Batch","Batch Month","Intake Month","Joining Month","Enrollment Month","Enrolment Month","Admission Month","Month of Joining","Month of Enrollment","Purchase Month","Batch Name"]
};
const fields=Object.keys(labels) as (keyof Columns)[];
const header=(s:string)=>headerKey(clean(s).replace(/\*/g,""));
function columnIndex(values:string[],field:keyof Columns){
 const keys=values.map(header);
 const aliases=new Set(labels[field].map(header));
 const hits=keys.map((k,i)=>aliases.has(k)?i:-1).filter(i=>i>=0);
 if(hits.length===1)return hits[0]!;
 if(hits.length>1)return -1;
 return detectMockColumns(values)[field]??-1;
}
function columns(values:string[]):Columns|null{
 const found=Object.fromEntries(fields.map(field=>[field,columnIndex(values,field)])) as Columns;
 // Refuse a sharing/assignment or company-application table even if names occur.
 const keys=values.map(header);
 if(keys.some(k=>["shareid","assignmentid","grantedby","companyname","companyid"].includes(k)))return null;
 if(found.name<0||(found.email<0&&found.phone<0))return null;
 const mapped=Object.values(found).filter(i=>i>=0);
 return new Set(mapped).size===mapped.length?found:null;
}
const emailLike=(v:string)=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(v));
const phoneLike=(v:string)=>{const s=clean(v),p=normalizePhone(s);return /^[+\d\s().-]+$/.test(s)&&p.length>=10&&p.length<=15;};
const monthLike=(v:string)=>/^(jan(uary)?|feb(ruary|urary)?|mar(ch)?|apr(il)?|may|jun(e)?|jul(y)?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)(?:[\s/-]+\d{2,4})?$/i.test(clean(v));
const nameLike=(v:string)=>{const s=clean(v);return !!s&&/\p{L}/u.test(s)&&!emailLike(s)&&!monthLike(s)&&!fields.some(k=>labels[k].some(l=>header(l)===header(s)));};
const courseLike=(v:string)=>{const s=clean(v);return !!s&&/\p{L}/u.test(s)&&!emailLike(s)&&!phoneLike(s)&&!monthLike(s)&&!["yes","no","pending","completed","reject"].includes(normalizeSheetText(s));};
const allRows=(table:{headers:string[];rows:StudentSourceRow[]})=>[{rowNumber:1,values:table.headers},...table.rows];
/** Infer only the known five-column intake layouts, optionally preceded by a serial or blank column. */
function inferLayout(rows:StudentSourceRow[]){
 const candidates:{mapping:Columns;score:number;start:number}[]=[];
 for(let offset=0;offset<=2;offset++){
  for(const swapped of [false,true]){
   const mapping={name:offset,email:offset+(swapped?2:1),phone:offset+(swapped?1:2),course:offset+3,month:offset+4};
   let score=0,start=0,contacts=0,contradictions=0;
   for(const row of rows){
    const read=(i:number)=>clean(row.values[i]??"");
    const n=read(mapping.name),e=read(mapping.email),p=read(mapping.phone),c=read(mapping.course),m=read(mapping.month);
    const email=emailLike(e),phone=phoneLike(p),month=monthLike(m);
    if(!month||!courseLike(c))continue;
    if(emailLike(p)||phoneLike(e)){contradictions++;continue;}
    if(!nameLike(n)&&n)continue;
    if(!email&&!phone)continue;
    if(offset>0&&row.values.slice(0,offset).some(v=>clean(v)&&!/^\d{1,9}$/.test(clean(v))))continue;
    contacts++;if(!start)start=row.rowNumber;
    score+=(email?3:0)+(phone?3:0)+2;
   }
   if(contacts&&contradictions===0)candidates.push({mapping,score,start});
  }
 }
 candidates.sort((a,b)=>b.score-a.score);
 return candidates.length&&(!candidates[1]||candidates[0]!.score>candidates[1].score)?candidates[0]!:null;
}
export function inspectStudentSource(table:{headers:string[];rows:StudentSourceRow[]}){
 const rows=allRows(table).filter(r=>r.values.some(v=>clean(v)));
 const best=rows.map(r=>({row:r.rowNumber,fields:fields.filter(k=>columnIndex(r.values,k)>=0)})).sort((a,b)=>b.fields.length-a.fields.length)[0];
 return {populatedRows:rows.length,maxColumns:rows.reduce((n,r)=>Math.max(n,r.values.length),0),recognizedHeaderRow:best?.fields.length?best.row:null,recognizedFields:best?.fields??[]};
}
/** Preserve physical row numbers and repeated/reordered headers. Never guess ambiguous contact columns. */
export function parseStudentSource(sheetName:string,table:{headers:string[];rows:StudentSourceRow[]}):StudentSourceRecord[]{
 const rows=allRows(table),output:StudentSourceRecord[]=[];
 const nonempty=rows.filter(r=>r.values.some(v=>clean(v)));
 if(!nonempty.length)return output;
 const firstHeader=rows.find(r=>columns(r.values)!==null);
 const inferred=firstHeader?null:inferLayout(nonempty);
 if(!firstHeader&&!inferred){
  const d=inspectStudentSource(table);
  throw new StudentSourceError(sheetName+" student columns could not be recognized. Read "+d.populatedRows+" populated rows, up to "+d.maxColumns+" columns. Recognized fields: "+(d.recognizedFields.join(", ")||"none")+". Expected student name and email or phone headings. Check this tab in Google Sheets; no outdated fallback was used.");
 }
 let mapping:Columns|null=inferred?.mapping??null;
 for(const row of rows){
  const next=columns(row.values);
  if(next){mapping=next;continue;}
  if(!mapping)continue;
  const read=(index:number)=>clean(row.values[index]??"");
  const record={sheetName,rowNumber:row.rowNumber,name:read(mapping.name),email:read(mapping.email),phone:read(mapping.phone),course:read(mapping.course),month:normalizeIntakeMonth(read(mapping.month))};
  if(inferred&&(!monthLike(record.month)||!courseLike(record.course)||(!record.name&&!emailLike(record.email)&&!phoneLike(record.phone))))continue;
  if(record.name||record.email||record.phone)output.push(record);
 }
 return output;
}
