import { describe,it,expect } from "vitest";
import { studentIdentityMatch,sameStudentSelection } from "./student-identity";
const student={name:"Sample Student",phone:"9876543210",email:"student@example.test"};
describe("student profile identity matching",()=>{
 it("matches normalized email or Indian phone",()=>{
  expect(studentIdentityMatch(student,{name:"Sample",phone:"+91 98765 43210",email:""})).toBe("verified");
  expect(studentIdentityMatch(student,{name:"",phone:"",email:" STUDENT@example.test "})).toBe("verified");
 });
 it("separates same-name rows without identifying details",()=>{
  expect(studentIdentityMatch(student,{name:" sample  student ",phone:"",email:"NA"})).toBe("name-only");
 });
 it("rejects conflicting contact details even if names or another contact match",()=>{
  expect(studentIdentityMatch(student,{...student,phone:"9999999999"})).toBe("none");
  expect(studentIdentityMatch(student,{...student,email:"other@example.test"})).toBe("none");
 });
 it("never matches missing or unrelated identities",()=>{
  expect(studentIdentityMatch({name:"NA",phone:"",email:""},{name:"NA",phone:"",email:""})).toBe("none");
  expect(studentIdentityMatch(student,{name:"Other",phone:"",email:""})).toBe("none");
 });
 it("rejects changed spreadsheet selections",()=>{
  expect(sameStudentSelection(student,{...student,name:" SAMPLE STUDENT "})).toBe(true);
  expect(sameStudentSelection(student,{...student,phone:"9999999999"})).toBe(false);
 });
});
