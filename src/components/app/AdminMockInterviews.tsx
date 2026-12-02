import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { importMongoMockRows, listMongoMockRows, updateMongoMockField, updateMongoMockRecord } from "@/lib/backend/mock-mongo";
import { SHEET9_HEADERS } from "@/lib/mock-sheet";
import { displayMockValue, type MockRecord, type MockField } from "@/lib/mock-sheet";
import { normalizeSheetText } from "@/lib/sheet-quality";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
type StoredRecord=MockRecord & {recordId:string;version:number};
function parseImport(text:string):string[][] {
  const delimiter=text.split(/\r?\n/,1)[0]?.includes("\t")?"\t":",";
  const rows:string[][]=[];let row:string[]=[],cell="",quoted=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(ch==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else if(quoted||!cell)quoted=!quoted;else cell+=ch;}
    else if(!quoted&&ch===delimiter){row.push(cell);cell="";}
    else if(!quoted&&(ch==="\n"||ch==="\r")){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(cell);if(row.some(v=>v.trim()))rows.push(row);row=[];cell="";}
    else cell+=ch;
  }
  if(quoted)throw new Error("Unclosed quoted cell");
  row.push(cell);if(row.some(v=>v.trim()))rows.push(row);
  const key=(v:string)=>v.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g,"");
  const header=rows.shift();
  if(!header||header.length<16||header.slice(16).some(v=>v.trim())||SHEET9_HEADERS.some((v,i)=>key(v)!==key(header[i]??"")))throw new Error("Use the original Sheet9 CSV with all 16 headings in order.");
  if(!rows.length||rows.length>5000)throw new Error("Import 1 to 5000 records at a time.");
  const seen=new Set<string>();
  return rows.map((r,i)=>{if(r.slice(16).some(v=>v.trim()))throw new Error("Unexpected populated columns at row "+(i+2));const cells=Array.from({length:16},(_,j)=>(r[j]??"").trim());const serial=cells[0]!;if(!/^[1-9][0-9]{0,8}$/.test(serial)||seen.has(serial)||!(cells[1]||cells[2]||cells[3])||cells.some(v=>v.length>2000))throw new Error("Invalid data or duplicate serial at row "+(i+2));seen.add(serial);return cells;});
}
export function AdminMockInterviews(){
  const qc=useQueryClient();
  const [editing,setEditing]=useState<{record:StoredRecord;field:MockField;value:string}|null>(null);
  const [rowEdit,setRowEdit]=useState<{record:StoredRecord;values:Partial<Record<MockField,string>>}|null>(null);
  const fields=[["name","Name"],["phone","Phone"],["email","Email"],["course","Course"],["month","Month"],["callingDate","Calling date"],["message","Message"],["callingStatus","Calling status"],["callingRemark","Calling remark"],["date","Booked date"],["timeSlot","Time slot"],["status","Interview status"],["cancellationReason","Cancellation reason"],["feedback","Feedback"],["cvReceived","CV received"]] as const;
  const rowSave=useMutation({mutationFn:async()=>{
    if(!rowEdit)throw new Error("Select a record");
    const changes=fields.filter(([field])=>(rowEdit.values[field]??"")!==rowEdit.record[field]).map(([field])=>({field,value:rowEdit.values[field]??""}));
    if(!changes.length)throw new Error("No changes to save");
    return updateMongoMockRecord({data:{recordId:rowEdit.record.recordId,version:rowEdit.record.version,changes}});
  },onSuccess:async()=>{setRowEdit(null);await qc.invalidateQueries({queryKey:["admin-mock-interviews"]});}});
  const [missingOnly,setMissingOnly]=useState(false);
  const save=useMutation({mutationFn:()=>{if(!editing) throw new Error("Select a field"); const {record,field,value}=editing; return updateMongoMockField({data:{recordId:record.recordId,version:record.version,field,value}});},onSuccess:async()=>{setEditing(null);await qc.invalidateQueries({queryKey:["admin-mock-interviews"]});}});
  function cell(r:StoredRecord,field:MockField){return <button type="button" className={"text-left break-words "+(!r[field]?"text-amber-700 ":"")+(r.editableFields.includes(field)?"underline decoration-dotted":"cursor-default")} disabled={!r.editableFields.includes(field)||save.isPending||rowSave.isPending} title={r.editableFields.includes(field)?"Edit "+field:"Column not available in source"} onClick={()=>{setRowEdit(null);save.reset();setEditing({record:r,field,value:r[field]});}}>{displayMockValue(r[field])}</button>;}
  const [importText,setImportText]=useState("");
  const [importError,setImportError]=useState("");
  const ingest=useMutation({mutationFn:async()=>{
    const rows=parseImport(importText);
    let inserted=0,existing=0;
    for(let i=0;i<rows.length;i+=5){const result=await importMongoMockRows({data:{rows:rows.slice(i,i+5)}});inserted+=result.inserted;existing+=result.existing;}
    return {inserted,existing};
  },onSettled:async()=>{await qc.invalidateQueries({queryKey:["admin-mock-interviews"]});},onSuccess:()=>setImportText("")});
  const q=useQuery({queryKey:["admin-mock-interviews","mongodb"],queryFn:()=>listMongoMockRows(),refetchInterval:60000,staleTime:0,refetchOnMount:"always"});
  const [search,setSearch]=useState("");
  const [filters,setFilters]=useState({interviewState:"",callingStatus:"",whatsappStatus:"",course:"",month:"",interviewer:"",date:"",attempt:""});
  const [page,setPage]=useState(0);
  const records=q.data?.records??[];
  const filtered=records.filter(r=>(!missingOnly||r.missingFields.length>0)&&Object.entries(filters).every(([key,value])=>!value||normalizeSheetText(displayMockValue(r[key as keyof typeof filters]))===value)&&(!search.trim()||Object.entries(r).some(([key,v])=>key!=="sourceVersion"&&normalizeSheetText(String(v)).includes(normalizeSheetText(search)))));
  const pages=Math.max(1,Math.ceil(filtered.length/50));
  const current=Math.min(page,pages-1);
  return <Card><CardHeader><CardTitle>Mock interview operations</CardTitle></CardHeader><CardContent className="space-y-4">
    <p className="text-sm font-medium">Data source: MongoDB · Sheet9 import</p>
    <div className="rounded border p-3 space-y-2">
      <p>Import the original 16-column Sheet9 as CSV (Excel: Save As CSV UTF-8), or paste the entire range including headings from Excel. Existing serial numbers are preserved, not overwritten.</p>
      <input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" disabled={ingest.isPending} onChange={async e=>{const file=e.target.files?.[0];if(!file)return;setImportError("");ingest.reset();if(file.size>4000000){setImportError("File exceeds 4 MB");return;}try{setImportText(await file.text());}catch{setImportError("Unable to read file");}}}/>
      <textarea className="block w-full rounded border p-2" rows={3} aria-label="Paste spreadsheet data" value={importText} disabled={ingest.isPending} onChange={e=>setImportText(e.target.value)} placeholder="Paste CSV or tab-separated worksheet data here"/>
      <Button type="button" disabled={!importText.trim()||ingest.isPending} onClick={()=>{setImportError("");ingest.mutate();}}>{ingest.isPending?"Importing batches…":"Import into MongoDB"}</Button>
      {(importError||ingest.error)&&<p role="alert">{importError||ingest.error?.message} Earlier successful batches are retained; retry safely.</p>}
      {ingest.data&&<p role="status">Imported {ingest.data.inserted} new records; {ingest.data.existing} existing records preserved.</p>}
    </div>
    <div className="flex flex-wrap items-center gap-3"><span>{records.length} records stored in MongoDB</span><Button variant="outline" disabled={q.isFetching} onClick={()=>void q.refetch()}>Refresh database</Button></div>
    {q.isLoading&&<p>Loading MongoDB records...</p>}
    {q.error&&<p role="alert" className="text-red-700">{q.error.message}</p>}
    {q.data&&<><p className="text-xs text-slate-500">Last database read: {new Date(q.data.generatedAt).toLocaleString()}</p>
    <Input placeholder="Search candidate, email, feedback or score" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{(Object.keys(filters) as (keyof typeof filters)[]).map(key=><label key={key} className="text-sm">{({interviewState:"Interview state",callingStatus:"Calling status",whatsappStatus:"WhatsApp status",course:"Course",month:"Intake month",interviewer:"Interviewer",date:"Interview date",attempt:"Mock attempt"} as Record<string,string>)[key]}<select className="block w-full rounded border p-2" value={filters[key]} onChange={e=>{setFilters(prev=>({...prev,[key]:e.target.value}));setPage(0);}}><option value="">All</option>{[...new Map(records.map(r=>[normalizeSheetText(displayMockValue(r[key])),displayMockValue(r[key])])).entries()].sort((a,b)=>a[1].localeCompare(b[1])).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>)}</div>
    <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">{Object.entries(q.data.summary).map(([key,value])=><div key={key} className="rounded border p-3"><div className="text-xs text-slate-500">{({records:"Source records",estimatedPeople:"Estimated people",completed:"Completed records",booked:"Booked calls",notRecorded:"Not recorded",needsReview:"Needs review",missingFields:"Missing fields",incompleteRecords:"Incomplete records"} as Record<string,string>)[key]}</div><strong>{value}</strong></div>)}</div>
    <Button variant="outline" onClick={()=>{setFilters({interviewState:"",callingStatus:"",whatsappStatus:"",course:"",month:"",interviewer:"",date:"",attempt:""});setSearch("");setPage(0);}}>Clear filters</Button>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={missingOnly} onChange={e=>{setMissingOnly(e.target.checked);setPage(0);}}/> Show only records with missing fields</label>
    <p className="text-xs text-slate-500">NA means missing or unavailable. Click an underlined value to edit the MongoDB record.</p>
    {editing&&<form className="rounded border p-4 space-y-2" onSubmit={e=>{e.preventDefault();save.mutate();}}><h3 className="font-medium">Edit {editing.field} — {editing.record.name||"NA"}</h3><p className="text-xs">{editing.record.sheetName}, row {editing.record.rowNumber}</p><textarea aria-label="New field value" className="block w-full rounded border p-2" maxLength={2000} value={editing.value} onChange={e=>setEditing({...editing,value:e.target.value})}/><p className="text-xs">Leave empty to clear the stored value. NA is a display placeholder.</p><div className="flex gap-2"><Button type="submit" disabled={save.isPending}>Save to MongoDB</Button><Button type="button" variant="outline" disabled={save.isPending} onClick={()=>setEditing(null)}>Cancel</Button></div>{save.error&&<p role="alert" className="text-red-700">{save.error.message}</p>}</form>}
    {save.isSuccess&&<p role="status" className="text-green-700">Saved to MongoDB. Records refreshed.</p>}
    {rowEdit&&<form className="rounded border p-4 space-y-3" onSubmit={e=>{e.preventDefault();rowSave.mutate();}}>
      <h3 className="font-medium">Edit candidate #{rowEdit.record.rowNumber-1}</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{fields.map(([field,label])=><label key={field} className="text-sm">{label}
      {field==="feedback"||field==="callingRemark"||field==="cancellationReason"?<textarea className="block w-full rounded border p-2" maxLength={2000} value={rowEdit.values[field]??""} disabled={rowSave.isPending} onChange={e=>setRowEdit(prev=>prev?{...prev,values:{...prev.values,[field]:e.target.value}}:null)}/>:<Input maxLength={2000} value={rowEdit.values[field]??""} disabled={rowSave.isPending} onChange={e=>setRowEdit(prev=>prev?{...prev,values:{...prev.values,[field]:e.target.value}}:null)} placeholder="NA"/>}</label>)}</div>
      <div className="flex gap-2"><Button type="submit" disabled={rowSave.isPending}>Save all changes</Button><Button type="button" variant="outline" disabled={rowSave.isPending} onClick={()=>setRowEdit(null)}>Cancel</Button></div>
      {rowSave.error&&<p role="alert" className="text-red-700">{rowSave.error.message}</p>}
    </form>}
    {rowSave.isSuccess&&<p role="status">Candidate updated in MongoDB.</p>}
    <p>{filtered.length} matching records</p>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{["Candidate","Contact","Course / intake","Calling / WhatsApp","Calling date / message","Interview date / time","Interviewer / score","Interview status","Feedback / remarks","CV","Data quality","Source"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{filtered.slice(current*50,current*50+50).map(r=><tr key={r.recordId} className="border-t align-top"><td className="p-2">{cell(r,"name")}<div><Button size="sm" variant="outline" disabled={rowSave.isPending||save.isPending} onClick={()=>{setEditing(null);rowSave.reset();setRowEdit({record:r,values:Object.fromEntries(fields.map(([field])=>[field,r[field]]))});}}>Edit record</Button></div></td><td className="p-2">{cell(r,"email")}<div>{cell(r,"phone")}</div></td><td className="p-2">{cell(r,"course")}<div>{cell(r,"month")}</div></td><td className="p-2">{cell(r,"callingStatus")}<div>{cell(r,"whatsappStatus")}</div></td><td className="p-2">{cell(r,"callingDate")}<div>{cell(r,"message")}</div></td><td className="p-2">{cell(r,"date")}<div>{cell(r,"timeSlot")}</div></td><td className="p-2">{cell(r,"interviewer")}<div>{cell(r,"score")}</div></td><td className="p-2">{r.interviewState}<div className="text-xs">{cell(r,"status")}</div></td><td className="p-2 whitespace-pre-wrap min-w-48">{cell(r,"feedback")}<div>{cell(r,"callingRemark")}</div><div>{cell(r,"cancellationReason")}</div></td><td className="p-2">{cell(r,"cvReceived")}</td><td className="p-2">{r.issues.join(", ")||"—"}<div>{r.missingFields.length} missing fields</div></td><td className="p-2">{r.sheetName} / {r.rowNumber}</td></tr>)}</tbody></table></div>
    {!filtered.length&&<p>No matching records. Import Sheet9 above if the database is empty.</p>}
    <div className="flex items-center gap-3"><Button variant="outline" disabled={!current} onClick={()=>setPage(current-1)}>Previous</Button><span>{current+1} / {pages}</span><Button variant="outline" disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Next</Button></div></>}
  </CardContent></Card>;
}
