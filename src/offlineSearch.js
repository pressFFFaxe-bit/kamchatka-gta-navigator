// Instant 100% offline search over public/pk-places.json with category ranking

let indexedPlaces = null;
let loadPromise = null;

const CATEGORY_PRIORITY = {
  'Район / ориентир': 1,
  Улица: 2,
  'Сопка / вершина': 3,
  АЗС: 4,
  Остановка: 5,
  'Достопримечательность': 6,
  'Автосервис / мойка': 7,
  'Кафе / ресторан': 8,
  'Медицина / аптека': 9,
  Магазин: 10
};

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
          catNorm: normalizeText(category),
          priority: CATEGORY_PRIORITY[category] || 12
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
  const matches = [];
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

    let matchRank = 3;
    if (p.norm === q) matchRank = 0;
    else if (p.norm.startsWith(q)) matchRank = 1;
    else if (p.norm.includes(` ${q}`) || p.norm.includes(`"${q}`)) matchRank = 2;

    matches.push({ place: p, matchRank });
  }

  matches.sort((a, b) => {
    if (a.matchRank !== b.matchRank) return a.matchRank - b.matchRank;
    if (a.place.priority !== b.place.priority) return a.place.priority - b.place.priority;
    return a.place.title.length - b.place.title.length;
  });

  return matches.slice(0, limit).map(({ place: p }) => ({
    title: p.title,
    subtitle: p.category,
    label: `${p.title} (${p.category})`,
    lat: p.lat,
    lon: p.lon
  }));
}
