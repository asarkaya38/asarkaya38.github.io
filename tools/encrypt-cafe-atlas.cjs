const fs = require('node:fs');
const path = require('node:path');
const { webcrypto: crypto } = require('node:crypto');

const root = path.join(__dirname, '..');
const source = path.join(root, 'source-data/cafe-atlas/visits.json');
const destination = path.join(root, 'static/cafe-atlas/visits.enc.json');
const iterations = 600000;

function checkVisits(data) {
  if (!Array.isArray(data.cities)) throw new Error('The visit file needs a cities array.');
  const text = value => typeof value === 'string' && Boolean(value.trim());
  const coordinate = (value, limit) => Number.isFinite(value) && Math.abs(value) <= limit;
  const keys = new Set();
  for (const [index, city] of data.cities.entries()) {
    const key = JSON.stringify([city.countryCode, city.regionCode || city.region, city.name]);
    const valid = text(city.name) && text(city.country) && /^[A-Z]{2}$/.test(city.countryCode)
      && (!city.regionCode || (text(city.region) && city.regionCode.startsWith(`${city.countryCode}-`)))
      && coordinate(city.latitude, 90) && coordinate(city.longitude, 180)
      && Array.isArray(city.shops) && city.shops.length > 0 && city.shops.every(shop => text(shop.name));
    if (!valid || keys.has(key)) throw new Error(`Invalid or duplicate city at entry ${index + 1}.`);
    keys.add(key);
  }
}

async function main() {
  const password = process.env.CAFE_ATLAS_PASSWORD;
  if (!password) throw new Error('Set CAFE_ATLAS_PASSWORD first.');
  const data = JSON.parse(fs.readFileSync(source, 'utf8').replace(/^\uFEFF/, ''));
  checkVisits(data);

  const serialize = buffer => Buffer.from(buffer).toString('base64');
  const encoder = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const base = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']
  );
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(data)));
  const envelope = { v: 1, iter: iterations, salt: serialize(salt), iv: serialize(iv), ct: serialize(ct) };
  const temporary = `${destination}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(envelope), { flag: 'wx' });
  try {
    fs.renameSync(temporary, destination);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
