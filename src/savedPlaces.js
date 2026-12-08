// LocalStorage persistence and GeoJSON conversion for personal GTA SA Saved Blips

const SAVED_PLACES_KEY = 'pk_saved_places';

export const SAVED_ICON_META = {
  home: { label: 'Дом / Сейв', short: 'ДОМ' },
  garage: { label: 'Гараж / Ремонт', short: 'ГАРАЖ' },
  fuel: { label: 'АЗС', short: 'АЗС' },
  work: { label: 'Работа', short: 'РАБОТА' },
  pin: { label: 'Точка', short: 'ТОЧКА' }
};

export function loadSavedPlaces() {
  try {
    const raw = localStorage.getItem(SAVED_PLACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) =>
        item &&
        typeof item.name === 'string' &&
        typeof item.lat === 'number' &&
        typeof item.lon === 'number'
    );
  } catch {
    return [];
  }
}

function persistSavedPlaces(places) {
  try {
    localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify(places));
  } catch {
    // Ignore storage errors
  }
}

export function addSavedPlace({ name, icon = 'pin', lat, lon }) {
  const places = loadSavedPlaces();
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || 'Сохранённая точка',
    icon: SAVED_ICON_META[icon] ? icon : 'pin',
    lat,
    lon
  };
  places.unshift(entry);
  persistSavedPlaces(places);
  return places;
}

export function removeSavedPlace(id) {
  const places = loadSavedPlaces().filter((p) => p.id !== id);
  persistSavedPlaces(places);
  return places;
}

export function savedPlacesToGeoJson(places) {
  return {
    type: 'FeatureCollection',
    features: places.map((p) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [p.lon, p.lat]
      },
      properties: {
        id: p.id,
        name: p.name,
        icon: p.icon,
        sprite: `saved-${p.icon}`
      }
    }))
  };
}
