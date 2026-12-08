// Instant 100% offline search over public/pk-places.json

let indexedPlaces = null;
let loadPromise = null;

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replaceAll('ё', 'е')
    .trim();
}

export async function loadOfflinePlaces() {
  if (indexedPlaces) return indexedPlaces;
  if (!loadPromise) {
    loadPromise = fetch('./pk-places.json')
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load pk-places.json (${res.status})`);
        return res.json();
      })
      .then((rows) => {
        indexedPlaces = rows.map(([title, category, lon, lat]) => ({
          title,
          category,
          lon,
          lat,
          norm: normalizeText(title),
          catNorm: normalizeText(category)
        }));
        return indexedPlaces;
      })
      .catch((err) => {
        loadPromise = null;
        throw err;
      });
  }
  return loadPromise;
}

/**
 * Search local Petropavlovsk-Kamchatsky index without network calls.
 */
export async function searchOfflinePlaces(query, limit = 10) {
  const q = normalizeText(query);
  if (!q) return [];

  const places = await loadOfflinePlaces();
  const prefixMatches = [];
  const wordMatches = [];
  const subMatches = [];

  const tokens = q.split(/\s+/).filter(Boolean);

  for (let i = 0; i < places.length; i++) {
    const p = places[i];
    const hay = `${p.norm} ${p.catNorm}`;

    let allMatch = true;
    for (let t = 0; t < tokens.length; t++) {
      if (!hay.includes(tokens[t])) {
        allMatch = false;
        break;
      }
    }
    if (!allMatch) continue;

    if (p.norm.startsWith(q)) {
      prefixMatches.push(p);
    } else if (p.norm.includes(` ${q}`) || p.norm.includes(`"${q}`)) {
      wordMatches.push(p);
    } else {
      subMatches.push(p);
    }

    if (prefixMatches.length >= limit) break;
  }

  return [...prefixMatches, ...wordMatches, ...subMatches]
    .slice(0, limit)
    .map((p) => ({
      title: p.title,
      subtitle: p.category,
      label: `${p.title} (${p.category})`,
      lat: p.lat,
      lon: p.lon
    }));
}
