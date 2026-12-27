const YEAR = 2027;
const CATEGORIES = ["Housing","Utilities","Internet","Phone","Auto insurance","Fuel & charging","Auto maintenance & registration","Parking & tolls","Groceries","Dining","Health","Fitness","Household","Shopping","Education","Subscriptions","Entertainment","Family support","Giving & gifts","Trips","Taxes & fees","Other"];
const TABS = [["overview","📊","Overview"],["ledger","🧾","Ledger"],["bills","🗓️","Bills"],["review","🌱","FIRE"],["settings","⚙️","Settings"]];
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

function pacificNow() {
  const parts = new Intl.DateTimeFormat("en-US",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
  const part = type => parts.find(item => item.type === type).value;
  return { date: part("year")+"-"+part("month")+"-"+part("day"), time: part("hour")+":"+part("minute") };
}

function validRecord(record) {
  if (!record || typeof record.id !== "string" || !Number.isSafeInteger(record.updated) || typeof record.rev !== "string") return false;
  if (record.deleted === true) return true;
  if (!dateValid(record.date) || !record.date.startsWith(YEAR + "-") || !positive(record.amount)) return false;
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
  const record = (id,name,category,date,amount,note="") => ({
    id,name,category,date,amount,note,kind:"expense",status:"planned",who:"Household",
    check:"",start:"",end:"",location:"",tryAmount:0,updated:0,rev:""
  });
  return [
    ...Array.from({length:12},(_,i) => seed.fixed.map(([name,category,amount],index) =>
      record("fixed-"+index+"-"+(i+1),name,category,dateFor(i+1,1),amount,"Date is a placeholder until confirmed."))).flat(),
    ...seed.scheduled.map(row => record(...row))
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
  let edits = saved?.v === 1 && Array.isArray(saved.records) && saved.records.every(validRecord) ? saved.records : [];
  const damaged = store.storageError || Boolean(saved && (saved.v !== 1 || !Array.isArray(saved.records) || !saved.records.every(validRecord)));
  let tab = "overview";
  const openingDate = pacificNow().date;
  let month = openingDate.startsWith(YEAR+"-") ? Number(openingDate.slice(5,7)) : openingDate < YEAR+"-01" ? 1 : 12;
  let filter = "";
  let filterCategory = "";
  let filterPeriod = "month";
  let pending = Promise.resolve();
  root.innerHTML = `
    <header><div class="wrap brand"><span aria-hidden="true">◈</span><div><h1 tabindex="-1">Household Ledger</h1><p>${YEAR} · Spending & financial independence</p></div></div></header>
    <main class="wrap"><p id="status" role="status"></p><div id="deadline"></div><div id="view"></div></main>
    <nav aria-label="Ledger sections"><div class="wrap">${TABS.map(([id,icon,label]) => `<button data-tab="${id}"><span aria-hidden="true">${icon}</span>${label}</button>`).join("")}</div></nav>
    <dialog id="entry"><form id="entry-form"></form></dialog>`;
  const view = root.querySelector("#view");
  const status = root.querySelector("#status");
  const dialog = root.querySelector("#entry");
  const entry = root.querySelector("#entry-form");
  const all = () => mergeRecords(baseline,edits).filter(item => !item.deleted);
  const monthly = () => all().filter(item => item.date.slice(0,7) === YEAR+"-"+pad(month));
  const spent = rows => rows.reduce((total,item) => total + (item.status !== "paid" || item.kind === "income" ? 0 : item.kind === "refund" ? -item.amount : item.amount),0);
  const income = rows => rows.reduce((total,item) => total + (item.status === "paid" && item.kind === "income" ? item.amount : 0),0);
  const planned = rows => rows.reduce((total,item) => total + (item.status === "planned" && item.kind === "expense" ? item.amount : 0),0);
  const monthOptions = () => Array.from({length:12},(_,i) => `<option value="${i+1}" ${month===i+1?"selected":""}>${monthName(i+1)}</option>`).join("");
  const categories = selected => CATEGORIES.map(name => `<option ${name===selected?"selected":""}>${html(name)}</option>`).join("");
  const section = (title,more="") => `<div class="heading"><h2>${title}</h2>${more}</div>`;
  const picker = () => `<label class="sr-only" for="month">Month</label><select id="month">${monthOptions()}</select>`;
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
    const rows = monthly();
    const plannedTotal = planned(rows);
    return section("Overview",picker()) + `
      <div class="metrics">${card("Spent this month",usd(spent(rows)))}${card("Planned bills",usd(plannedTotal))}${card("Year to date",usd(spent(all().filter(item=>item.date<=pacificNow().date))))}</div>
      <div class="columns">
        <section class="panel"><div class="heading"><h3>Month-end checklist</h3></div><ul class="rows">${checkRows()}</ul></section>
        <section class="panel"><div class="heading"><h3>Spending categories</h3></div>${breakdown(rows)}</section>
      </div>`;
  }

  function breakdown(rows) {
    const amounts = CATEGORIES.map(name => [name,spent(rows.filter(item=>item.category===name))]).filter(([,amount])=>amount!==0).sort((a,b)=>b[1]-a[1]);
    const max = Math.max(1,...amounts.map(([,value])=>Math.abs(value)));
    return amounts.length ? `<ul class="breakdown">${amounts.map(([name,amount])=>`<li><div><span>${html(name)}</span><strong>${usd(amount)}</strong></div><meter min="0" max="${max}" value="${Math.abs(amount)}" aria-label="${html(name)}"></meter></li>`).join("")}</ul>` : '<p class="muted">Confirmed expenses will appear here.</p>';
  }

  function row(item) {
    const trip = item.location ? " · "+item.location : "";
    const dates = item.start ? " · "+item.start+(item.end?" to "+item.end:"") : "";
    const fx = item.tryAmount ? " · "+lira(item.tryAmount)+" received" : "";
    return `<li><button class="entry-row" data-edit="${html(item.id)}"><span><strong>${html(item.name)}</strong><small>${html(item.date+" · "+(item.kind==="income"?"Income":item.category)+trip+dates+fx)}</small></span><span class="row-amount">${usd(item.kind==="refund"?-item.amount:item.amount)}<small>${item.status==="planned"?"Planned":html(item.who)}</small></span></button></li>`;
  }

  function ledger() {
    return section("Ledger",picker()) + `<section class="panel"><div class="filters">
      <label>Search<input id="search" type="search" value="${html(filter)}" placeholder="Merchant, location or note"></label>
      <label>Category<select id="category-filter"><option value="">All categories</option>${categories(filterCategory)}</select></label>
      <label>Period<select id="period"><option value="month">Selected month</option><option value="year" ${filterPeriod==="year"?"selected":""}>Full year</option></select></label>
      </div><ul class="rows ledger-rows"></ul></section>`;
  }

  function listLedger() {
    const rows = (filterPeriod==="year"?all():monthly()).filter(item=>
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
    const rows = monthly();
    const earned = income(rows);
    const expense = spent(rows);
    const yearRows = all();
    return section("FIRE review",picker())+`
      <div class="metrics">${card("Net income logged",earned?usd(earned):"—")}${card("Income less spending",earned?usd(earned-expense):"—")}${card("Cash savings rate",earned?((earned-expense)/earned*100).toFixed(1)+"%":"—")}</div>
      <div class="columns"><section class="panel"><h3>Spending by month</h3><ul class="rows">${Array.from({length:12},(_,i)=>{
        const items = yearRows.filter(item=>item.date.startsWith(YEAR+"-"+pad(i+1)));
        return `<li class="month-row"><span>${monthName(i+1)}</span><strong>${usd(spent(items))}</strong><small>${usd(planned(items))} planned</small></li>`;
      }).join("")}</ul></section>
      <section class="panel tips"><h3>Monthly review</h3>
        <p>Optionally log net take-home income to see a cash savings rate. Check that both incomes and all spending are entered before comparing months. Payroll deductions and investment returns are outside this calculation.</p>
        <p>For renewals and car upkeep, set aside a monthly amount in your own accounts. The ledger counts the bill when paid. Moving money between your accounts or paying a credit card balance is a transfer when the purchases have already been logged.</p>
        <p>Include family support, giving and annual costs when reviewing how much the household actually spends.</p>
        <p><a href="https://www.bogleheads.org/wiki/Household_budgeting" target="_blank" rel="noopener noreferrer">Bogleheads household budgeting</a> · <a href="https://www.consumerfinance.gov/consumer-tools/educator-tools/your-money-your-goals/toolkit/" target="_blank" rel="noopener noreferrer">CFPB spending and bill tools</a></p>
      </section></div>`;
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
    const date = item.date || (today.startsWith(YEAR+"-"+pad(month))?today:chosen?endOf(month):dateFor(month,1));
    entry.dataset.id = item.id || "";
    entry.innerHTML = `<div class="heading"><h2>${item.id?"Edit entry":"Add entry"}</h2><button type="button" data-close aria-label="Close">✕</button></div>
      <div class="fields">
        <label class="wide">Name or merchant<input name="name" required maxlength="120" value="${html(item.name || chosen?.name)}" placeholder="Store, bill or trip"></label>
        <label>Type<select name="kind">${[["expense","Expense"],["refund","Refund"],["income","Net income"]].map(([key,label])=>`<option value="${key}" ${item.kind===key?"selected":""}>${label}</option>`).join("")}</select></label>
        <label>Status<select name="status"><option value="paid">Confirmed</option><option value="planned" ${item.status==="planned"?"selected":""}>Planned</option></select></label>
        <label>Ledger date<input name="date" type="date" min="${YEAR}-01-01" max="${YEAR}-12-31" value="${date}" required></label>
        <label>Amount in USD<input name="amount" type="number" inputmode="decimal" min=".01" max="9999999.99" step=".01" required value="${item.amount?item.amount/100:""}"></label>
        <label>Category<select name="category">${categories(item.category || chosen?.category || "Groceries")}</select></label>
        <label>Paid by / received by<select name="who">${["Household","Me","My spouse"].map(name=>`<option ${item.who===name?"selected":""}>${name}</option>`).join("")}</select></label>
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
    month = Number(record.date.slice(5,7));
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
      save(value.records,damaged&&!recovered);
      await pending;
      render();
    } catch { status.textContent="Could not read this encrypted ledger backup."; }
  });
  view.addEventListener("input",event=>{
    if (event.target.id==="search") { filter=event.target.value; listLedger(); }
  });
  view.addEventListener("change",event=>{
    if (event.target.id==="month") { month=Number(event.target.value); render(); view.querySelector("#month")?.focus(); }
    if (event.target.id==="category-filter") { filterCategory=event.target.value; listLedger(); }
    if (event.target.id==="period") { filterPeriod=event.target.value; listLedger(); }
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
