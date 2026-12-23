const byId = id => document.getElementById(id);
const map = byId('map');
const form = byId('gate');
const password = byId('password');
const message = byId('gate-message');
const unlock = form.querySelector('button');
const worldBox = [0, 3, 360, 148];
const markerOffsets = [[0, 0], [0, -22], [22, 0], [-22, 0], [0, 22], [22, -22], [-22, 22], [22, 22], [-22, -22]];
const countryPaths = new Map();
let countryRequest;
let regionRequest;
let regionPaths;
let world;
let current;
let targets;
let view = worldBox;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function svg(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

function buildIndex({ cities }) {
  const index = new Map();
  const root = { name: 'World', kind: 'world' };

  function add(parent, key, place) {
    const node = { ...place, key, id: String(index.size), parent, children: new Map(), cities: [] };
    index.set(node.id, node);
    parent?.children.set(key, node);
    return node;
  }

  const rootNode = add(null, '', root);
  for (const city of cities) {
    const country = rootNode.children.get(city.countryCode)
      ?? add(rootNode, city.countryCode, { kind: 'country', name: city.country });
    const key = city.regionCode || city.region;
    const region = key ? country.children.get(key)
      ?? add(country, key, { kind: 'region', name: city.region }) : country;
    const cityNode = add(region, city.name, { kind: 'city', name: city.name });
    Object.assign(cityNode, { ...city, x: city.longitude + 180, y: 90 - city.latitude });
    for (let node = cityNode; node; node = node.parent) node.cities.push(cityNode);
  }
  return { root: rootNode, index };
}

async function json(file) {
  const result = await fetch(file, { cache: 'no-cache' });
  if (!result.ok) throw new Error(`Could not load ${file}`);
  return result.json();
}

function loadCountries() {
  countryRequest ??= json('./countries.json').then(rows => {
    const paths = rows.map(([code, , d]) => {
      const path = svg('path', { d, class: 'land' });
      const matches = countryPaths.get(code) ?? [];
      matches.push(path);
      countryPaths.set(code, matches);
      return path;
    });
    byId('countries').replaceChildren(...paths);
  }).catch(error => {
    countryRequest = undefined;
    throw error;
  });
  return countryRequest;
}

function loadRegions() {
  regionRequest ??= json('./regions.json').then(regions => {
    regionPaths = regions;
  }).catch(error => {
    regionRequest = undefined;
    throw error;
  });
  return regionRequest;
}

async function openData(secret) {
  if (!globalThis.crypto?.subtle) throw new Error('Open the atlas over HTTPS or on localhost.');
  const file = await json('./visits.enc.json').catch(() => {
    throw new Error('The visit file is unavailable.');
  });
  if (file.v !== 1 || file.iter !== 600000) throw new Error('This visit file could not be opened.');
  const bytes = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: bytes(file.salt), iterations: file.iter, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
  );
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(file.iv) }, key, bytes(file.ct));
  return JSON.parse(new TextDecoder().decode(data));
}

function mapTarget(node, place) {
  node.dataset.target = place.id;
  node.setAttribute('tabindex', '0');
  node.setAttribute('role', 'button');
  node.setAttribute('aria-label', place.name);
  node.append(svg('title', {}));
  node.lastChild.textContent = place.name;
}

function marker(place, { x, y }) {
  const item = svg('g', { class: `marker ${place.kind}${current === place ? ' active' : ''}` });
  item.dataset.x = x;
  item.dataset.y = y;
  item.append(svg('line', { class: 'leader' }), svg('circle', { r: 11, class: 'hit' }), svg('circle', { r: 4.8, class: 'dot' }));
  mapTarget(item, place);
  return item;
}

function sizeMarkers() {
  const factor = Math.max(view[2] / map.clientWidth, view[3] / map.clientHeight);
  if (!Number.isFinite(factor) || !factor) return;
  const occupied = [];
  for (const item of byId('markers').children) {
    const x = Number(item.dataset.x);
    const y = Number(item.dataset.y);
    const available = ([dx, dy]) => occupied.every(([px, py]) => Math.hypot(x / factor + dx - px, y / factor + dy - py) >= 22);
    const [dx, dy] = markerOffsets.find(available) ?? markerOffsets[0];
    occupied.push([x / factor + dx, y / factor + dy]);
    item.firstChild.setAttribute('x2', -dx);
    item.firstChild.setAttribute('y2', -dy);
    item.setAttribute('transform', `translate(${x + dx * factor},${y + dy * factor}) scale(${factor})`);
  }
}

function fit(place) {
  if (place.kind === 'world' || !place.cities.length) return worldBox;
  const xs = place.cities.map(city => city.x);
  const ys = place.cities.map(city => city.y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const minimum = { country: 25, region: 7, city: 5 }[place.kind];
  const width = Math.max(minimum, right - left + minimum / 2, (bottom - top) * 1.45);
  const height = Math.max(width / 1.85, bottom - top + minimum / 3);
  return [left + (right - left - width) / 2, top + (bottom - top - height) / 2, width, height];
}

function paintMap() {
  for (const [code, paths] of countryPaths) {
    const visited = world?.children.get(code);
    for (const path of paths) {
      path.classList.toggle('visited', Boolean(visited));
      path.removeAttribute('tabindex');
      path.removeAttribute('role');
      path.removeAttribute('aria-label');
      delete path.dataset.target;
      path.replaceChildren();
      if (visited && current.kind === 'world') mapTarget(path, visited);
    }
  }

  const divisions = [];
  const pins = [];
  if (current?.kind === 'world') {
    for (const country of world.children.values()) {
      if (!countryPaths.has(country.key)) pins.push(marker(country, country.cities[0]));
    }
  } else if (current) {
    const country = lineage(current).find(place => place.kind === 'country');
    const drawn = new Set();
    for (const [code, name, d] of regionPaths[country.key] ?? []) {
      const region = country.children.get(code) ?? country.children.get(name);
      const path = svg('path', { d, class: region ? 'division visited' : 'division' });
      if (region?.kind === 'region') {
        drawn.add(region);
        if (current.kind === 'country') mapTarget(path, region);
      }
      divisions.push(path);
    }
    if (current.kind === 'country') {
      for (const region of country.children.values()) {
        if (region.kind === 'region' && !drawn.has(region)) {
          pins.push(marker(region, region.cities[0]));
        }
      }
    }
    const cities = current.kind === 'country'
      ? current.cities.filter(city => city.parent === country)
      : current.cities;
    for (const city of cities) pins.push(marker(city, city));
  }

  byId('regions').replaceChildren(...divisions);
  byId('markers').replaceChildren(...pins);
  view = current ? fit(current) : worldBox;
  map.setAttribute('viewBox', view.join(' '));
  const mapName = current && current.kind !== 'world' ? current.name : 'World map';
  byId('map-title').textContent = mapName;
  map.setAttribute('aria-label', mapName);
  byId('reset').hidden = !current || current.kind === 'world';
  byId('legend').hidden = !current;
  byId('legend').children[1].hidden = current?.kind === 'world';
  byId('legend').children[2].hidden = !pins.some(pin => pin.classList.contains('city'));
  sizeMarkers();
}

function lineage(place) {
  const result = [];
  for (let node = place; node; node = node.parent) result.unshift(node);
  return result;
}

function placeButton(place, className) {
  const button = element('button', className, place.name);
  button.type = 'button';
  button.dataset.target = place.id;
  return button;
}

function validMapsLink(value) {
  try {
    const link = new URL(value);
    const hosts = ['maps.app.goo.gl', 'goo.gl', 'maps.google.com', 'www.google.com', 'google.com'];
    if (link.protocol === 'https:' && hosts.includes(link.hostname) && !link.username && !link.password) return link.href;
  } catch {
    return null;
  }
  return null;
}

function shopCard(city, shop) {
  const card = element('article', 'shop');
  card.append(element('h3', '', shop.name));
  card.append(element('p', 'shop-location', [city.name, city.region, city.country].filter(Boolean).join(', ')));
  if (shop.cost) card.append(element('p', 'shop-cost', `Cost · ${shop.cost}`));
  if (shop.notes) card.append(element('p', 'shop-notes', shop.notes));
  if (shop.address) card.append(element('address', '', shop.address));
  const href = validMapsLink(shop.mapsUrl);
  if (href) {
    const link = element('a', 'maps-link', 'Google Maps ↗');
    Object.assign(link, { href, target: '_blank', rel: 'noopener noreferrer' });
    card.append(link);
  }
  return card;
}

function select(place, focus = true) {
  if (!place) return;
  current = place;
  const crumbs = lineage(place).flatMap((node, index) => {
    const crumb = node === place ? element('span', '', node.name) : placeButton(node);
    if (node === place) crumb.setAttribute('aria-current', 'location');
    const separator = element('span', '', '›');
    separator.setAttribute('aria-hidden', 'true');
    return index ? [separator, crumb] : [crumb];
  });
  byId('breadcrumbs').replaceChildren(...crumbs);
  byId('scope').textContent = place === world ? 'All visits' : place.name;
  const children = [...place.children.values()].sort((a, b) => a.name.localeCompare(b.name));
  byId('places').replaceChildren(...children.map(child => placeButton(child, 'place')));
  const cards = place.cities.flatMap(city => city.shops.map(shop => shopCard(city, shop)));
  byId('stats').textContent = `${cards.length} ${cards.length === 1 ? 'shop' : 'shops'}`;
  byId('shops').replaceChildren(...(cards.length ? cards : [element('p', '', 'No shops recorded yet.')]));
  paintMap();
  if (focus) byId('scope').focus({ preventScroll: true });
}

function activate(event) {
  const hit = event.target.closest('[data-target]');
  if (hit) select(targets?.get(hit.dataset.target));
}

function closeAtlas(focus) {
  world = current = targets = undefined;
  byId('visits').hidden = byId('lock').hidden = true;
  for (const id of ['breadcrumbs', 'places', 'shops', 'stats']) byId(id).replaceChildren();
  byId('scope').textContent = 'All visits';
  byId('layout').classList.remove('is-open');
  form.hidden = false;
  message.textContent = '';
  paintMap();
  if (focus) password.focus();
}

byId('grid').append(svg('path', { d: 'M0,30H360M0,60H360M0,90H360M0,120H360M30,0V180M60,0V180M90,0V180M120,0V180M150,0V180M180,0V180M210,0V180M240,0V180M270,0V180M300,0V180M330,0V180' }));
map.addEventListener('click', activate);
map.addEventListener('keydown', event => {
  if (event.target.closest('[data-target]') && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    activate(event);
  }
});
byId('visits').addEventListener('click', activate);
byId('reset').addEventListener('click', () => select(world));
byId('lock').addEventListener('click', () => closeAtlas(true));
window.addEventListener('pagehide', event => { if (event.persisted && world) closeAtlas(false); });
new ResizeObserver(sizeMarkers).observe(map);
loadCountries().catch(() => { message.textContent = 'The world map could not load.'; });

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (unlock.disabled) return;
  const secret = password.value;
  password.value = '';
  unlock.disabled = true;
  message.textContent = 'Opening atlas…';
  try {
    const data = await openData(secret);
    await Promise.all([loadCountries(), loadRegions()]);
    const { root, index } = buildIndex(data);
    world = root;
    targets = index;
    form.hidden = true;
    byId('layout').classList.add('is-open');
    byId('visits').hidden = byId('lock').hidden = false;
    select(world, false);
    byId('title').focus({ preventScroll: true });
  } catch (error) {
    message.textContent = error.name === 'OperationError' ? 'Password didn’t match. Try again.' : error.message;
    password.focus();
  } finally {
    unlock.disabled = false;
  }
});
