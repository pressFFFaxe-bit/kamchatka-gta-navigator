// Offline Turn-by-Turn maneuver extraction and live guidance from route geometry

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const TURN_ANGLE_THRESHOLD = 35;
const MIN_TURN_SPACING_METERS = 35;
const WINDOW_METERS = 28;

function haversineMeters([lon1, lat1], [lon2, lat2]) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDeg([lon1, lat1], [lon2, lat2]) {
  const phi1 = lat1 * DEG2RAD;
  const phi2 = lat2 * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * RAD2DEG) + 360) % 360;
}

function pointAtDistance(coords, cumDist, targetDist) {
  const n = coords.length;
  if (targetDist <= 0) return coords[0];
  if (targetDist >= cumDist[n - 1]) return coords[n - 1];

  let lo = 0;
  let hi = n - 2;
  let idx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cumDist[mid] <= targetDist) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const segLen = cumDist[idx + 1] - cumDist[idx];
  const f = segLen > 0 ? (targetDist - cumDist[idx]) / segLen : 0;
  return [
    coords[idx][0] + (coords[idx + 1][0] - coords[idx][0]) * f,
    coords[idx][1] + (coords[idx + 1][1] - coords[idx][1]) * f
  ];
}

/**
 * Extracts turn maneuvers (left, right, uturn, finish) where bearing delta > 35°.
 */
export function extractRouteManeuvers(coordinates) {
  if (!coordinates || coordinates.length < 2) {
    return { cumDist: new Float64Array(0), totalMeters: 0, maneuvers: [] };
  }

  const cumDist = new Float64Array(coordinates.length);
  for (let i = 1; i < coordinates.length; i++) {
    cumDist[i] = cumDist[i - 1] + haversineMeters(coordinates[i - 1], coordinates[i]);
  }
  const totalMeters = cumDist[coordinates.length - 1];
  const maneuvers = [];
  let lastTurnDist = -Infinity;

  for (let i = 1; i < coordinates.length - 1; i++) {
    const d = cumDist[i];
    if (d < 20 || totalMeters - d < 25) continue;
    if (d - lastTurnDist < MIN_TURN_SPACING_METERS) continue;

    const pBack = pointAtDistance(coordinates, cumDist, Math.max(0, d - WINDOW_METERS));
    const pCur = coordinates[i];
    const pAhead = pointAtDistance(coordinates, cumDist, Math.min(totalMeters, d + WINDOW_METERS));

    if (haversineMeters(pBack, pCur) < 5 || haversineMeters(pCur, pAhead) < 5) continue;

    const bIn = bearingDeg(pBack, pCur);
    const bOut = bearingDeg(pCur, pAhead);
    const diff = ((bOut - bIn + 540) % 360) - 180;
    const absDiff = Math.abs(diff);

    if (absDiff > TURN_ANGLE_THRESHOLD) {
      let type = diff < 0 ? 'left' : 'right';
      let label = diff < 0 ? 'ПОВОРОТ НАЛЕВО' : 'ПОВОРОТ НАПРАВО';
      if (absDiff >= 145) {
        type = 'uturn';
        label = 'РАЗВОРОТ';
      }
      maneuvers.push({
        type,
        label,
        distFromStart: d,
        coord: pCur,
        announced100m: false
      });
      lastTurnDist = d;
    }
  }

  maneuvers.push({
    type: 'finish',
    label: 'ПУНКТ НАЗНАЧЕНИЯ',
    distFromStart: totalMeters,
    coord: coordinates[coordinates.length - 1],
    announced100m: false
  });

  return { cumDist, totalMeters, maneuvers };
}

/**
 * Projects player position onto the nearest route segment and computes
 * continuous distance along the route to the next upcoming maneuver.
 */
export function computeTurnGuidance(playerCoord, routeProfile) {
  const { coordinates, cumDist, totalMeters, maneuvers } = routeProfile;
  if (!coordinates || coordinates.length < 2 || !maneuvers?.length) return null;

  const refLatRad = playerCoord[1] * DEG2RAD;
  const metersPerDegLat = 111132.92;
  const metersPerDegLon = 111320 * Math.cos(refLatRad);
  const px = playerCoord[0] * metersPerDegLon;
  const py = playerCoord[1] * metersPerDegLat;

  let bestDistSq = Infinity;
  let traveled = 0;

  for (let i = 0; i < coordinates.length - 1; i++) {
    const ax = coordinates[i][0] * metersPerDegLon;
    const ay = coordinates[i][1] * metersPerDegLat;
    const bx = coordinates[i + 1][0] * metersPerDegLon;
    const by = coordinates[i + 1][1] * metersPerDegLat;

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;

    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    }

    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const dSq = (px - cx) ** 2 + (py - cy) ** 2;

    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      const segLen = cumDist[i + 1] - cumDist[i];
      traveled = cumDist[i] + segLen * t;
    }
  }

  // Find first maneuver ahead (passing a turn once within 12m past it)
  let nextIdx = maneuvers.length - 1;
  for (let i = 0; i < maneuvers.length; i++) {
    if (maneuvers[i].distFromStart > traveled + 8) {
      nextIdx = i;
      break;
    }
  }

  const next = maneuvers[nextIdx];
  const distToTurn = Math.max(0, next.distFromStart - traveled);
  const remainingTotal = Math.max(0, totalMeters - traveled);

  // If next turn is over 1.2 km away (and not finish), preview straight arrow
  const displayType =
    next.type !== 'finish' && distToTurn > 1200 ? 'straight' : next.type;
  const displayLabel =
    displayType === 'straight' ? 'ДВИГАЙТЕСЬ ПРЯМО' : next.label;

  return {
    type: displayType,
    rawType: next.type,
    label: displayLabel,
    distToTurn,
    remainingTotal,
    maneuverRef: next
  };
}

export function formatTurnDistance(meters) {
  if (meters < 1000) {
    const rounded = Math.max(10, Math.round(meters / 10) * 10);
    return `ЧЕРЕЗ ${rounded} М`;
  }
  return `ЧЕРЕЗ ${(meters / 1000).toFixed(1)} КМ`;
}

export function getManeuverSvg(type) {
  switch (type) {
    case 'left':
      return `<svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true">
        <path d="M24 31V17c0-2.2-1.8-4-4-4H11" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
        <polyline points="16,7 9,13 16,19" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    case 'right':
      return `<svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true">
        <path d="M12 31V17c0-2.2 1.8-4 4-4h9" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
        <polyline points="20,7 27,13 20,19" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    case 'uturn':
      return `<svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true">
        <path d="M25 30V14a7 7 0 0 0-14 0v10" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
        <polyline points="6,19 11,26 16,19" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    case 'finish':
      return `<svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true">
        <circle cx="18" cy="18" r="10" fill="none" stroke="currentColor" stroke-width="3.5"/>
        <circle cx="18" cy="18" r="4" fill="currentColor"/>
      </svg>`;
    case 'straight':
    default:
      return `<svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true">
        <line x1="18" y1="31" x2="18" y2="8" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
        <polyline points="11,14 18,7 25,14" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
  }
}
