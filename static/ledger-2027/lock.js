const encoder = new TextEncoder();
const decoder = new TextDecoder();
const stateKey = "ledger-2027-state";
const gate = document.querySelector("#gate");
const form = document.querySelector("#unlock");
const message = document.querySelector("#unlock-message");
const planner = document.querySelector("#planner");

const bytes = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
function base64(buffer) {
  const data = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < data.length; i += 8192) {
    binary += String.fromCharCode(...data.subarray(i, i + 8192));
  }
  return btoa(binary);
}

async function decrypt(key, envelope) {
  if (envelope.v !== 1) throw new Error("Unsupported file");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes(envelope.iv) }, key, bytes(envelope.ct)
  );
  return JSON.parse(decoder.decode(plain));
}

async function encrypt(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(value)));
  return { v: 1, iv: base64(iv), ct: base64(ct) };
}

async function deviceKey(mode, action) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("ledger-2027-lock", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("keys");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("keys", mode);
      const request = action(transaction.objectStore("keys"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

async function tripFile() {
  const response = await fetch("./ledger.enc.json", { cache: "no-cache" });
  if (!response.ok) throw new Error("Trip file unavailable");
  return response.json();
}

async function openPlanner(key, trip) {
  const { mount } = await import("./app.js");
  const { createSync,mergeRecords,prepareGoogleSignIn } = await import("./sync.js");
  const profileKey = stateKey + "-profile";
  const sync = createSync({encrypt:value=>encrypt(key,value),decrypt:value=>decrypt(key,value),include:item=>item.kind!=="income"});
  const raw = localStorage.getItem(stateKey);
  let state;
  let profile;
  let storageError = false;
  if (raw) {
    try {
      state = await decrypt(key, JSON.parse(raw));
    } catch {
      storageError = true;
    }
  }
  try {
    const storedProfile=localStorage.getItem(profileKey);
    if (storedProfile) profile=await decrypt(key,JSON.parse(storedProfile));
  } catch {}
  mount(planner, trip, state, {
    storageError,profile,sync,prepareGoogleSignIn,
    async saveProfile(value) {
      localStorage.setItem(profileKey,JSON.stringify(await encrypt(key,value)));
    },
    async save(value, restore) {
      const write = async () => {
        const current = localStorage.getItem(stateKey);
        let merged = value;
        if (current && !restore) {
          const previous = await decrypt(key, JSON.parse(current));
          merged = { v: 1, records: mergeRecords(previous.records.filter(item=>item.kind!=="income"), value.records) };
        }
        localStorage.setItem(stateKey, JSON.stringify(await encrypt(key, merged)));
        return merged;
      };
      return navigator.locks ? navigator.locks.request(stateKey, write) : write();
    },
    exportState: value => encrypt(key, value),
    importState: value => decrypt(key, value),
    async lock() {
      await deviceKey("readwrite", store => store.delete("trip"));
      location.reload();
    }
  });
  gate.hidden = true;
  planner.hidden = false;
  planner.querySelector("h1").focus();
}

const button = form.querySelector("button");
button.disabled = true;
form.addEventListener("submit", async event => {
  event.preventDefault();
  button.disabled = true;
  message.textContent = "Opening ledger…";
  const input = form.querySelector("#password");
  try {
    const file = await tripFile();
    const base = await crypto.subtle.importKey("raw", encoder.encode(input.value), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: bytes(file.salt), iterations: file.iter, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
    );
    const trip = await decrypt(key, file);
    input.value = "";
    await openPlanner(key, trip);
    if (form.querySelector("#remember").checked) {
      await deviceKey("readwrite", store => store.put(key, "trip")).catch(() => {
        planner.querySelector("#status").textContent = "This browser could not remember the device.";
      });
    }
  } catch (error) {
    message.textContent = error.name === "OperationError"
      ? "Password didn’t match. Try again."
      : "Could not open the ledger. Check your connection or browser storage and retry.";
  } finally {
    button.disabled = false;
  }
});

try {
  const key = await deviceKey("readonly", store => store.get("trip"));
  if (key) await openPlanner(key, await decrypt(key, await tripFile()));
} catch {
  message.textContent = "Enter the password to open the ledger.";
} finally {
  button.disabled = false;
}

navigator.serviceWorker?.register("./sw.js").catch(() => {});
