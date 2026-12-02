import { describe, expect, it } from "vitest";
import { prepareMockImport, decodeMockImport, mockImportBatches } from "./mock-import";
import { SHEET9_HEADERS } from "./mock-sheet";
const row=["1","Synthetic candidate","+91 9000000000","","Data Analytics","June","01/12/2026","","booked","Call, confirm","03/12/2026","10:30:00","","","Line 1\nLine 2 with \"quotes\"",""];
const csv=(rows:readonly (readonly string[])[],delimiter=",")=>rows.map(r=>r.map(v=>'"'+v.replace(/"/g,'""')+'"').join(delimiter)).join("\r\n");
describe("Sheet9 import",()=>{
 it("reads UTF-8 BOM CSV, commas, escaped quotes, line breaks and blank fields",()=>{
  expect(prepareMockImport("\uFEFF"+csv([SHEET9_HEADERS,row])).rows).toEqual([row]);
 });
 it("reads tab and semicolon delimiters, reordered columns and repeated headers",()=>{
  const reverse=(r:readonly string[])=>[...r].reverse();
  expect(prepareMockImport(csv([reverse(SHEET9_HEADERS),reverse(row)],"\t")).rows).toEqual([row]);
  expect(prepareMockImport("sep=;\r\n"+csv([SHEET9_HEADERS,row],";")).rows).toEqual([row]);
 });
 it("ignores identical repeated rows and rejects conflicting serials",()=>{
  expect(prepareMockImport(csv([SHEET9_HEADERS,row,SHEET9_HEADERS,row])).duplicates).toBe(1);
  expect(()=>prepareMockImport(csv([SHEET9_HEADERS,row,row.map((v,i)=>i===1?"Different":v)]))).toThrow(/conflicting duplicate/);
 });
 it("rejects missing identities and extra populated columns",()=>{
  expect(()=>prepareMockImport(csv([SHEET9_HEADERS,row.map((v,i)=>i>=1&&i<=3?"NA":v)]))).toThrow(/name, phone or email/);
  expect(()=>prepareMockImport(csv([SHEET9_HEADERS,[...row,"unexpected"]]))).toThrow(/unexpected populated/);
 });
 it("supports trailing empty cells and Unicode decoding",()=>{
  expect(prepareMockImport(csv([SHEET9_HEADERS,row.slice(0,-1)])).rows).toEqual([row]);
  expect(decodeMockImport(new TextEncoder().encode("Name,नाम"))).toBe("Name,नाम");
 });
 it("bounds request batches and preserves every row",()=>{
  const rows=Array.from({length:270},(_,i)=>[String(i+1),...row.slice(1)]);
  const batches=mockImportBatches(rows);
  expect(batches.flat()).toEqual(rows);
  expect(batches.every(b=>b.length<=25)).toBe(true);
 });
});
