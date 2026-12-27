const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const money = cents => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const dateLabel = (date, options) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options })
  .format(new Date(date + "T12:00:00Z"));
const timeLabel = value => {
  if (!value) return "TBD";
  const [hour, minute] = value.split(":").map(Number);
  return (hour % 12 || 12) + ":" + String(minute).padStart(2, "0") + (hour < 12 ? " AM" : " PM");
};
const link = query => "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(query);
import { editRecords,mergeRecords,readRecords,validRecord,validState,viewState } from "./trip-state.js";

const tabs = ["Plan", "Bookings", "Kitchen", "Budget", "Settings"];
const tabIcons = ["🗓️", "🧳", "🍍", "💳", "⚙️"];
const bookingIcons = { Flights: "✈️", Stay: "🏡", Rental: "🚙" };
const islandStyle = { Maui: "maui", Transfer: "transfer", "Big Island": "kona", Home: "home" };
export function mount(root, trip, saved, storage) {
  const restored=readRecords(saved);
  let records=restored ?? [];
  let state=viewState(records);
  let tab = "Plan";
  const todayParts = new Intl.DateTimeFormat("en", { timeZone: "Pacific/Honolulu", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts();
  const today = ["year", "month", "day"].map(part => todayParts.find(item => item.type === part).value).join("-");
  let selected = trip.days.some(day => day.date === today) ? today : trip.days[0].date;
  let damaged = storage.storageError || Boolean(saved && !restored);
  let pending = Promise.resolve();
  let syncRunning=false;
  let syncAgain=false;
  let redrawPending=false;
  let syncMessage="Sync is off on this device.";
  let googleSignIn;
  let preparingGoogle;
  root.innerHTML = `
    <header class="hero"><div class="wrap">
      <div class="trip-mark" aria-hidden="true">🌺</div>
      <div>
        <h1 tabindex="-1">${escapeHtml(trip.title)}</h1>
        <p class="dates">${escapeHtml(trip.subtitle)} <span>·</span> ${escapeHtml(trip.dates)}</p>
      </div>
    </div></header>
    <nav class="navigation" aria-label="Trip sections"><div class="wrap">
      ${tabs.map((name, index) => `<button type="button" data-tab="${name}"><span aria-hidden="true">${tabIcons[index]}</span>${name}</button>`).join("")}
    </div></nav>
    <main class="wrap workspace">
      <p id="status" role="status"></p>
      <p id="trip-sync-status" class="muted" hidden></p>
      <div id="view"></div>
    </main>`;
  const view = root.querySelector("#view");
  const status = root.querySelector("#status");
  const syncStatus=root.querySelector("#trip-sync-status");

  function syncLabel(message) {
    syncMessage=message;
    syncStatus.hidden=!storage.sync.connected();
    syncStatus.textContent=message;
    const detail=view.querySelector("#trip-sync-detail");
    if (detail) detail.textContent=message;
  }

  function updateRecords(incoming) {
    const merged=mergeRecords(records,incoming);
    if (merged.length===records.length && merged.every((item,i)=>item===records[i])) return false;
    records=merged;
    state=viewState(records);
    return true;
  }

  function redrawWhenIdle() {
    if (!redrawPending || view.querySelector("textarea:focus, input:not([type=checkbox]):focus") ||
      [...view.querySelectorAll("textarea, input:not([type=checkbox])")].some(field=>field.value!==field.defaultValue)) return;
    render();
  }

  async function syncNow() {
    if (!storage.sync.connected() || damaged) return;
    if (syncRunning) { syncAgain=true; return; }
    syncRunning=true;
    try {
      await pending;
      const incoming=await storage.sync.exchange(records,validRecord);
      if (!storage.sync.connected()) return;
      const merged=mergeRecords(records,incoming);
      if (merged.length!==records.length || merged.some((item,i)=>item!==records[i])) {
        const write=pending.then(async()=>updateRecords(await storage.save(merged)));
        pending=write.catch(()=>{});
        await write;
        redrawPending=true;
        redrawWhenIdle();
      }
      syncLabel("Synced · "+new Date().toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}));
    } catch {
      if (storage.sync.connected()) syncLabel("Sync paused. Edits stay on this device while it reconnects.");
    } finally {
      syncRunning=false;
      if (syncAgain) { syncAgain=false; void syncNow(); }
    }
  }

  function save(next, { replace = false } = {}) {
    if (damaged && !replace) {
      status.textContent = "Saved changes could not open. Restore an encrypted backup in Settings before editing.";
      return Promise.resolve(false);
    }
    const replaceDamaged=damaged && replace;
    records=editRecords(records,next);
    state=viewState(records);
    const snapshot=records;
    status.textContent = "Saving…";
    pending = pending.then(async () => {
      try {
        if (updateRecords(await storage.save(snapshot,replaceDamaged))) {
          redrawPending=true;
          redrawWhenIdle();
        }
        damaged = false;
        status.textContent = "Saved on this device.";
        void syncNow();
        return true;
      } catch {
        status.textContent = "Could not save on this device. Export an encrypted backup in Settings.";
        return false;
      }
    });
    return pending;
  }

  function plan() {
    const day = trip.days.find(item => item.date === selected);
    const events = trip.bookings.flatMap(booking => booking.events
      .filter(event => event[0] === selected)
      .map(([, time, title]) => ({ time, title, booking })))
      .sort((a, b) => a.time.localeCompare(b.time));
    const ideas = state.ideas[selected] ?? day.ideas;
    return `
      <div class="section-heading"><h2>Day plan</h2>${trip.days.some(item => item.date === today) ? '<button data-day="' + today + '">Today</button>' : ""}</div>
      <div class="day-strip" aria-label="Trip dates">
        ${trip.days.map(item => `<button class="${islandStyle[item.island] ?? "home"}" data-day="${item.date}" aria-pressed="${item.date === selected}">
          <span>${dateLabel(item.date, { weekday: "short" })}</span><strong>${item.date.slice(-2)}</strong><small>${escapeHtml(item.island)}</small>
        </button>`).join("")}
      </div>
      <div class="columns">
        <section class="panel day-panel ${islandStyle[day.island] ?? "home"}">
          <div class="day-heading">
          <p class="eyebrow">${dateLabel(day.date, { weekday: "long", month: "short", day: "numeric" })}</p>
          <h3>${escapeHtml(day.title)}</h3>
          <span class="island-chip">${escapeHtml(day.island)}</span>
          </div>
          ${events.length ? `<h4>Booked schedule</h4><ul class="timeline">${events.map(event => `
            <li><span class="event-time">${timeLabel(event.time)}</span><button class="text-button event-link" data-booking="${event.booking.id}"><span class="event-icon ${event.booking.kind.toLowerCase()}" aria-hidden="true">${bookingIcons[event.booking.kind]}</span><span>${escapeHtml(event.title)}</span><span class="event-arrow" aria-hidden="true">›</span></button></li>`).join("")}</ul>` : '<p class="muted">No bookings scheduled.</p>'}
          <h4>Flexible ideas</h4>
          <ul class="ideas">${ideas.map((idea, index) => `<li><span>${escapeHtml(idea)}</span><button data-remove-idea="${index}" aria-label="Remove idea ${index + 1}">Remove</button></li>`).join("")}</ul>
          <form id="idea-form" class="inline-form"><label class="sr-only" for="idea">New idea</label><input name="idea" id="idea" placeholder="Add a stop or activity" maxlength="200" required><button class="primary">Add idea</button></form>
        </section>
        <aside>
          <section class="panel accent timing"><h3><span aria-hidden="true">⏱️</span> Timing to review</h3><ul>${trip.watch.map(note => {
            const [date, detail] = note.split(" · ");
            return `<li><strong>${escapeHtml(date)}</strong><span>${escapeHtml(detail)}</span></li>`;
          }).join("")}</ul></section>
          <form id="notes-form" class="panel"><h3><label for="notes">Day notes</label></h3><textarea id="notes" name="notes" rows="4" maxlength="4000" placeholder="Add a reminder or alternate plan">${escapeHtml(state.notes[selected])}</textarea><button>Save notes</button></form>
        </aside>
      </div>`;
  }

  function bookings() {
    return `<h2>Bookings</h2><div class="booking-grid">${trip.bookings.map(booking => `
      <details class="panel booking" id="booking-${booking.id}">
        <summary><span class="event-icon ${booking.kind.toLowerCase()}" aria-hidden="true">${bookingIcons[booking.kind]}</span> <span class="eyebrow">${escapeHtml(booking.kind)}</span><strong>${escapeHtml(booking.title)}</strong></summary>
        ${booking.ref ? `<p>Booking reference <code>${escapeHtml(booking.ref)}</code> <button data-copy="${escapeHtml(booking.ref)}">Copy</button></p>` : ""}
        ${booking.providerRef ? `<p>Provider confirmation <code>${escapeHtml(booking.providerRef)}</code> <button data-copy="${escapeHtml(booking.providerRef)}">Copy</button></p>` : ""}
        ${booking.address ? `<p><a href="${link(booking.address)}" target="_blank" rel="noopener noreferrer">${escapeHtml(booking.address)}</a></p>` : ""}
        ${(booking.phones ?? []).map(phone => `<p><a href="tel:${escapeHtml(phone)}">${escapeHtml(phone)}</a></p>`).join("")}
        <ul class="timeline">${booking.events.map(([date, time, name]) => `<li><span>${dateLabel(date, { month: "short", day: "numeric" })} · ${timeLabel(time)}</span><span>${escapeHtml(name)}</span></li>`).join("")}</ul>
        ${booking.notes.map(note => `<p>${escapeHtml(note)}</p>`).join("")}
        ${booking.cost ? `<p><strong>${money(Math.round(booking.cost * 100))}</strong> · ${escapeHtml(booking.payment)}</p>` : ""}
      </details>`).join("")}</div>`;
  }

  function kitchen() {
    const checked = Object.values(state.groceries).filter(Boolean).length;
    const count = trip.kitchen.reduce((total, group) => total + group.items.length, 0);
    return `<div class="section-heading"><h2>Kitchen</h2><span class="muted">${checked} of ${count} checked</span></div>
      <div class="columns"><div>${trip.kitchen.map(group => `
        <section class="panel"><h3>${escapeHtml(group.title)}</h3>
          ${group.items.map((item, index) => {
            const key = group.id + "-" + index;
            return `<label class="check grocery"><input type="checkbox" data-grocery="${key}" ${state.groceries[key] ? "checked" : ""}><span>${escapeHtml(item)}</span></label>`;
          }).join("")}
        </section>`).join("")}</div>
        <section class="panel accent"><h3>Easy meals</h3><dl>${trip.meals.map(([meal, idea]) => `
          <dt>${escapeHtml(meal)}</dt><dd>${escapeHtml(idea)}</dd>`).join("")}</dl></section>
      </div>`;
  }

  function budget() {
    const priced = trip.bookings.filter(booking => typeof booking.cost === "number");
    const known = priced.reduce((sum, booking) => sum + Math.round(booking.cost * 100), 0);
    const extras = state.expenses.reduce((sum, expense) => sum + expense.cents, 0);
    return `<h2>Budget</h2><div class="columns">
      <section class="panel"><h3>Tracked total <span class="amount">${money(known + extras)}</span></h3>
        <p class="muted">${money(known)} in booked costs · ${money(extras)} in additional expenses</p>
        <ul class="cost-list">${priced.map(booking => `<li><div>${escapeHtml(booking.title)}<small>${escapeHtml(booking.payment)}</small></div><strong>${money(Math.round(booking.cost * 100))}</strong></li>`).join("")}</ul>
      </section>
      <section class="panel"><h3>Additional expenses</h3>
        <ul class="cost-list">${state.expenses.map(expense => `<li><span>${escapeHtml(expense.name)}</span><strong>${money(expense.cents)}</strong><button data-remove-expense="${escapeHtml(expense.id)}">Remove</button></li>`).join("")}</ul>
        <form id="expense-form" class="stack">
          <label>Expense <input name="name" placeholder="Groceries, parking, flights…" maxlength="120" required></label>
          <label>Amount (USD) <input name="amount" type="number" inputmode="decimal" min="0.01" max="999999.99" step="0.01" required></label>
          <button class="primary">Add expense</button>
        </form>
      </section></div>`;
  }

  function settings() {
    return `<h2>Settings</h2><div class="columns">
      <section class="panel"><h3>Shared trip</h3><p id="trip-sync-detail">${escapeHtml(syncMessage)}</p>
      ${storage.sync.connected()?'<button data-sync-now>Sync now</button> <button data-disconnect>Disconnect</button>':
        '<button class="primary" type="button" data-google disabled>Connect with Google</button>'}</section>
      <section class="panel"><h3>Encrypted backups</h3><p>Export a backup of day edits, grocery checks, and added expenses.</p>
      <button data-export>Export encrypted backup</button>
      <form id="import-form" class="stack"><label>Encrypted backup <input name="backup" type="file" accept=".json,application/json" required></label><button>Restore backup</button></form></section>
      <section class="panel accent"><h3>Device access</h3><p>Locking this device removes its remembered unlock. Your saved changes stay encrypted in this browser.</p><button class="primary" data-lock>Lock this device</button></section>
    </div>`;
  }

  function render() {
    redrawPending=false;
    root.querySelectorAll("[data-tab]").forEach(button => button.setAttribute("aria-pressed", button.dataset.tab === tab));
    view.innerHTML = ({ Plan: plan, Bookings: bookings, Kitchen: kitchen, Budget: budget, Settings: settings })[tab]();
    const connect=view.querySelector("[data-google]");
    if (!connect) return;
    if (googleSignIn) { connect.disabled=false; return; }
    if (!trip.firebase) { syncLabel("Shared sync is awaiting setup."); return; }
    preparingGoogle ??= storage.prepareGoogleSignIn(trip.firebase).then(callback=>{
      googleSignIn=callback;
      const button=view.querySelector("[data-google]");
      if (button) button.disabled=false;
    }).catch(()=>{
      preparingGoogle=null;
      syncLabel("Google sign-in could not load. Check your connection and reopen Settings.");
    });
  }

  root.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button || button.type === "submit" && button.form) return;
    const data = button.dataset;
    if (data.tab) {
      tab = data.tab;
      render();
      window.scrollTo(0, 0);
    } else if (data.day) {
      selected = data.day;
      render();
      view.querySelector(`.day-strip [data-day="${selected}"]`).focus();
    } else if (data.booking) {
      tab = "Bookings";
      render();
      const booking = document.getElementById("booking-" + data.booking);
      booking.open = true;
      booking.querySelector("summary").focus();
      booking.scrollIntoView({ block: "nearest" });
    } else if (data.copy) {
      try {
        await navigator.clipboard.writeText(data.copy);
        status.textContent = "Reference copied.";
      } catch {
        status.textContent = "Clipboard unavailable. Select the reference to copy it.";
      }
    } else if ("removeIdea" in data) {
      const ideas = state.ideas[selected] ?? trip.days.find(day => day.date === selected).ideas;
      save({ ...state, ideas: { ...state.ideas, [selected]: ideas.filter((_, index) => index !== Number(data.removeIdea)) } });
      render();
    } else if (data.removeExpense) {
      save({ ...state, expenses: state.expenses.filter(expense => expense.id !== data.removeExpense) });
      render();
    } else if ("google" in data && googleSignIn) {
      button.disabled=true;
      syncLabel("Waiting for Google sign-in…");
      try {
        const auth=await googleSignIn();
        await storage.sync.accept(trip.firebase.databaseURL,trip.firebase.apiKey,auth);
        syncLabel("Connected. Syncing…");
        render();
        void syncNow();
      } catch (error) {
        syncLabel(error.code?.startsWith("auth/")?"Could not sign in with Google. Reopen Settings and try again.":error.message);
      } finally { button.disabled=false; }
    } else if ("syncNow" in data) {
      void syncNow();
    } else if ("disconnect" in data) {
      storage.sync.disconnect();
      syncLabel("Sync is off on this device.");
      render();
    } else if ("export" in data) {
      try {
        const backup = await storage.exportState(state);
        const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "trip-changes.enc.json";
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        status.textContent = "Could not export the backup.";
      }
    } else if ("lock" in data) {
      button.disabled = true;
      await pending;
      try {
        await storage.lock();
      } catch {
        status.textContent = "Could not remove the remembered unlock. Check browser storage settings.";
        button.disabled = false;
      }
    }
  });

  view.addEventListener("change", event => {
    const key = event.target.dataset.grocery;
    if (!key) return;
    save({ ...state, groceries: { ...state.groceries, [key]: event.target.checked } });
    const count = trip.kitchen.reduce((sum, group) => sum + group.items.length, 0);
    const checked = Object.values(state.groceries).filter(Boolean).length;
    view.querySelector(".section-heading .muted").textContent = checked + " of " + count + " checked";
    event.target.checked = Boolean(state.groceries[key]);
  });

  view.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.target;
    const fields = new FormData(form);
    if (form.id === "idea-form") {
      const idea = fields.get("idea").trim();
      if (!idea) return;
      const ideas = state.ideas[selected] ?? trip.days.find(day => day.date === selected).ideas;
      save({ ...state, ideas: { ...state.ideas, [selected]: [...ideas, idea] } });
      render();
      view.querySelector("#idea").focus();
    } else if (form.id === "notes-form") {
      save({ ...state, notes: { ...state.notes, [selected]: fields.get("notes") } });
      if (!damaged) form.elements.notes.defaultValue=fields.get("notes");
    } else if (form.id === "expense-form") {
      const name = fields.get("name").trim();
      const cents = Math.round(Number(fields.get("amount")) * 100);
      if (!name || !Number.isSafeInteger(cents) || cents < 1 || cents > 99999999) return;
      save({ ...state, expenses: [...state.expenses, { id: crypto.randomUUID(), name, cents }] });
      render();
    } else if (form.id === "import-form") {
      try {
        const value = await storage.importState(JSON.parse(await fields.get("backup").text()));
        if (!validState(value)) throw new Error("Invalid backup");
        const scope=storage.sync.connected()?"the shared trip’s":"this device’s";
        if (!confirm("Replace "+scope+" day edits, grocery checks and added expenses with the backup?")) return;
        if (await save(value, { replace: true })) render();
      } catch {
        status.textContent = "Could not open this backup with the trip key.";
      }
    }
  });

  render();
  view.addEventListener("focusout",()=>setTimeout(redrawWhenIdle,0));
  storage.sync.restore().then(connected=>{
    if (connected) {
      syncLabel("Connected. Syncing…");
      if (tab==="Settings") render();
      void syncNow();
    }
  }).catch(()=>syncLabel("Could not restore sync. Reconnect in Settings."));
  setInterval(()=>{ if (document.visibilityState==="visible") void syncNow(); },8000);
  window.addEventListener("online",()=>void syncNow());
  document.addEventListener("visibilitychange",()=>{ if (document.visibilityState==="visible") void syncNow(); });
  if (damaged) status.textContent = "Saved changes could not open. You can restore an encrypted backup in Settings.";
}
