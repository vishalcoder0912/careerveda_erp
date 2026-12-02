import { normalizePhone, normalizeSheetText } from "./sheet-quality";

export type StudentIdentity={name:string;email:string;phone:string};
export type StudentMatch="verified"|"name-only"|"none";
const validEmail=(value:string)=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())?normalizeSheetText(value):"";
const validPhone=(value:string)=>{const phone=normalizePhone(value);return phone.length>=10&&phone.length<=15?phone:"";};
const nameKey=(value:string)=>{const name=normalizeSheetText(value);return /^(na|n\/a|-|—|–)$/.test(name)?"":name;};

/** A matching name is not evidence of identity when contact information conflicts. */
export function studentIdentityMatch(student:StudentIdentity,other:StudentIdentity):StudentMatch{
 const email=validEmail(student.email),otherEmail=validEmail(other.email);
 const phone=validPhone(student.phone),otherPhone=validPhone(other.phone);
 if((email&&otherEmail&&email!==otherEmail)||(phone&&otherPhone&&phone!==otherPhone))return "none";
 if((email&&email===otherEmail)||(phone&&phone===otherPhone))return "verified";
 const name=nameKey(student.name);
 return name&&name===nameKey(other.name)?"name-only":"none";
}
export function sameStudentSelection(a:StudentIdentity,b:StudentIdentity){
 return [a.name,a.email,a.phone].map(normalizeSheetText).every((v,i)=>v===[b.name,b.email,b.phone].map(normalizeSheetText)[i]);
}
