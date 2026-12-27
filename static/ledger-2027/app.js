const YEAR = 2027;
const CATEGORIES = ["Housing","Utilities","Internet","Phone","Auto insurance","Fuel & charging","Auto maintenance & registration","Parking & tolls","Groceries","Dining","Health","Fitness","Household","Shopping","Education","Subscriptions","Entertainment","Family support","Giving & gifts","Trips","Taxes & fees","Other"];
const TABS = [["overview","📊","Overview"],["ledger","🧾","Ledger"],["bills","🗓️","Bills"],["review","📈","Trends"],["settings","⚙️","Settings"]];
const usd = value => new Intl.NumberFormat("en-US", {style:"currency",currency:"USD"}).format(value / 100);
const lira = value => new Intl.NumberFormat("en-US", {style:"currency",currency:"TRY"}).format(value / 100);
const html = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
const pad = value => String(value).padStart(2,"0");
const monthName = month => new Intl.DateTimeFormat("en-US",{month:"long",timeZone:"UTC"}).format(new Date(Date.UTC(YEAR,month-1,1)));
const dateFor = (month,day) => YEAR + "-" + pad(month) + "-" + pad(day);
const endOf = month => dateFor(month,new Date(Date.UTC(YEAR,month,0)).getUTCDate());
const dateValid = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const positive = value => Number.isSafeInteger(value) && value > 0 && value <= 999999999;
const cents = value => Math.round(Number(value) * 100);
const dayMs = 86400000;
const iso = time => new Date(time).toISOString().slice(0,10);
const shift = (date,days) => iso(Date.parse(date)+days*dayMs);
const inRange = (date,[start,end]) => date >= start && date <= end;
const monthRange = month => [dateFor(month,1),endOf(month)];

function periodsFor(item) {
  if (!item.coverMonths) return [[item.date,item.date,item.amount]];
  const [year,month] = item.coverStart.split("-").map(Number);
  return Array.from({length:item.coverMonths},(_,index) => {
    const start = iso(Date.UTC(year,month-1+index,1));
    const end = iso(Date.UTC(year,month+index,0));
    const amount = Math.floor(item.amount*(index+1)/item.coverMonths)-Math.floor(item.amount*index/item.coverMonths);
    return [start,end,amount];
  });
}

function allocated(item,range) {
  return periodsFor(item).reduce((sum,[start,end,amount]) => {
    const from = Math.max(Date.parse(start),Date.parse(range[0]));
    const to = Math.min(Date.parse(end),Date.parse(range[1]));
    if (from > to) return sum;
    const base = Date.parse(start);
    const days = (Date.parse(end)-base)/dayMs+1;
    return sum+Math.floor(amount*((to-base)/dayMs+1)/days)-Math.floor(amount*((from-base)/dayMs)/days);
  },0);
}

function pacificNow() {
  const parts = new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
  const part = type => parts.find(item => item.type === type).value;
  return { date: part("year")+"-"+part("month")+"-"+part("day"), time: part("hour")+":"+part("minute") };
}

function validRecord(record) {
  if (!record || typeof record.id !== "string" || !Number.isSafeInteger(record.updated) || typeof record.rev !== "string") return false;
  if (record.deleted === true) return true;
  if (!dateValid(record.date) || !positive(record.amount)) return false;
  if (record.coverMonths && (!Number.isInteger(record.coverMonths) || record.coverMonths < 1 || record.coverMonths > 36 ||
    !dateValid(record.coverStart+"-01") || record.kind!=="expense")) return false;
  if (!record.date.startsWith(YEAR + "-") && !(record.coverMonths && record.status==="paid" && record.date.startsWith((YEAR-1)+"-"))) return false;
  if (!["expense","refund","income"].includes(record.kind) || !["planned","paid"].includes(record.status)) return false;
  return ["name","category","who","note","check","start","end","location"].every(key => typeof record[key] === "string") &&
    record.name.trim() !== "" && CATEGORIES.includes(record.category) &&
    (!record.tryAmount || positive(record.tryAmount)) &&
    (!record.start || dateValid(record.start)) && (!record.end || dateValid(record.end)) &&
    (!record.start || !record.end || record.start <= record.end);
}

export function mergeRecords(local, incoming) {
  const records = new Map(local.map(record => [record.id,record]));
  for (const record of incoming) {
    const before = records.get(record.id);
    if (!before || record.updated > before.updated || (record.updated === before.updated && record.rev > before.rev)) {
      records.set(record.id,record);
    }
  }
  return [...records.values()];
}

function seedRecords(seed) {
  const record = (id,name,category,date,amount,note="",coverStart="",coverMonths=0,status="planned") => ({
    id,name,category,date,amount,note,coverStart,coverMonths,kind:"expense",status,who:"Household",
    check:"",start:"",end:"",location:"",tryAmount:0,updated:0,rev:""
  });
  return [
    ...Array.from({length:12},(_,i) => seed.fixed.map(([name,category,amount],index) =>
      record("fixed-"+index+"-"+(i+1),name,category,dateFor(i+1,1),amount,"Date is a placeholder until confirmed."))).flat(),
    ...seed.scheduled.map(row => record(...row)),
    ...(seed.prepaid ?? []).map(row => record(...row,"paid"))
  ];
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content],{type}));
  const anchor = Object.assign(document.createElement("a"),{href:url,download:name});
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}

function calendar() {
  const stamp = new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");
  const events = Array.from({length:12},(_,i) => {
    const month = i+1;
    const utc = new Date(Date.UTC(YEAR,month,1,month >= 3 && month <= 10 ? 5 : 6));
    const start = utc.toISOString().replace(/[-:]/g,"").replace(".000","");
    return ["BEGIN:VEVENT","UID:ledger-review-"+YEAR+"-"+month+"@household-ledger","DTSTAMP:"+stamp,
      "DTSTART:"+start,"SUMMARY:Review monthly ledger","DESCRIPTION:Open the ledger and review outstanding monthly entries.",
      "BEGIN:VALARM","TRIGGER:PT0M","ACTION:DISPLAY","DESCRIPTION:Review monthly ledger","END:VALARM","END:VEVENT"].join("\r\n");
  });
  download("ledger-month-end.ics",["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Household Ledger//Month End//EN",...events,"END:VCALENDAR",""].join("\r\n"),"text/calendar");
}

export function mount(root, seed, saved, store) {
  const baseline = seedRecords(seed);
  let edits = saved?.v === 1 && Array.isArray(saved.records) && saved.records.every(validRecord) ?
    saved.records.filter(item=>item.kind!=="income") : [];
  const damaged = store.storageError || Boolean(saved && (saved.v !== 1 || !Array.isArray(saved.records) || !saved.records.every(validRecord)));
  let tab = "overview";
  const openingDate = pacificNow().date;
  let month = openingDate.startsWith(YEAR+"-") ? Number(openingDate.slice(5,7)) : openingDate < YEAR+"-01" ? 1 : 12;
  let filter = "";
  let filterCategory = "";
  let period = "month";
  let anchor = openingDate.startsWith(YEAR+"-") ? openingDate : dateFor(month,1);
  let pending = Promise.resolve();
  root.innerHTML = `
    <header><div class="wrap brand"><span aria-hidden="true">◈</span><div><h1 tabindex="-1">Household Ledger</h1><p>${YEAR} · Household expenses</p></div></div></header>
    <main class="wrap"><p id="status" role="status"></p><div id="deadline"></div><div id="view"></div></main>
    <nav aria-label="Ledger sections"><div class="wrap">${TABS.map(([id,icon,label]) => `<button data-tab="${id}"><span aria-hidden="true">${icon}</span>${label}</button>`).join("")}</div></nav>
    <dialog id="entry"><form id="entry-form"></form></dialog>`;
  const view = root.querySelector("#view");
  const status = root.querySelector("#status");
  const dialog = root.querySelector("#entry");
  const entry = root.querySelector("#entry-form");
  const baselineById = new Map(baseline.map(item=>[item.id,item]));
  const all = () => mergeRecords(baseline,edits).filter(item => !item.deleted && item.kind!=="income")
    .map(item=>({coverStart:baselineById.get(item.id)?.coverStart,coverMonths:baselineById.get(item.id)?.coverMonths,...item}));
  const monthly = () => all().filter(item => item.date.slice(0,7) === YEAR+"-"+pad(month));
  const spent = rows => rows.reduce((total,item) => total + (item.status !== "paid" ? 0 : item.kind === "refund" ? -item.amount : item.amount),0);
  const service = (rows,range,status="paid") => rows.reduce((total,item) => total + (item.status===status ?
    allocated(item,range)*(item.kind==="refund"?-1:1) : 0),0);
  function rangeFor() {
    if (period==="year") return [dateFor(1,1),endOf(12)];
    if (period==="day") return [anchor,anchor];
    if (period==="week") {
      const monday = shift(anchor,-((new Date(anchor).getUTCDay()+6)%7));
      const sunday = shift(monday,6);
      return [monday<dateFor(1,1)?dateFor(1,1):monday,sunday>endOf(12)?endOf(12):sunday];
    }
    return monthRange(month);
  }
  const monthOptions = () => Array.from({length:12},(_,i) => `<option value="${i+1}" ${month===i+1?"selected":""}>${monthName(i+1)}</option>`).join("");
  const categories = selected => CATEGORIES.map(name => `<option ${name===selected?"selected":""}>${html(name)}</option>`).join("");
  const section = (title,more="") => `<div class="heading"><h2>${title}</h2>${more}</div>`;
  const picker = () => `<label class="sr-only" for="month">Month</label><select id="month">${monthOptions()}</select>`;
  const periodPicker = () => `<div class="period-picker"><label><span class="sr-only">View</span><select id="period">${["day","week","month","year"].map(value=>`<option value="${value}" ${value===period?"selected":""}>${value[0].toUpperCase()+value.slice(1)}</option>`).join("")}</select></label>${
    period==="month"?picker():period==="year"?"":`<label><span class="sr-only">Date</span><input id="anchor" type="date" min="${dateFor(1,1)}" max="${endOf(12)}" value="${anchor}"></label>`}</div>`;
  const card = (label,value) => `<div class="metric"><span>${label}</span><strong>${value}</strong></div>`;

  function save(records, restore=false) {
    if (damaged && !restore && !recovered) {
      status.textContent = "Restore a valid encrypted backup before making changes.";
      return;
    }
    edits = mergeRecords(edits,records);
    status.textContent = "Saving…";
    const snapshot = edits;
    pending = pending.then(async () => {
      try {
        const merged = await store.save({v:1,records:snapshot},restore);
        edits = mergeRecords(edits,merged.records);
        recovered = true;
        status.textContent = "Saved on this device.";
      } catch {
        status.textContent = "Save failed. Export an encrypted backup before leaving this page.";
      }
    });
  }
  let recovered = false;

  function checkRows() {
    const rows = monthly();
    const now = pacificNow();
    const due = now.date+"T"+now.time >= endOf(month)+"T22:00";
    return seed.checks.map(check => {
      const matched = rows.filter(item => item.check === check.id && item.status === "paid" && item.kind === "expense");
      const amount = spent(matched);
      return `<li><div><strong>${html(check.name)}</strong><small>${matched.length ? usd(amount)+" logged" : due ? "Missing · month-end deadline passed" : "Due "+endOf(month)+" at 10 PM Pacific"}</small></div><button data-check="${html(check.id)}">${matched.length ? "Add another" : "Log amount"}</button></li>`;
    }).join("");
  }

  function showDeadline() {
    const now = pacificNow();
    const dueMonth = now.date.startsWith(YEAR + "-") ? Number(now.date.slice(5,7)) : 0;
    const due = dueMonth > 0 && now.date === endOf(dueMonth) && now.time >= "22:00";
    const missing = due ? seed.checks.filter(check => !all().some(item =>
      item.date.startsWith(YEAR + "-" + pad(dueMonth)) && item.check === check.id &&
      item.status === "paid" && item.kind === "expense")) : [];
    root.querySelector("#deadline").innerHTML = missing.length ?
      `<button class="deadline" data-review-month="${dueMonth}">Month-end reminder · ${missing.map(item=>html(item.name)).join(", ")}</button>` : "";
  }

  function overview() {
    const range = rangeFor();
    const rows = all();
    return section("Overview",periodPicker()) + `
      <p class="muted">${range.join(" – ")}</p>
      <div class="metrics">${card("Cash spent",usd(spent(rows.filter(item=>inRange(item.date,range)))))}${card("Allocated cost",usd(service(rows,range)))}${card("Planned cost",usd(service(rows,range,"planned")))}</div>
      <div class="columns">
        <section class="panel"><div class="heading"><h3>Allocated cost by category</h3></div>${breakdown(rows,range)}</section>
        <section class="panel"><div class="heading"><h3>${monthName(month)} checklist</h3></div><ul class="rows">${checkRows()}</ul></section>
      </div>`;
  }

  function breakdown(rows,range) {
    const amounts = CATEGORIES.map(name => [name,service(rows.filter(item=>item.category===name),range)]).filter(([,amount])=>amount!==0).sort((a,b)=>b[1]-a[1]);
    const max = Math.max(1,...amounts.map(([,value])=>Math.abs(value)));
    return amounts.length ? `<ul class="breakdown">${amounts.map(([name,amount])=>`<li><div><span>${html(name)}</span><strong>${usd(amount)}</strong></div><meter min="0" max="${max}" value="${Math.abs(amount)}" aria-label="${html(name)}"></meter></li>`).join("")}</ul>` : '<p class="muted">Confirmed expenses will appear here.</p>';
  }

  function row(item) {
    const trip = item.location ? " · "+item.location : "";
    const dates = item.start ? " · "+item.start+(item.end?" to "+item.end:"") : "";
    const fx = item.tryAmount ? " · "+lira(item.tryAmount)+" received" : "";
    return `<li><button class="entry-row" data-edit="${html(item.id)}"><span><strong>${html(item.name)}</strong><small>${html(item.date+" · "+item.category+trip+dates+fx)}</small>${
      item.coverMonths?`<small>${item.coverMonths} months from ${html(item.coverStart)} · about ${usd(item.amount/item.coverMonths)}/mo</small>`:""
    }</span><span class="row-amount">${usd(item.kind==="refund"?-item.amount:item.amount)}<small>${item.status==="planned"?"Planned":html(item.who)}</small></span></button></li>`;
  }

  function ledger() {
    return section("Ledger",periodPicker()) + `<p class="muted">Includes payments in this period and bills with service allocated to it.</p><section class="panel"><div class="filters">
      <label>Search<input id="search" type="search" value="${html(filter)}" placeholder="Merchant, location or note"></label>
      <label>Category<select id="category-filter"><option value="">All categories</option>${categories(filterCategory)}</select></label>
      </div><ul class="rows ledger-rows"></ul></section>`;
  }

  function listLedger() {
    const range = rangeFor();
    const rows = all().filter(item=>
      (inRange(item.date,range) || allocated(item,range)>0) &&
      (!filterCategory || item.category===filterCategory) &&
      (item.name+" "+item.note+" "+item.location).toLowerCase().includes(filter.toLowerCase()));
    view.querySelector(".ledger-rows").innerHTML = rows.sort((a,b)=>b.date.localeCompare(a.date)).map(row).join("") || '<li class="muted">No matching entries.</li>';
  }

  function bills() {
    const rows = monthly().filter(item=>item.status==="planned").sort((a,b)=>a.date.localeCompare(b.date));
    return section("Bills & reminders",picker()) + `<div class="columns">
      <section class="panel"><h3>Planned payments</h3><p class="muted">Open a bill to check the date and amount and mark it paid.</p><ul class="rows">${rows.map(row).join("") || "<li>No planned payments.</li>"}</ul></section>
      <section class="panel"><h3>Month-end checklist</h3><ul class="rows">${checkRows()}</ul>
        <p class="muted">Calendar alerts fire at 10 PM Pacific on each month’s last day. The ledger shows which items are still missing.</p><button data-calendar>Download calendar alerts</button></section>
      </div>`;
  }

  function review() {
    const rows = all();
    const months = Array.from({length:12},(_,i)=>{
      const range = monthRange(i+1);
      return {name:monthName(i+1),cash:spent(rows.filter(item=>inRange(item.date,range))),
        cost:service(rows,range),planned:service(rows,range,"planned")};
    });
    const max = Math.max(1,...months.flatMap(item=>[Math.abs(item.cash),Math.abs(item.cost),Math.abs(item.planned)]));
    return section("Spending trends")+`<section class="panel"><h3>2027 by month</h3>
      <p class="muted">Cash uses the payment date. Allocated cost spreads confirmed prepaid bills over their service months. Planned amounts are shown separately.</p>
      <div class="trend-legend"><span class="cash">Cash paid</span><span class="cost">Allocated</span><span class="planned">Planned</span></div>
      <ul class="trends">${months.map(item=>`<li><strong>${item.name}</strong><div>${["cash","cost","planned"].map(key=>
        `<div class="trend-bar ${key}"><meter min="0" max="${max}" value="${Math.abs(item[key])}" aria-label="${item.name} ${key}"></meter><span>${usd(item[key])}</span></div>`).join("")}</div></li>`).join("")}</ul></section>`;
  }

  function settings() {
    return section("Settings")+`<div class="columns">
      <section class="panel"><h3>Share between phones</h3><p>Export an encrypted file and open it in the ledger on the other phone. Import merges both sets of entries. For edits to the same entry, the most recent timestamp wins. Export back to the first phone to complete the exchange.</p>
      <button data-backup>Export encrypted backup</button>
      <form id="import-form"><label>Encrypted backup<input name="backup" type="file" accept=".json,application/json" required></label><button>Merge backup</button></form></section>
      <section class="panel"><h3>Device access</h3><p>Each browser stores an encrypted copy. Back it up before clearing browser data or changing phones.</p><button data-lock>Lock this device</button></section>
      </div>`;
  }

  function render() {
    root.querySelectorAll("[data-tab]").forEach(button=>button.setAttribute("aria-pressed",button.dataset.tab===tab));
    view.innerHTML = `<div class="action-bar"><button class="primary" data-add>＋ Add entry</button></div>`+
      ({overview,ledger,bills,review,settings})[tab]();
    if (tab==="ledger") listLedger();
    showDeadline();
  }

  function openEntry(item={}, check) {
    const chosen = seed.checks.find(option=>option.id===(check || item.check));
    const today = pacificNow().date;
    const date = item.date || (chosen?endOf(month):["day","week"].includes(period)?anchor:today.startsWith(YEAR+"-"+pad(month))?today:dateFor(month,1));
    entry.dataset.id = item.id || "";
    entry.innerHTML = `<div class="heading"><h2>${item.id?"Edit entry":"Add entry"}</h2><button type="button" data-close aria-label="Close">✕</button></div>
      <div class="fields">
        <label class="wide">Name or merchant<input name="name" required maxlength="120" value="${html(item.name || chosen?.name)}" placeholder="Store, bill or trip"></label>
        <label>Type<select name="kind">${[["expense","Expense"],["refund","Refund"]].map(([key,label])=>`<option value="${key}" ${item.kind===key?"selected":""}>${label}</option>`).join("")}</select></label>
        <label>Status<select name="status"><option value="paid">Confirmed</option><option value="planned" ${item.status==="planned"?"selected":""}>Planned</option></select></label>
        <label>Payment date<input name="date" type="date" min="${YEAR-1}-01-01" max="${YEAR}-12-31" value="${date}" required></label>
        <label>Amount in USD<input name="amount" type="number" inputmode="decimal" min=".01" max="9999999.99" step=".01" required value="${item.amount?item.amount/100:""}"></label>
        <label>Category<select name="category">${categories(item.category || chosen?.category || "Groceries")}</select></label>
        <label>Paid by / received by<select name="who">${["Household","Me","My spouse"].map(name=>`<option ${item.who===name?"selected":""}>${name}</option>`).join("")}</select></label>
        <div id="coverage-fields" class="wide fields"><label>First service month<input name="coverStart" type="month" value="${html(item.coverStart)}"></label>
        <label>Months of service<input name="coverMonths" type="number" min="1" max="36" step="1" value="${item.coverMonths||""}"></label>
        <p class="wide muted">Fill both fields to spread this bill across service months.</p></div>
        <label class="wide">Month-end checklist<select name="check"><option value="">None</option>${seed.checks.map(option=>`<option value="${html(option.id)}" ${chosen?.id===option.id?"selected":""}>${html(option.name)}</option>`).join("")}</select></label>
        <div id="fx-fields" class="wide"><label>Amount received in TRY<input name="tryAmount" type="number" inputmode="decimal" min=".01" max="9999999.99" step=".01" value="${item.tryAmount?item.tryAmount/100:""}"></label><p class="muted" id="fx-hint"></p></div>
        <div id="trip-fields" class="wide fields"><label class="wide">Trip location<input name="location" maxlength="120" value="${html(item.location)}"></label>
        <label>Trip starts<input name="start" type="date" value="${html(item.start)}"></label><label>Trip ends<input name="end" type="date" value="${html(item.end)}"></label></div>
        <label class="wide">Notes<textarea name="note" rows="2" maxlength="1200">${html(item.note)}</textarea></label>
      </div><div class="dialog-actions"><button class="primary">Save entry</button>${item.id?'<button type="button" class="danger" data-delete>Delete</button>':""}</div>`;
    syncEntryFields();
    dialog.showModal();
  }

  function syncEntryFields() {
    const fields = entry.elements;
    const check = seed.checks.find(item=>item.id===fields.check.value);
    entry.querySelector("#fx-fields").hidden = fields.category.value!=="Family support" && !check?.tryCents;
    entry.querySelector("#fx-hint").textContent = check?.tryCents ? "Reference target "+lira(check.tryCents)+". Enter what was actually received." : "";
    entry.querySelector("#trip-fields").hidden = fields.category.value!=="Trips";
    entry.querySelector("#coverage-fields").hidden = fields.kind.value!=="expense";
    const hasCoverage = fields.kind.value==="expense" && Boolean(fields.coverStart.value || fields.coverMonths.value);
    fields.coverStart.required = hasCoverage;
    fields.coverMonths.required = hasCoverage;
  }

  entry.addEventListener("change",syncEntryFields);
  entry.addEventListener("submit",event=>{
    event.preventDefault();
    const fields = new FormData(entry);
    const get = name => fields.get(name).trim();
    const category = get("category");
    const trip = category==="Trips";
    const record = {
      id:entry.dataset.id || crypto.randomUUID(),updated:Date.now(),rev:crypto.randomUUID(),
      name:get("name"),date:get("date"),amount:cents(get("amount")),kind:get("kind"),status:get("status"),
      category,who:get("who"),note:get("note"),check:get("check"),
      coverStart:get("kind")==="expense"?get("coverStart"):"",
      coverMonths:get("kind")==="expense"?Number(get("coverMonths")):0,
      tryAmount:entry.querySelector("#fx-fields").hidden?0:cents(get("tryAmount")),
      start:trip?get("start"):"",end:trip?get("end"):"",location:trip?get("location"):""
    };
    if (!validRecord(record)) {
      const end = entry.elements.end;
      if (record.start && record.end && record.end < record.start) {
        end.setCustomValidity("Trip end must be on or after the start.");
        end.reportValidity();
        end.setCustomValidity("");
      } else {
        entry.elements.name.setCustomValidity("Enter a valid name and amount.");
        entry.elements.name.reportValidity();
        entry.elements.name.setCustomValidity("");
      }
      return;
    }
    save([record]);
    dialog.close();
    if (record.date.startsWith(YEAR+"-")) {
      month = Number(record.date.slice(5,7));
      anchor = record.date;
    }
    render();
  });

  root.addEventListener("click",async event=>{
    const button = event.target.closest("button");
    if (!button) return;
    const data = button.dataset;
    if (data.tab) { tab=data.tab; render(); window.scrollTo(0,0); }
    else if (data.reviewMonth) { month=Number(data.reviewMonth); tab="bills"; render(); }
    else if ("add" in data) openEntry();
    else if (data.edit) { const item=all().find(row=>row.id===data.edit); if (item) openEntry(item); }
    else if (data.check) openEntry({},data.check);
    else if ("close" in data) dialog.close();
    else if ("delete" in data && confirm("Delete this entry?")) {
      save([{id:entry.dataset.id,updated:Date.now(),rev:crypto.randomUUID(),deleted:true}]);
      dialog.close();
      render();
    } else if ("calendar" in data) calendar();
    else if ("backup" in data) {
      try { download("household-ledger.enc.json",JSON.stringify(await store.exportState({v:1,records:edits})),"application/json"); }
      catch { status.textContent="Could not export the backup."; }
    } else if ("lock" in data) {
      button.disabled=true;
      await pending;
      try { await store.lock(); }
      catch { status.textContent="Could not lock this device."; button.disabled=false; }
    }
  });
  view.addEventListener("submit",async event=>{
    if (event.target.id!=="import-form") return;
    event.preventDefault();
    try {
      const backup = new FormData(event.target).get("backup");
      const value = await store.importState(JSON.parse(await backup.text()));
      if (value?.v!==1 || !Array.isArray(value.records) || !value.records.every(validRecord)) throw new Error("Invalid ledger");
      save(value.records.filter(item=>item.kind!=="income"),damaged&&!recovered);
      await pending;
      render();
    } catch { status.textContent="Could not read this encrypted ledger backup."; }
  });
  view.addEventListener("input",event=>{
    if (event.target.id==="search") { filter=event.target.value; listLedger(); }
  });
  view.addEventListener("change",event=>{
    if (event.target.id==="month") { month=Number(event.target.value); anchor=dateFor(month,1); render(); view.querySelector("#month")?.focus(); }
    if (event.target.id==="category-filter") { filterCategory=event.target.value; listLedger(); }
    if (event.target.id==="period") { period=event.target.value; render(); view.querySelector("#period")?.focus(); }
    if (event.target.id==="anchor" && dateValid(event.target.value) && event.target.value.startsWith(YEAR+"-")) {
      anchor=event.target.value; month=Number(anchor.slice(5,7)); render(); view.querySelector("#anchor")?.focus();
    }
  });
  render();
  if (damaged) status.textContent="Saved data could not open. Restore an encrypted backup in Settings.";
  setInterval(() => {
    if (dialog.open) return;
    showDeadline();
    if (!["overview","bills"].includes(tab)) return;
    const list = view.querySelector(tab==="overview"?".panel .rows":".panel:nth-child(2) .rows");
    if (list && !list.contains(document.activeElement)) list.innerHTML=checkRows();
  },30000);
}
