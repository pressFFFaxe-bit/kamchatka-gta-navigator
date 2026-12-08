import fs from 'node:fs';
import path from 'node:path';

const BBOX = '52.95,158.53,53.13,158.76';
const OVERPASS_ENDPOINTS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];

const QUERY = `
[out:json][timeout:90];
(
  way["highway"]["name"](${BBOX});
  node["highway"="bus_stop"]["name"](${BBOX});
  node["public_transport"="platform"]["name"](${BBOX});
  nwr["amenity"~"^(fuel|pharmacy|bank|hospital|clinic|school|university|cafe|restaurant|fast_food|car_repair|car_wash)$"]["name"](${BBOX});
  nwr["shop"]["name"](${BBOX});
  nwr["place"]["name"](${BBOX});
  node["natural"="peak"]["name"](${BBOX});
  nwr["tourism"]["name"](${BBOX});
);
out center tags;
`.trim();

function round5(n) {
  return Math.round(n * 1e5) / 1e5;
}

function classifyPlace(tags, type) {
  if (tags.place) return 'Район / ориентир';
  if (tags.natural === 'peak') return 'Сопка / вершина';
  if (tags.highway === 'bus_stop' || tags.public_transport === 'platform') return 'Остановка';
  if (tags.highway && type === 'way') return 'Улица';
  if (tags.amenity === 'fuel') return 'АЗС';
  if (tags.amenity === 'car_repair' || tags.amenity === 'car_wash') return 'Автосервис / мойка';
  if (tags.amenity === 'cafe' || tags.amenity === 'restaurant' || tags.amenity === 'fast_food') {
    return 'Кафе / ресторан';
  }
  if (tags.amenity === 'pharmacy' || tags.amenity === 'hospital' || tags.amenity === 'clinic') {
    return 'Медицина / аптека';
  }
  if (tags.amenity === 'bank') return 'Банк';
  if (tags.amenity === 'school' || tags.amenity === 'university') return 'Образование';
  if (tags.shop) return 'Магазин';
  if (tags.tourism) return 'Достопримечательность';
  return 'Место';
}

async function fetchOverpass() {
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Fetching OSM places from ${url}...`);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          Accept: 'application/json, text/plain, */*',
          'User-Agent': 'KamchatkaGTANavigator/1.0'
        },
        body: `data=${encodeURIComponent(QUERY)}`
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      console.warn(`Failed ${url}:`, err.message);
    }
  }
  throw new Error('All Overpass endpoints failed');
}

async function main() {
  const data = await fetchOverpass();
  const streetBuckets = new Map();
  const pois = [];
  const seenPoi = new Set();

  for (const el of data.elements || []) {
    const tags = el.tags || {};
    const name = (tags['name:ru'] || tags.name || '').trim();
    if (!name) continue;

    const lat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
    const lon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;

    const category = classifyPlace(tags, el.type);

    if (category === 'Улица') {
      const key = name.toLowerCase();
      if (!streetBuckets.has(key)) {
        streetBuckets.set(key, { name, category, sumLon: 0, sumLat: 0, count: 0 });
      }
      const b = streetBuckets.get(key);
      b.sumLon += lon;
      b.sumLat += lat;
      b.count += 1;
    } else {
      const dedupeKey = `${name.toLowerCase()}|${category}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
      if (seenPoi.has(dedupeKey)) continue;
      seenPoi.add(dedupeKey);
      pois.push([name, category, round5(lon), round5(lat)]);
    }
  }

  const records = [];
  for (const b of streetBuckets.values()) {
    records.push([
      b.name,
      b.category,
      round5(b.sumLon / b.count),
      round5(b.sumLat / b.count)
    ]);
  }
  for (const p of pois) {
    records.push(p);
  }

  // Sort alphabetically for deterministic compact output
  records.sort((a, b) => a[0].localeCompare(b[0], 'ru'));

  const outPath = path.resolve('public', 'pk-places.json');
  const json = JSON.stringify(records);
  fs.writeFileSync(outPath, json, 'utf8');
  const sizeKb = (Buffer.byteLength(json, 'utf8') / 1024).toFixed(1);
  console.log(`Saved ${outPath}: ${records.length} places (${streetBuckets.size} streets, ${pois.length} POIs), ${sizeKb} KB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
