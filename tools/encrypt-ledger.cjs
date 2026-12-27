const fs = require("node:fs");
const path = require("node:path");
const { webcrypto: crypto } = require("node:crypto");

async function main() {
  const password = process.env.LEDGER_PASSWORD;
  if (!password) throw new Error("Set LEDGER_PASSWORD before encrypting.");
  const root = path.join(__dirname, "..");
  const file = path.join(root, "static/ledger-2027/ledger.enc.json");
  const trip = JSON.parse(fs.readFileSync(path.join(root, "source-data/ledger-2027/ledger.json"), "utf8").replace(/^\uFEFF/, ""));
  const previous = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  const salt = previous ? Buffer.from(previous.salt, "base64") : crypto.getRandomValues(new Uint8Array(16));
  const iter = previous?.iter ?? 600000;
  const encoder = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  );
  if (previous) {
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: Buffer.from(previous.iv, "base64") }, key, Buffer.from(previous.ct, "base64")
    ).catch(() => { throw new Error("Password does not match the existing trip."); });
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(trip)));
  const b64 = bytes => Buffer.from(bytes).toString("base64");
  fs.writeFileSync(file, JSON.stringify({ v: 1, iter, salt: b64(salt), iv: b64(iv), ct: b64(ct) }));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
