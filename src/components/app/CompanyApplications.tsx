import { useMemo,useState } from "react";
import { useQuery,useMutation,useQueryClient } from "@tanstack/react-query";
import { useSessionProfile } from "@/lib/auth/session-context";
import { importCompanyApplications,listCompanyDirectory,listCompanyApplications } from "@/lib/backend/company-applications";
import { prepareCompanyImport,COMPANY_IMPORT_HEADERS,type CompanyImportRow } from "@/lib/company-import";
import { decodeMockImport } from "@/lib/mock-import";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card,CardHeader,CardTitle,CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from "@/components/ui/dialog";

type Application=Awaited<ReturnType<typeof listCompanyApplications>>["rows"][number];
const LIMIT=50;
export function CompanyApplications(){
 const profile=useSessionProfile(),qc=useQueryClient();
 const [input,setInput]=useState(""),[filename,setFilename]=useState(""),[fileError,setFileError]=useState("");
 const [company,setCompany]=useState(""),[search,setSearch]=useState(""),[page,setPage]=useState(0);
 const [detail,setDetail]=useState<Application|null>(null),[progress,setProgress]=useState({processed:0,inserted:0,existing:0});
 const preview=useMemo(()=>{if(!input.trim())return {data:null,error:""};try{return {data:prepareCompanyImport(input),error:""};}catch(e){return {data:null,error:e instanceof Error?e.message:"Invalid CSV"};}},[input]);
 const companies=useQuery({queryKey:["company-applications",profile.id,"directory"],queryFn:()=>listCompanyDirectory(),enabled:profile.role==="admin",staleTime:0});
 const records=useQuery({queryKey:["company-applications",profile.id,company,search,page],queryFn:()=>listCompanyApplications({data:{company,search,page,limit:LIMIT}}),enabled:profile.role==="admin",staleTime:0});
 const ingest=useMutation({mutationFn:async()=>{
  if(!preview.data)throw new Error("Select a valid file first");
  let processed=0,inserted=0,existing=0;setProgress({processed,inserted,existing});
  const rows=preview.data.rows;
  const batches:CompanyImportRow[][]=[];let batch:CompanyImportRow[]=[],size=0;
  for(const row of rows){const bytes=new TextEncoder().encode(JSON.stringify(row)).byteLength+64;if(batch.length&&(batch.length>=25||size+bytes>64000)){batches.push(batch);batch=[];size=0;}batch.push(row);size+=bytes;}
  if(batch.length)batches.push(batch);
  for(const rows of batches){const result=await importCompanyApplications({data:{rows}});processed+=rows.length;inserted+=result.inserted;existing+=result.existing;setProgress({processed,inserted,existing});}
  return {inserted,existing};
 },onSettled:async()=>{await Promise.all([qc.invalidateQueries({queryKey:["company-applications"]}),qc.invalidateQueries({queryKey:["student-profile"]})]);},onSuccess:()=>{setCompany("");setSearch("");setPage(0);setDetail(null);setInput("");setFilename("");}});
 const clear=()=>{setInput("");setFilename("");setFileError("");setProgress({processed:0,inserted:0,existing:0});ingest.reset();};
 if(profile.role!=="admin")return <p>Admin access required.</p>;
 const directory=companies.error?[]:companies.data??[],rows=records.error?[]:records.data?.rows??[],total=records.error?0:records.data?.total??0;
 const selectedCompany=directory.find(c=>c.key===company);
 return <div className="min-w-0 space-y-4">
  <Card><CardHeader><CardTitle>Company applications · MongoDB</CardTitle><p className="text-sm text-muted-foreground">Upload candidate application forms and find every submission by company or student. Existing Google Sheets sharing remains separate.</p></CardHeader><CardContent className="space-y-3">
   <div className="grid gap-3 sm:grid-cols-3">{[["Companies",directory.length],["Application submissions",directory.reduce((n,r)=>n+r.submissions,0)],["Rejected submissions",directory.reduce((n,r)=>n+r.rejected,0)]].map(([label,n])=><div key={label} className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="text-2xl font-semibold">{n}</p></div>)}</div>
   <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Import company applications</h3><Button size="sm" variant="outline" onClick={()=>{const url=URL.createObjectURL(new Blob(["\uFEFF"+COMPANY_IMPORT_HEADERS.join(",")+"\r\n"],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="company-applications-template.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}>Download template</Button></div>
   <p className="text-xs text-muted-foreground">CSV/TSV, including Column 1 as company name. Up to 4 MB and 5,000 submissions. Resume and photograph source columns are stored as raw text; timestamps are submission times, not interview dates.</p>
   <Input type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" disabled={ingest.isPending} onChange={async e=>{const file=e.target.files?.[0];e.target.value="";if(!file)return;clear();try{if(file.size>4000000)throw new Error("File exceeds 4 MB");setInput(decodeMockImport(new Uint8Array(await file.arrayBuffer())));setFilename(file.name);}catch(e){setFileError(e instanceof Error?e.message:"Could not read file");}}}/>
   {filename&&<p className="text-xs">{filename}</p>}
   <textarea aria-label="Paste company CSV or TSV" className="w-full rounded-md border bg-background p-3 text-sm" rows={3} placeholder="Or paste the original table including headings…" value={input} disabled={ingest.isPending} onChange={e=>{setInput(e.target.value);setFilename("");setFileError("");ingest.reset();setProgress({processed:0,inserted:0,existing:0});}}/>
   {(fileError||preview.error)&&<p role="alert" className="text-sm text-red-700">{fileError||preview.error}</p>}
   {preview.data&&<div className="rounded-lg border p-3"><p className="font-medium">{preview.data.rows.length} valid submissions · {preview.data.companies} companies</p><p className="text-xs text-muted-foreground">{preview.data.duplicates} identical duplicates skipped. Repeated submissions with different timestamps are kept.</p><div className="mt-2 overflow-auto"><table className="w-full text-left text-xs"><thead><tr>{["Company","Candidate","Status","Submitted"].map(h=><th key={h} className="border-b p-2">{h}</th>)}</tr></thead><tbody>{preview.data.rows.slice(0,4).map((r,i)=><tr key={i}>{[r.company,r.name,r.status,r.timestamp].map((v,j)=><td key={j} className="p-2">{v||"NA"}</td>)}</tr>)}</tbody></table></div></div>}
   <div className="flex flex-wrap gap-2"><Button disabled={!preview.data||ingest.isPending||!!fileError} onClick={()=>ingest.mutate()}>{ingest.isPending?"Importing…":"Import into MongoDB"}</Button><Button variant="outline" disabled={ingest.isPending} onClick={clear}>Clear</Button></div>
   {(ingest.isPending||ingest.isSuccess||ingest.error)&&<p role="status" className="text-sm">{progress.processed} confirmed · {progress.inserted} inserted · {progress.existing} existing preserved.</p>}
   {ingest.error&&<p role="alert" className="text-sm text-red-700">{ingest.error.message} Completed batches remain saved; retry safely.</p>}
  </CardContent></Card>
  <Card><CardHeader><CardTitle>Company directory</CardTitle></CardHeader><CardContent className="space-y-3">
   <div className="grid gap-2 sm:grid-cols-2"><label className="space-y-1 text-xs font-medium">Company<select className="block w-full rounded-md border bg-background p-2 text-sm" value={company} onChange={e=>{setCompany(e.target.value);setPage(0);}}><option value="">All companies</option>{directory.map(c=><option key={c.key} value={c.key}>{c.name} ({c.submissions})</option>)}</select></label><label className="space-y-1 text-xs font-medium">Search candidates / companies / status<Input maxLength={200} value={search} placeholder="Name, email, mobile, LMS ID…" onChange={e=>{setSearch(e.target.value);setPage(0);}}/></label></div>
   <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm">{selectedCompany?.name||"All companies"} · {total} matching submissions</p><Button size="sm" variant="outline" onClick={()=>{void companies.refetch();void records.refetch();}}>Refresh</Button></div>
   {(companies.error||records.error)&&<p role="alert" className="text-sm text-red-700">{(companies.error||records.error)?.message}</p>}
   {records.isFetching&&<p className="text-xs text-muted-foreground">Loading applications…</p>}
   {!records.isFetching&&!records.error&&!rows.length&&<p className="rounded-lg border p-4 text-sm text-muted-foreground">{company||search?"No matching applications. Clear the company or search filter.":"No company application submissions saved yet. Upload a company CSV and click Import into MongoDB."}</p>}
   <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[850px] text-left text-sm"><thead className="bg-muted/30"><tr>{["Company","Candidate","Email / phone","LMS ID","Interview status","Submitted","Feedback","Details"].map(h=><th key={h} className="p-3 text-xs">{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id} className="border-t align-top"><td className="p-3">{r.company}</td><td className="p-3 font-medium">{r.applicant.name}</td><td className="p-3 text-xs">{r.applicant.email||"NA"}<br/>{r.applicant.phone||"NA"}</td><td className="p-3">{r.applicant.registrationNumber||"NA"}</td><td className="p-3"><Badge variant="outline">{r.status||"Not recorded"}</Badge></td><td className="p-3">{r.timestamp||"NA"}</td><td className="max-w-56 p-3"><p className="line-clamp-2 whitespace-pre-wrap">{r.feedback||"NA"}</p></td><td className="p-3"><Button size="sm" variant="outline" onClick={()=>setDetail(r)}>View</Button></td></tr>)}</tbody></table></div>
   <div className="flex justify-between items-center"><Button variant="outline" size="sm" disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</Button><p className="text-xs">Page {page+1} of {Math.max(1,Math.ceil(total/LIMIT))}</p><Button variant="outline" size="sm" disabled={(page+1)*LIMIT>=total} onClick={()=>setPage(p=>p+1)}>Next</Button></div>
  </CardContent></Card>
  <Dialog open={!!detail} onOpenChange={open=>{if(!open)setDetail(null);}}><DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto"><DialogHeader><DialogTitle>{detail?.applicant.name||"Application details"}</DialogTitle><DialogDescription>{detail?.company}</DialogDescription></DialogHeader>{detail&&<dl className="grid gap-3 sm:grid-cols-2">{[["Email",detail.applicant.email],["Phone",detail.applicant.phone],["LMS registration",detail.applicant.registrationNumber],["City",detail.applicant.city],["Highest qualification",detail.applicant.qualification],["Experience type",detail.applicant.experienceType],["Submission timestamp",detail.timestamp],["Interview status",detail.status],["Interview date",detail.interviewDate],["Interview time",detail.interviewTime],["Feedback",detail.feedback],["Resume column (original value)",detail.sourceFields.resumeRaw],["Photograph column (original value)",detail.sourceFields.photographRaw]].map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="whitespace-pre-wrap break-words text-sm">{value||"NA"}</dd></div>)}</dl>}</DialogContent></Dialog>
 </div>;
}
