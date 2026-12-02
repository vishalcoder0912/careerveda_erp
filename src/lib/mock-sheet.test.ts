import { describe,it,expect } from "vitest";
import { parseMockSheet,uniqueMockRecords,displayMockValue,isMissingMockValue,mockRowSnapshot,resolveMockColumn } from "./mock-sheet";
describe("mock interview ingestion",()=>{
  it("detects headers after titles and preserves physical row numbers",()=>{
    const result=parseMockSheet("Sheet2",[["December report"],[],["Student Name","Mock Score","Mock Status"],["Asha","8","Passed"],["Mock Status","Student Name","Mock Score"],["Pending","Ravi",""]]);
    expect(result.headerCount).toBe(2);
    expect(result.records.map((r) => [r.name, r.score, r.rowNumber])).toEqual([
      ["Asha", "8", 4],
      ["Ravi", "", 6],
    ]);
  });
  it("does not interpret unrelated application tabs as mock interviews", () => {
    expect(
      parseMockSheet("Applications", [
        ["Candidate Name", "Interview Date", "Status"],
        ["Asha", "1 Dec", "Done"],
      ]).records,
    ).toEqual([]);
  });
  it("deduplicates identical identified interviews but retains unidentified attempts and conflicts", () => {
    const records = parseMockSheet("Mock Interviews", [
      ["Name", "Interview ID", "Score", "Status"],
      ["Asha", "M1", "8", "Passed"],
      ["Asha", "M1", "8", "Passed"],
      ["Asha", "M1", "9", "Passed"],
      ["Ravi", "", "7", "Passed"],
      ["Ravi", "", "7", "Passed"],
    ]).records;
    expect(uniqueMockRecords(records)).toHaveLength(4);
  });
  it("excludes unrelated worksheets from the mock source list", () => {
    expect(isMockInterviewSheet("Sheet2", 1)).toBe(true);
    expect(isMockInterviewSheet("Mock Round 2", 0)).toBe(true);
    expect(isMockInterviewSheet("HR Interviews", 0)).toBe(false);
    expect(isMockInterviewSheet("Sheet9", 0)).toBe(false);
  });
});

describe("customer and calling sheet schemas",()=>{
  it("reads HR outreach records, including students without interview activity",()=>{
    const rows=[["Customer Name","Customer Email","Customer Phone","Course","Month","Calling Status","WhatsApp Status","HR Mock Interview Status","Feedback","Calling Date","Mock Interview Date"],["Student A","a@example.invalid","9000000001","Business analytics","Feburary","booked","BOOKED","1st Hr mock not done","Review","05-Nov-2026","06-Nov-2026"],["Student B","","9000000002","Data Analytics","June","","","","","",""]];
    const result=parseMockSheet("Sheet7",rows);
    expect(result.records).toHaveLength(2);
    expect(result.records[0]).toMatchObject({course:"Business Analytics",month:"February",interviewState:"Not completed",attempt:"1",callingDate:"2026-11-05",date:"2026-11-06",whatsappStatus:"booked"});
    expect(result.records[1]).toMatchObject({interviewState:"Not recorded",issues:["Missing email"]});
  });
  it("reads booking rows with missing names and emails and keeps time slots unchanged",()=>{
    const rows=[["S.No","Name","Phn no","Email id","Course","Month","Calling date","Message","Calling status","calling remark","Booked Date","Time slot","Interview status","pending/cancellation reason","Feedback","Cv received"],["1","","9000000003","","Data Analytics","June","01/12/2026","01/12/2026","booked","Call again","03/12/2026","03:30:00","","","",""],["2","Student C","9000000004","","Product Management","July","","","","","","","","","",""]];
    const result=parseMockSheet("Sheet8",rows);
    expect(result.records).toHaveLength(2);
    expect(result.records[0]).toMatchObject({phone:"9000000003",date:"2026-12-03",timeSlot:"03:30:00",interviewState:"Booked (completion unknown)",callingRemark:"Call again",issues:["Missing name","Missing email"]});
  });
});

describe("missing field handling",()=>{
  it("preserves valid zero and negative answers while identifying placeholders",()=>{
    for(const value of ["","   ","NA","N/A","—"]) expect(isMissingMockValue(value)).toBe(true);
    for(const value of ["0","No","Pending","Not completed"]) expect(isMissingMockValue(value)).toBe(false);
    expect(displayMockValue("")).toBe("NA");
    expect(displayMockValue("0")).toBe("0");
  });
  it("distinguishes missing cells from absent columns",()=>{
    const result=parseMockSheet("Mock Interviews",[["Name","Mock Score","Mock Status","Feedback"],["Student A","0","NA",""]]);
    expect(result.records[0]?.missingFields).toEqual(["feedback","status"]);
    expect(result.records[0]?.unavailableFields).toContain("email");
    expect(result.records[0]?.editableFields).toContain("feedback");
    expect(result.records[0]?.editableFields).not.toContain("email");
    expect(result.records[0]?.score).toBe("0");
  });
  it("rejects ambiguous columns and detects changes in source rows",()=>{
    expect(resolveMockColumn(["Name","Email","Email id"],"email")).toBe(-1);
    expect(mockRowSnapshot(["A",""])).toBe(mockRowSnapshot(["A"]));
    expect(mockRowSnapshot(["A","0"])).not.toBe(mockRowSnapshot(["A",""]));
  });
});

it("retains all 270 Sheet9 outreach rows including sparse records",()=>{
 const header=["S.No","Name","Phn no","Email id","Course","Month","Calling date","Message","Calling status","calling remark","Booked Date","Time slot","Interview status","pending/cancellation reason","Feedback","Cv received"];
 const rows=Array.from({length:270},(_,i)=>[String(i+1),i<9?"":"Synthetic candidate "+i+"&#x20;",String(9000000000+i),"","Product Management",i<92?"June":i<201?"July":"August","","",i<16?"booked":"", "",i<16?"03/12/2026":"",i<16?"03:30:00":""]);
 const result=parseMockSheet("Sheet9",[header,...rows]);
 expect(result.records).toHaveLength(270);
 expect(result.records.filter(r=>!r.name)).toHaveLength(9);
 expect(result.records.filter(r=>!r.email)).toHaveLength(270);
 expect(result.records.filter(r=>r.interviewState==="Booked (completion unknown)")).toHaveLength(16);
 expect(result.records[9]?.name).toBe("Synthetic candidate 9");
});

 it("uses one column mapping for Sheet9 reads and edits",()=>{
 const headers=["S.No","Name","Phn no","Email id","Course","Month","Calling date","Message","Calling status","Calling remark","Booked Date","Time slot","Interview status","Pending/cancellation reason","Feedback","CV received"];
 const row=["1","","9000000001","","Product Management","June","","","booked","","03/12/2026","03:30:00","","","",""];
 const result=parseMockSheet("Sheet9",[headers,row]);
 expect(result.headerCount).toBe(1); expect(result.records).toHaveLength(1);
 expect(result.records[0]?.editableFields).toHaveLength(15);
 expect(resolveMockColumn(headers,"callingStatus")).toBe(8);
 expect(resolveMockColumn(headers,"feedback")).toBe(14);
 expect(resolveMockColumn(headers,"cvReceived")).toBe(15);
 expect(resolveMockColumn([...headers,"Email"],"email")).toBe(-1);
 });
