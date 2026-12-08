// Zero-GC Offline A* road router using TypedArray MinHeap and flat run-stamped state

const DEG2RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 111132.92;
const MAX_SPEED_MPS = 70 / 3.6;

let cachedGraph = null;
let graphPromise = null;

// Reusable scratch buffers allocated once per loaded graph
let gScore = null;
let distScore = null;
let parentArr = null;
let seenRun = null;
let closedRun = null;
let heapNodes = null;
let heapF = null;
let runId = 1;

function approxDistMeters(lon1, lat1, lon2, lat2, cosLat) {
  const dx = (lon2 - lon1) * 111320 * cosLat;
  const dy = (lat2 - lat1) * METERS_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

function haversineMeters(lon1, lat1, lon2, lat2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function ensureScratchBuffers(nodeCount) {
  if (gScore && gScore.length === nodeCount) return;
  gScore = new Float32Array(nodeCount);
  distScore = new Float32Array(nodeCount);
  parentArr = new Int32Array(nodeCount);
  seenRun = new Uint32Array(nodeCount);
  closedRun = new Uint32Array(nodeCount);
  heapNodes = new Uint32Array(nodeCount);
  heapF = new Float32Array(nodeCount);
}

export async function loadRoadGraph() {
  if (cachedGraph) return cachedGraph;
  if (!graphPromise) {
    graphPromise = fetch('./pk-roads.json')
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load pk-roads.json (${res.status})`);
        return res.json();
      })
      .then((data) => {
        cachedGraph = data;
        ensureScratchBuffers(data.nodes.length / 2);
        return data;
      })
      .catch((err) => {
        graphPromise = null;
        throw err;
      });
  }
  return graphPromise;
}

function findNearestNode(graph, lon, lat, requireOutgoing = false) {
  const { nodes, adj } = graph;
  const count = nodes.length / 2;
  const cosLat = Math.cos(lat * DEG2RAD);
  let bestIdx = -1;
  let bestDistSq = Infinity;

  for (let i = 0; i < count; i++) {
    if (requireOutgoing && (!adj[i] || adj[i].length === 0)) continue;
    const dx = (nodes[i * 2] - lon) * cosLat;
    const dy = nodes[i * 2 + 1] - lat;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }

  return bestIdx;
}

function runAStar(graph, startIdx, goalIdx) {
  const { nodes, adj } = graph;
  const nodeCount = nodes.length / 2;
  ensureScratchBuffers(nodeCount);

  let curRun = ++runId;
  if (curRun >= 0xfffffffe) {
    seenRun.fill(0);
    closedRun.fill(0);
    runId = 1;
    curRun = 1;
  }

  const goalLon = nodes[goalIdx * 2];
  const goalLat = nodes[goalIdx * 2 + 1];
  const cosLat = Math.cos(goalLat * DEG2RAD);

  seenRun[startIdx] = curRun;
  gScore[startIdx] = 0;
  distScore[startIdx] = 0;
  parentArr[startIdx] = -1;

  let heapSize = 0;

  const pushHeap = (node, fVal) => {
    let i = heapSize++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= fVal) break;
      heapNodes[i] = heapNodes[p];
      heapF[i] = heapF[p];
      i = p;
    }
    heapNodes[i] = node;
    heapF[i] = fVal;
  };

  const popHeap = () => {
    const topNode = heapNodes[0];
    const lastIdx = --heapSize;
    if (lastIdx > 0) {
      const lastNode = heapNodes[lastIdx];
      const lastF = heapF[lastIdx];
      let i = 0;
      const half = heapSize >> 1;
      while (i < half) {
        let child = (i << 1) + 1;
        const right = child + 1;
        if (right < heapSize && heapF[right] < heapF[child]) {
          child = right;
        }
        if (lastF <= heapF[child]) break;
        heapNodes[i] = heapNodes[child];
        heapF[i] = heapF[child];
        i = child;
      }
      heapNodes[i] = lastNode;
      heapF[i] = lastF;
    }
    return topNode;
  };

  const h0 =
    approxDistMeters(nodes[startIdx * 2], nodes[startIdx * 2 + 1], goalLon, goalLat, cosLat) /
    MAX_SPEED_MPS;
  pushHeap(startIdx, h0);

  while (heapSize > 0) {
    const u = popHeap();
    if (u === goalIdx) {
      return { distMeters: distScore[goalIdx], durationSeconds: gScore[goalIdx] };
    }
    if (closedRun[u] === curRun) continue;
    closedRun[u] = curRun;

    const edges = adj[u];
    if (!edges) continue;

    const uTime = gScore[u];
    const uDist = distScore[u];
    const len = edges.length;

    for (let i = 0; i < len; i += 3) {
      const v = edges[i];
      if (closedRun[v] === curRun) continue;

      const tentativeG = uTime + edges[i + 2];
      if (seenRun[v] !== curRun || tentativeG < gScore[v]) {
        seenRun[v] = curRun;
        gScore[v] = tentativeG;
        distScore[v] = uDist + edges[i + 1];
        parentArr[v] = u;
        const h =
          approxDistMeters(nodes[v * 2], nodes[v * 2 + 1], goalLon, goalLat, cosLat) /
          MAX_SPEED_MPS;
        pushHeap(v, tentativeG + h);
      }
    }
  }

  return null;
}

function buildResult(nodes, startIdx, endIdx, pointA, pointB, res) {
  const pathIndices = [];
  let cur = endIdx;
  while (cur !== -1) {
    pathIndices.push(cur);
    if (cur === startIdx) break;
    cur = parentArr[cur];
  }
  pathIndices.reverse();

  const coordinates = [];
  const firstNodeLon = nodes[pathIndices[0] * 2];
  const firstNodeLat = nodes[pathIndices[0] * 2 + 1];
  if (haversineMeters(pointA.lon, pointA.lat, firstNodeLon, firstNodeLat) > 12) {
    coordinates.push([pointA.lon, pointA.lat]);
  }
  for (let i = 0; i < pathIndices.length; i++) {
    const idx = pathIndices[i];
    coordinates.push([nodes[idx * 2], nodes[idx * 2 + 1]]);
  }
  const lastIdx = pathIndices[pathIndices.length - 1];
  const lastNodeLon = nodes[lastIdx * 2];
  const lastNodeLat = nodes[lastIdx * 2 + 1];
  if (haversineMeters(lastNodeLon, lastNodeLat, pointB.lon, pointB.lat) > 12) {
    coordinates.push([pointB.lon, pointB.lat]);
  }

  return {
    geometry: { type: 'LineString', coordinates },
    distanceMeters: res.distMeters,
    durationSeconds: res.durationSeconds,
    isOfflineRoad: true
  };
}

/**
 * Computes a driving route strictly along Petropavlovsk-Kamchatsky streets
 * using zero-GC A* on the local pk-roads.json graph.
 */
export async function findOfflineRoadRoute(pointA, pointB) {
  const graph = await loadRoadGraph();
  const { nodes } = graph;

  const startIdx = findNearestNode(graph, pointA.lon, pointA.lat, true);
  const goalIdx = findNearestNode(graph, pointB.lon, pointB.lat, false);

  if (startIdx < 0 || goalIdx < 0) {
    throw new Error('Дорожный граф не содержит ближайших узлов');
  }

  if (startIdx === goalIdx) {
    const coords = [
      [pointA.lon, pointA.lat],
      [nodes[startIdx * 2], nodes[startIdx * 2 + 1]],
      [pointB.lon, pointB.lat]
    ];
    const dist = Math.max(1, haversineMeters(pointA.lon, pointA.lat, pointB.lon, pointB.lat));
    return {
      geometry: { type: 'LineString', coordinates: coords },
      distanceMeters: dist,
      durationSeconds: dist / 8.33,
      isOfflineRoad: true
    };
  }

  let res = runAStar(graph, startIdx, goalIdx);
  if (!res) {
    const altGoal = findNearestNode(graph, pointB.lon, pointB.lat, true);
    if (altGoal >= 0 && altGoal !== goalIdx) {
      res = runAStar(graph, startIdx, altGoal);
      if (res) {
        return buildResult(nodes, startIdx, altGoal, pointA, pointB, res);
      }
    }
    throw new Error('Офлайн-маршрут по дорогам между выбранными точками не найден');
  }

  return buildResult(nodes, startIdx, goalIdx, pointA, pointB, res);
}
