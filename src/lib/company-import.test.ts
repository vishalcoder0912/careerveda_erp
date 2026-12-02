import { describe,it,expect } from "vitest";
import { COMPANY_IMPORT_HEADERS,prepareCompanyImport,applicationIdentity } from "./company-import";
const header=[...COMPANY_IMPORT_HEADERS];header[0]="Column 1" as typeof header[number];
const row=["Example Company","Reject","","10/13/2026 21:52:57","sample@example.test","10001","Sample Student","9000000001","Noida","B.Tech","Experienced","2+ Years","540000"];
const csv=(rows:string[][])=>rows.map(r=>r.map(v=>'"'+v.replace(/"/g,'""')+'"').join(",")).join("\r\n");
describe("company form import",()=>{
 it("maps the supplied 13-column structure without mislabeling raw source values",()=>{
  const result=prepareCompanyImport("\uFEFF"+csv([header,row]));
  expect(result.rows[0]).toMatchObject({company:"Example Company",status:"Reject",timestamp:row[3],registrationNumber:"10001",resumeRaw:"2+ Years",photographRaw:"540000",interviewDate:""});
 });
 it("supports TSV, empty trailing rows and quoted feedback",()=>{
  const copy=[...row];copy[2]='Feedback, with "quotes"';
  expect(prepareCompanyImport(csv([header,copy])).rows[0]?.feedback).toBe(copy[2]);
  expect(prepareCompanyImport([header,row,Array(13).fill("")].map(r=>r.join("\t")).join("\n")).rows).toHaveLength(1);
 });
 it("keeps distinct submissions and reused registration numbers",()=>{
  const later=[...row];later[3]="10/13/2026 22:52:57";
  const other=[...row];other[4]="other@example.test";other[6]="Other Student";other[7]="9000000002";
  const result=prepareCompanyImport(csv([header,row,later,other,row]));
  expect(result.rows).toHaveLength(3);
  expect(result.duplicates).toBe(1);
  expect(new Set(result.rows.map(applicationIdentity)).size).toBe(3);
 });
 it("rejects conflicting submissions and missing contact identity",()=>{
  const changed=[...row];changed[1]="Selected";
  expect(()=>prepareCompanyImport(csv([header,row,changed]))).toThrow(/conflicting/);
  const missing=[...row];missing[4]="";missing[7]="";
  expect(()=>prepareCompanyImport(csv([header,missing]))).toThrow(/email or phone/);
 });
});
