import { mergeRecords } from "./sync.js";

const YEAR = 2027;
const CATEGORIES = ["Housing","Utilities","Internet","Phone","Auto insurance","Fuel & charging","Auto maintenance & registration","Parking & tolls","Groceries","Dining","Health","Fitness","Household","Shopping","Education","Subscriptions","Entertainment","Family support","Giving & gifts","Trips","Taxes & fees","Other"];
const TABS = [["overview","🏠","Overview"],["ledger","🧾","Ledger"],["bills","🗓️","Bills"],["stats","📊","Stats"],["settings","⚙️","Settings"]];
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

const shortDate = date => new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric",timeZone:"UTC"}).format(new Date(date));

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
  if (!["expense","refund","income"].includes(record.kind) || !["planned","paid","prepaid"].includes(record.status)) return false;
  return ["name","category","who","note","check","start","end","location"].every(key => typeof record[key] === "string") &&
    record.name.trim() !== "" && CATEGORIES.includes(record.category) &&
    (record.place === undefined || (typeof record.place === "string" && record.place.length <= 100)) &&
    (!record.tryAmount || positive(record.tryAmount)) &&
    (!record.start || dateValid(record.start)) && (!record.end || dateValid(record.end)) &&
    (!record.start || !record.end || record.start <= record.end);
}

function seedRecords(seed) {
  const record = (id,name,category,date,amount,note="") => ({
    id,name,category,date,amount,note,kind:"expense",status:"planned",who:"Household",
    check:"",start:"",end:"",location:"",tryAmount:0,updated:0,rev:""
  });
  return [
    ...Array.from({length:12},(_,i) => seed.fixed.map(([name,category,amount],index) =>
      record("fixed-"+index+"-"+(i+1),name,category,dateFor(i+1,1),amount,"Date is a placeholder until confirmed."))).flat(),
    ...seed.scheduled.map(row => record(...row)),
    ...(seed.prepaidMonthly ?? []).flatMap(([id,name,category,total,installments,offset,count,note]) =>
      Array.from({length:count},(_,i)=>{
        const n=offset+i;
        const amount=Math.floor(total*(n+1)/installments)-Math.floor(total*n/installments);
        return {...record(id+"-"+(i+1),name,category,endOf(i+1),amount,note),status:"prepaid"};
      }))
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
  let syncRunning = false;
  let syncAgain = false;
  let syncMessage = "Sync is off on this device.";
  let syncReady = false;
  let redrawPending = false;
  let googleSignIn;
  let preparingGoogle;
  let profile = seed.members?.includes(store.profile) ? store.profile : "";
  root.innerHTML = `
    <header><div class="wrap brand"><span aria-hidden="true">◈</span><div><h1 tabindex="-1">Household Ledger</h1><p>${YEAR} · Household expenses</p></div></div></header>
    <main class="wrap"><p id="status" role="status"></p><div class="sync-banner"><p id="sync-status" class="muted" role="status"></p><button type="button" data-sync-settings>Sync settings</button></div><div id="deadline"></div><div id="view"></div></main>
    <nav aria-label="Ledger sections"><div class="wrap">${TABS.map(([id,icon,label]) => `<button data-tab="${id}"><span aria-hidden="true">${icon}</span>${label}</button>`).join("")}</div></nav>
    <dialog id="entry"><form id="entry-form"></form></dialog>`;
  const view = root.querySelector("#view");
  const status = root.querySelector("#status");
  const syncStatus = root.querySelector("#sync-status");
  const dialog = root.querySelector("#entry");
  const entry = root.querySelector("#entry-form");
  const all = () => mergeRecords(baseline,edits).filter(item => !item.deleted && item.kind!=="income" && item.date.startsWith(YEAR+"-"));
  const monthly = () => all().filter(item => item.date.slice(0,7) === YEAR+"-"+pad(month));
  let today = pacificNow().date;
  const isSpent = item => item.status==="paid" || (item.status==="prepaid" && item.date<=today);
  const spent = rows => rows.reduce((total,item) => total + (!isSpent(item) ? 0 : item.kind === "refund" ? -item.amount : item.amount),0);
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
  const members = () => (seed.members ?? []).map(name=>`<option ${name===profile?"selected":""}>${html(name)}</option>`).join("");

  function syncLabel(message) {
    syncMessage=message;
    syncStatus.textContent=message;
    const label=view.querySelector("#sync-detail");
    if (label) label.textContent=message;
  }

  function enableGoogleButton() {
    const button=view.querySelector("[data-google]");
    if (!button) return;
    if (googleSignIn) { button.disabled=false; return; }
    preparingGoogle ??= store.prepareGoogleSignIn(seed.firebase).then(callback=>{
      googleSignIn=callback;
      const current=view.querySelector("[data-google]");
      if (current) current.disabled=false;
    }).catch(()=>{
      preparingGoogle=null;
      syncLabel("Google sign-in could not load. Check your connection and reopen Settings.");
    });
  }

  async function syncNow() {
    if (!syncReady || !store.sync.connected() || (damaged&&!recovered)) return;
    if (syncRunning) { syncAgain=true; return; }
    syncRunning=true;
    try {
      await pending;
      const before=edits;
      const remote=await store.sync.exchange(before,validRecord);
      if (!store.sync.connected()) return;
      const merged=mergeRecords(edits,remote);
      if (merged.length!==edits.length || merged.some((item,i)=>item!==edits[i])) {
        const write=async () => {
          const saved=await store.save({v:1,records:merged});
          edits=mergeRecords(edits,saved.records);
        };
        const operation=pending.then(write);
        pending=operation.catch(()=>{});
        await operation;
        redrawPending=true;
        redrawWhenIdle();
      }
      syncLabel("Synced · "+new Date().toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}));
    } catch (error) {
      if (store.sync.connected()) {
        const detail=error instanceof TypeError ? "Check your internet connection." :
          error.name==="TimeoutError" || error.name==="AbortError" ? "The connection timed out." : error.message;
        syncLabel("Sync paused. "+detail+" Edits are kept on this device.");
      }
    } finally {
      syncRunning=false;
      if (syncAgain) { syncAgain=false; void syncNow(); }
    }
  }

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
        if (store.sync.connected()) {
          syncLabel("Uploading saved changes…");
          void syncNow();
        }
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
    const rows = all().filter(item=>isSpent(item) && inRange(item.date,range));
    const upcoming = monthly().filter(item=>!isSpent(item)).sort((a,b)=>a.date.localeCompare(b.date));
    return section("Overview",periodPicker()) + `
      <p class="muted">${rangeLabel(range)}</p>
      <div class="metrics">${card("Spent",usd(spent(rows)))}</div>
      <div class="columns">
        <section class="panel"><div class="heading"><h3>Upcoming in ${monthName(month)}</h3></div><ul class="rows">${upcoming.map(row).join("") || "<li>No upcoming entries.</li>"}</ul></section>
        <section class="panel"><div class="heading"><h3>${monthName(month)} checklist</h3></div><ul class="rows">${checkRows()}</ul></section>
      </div>`;
  }

  const rangeLabel = ([start,end]) => start===end ? shortDate(start) : shortDate(start)+" – "+shortDate(end);

  function bars(amounts,empty) {
    const max = Math.max(1,...amounts.map(([,value])=>Math.abs(value)));
    return amounts.length ? `<ul class="breakdown">${amounts.map(([name,amount])=>`<li><div><span>${html(name)}</span><strong>${usd(amount)}</strong></div><meter min="0" max="${max}" value="${Math.abs(amount)}" aria-label="${html(name)}"></meter></li>`).join("")}</ul>` : `<p class="muted">${empty}</p>`;
  }

  function row(item) {
    const trip = item.location ? " · "+item.location : "";
    const dates = item.start ? " · "+item.start+(item.end?" to "+item.end:"") : "";
    const fx = item.tryAmount ? " · "+lira(item.tryAmount)+" received" : "";
    const author=seed.members?.includes(item.who)?"Logged by "+item.who:"";
    const place=item.place && item.place.toLowerCase()!==item.name.toLowerCase()?" · "+item.place:"";
    return `<li><button class="entry-row" data-edit="${html(item.id)}"><span><strong>${html(item.name)}</strong><small>${html(item.date+" · "+item.category+place+trip+dates+fx)}</small></span><span class="row-amount">${usd(item.kind==="refund"?-item.amount:item.amount)}<small>${item.status==="prepaid"&&!isSpent(item)?"Prepaid · scheduled":!isSpent(item)?"Upcoming":html(author)}</small></span></button></li>`;
  }

  function ledger() {
    return section("Ledger",periodPicker()) + `<section class="panel"><div class="filters">
      <label>Search<input id="search" type="search" value="${html(filter)}" placeholder="Merchant, location or note"></label>
      <label>Category<select id="category-filter"><option value="">All categories</option>${categories(filterCategory)}</select></label>
      </div><ul class="rows ledger-rows"></ul></section>`;
  }

  function listLedger() {
    const range = rangeFor();
    const rows = all().filter(item=>
      isSpent(item) && inRange(item.date,range) &&
      (!filterCategory || item.category===filterCategory) &&
      [item.name,item.note,item.location,item.place].join(" ").toLowerCase().includes(filter.toLowerCase()));
    view.querySelector(".ledger-rows").innerHTML = rows.sort((a,b)=>b.date.localeCompare(a.date)).map(row).join("") || '<li class="muted">No matching entries.</li>';
  }

  function bills() {
    const rows = monthly().filter(item=>!isSpent(item)).sort((a,b)=>a.date.localeCompare(b.date));
    return section("Bills & reminders",picker()) + `<div class="columns">
      <section class="panel"><h3>Upcoming this month</h3><p class="muted">Open a bill to update the date and amount and mark it spent.</p><ul class="rows">${rows.map(row).join("") || "<li>No upcoming entries.</li>"}</ul></section>
      <section class="panel"><h3>Month-end checklist</h3><ul class="rows">${checkRows()}</ul>
        <p class="muted">Calendar alerts fire at 10 PM Pacific on each month’s last day. The ledger shows which items are still missing.</p><button data-calendar>Download calendar alerts</button></section>
      </div>`;
  }

  function stats() {
    const range = rangeFor();
    const rows = all().filter(item=>isSpent(item) && inRange(item.date,range));
    const categories = CATEGORIES.map(name=>[name,spent(rows.filter(item=>item.category===name))])
      .filter(([,amount])=>amount!==0).sort((a,b)=>b[1]-a[1]);
    const buckets = [];
    if (period==="year") {
      for (let i=1;i<=12;i++) buckets.push([monthName(i),monthRange(i)]);
    } else if (period==="week" || period==="month") {
      for (let start=range[0];start<=range[1];) {
        const length = period==="week" ? 1 : 7-(new Date(start).getUTCDay()+6)%7;
        const stop = shift(start,length-1);
        const bucket = [start,stop>range[1]?range[1]:stop];
        buckets.push([rangeLabel(bucket),bucket]);
        start=shift(bucket[1],1);
      }
    }
    return section("Stats",periodPicker())+`<p class="muted">${rangeLabel(range)}</p>
      <div class="metrics">${card("Spent",usd(spent(rows)))}</div>
      <div class="columns"><section class="panel"><h3>Spending by category</h3>${bars(categories,"No spending logged for this period.")}</section>${
        buckets.length?`<section class="panel"><h3>Spending by ${period==="year"?"month":period==="month"?"week":"day"}</h3>${bars(buckets.map(([name,bucket])=>[name,spent(rows.filter(item=>inRange(item.date,bucket)))]),"")}</section>`:""
      }</div>`;
  }

  function settings() {
    const signedProfile=store.sync.connected() && store.sync.profile();
    return section("Settings")+`<div class="columns">
      <section class="panel"><h3>This device</h3>${signedProfile?`<p>Logging as ${html(signedProfile)}.</p>`:`<form id="profile-form"><label>Log entries as<select name="profile" required><option value="">Choose your name</option>${members()}</select></label><button>Save profile</button></form>`}
      <button data-lock>Lock this device</button></section>
      <section class="panel"><h3>Shared ledger</h3><p id="sync-detail">${html(syncMessage)}</p>
      ${store.sync.connected()?'<button data-sync-now>Sync now</button> <button data-disconnect>Disconnect</button>':seed.firebase?
        '<button class="primary" data-google disabled>Connect with Google</button>':'<p>Shared sync is awaiting setup.</p>'}
      </section>
      <section class="panel"><h3>Encrypted backups</h3><p>Export a backup before clearing browser data. You can also merge an encrypted backup from another device.</p>
      <button data-backup>Export encrypted backup</button>
      <form id="import-form"><label>Encrypted backup<input name="backup" type="file" accept=".json,application/json" required></label><button>Merge backup</button></form></section>
      </div>`;
  }

  function render() {
    redrawPending=false;
    today = pacificNow().date;
    root.querySelectorAll("[data-tab]").forEach(button=>button.setAttribute("aria-pressed",button.dataset.tab===tab));
    view.innerHTML = (["overview","ledger","bills"].includes(tab)?`<div class="action-bar"><button class="primary" data-add>＋ Add entry</button></div>`:"")+
      ({overview,ledger,bills,stats,settings})[tab]();
    if (tab==="ledger") listLedger();
    if (tab==="settings") enableGoogleButton();
    showDeadline();
  }

  function redrawWhenIdle() {
    if (!redrawPending || dialog.open || view.querySelector("input:focus, select:focus, textarea:focus") ||
        (view.querySelector("[data-google]:disabled") && googleSignIn)) return;
    render();
  }

  function openEntry(item={}, check) {
    const chosen = seed.checks.find(option=>option.id===(check || item.check));
    const today = pacificNow().date;
    const date = item.date || (chosen?endOf(month):["day","week"].includes(period)?anchor:today.startsWith(YEAR+"-"+pad(month))?today:dateFor(month,1));
    const upcoming = item.id ? item.status==="planned" : tab==="bills" && !chosen;
    const note = [item.note,item.coverMonths?item.coverMonths+" service months from "+item.coverStart:""].filter(Boolean).join("\n");
    entry.dataset.id = item.id || "";
    entry.innerHTML = `<div class="heading"><h2>${item.id?"Edit entry":"Add entry"}</h2><button type="button" data-close aria-label="Close">✕</button></div>
      <div class="fields">
        <label class="wide">Name or merchant<input name="name" required maxlength="120" value="${html(item.name || chosen?.name)}" placeholder="Store, bill or trip"></label>
        <label>Type<select name="kind">${[["expense","Expense"],["refund","Refund"]].map(([key,label])=>`<option value="${key}" ${item.kind===key?"selected":""}>${label}</option>`).join("")}</select></label>
        <label>Status<select name="status"><option value="paid">Spent</option><option value="planned" ${upcoming?"selected":""}>Upcoming</option><option value="prepaid" ${item.status==="prepaid"?"selected":""}>Prepaid · count on date</option></select></label>
        <label><span id="date-label">${upcoming?"Expected date":"Spending date"}</span><input name="date" type="date" min="${YEAR}-01-01" max="${YEAR}-12-31" value="${date}" required></label>
        <label>Amount in USD<input name="amount" type="number" inputmode="decimal" min=".01" max="9999999.99" step=".01" required value="${item.amount?item.amount/100:""}"></label>
        <label>Category<select name="category">${categories(item.category || chosen?.category || "Groceries")}</select></label>
        ${!profile?`<label class="wide">Who is using this device?<select name="profile" required><option value="">Choose your name</option>${members()}</select></label>`:""}
        <label class="wide">Month-end checklist<select name="check"><option value="">None</option>${seed.checks.map(option=>`<option value="${html(option.id)}" ${chosen?.id===option.id?"selected":""}>${html(option.name)}</option>`).join("")}</select></label>
        <div id="fx-fields" class="wide"><label>Amount received in TRY<input name="tryAmount" type="number" inputmode="decimal" min=".01" max="9999999.99" step=".01" value="${item.tryAmount?item.tryAmount/100:""}"></label><p class="muted" id="fx-hint"></p></div>
        <div id="trip-fields" class="wide fields"><label class="wide">Trip location<input name="location" maxlength="120" value="${html(item.location)}"></label>
        <label>Trip starts<input name="start" type="date" value="${html(item.start)}"></label><label>Trip ends<input name="end" type="date" value="${html(item.end)}"></label></div>
        <label class="wide">Notes<textarea name="note" rows="3" maxlength="1200">${html(note)}</textarea></label>
      </div><div class="dialog-actions"><button class="primary">Save entry</button>${item.id?'<button type="button" class="danger" data-delete>Delete</button>':""}</div>`;
    loadPlaces(item.place);
    syncEntryFields();
    dialog.showModal();
  }

  function loadPlaces(selected="") {
    const category=entry.elements.category.value;
    const defaults=seed.places?.[category];
    const field=entry.querySelector("#place-fields");
    if (!defaults) {
      field?.remove();
      return;
    }
    const options=new Map();
    for (const name of [...defaults,...all().filter(item=>item.category===category).map(item=>item.place)]) {
      if (name && !options.has(name.toLowerCase())) options.set(name.toLowerCase(),name);
    }
    const label=category==="Groceries"?"Store":"Station or charger";
    const markup=`<div id="place-fields" class="wide fields">
      <label class="wide">${label}<select name="place"><option value="">Choose a place (optional)</option>${[...options.values()].map(name=>
        `<option value="place:${html(name)}" ${name.toLowerCase()===selected.toLowerCase()?"selected":""}>${html(name)}</option>`).join("")}<option value="new">Add a new place…</option></select></label>
      <label class="wide" id="new-place" hidden>New place<input name="newPlace" maxlength="100"></label>
    </div>`;
    if (field) field.outerHTML=markup;
    else entry.elements.category.closest("label").insertAdjacentHTML("afterend",markup);
  }

  function syncEntryFields() {
    const fields = entry.elements;
    const selected=fields.place?.value || "";
    const custom=selected==="new";
    if (fields.newPlace) {
      fields.newPlace.closest("label").hidden=!custom;
      fields.newPlace.disabled=!custom;
      fields.newPlace.required=custom;
    }
    fields.name.required=!selected;
    const check = seed.checks.find(item=>item.id===fields.check.value);
    entry.querySelector("#fx-fields").hidden = fields.category.value!=="Family support" && !check?.tryCents;
    entry.querySelector("#fx-hint").textContent = check?.tryCents ? "Reference target "+lira(check.tryCents)+". Enter what was actually received." : "";
    entry.querySelector("#trip-fields").hidden = fields.category.value!=="Trips";
    entry.querySelector("#date-label").textContent = fields.status.value==="planned"?"Expected date":"Spending date";
  }

  entry.addEventListener("change",event=>{
    if (event.target.name==="category") loadPlaces();
    syncEntryFields();
  });
  entry.addEventListener("submit",async event=>{
    event.preventDefault();
    const fields = new FormData(entry);
    const get = name => fields.get(name).trim();
    const category = get("category");
    const selected=seed.places?.[category] ? fields.get("place") || "" : "";
    const place=selected==="new" ? get("newPlace") : selected.slice(6);
    const trip = category==="Trips";
    const old = all().find(item=>item.id===entry.dataset.id);
    const author=profile || get("profile");
    const record = {
      id:entry.dataset.id || crypto.randomUUID(),updated:Date.now(),rev:crypto.randomUUID(),
      name:get("name") || place,date:get("date"),amount:cents(get("amount")),kind:get("kind"),status:get("status"),place,
      category,who:old?.updated ? old.who : author,note:get("note"),check:get("check"),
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
    if (!profile) {
      try { await store.saveProfile(author); profile=author; }
      catch { status.textContent="Could not save the device profile."; return; }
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
    if (data.tab || "syncSettings" in data) { tab=data.tab || "settings"; render(); window.scrollTo(0,0); }
    else if (data.reviewMonth) { month=Number(data.reviewMonth); tab="bills"; render(); }
    else if ("add" in data) openEntry();
    else if (data.edit) { const item=all().find(row=>row.id===data.edit); if (item) openEntry(item); }
    else if (data.check) openEntry({},data.check);
    else if ("close" in data) dialog.close();
    else if ("google" in data && googleSignIn) {
      button.disabled=true;
      syncLabel("Waiting for Google sign-in…");
      try {
        const auth=await googleSignIn();
        const member=seed.syncMembers?.[auth.email?.toLowerCase()];
        if (!seed.members?.includes(member)) throw new Error("Use one of the two household Google accounts.");
        await store.sync.accept(seed.firebase.databaseURL,seed.firebase.apiKey,auth,member);
        profile=member;
        await store.saveProfile(member).catch(()=>{});
        syncReady=true;
        syncLabel("Connected. Syncing…");
        render();
        void syncNow();
      } catch (error) { syncLabel(error.code?.startsWith("auth/")?"Could not sign in with Google. Reopen Settings and try again.":error.message); }
      finally { button.disabled=false; }
    }
    else if ("syncNow" in data) void syncNow();
    else if ("disconnect" in data) {
      try { store.sync.disconnect(); syncLabel("Sync is off on this device."); render(); }
      catch { status.textContent="Could not disconnect sync."; }
    }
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
    event.preventDefault();
    if (event.target.id==="profile-form") {
      const value=new FormData(event.target).get("profile");
      if (!seed.members?.includes(value)) return;
      try { await store.saveProfile(value); profile=value; status.textContent="Device profile saved."; }
      catch { status.textContent="Could not save the device profile."; }
      return;
    }
    if (event.target.id!=="import-form") return;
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
  dialog.addEventListener("close",redrawWhenIdle);
  view.addEventListener("focusout",()=>setTimeout(redrawWhenIdle,0));
  syncLabel("Checking sync connection…");
  store.sync.restore().then(connected=>{
    syncReady=true;
    if (connected) {
      const signedProfile=store.sync.profile();
      if (seed.members?.includes(signedProfile)) profile=signedProfile;
      syncLabel("Connected. Syncing…");
      if (tab==="settings") render();
      void syncNow();
    } else syncLabel("Sync is off. Connect with Google to share expenses.");
  }).catch(()=>syncLabel("Could not restore sync. Reconnect in Settings."));
  setInterval(()=>{ if (document.visibilityState==="visible") void syncNow(); },8000);
  window.addEventListener("online",()=>void syncNow());
  document.addEventListener("visibilitychange",()=>{ if (document.visibilityState==="visible") void syncNow(); });
  if (damaged) status.textContent="Saved data could not open. Restore an encrypted backup in Settings.";
  setInterval(() => {
    if (dialog.open) return;
    if (today!==pacificNow().date && !view.contains(document.activeElement)) render();
    showDeadline();
    if (!["overview","bills"].includes(tab)) return;
    const list = view.querySelector(tab==="overview"?".panel .rows":".panel:nth-child(2) .rows");
    if (list && !list.contains(document.activeElement)) list.innerHTML=checkRows();
  },30000);
}
