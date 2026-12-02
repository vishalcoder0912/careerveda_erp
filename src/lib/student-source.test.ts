import { describe, expect, it } from "vitest";
import { parseStudentSource, selectStudentSource, StudentSourceError, inspectStudentSource } from "./student-source";

describe("authoritative student source",()=>{
 it("selects Sheet7 even when the older snapshot appears first",()=>{
  expect(selectStudentSource([{name:"candidates_details"},{name:"Sheet8"},{name:"Sheet7"}])).toBe("Sheet7");
  expect(selectStudentSource([{name:"Sheet 7"}])).toBe("Sheet 7");
 });
 it("never falls back to old data if Sheet7 is missing or ambiguous",()=>{
  expect(()=>selectStudentSource([{name:"candidates_details"}])).toThrow(/not found/);
  expect(()=>selectStudentSource([{name:"Sheet7"},{name:"Sheet 7"}])).toThrow(/ambiguous/);
 });
 it("reads all populated rows including duplicates and rows past 500",()=>{
  const students=parseStudentSource("Sheet7",{headers:["Customer Name","Customer Email","Customer Phone","Course","Month"],rows:Array.from({length:650},(_,i)=>({rowNumber:i+2,values:["Sample Student","student@example.test","9876543210","Data Analytics","June"]}))});
  expect(students).toHaveLength(650);
  expect(students[649]?.rowNumber).toBe(651);
 });
 it("handles serial numbers, phone aliases and reordered repeated headers",()=>{
  const students=parseStudentSource("Sheet7",{headers:["Student register"],rows:[
   {rowNumber:2,values:["S.No","Name","Phn no","Email id","Course","Month"]},
   {rowNumber:3,values:["1","Sample A","9876543210","","Data Analytics","June"]},
   {rowNumber:4,values:["Name","Email","Phone","Course","Month"]},
   {rowNumber:5,values:["Sample B","sample@example.test","", "Product Management","July"]},
   {rowNumber:6,values:["NA","NA","NA","",""]},
  ]});
  expect(students.map(r=>[r.rowNumber,r.name,r.phone,r.email])).toEqual([[3,"Sample A","9876543210",""],[5,"Sample B","","sample@example.test"]]);
 });
 it("retains the first data row in the supported headerless format",()=>{
  const rows=parseStudentSource("Sheet7",{headers:["Sample","sample@example.test","9876543210","Data Analytics","June"],rows:[]});
  expect(rows[0]?.rowNumber).toBe(1);
  expect(rows[0]?.name).toBe("Sample");
 });
});

describe("Sheet7 layout regressions",()=>{
 it("recognizes LMS and form headers, even after title rows",()=>{
  const result=parseStudentSource("Sheet7",{headers:["Enrollment register"],rows:[
   {rowNumber:2,values:[]},
   {rowNumber:3,values:["S.No","Name of Student","Registered Mobile Number","Registered Email Address","Course Enrolled In","Enrollment Month"]},
   {rowNumber:4,values:["1","Sample Student","9000000001","sample@example.test","Data Analytics","Feburary"]},
  ]});
  expect(result).toEqual([{sheetName:"Sheet7",rowNumber:4,name:"Sample Student",phone:"9000000001",email:"sample@example.test",course:"Data Analytics",month:"February"}]);
 });
 it("infers reversed contact columns after a title and leading serial",()=>{
  const result=parseStudentSource("Sheet7",{headers:["Intake register"],rows:[
   {rowNumber:2,values:["1","Sample A","9000000001","a@example.test","Data Analytics","June"]},
   {rowNumber:3,values:["2","Sample B","9000000002","","Product Management","July"]},
  ]});
  expect(result.map(r=>[r.rowNumber,r.name,r.email,r.phone])).toEqual([[2,"Sample A","a@example.test","9000000001"],[3,"Sample B","","9000000002"]]);
 });
 it("does not reinterpret sharing or assignment tables as students",()=>{
  const table={headers:["Share ID","Candidate Name","Recipient","Created At"],rows:[{rowNumber:2,values:["share-1","Sample","HR","2026-12-01"]}]};
  expect(()=>parseStudentSource("Sheet7",table)).toThrow(StudentSourceError);
  expect(inspectStudentSource(table)).toMatchObject({populatedRows:2,maxColumns:4});
 });
 it("reports only schema diagnostics, not private cell contents",()=>{
  const table={headers:["Unknown"],rows:[{rowNumber:2,values:["private sample value"]}]};
  try{parseStudentSource("Sheet7",table);throw new Error("Expected parser to reject layout");}catch(error){expect(error).toBeInstanceOf(StudentSourceError);expect(String(error)).not.toContain("private sample value");}
 });
});
