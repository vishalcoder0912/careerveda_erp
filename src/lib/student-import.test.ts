import { describe,it,expect } from "vitest";
import { prepareStudentImport,normalizeStudentEnrollment,STUDENT_CSV_HEADERS } from "./student-import";
import { createHash } from "node:crypto";
const header=STUDENT_CSV_HEADERS.join(",");
describe("student CSV import",()=>{
 it("preserves missing names and emails, invalid source email values and repeated enrollments",()=>{
  const p=prepareStudentImport(header+"\nSample Student,sample@example.test,9000000001,Product Management,January\nSample Student,sample@example.test,9000000001,Product Management,Feburary\n,,9000000002,Data Analytics,June\nSample Other,not an email,9000000003,Business Analytics,July\n");
  expect(p.rows).toHaveLength(4);expect(p.flagged).toBe(2);
  expect(normalizeStudentEnrollment(p.rows[1]!).month).toBe("February");
  expect(normalizeStudentEnrollment(p.rows[2]!).dataQuality).toEqual(["missing_name","missing_email"]);
  expect(normalizeStudentEnrollment(p.rows[3]!)).toMatchObject({email:"",sourceValues:{email:"not an email"},dataQuality:["invalid_email_format"]});
 });
 it("deduplicates normalized identical enrollments and keeps different months",()=>{
  const p=prepareStudentImport(header+"\nSample,Test@Example.test,+91 9000000001,product management,Feburary\n sample ,test@example.test,9000000001,Product Management,February\nSample,test@example.test,9000000001,Product Management,March");
  expect(p.rows).toHaveLength(2);expect(p.duplicates).toBe(1);
 });
 it("skips matching email and enrollment even when other contact fields differ",()=>{
  const p=prepareStudentImport(header+"\nSample,TEST@example.test,9000000001,Product Management,June\nUpdated name,test@example.test,9000000002,Product Management,June\nSample,test@example.test,9000000001,Data Analytics,June");
  expect(p.rows).toHaveLength(2);expect(p.duplicates).toBe(1);
  expect(p.rows[0]?.name).toBe("Sample");
 });
 it("matches the existing Mongosh identity format and keeps invalid contact source values",()=>{
  const n=normalizeStudentEnrollment({name:"Sample",email:"Invalid email",phone:"9000000001 / 9000000002",course:"Business analytics",month:"Feburary"});
  expect(n.identity).toBe(JSON.stringify(["sample","invalid email","9000000001 / 9000000002","business analytics","february"]));
  expect(n.phoneKey).toBe("");expect(n.dataQuality).toContain("phone_requires_review");
  expect(createHash("sha256").update(n.identity).digest("hex")).toHaveLength(64);
 });
 it("reads reordered quoted CSV, BOM and TSV",()=>{
  const p=prepareStudentImport("\uFEFFMonth,Course,Customer Phone,Customer Email,Customer Name\nJune,Data Analytics,9000000001,sample@example.test,\"Sample, Student\"");
  expect(p.rows[0]?.name).toBe("Sample, Student");
  expect(prepareStudentImport(STUDENT_CSV_HEADERS.join("\t")+"\nSample\t\t9000000001\tData Analytics\tJuly").rows).toHaveLength(1);
 });
 it("rejects unrelated templates and populated extra columns",()=>{
  expect(()=>prepareStudentImport("Company Name,Full Name,Interview Status\nExample,Sample,Reject")).toThrow(/five student columns/);
  expect(()=>prepareStudentImport(header+",Unmapped\nSample,,9000000001,Data Analytics,June,unexpected")).toThrow(/unexpected populated column/);
 });
});
