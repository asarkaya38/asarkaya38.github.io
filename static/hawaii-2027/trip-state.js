import { mergeRecords } from "../ledger-2027/sync.js";
export { mergeRecords };

const groups = ["ideas", "notes", "groceries", "expenses"];
const empty = () => ({ v: 1, ideas: {}, notes: {}, groceries: {}, expenses: [] });

function validValue(group, value) {
  if (group === "ideas") return Array.isArray(value) && value.every(item => typeof item === "string");
  if (group === "notes") return typeof value === "string";
  if (group === "groceries") return typeof value === "boolean";
  return typeof value?.id === "string" && typeof value.name === "string" &&
    Number.isSafeInteger(value.cents) && value.cents > 0 && value.cents <= 99999999;
}

function entries(state, group) {
  return group === "expenses" ? state.expenses.map(item => [item?.id,item]) : Object.entries(state[group]);
}

export function validState(value) {
  return value?.v === 1 && Array.isArray(value.expenses) &&
    groups.slice(0,3).every(group => value[group] && typeof value[group] === "object" && !Array.isArray(value[group])) &&
    groups.every(group => entries(value,group).every(([,item])=>validValue(group,item)));
}

export function validRecord(item) {
  if (typeof item?.id !== "string" || typeof item.rev !== "string" ||
      !Number.isSafeInteger(item.updated) || item.updated < 0) return false;
  const at = item.id.indexOf(":");
  const group = item.id.slice(0,at);
  const key = item.id.slice(at+1);
  return groups.includes(group) && key.length>0 && (item.deleted===true ||
    (validValue(group,item.value) && (group!=="expenses" || item.value.id===key)));
}

export function readRecords(value) {
  if (value?.v===2 && Array.isArray(value.records) && value.records.every(validRecord)) return value.records;
  if (validState(value)) return groups.flatMap(group=>entries(value,group).map(([key,item])=>({
    id:group+":"+key,updated:0,rev:JSON.stringify(item),value:item
  }))).filter(validRecord);
  return null;
}

export function viewState(records) {
  const state = empty();
  for (const group of groups) {
    const prefix=group+":";
    const active=records.filter(item=>!item.deleted && item.id.startsWith(prefix));
    state[group]=group==="expenses" ? active.map(item=>item.value) :
      Object.fromEntries(active.map(item=>[item.id.slice(prefix.length),item.value]));
  }
  return state;
}

export function editRecords(records, next) {
  const previous=new Map(records.map(item=>[item.id,item]));
  const after=new Map(groups.flatMap(group=>entries(next,group).map(([key,value])=>[group+":"+key,value])));
  const changes=[];
  for (const id of new Set([...previous.keys(),...after.keys()])) {
    const old=previous.get(id);
    const value=after.get(id);
    if (value===undefined ? !old || old.deleted : !old?.deleted && JSON.stringify(old?.value)===JSON.stringify(value)) continue;
    const version={id,updated:Math.max(Date.now(),(old?.updated ?? 0)+1),rev:crypto.randomUUID()};
    changes.push(value===undefined ? {...version,deleted:true} : {...version,value});
  }
  return mergeRecords(records,changes);
}
