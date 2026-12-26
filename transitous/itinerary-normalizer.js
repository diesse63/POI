/**
 * Itinerary Normalizer
 * Normalizza le risposte Transitous/MOTIS 2 in un formato interno uniforme
 */

import {
  TRANSITOUS_MODE_MAP,
  ERROR_MESSAGES
} from "./config.js";

/**
 * Normalizza la risposta completa Transitous in un array di itinerari
 *
 * @param {Object} response - Risposta grezza da Transitous API
 * @returns {Object[]} Array di itinerari normalizzati
 */
export function normalizeItineraryResponse(response, { includeDirect = false } = {}) {
  if (!response) {
    throw new Error(ERROR_MESSAGES.invalidResponse);
  }

  // MOTIS 2 response format: { content: [{ route: [...legs], startTime, endTime, ... }] }
  // oppure direct format: { itineraries: [...] }
  // Supportiamo più formati possibili per robustezza

  let rawItineraries = [];

  if (Array.isArray(response)) {
    // Risposta direttamente un array
    rawItineraries = response;
  } else if (response.content && Array.isArray(response.content)) {
    // Formato MOTIS 2 standard
    rawItineraries = response.content;
  } else if (response.itineraries && Array.isArray(response.itineraries))        {
    // Formato alternativo
    rawItineraries = response.itineraries;
  } else if (response.plan && Array.isArray(response.plan.itineraries)) {
    // Formato OpenTripPlanner-like (fallback)
    rawItineraries = response.plan.itineraries;
  } else if (response.routes && Array.isArray(response.routes)) {
    // Formato OSRM-like (fallback)
    rawItineraries = response.routes.map(r => ({ ...r, _osrmFormat: true }));
  } else if (response.journeys && Array.isArray(response.journeys)) {
    // MOTIS v6 /plan
    rawItineraries = response.journeys;
  } else {
    throw new Error(ERROR_MESSAGES.noItinerary);
  }

  if (includeDirect && Array.isArray(response.direct)) {
    rawItineraries = [...rawItineraries, ...response.direct];
  }

  if (rawItineraries.length === 0) {
    throw new Error(ERROR_MESSAGES.noItinerary);
  }

  // Normalizza ogni itinerario
  const normalized = rawItineraries.map(normalizeSingleItinerary)
    .filter(it => it !== null);

  if (normalized.length === 0) {
    throw new Error(ERROR_MESSAGES.noItinerary);
  }

  return normalized;
}

/**
 * Normalizza un singolo itinerario dalla risposta Transitous
 *
 * @param {Object} raw - Itinerario grezzo
 * @returns {Object|null} Itinerario normalizzato o null se non valido
 */
function normalizeSingleItinerary(raw) {
  if (!raw) return null;

  try {
    // Estrazione delle "legs" (segmenti) del percorso
    const legs = extractLegs(raw);

    if (legs.length === 0) return null;

    // Durata totale (secondi)
    const totalDuration = extractTotalDuration(raw, legs);

    // Durata camminata totale (secondi)
    const totalWalking = legs
      .filter(l => l.tipo_mezzo === "pedibus")
      .reduce((sum, l) => sum + (l.durata_segmento || 0), 0);

    // Numero cambi (numero di "leg" con mezzo - 1)
    const transportLegs = legs.filter(l => l.tipo_mezzo !== "pedibus");
    const changes = Math.max(0, transportLegs.length - 1);
    // Ogni segmento di trasporto comporta una salita e una discesa.
    const soste = transportLegs.length * 2;

    // Stazioni metro totali (somma per tutti i segmenti metro)
    const metroStations = legs
      .filter(l => l.tipo_mezzo === "metro")
      .reduce((sum, l) => sum + (l.numero_stazioni_metro || 0), 0);

    return {
      // Identificativo univoco (hash del contenuto)
      id: generateItineraryId(raw),

      // Durata totale in secondi
      durata_totale: totalDuration,

      // Tempo residuo (calcolato al momento della visualizzazione)
      tempo_residuo: totalDuration,

      // Metadati
      start_time: raw.startTime || raw.departureTime || null,
      end_time: raw.endTime || raw.arrivalTime || null,

      // Array di segmenti
      segmenti: legs,

      // Numero di cambi tra mezzi
      cambi: changes,
      soste,

      // Numero totale stazioni metro attraversate
      stazioni_metro: metroStations,

      // Distanza totale a piedi (secondi)
      tempo_a_piedi: totalWalking,

      // Distanza totale a piedi in metri (se disponibile)
      distanza_a_piedi: legs
        .filter(l => l.tipo_mezzo === "pedibus")
        .reduce((sum, l) => sum + (l.distanza_m || 0), 0),

      // Flag: contiene geometria reale?
      has_geometry: legs.some(l => l.geometria !== null),

      // Distanza totale in metri (se disponibile)
      distanza_totale_m: extractTotalDistance(raw, legs),

      // Response grezza (per debug)
      _raw: raw
    };
  } catch (e) {
    console.warn("[Transitous] Errore normalizzazione itinerario:", e);
    return null;
  }
}

/**
 * Estrae le legs (segmenti) da un itinerario grezzo
 * Supporta diversi formati risposta
 */
function extractLegs(raw) {
  // Formato MOTIS 2: itinerario ha "legs" o "route" array
  let rawLegs = null;

  if (raw.legs && Array.isArray(raw.legs)) {
    rawLegs = raw.legs;
  } else if (raw.route && Array.isArray(raw.route)) {
    rawLegs = raw.route;
  } else if (Array.isArray(raw)) {
    rawLegs = raw;
  }

  if (!rawLegs || rawLegs.length === 0) return [];

  return rawLegs.map(normalizeLeg).filter(l => l !== null);
}

/**
 * Normalizza una singola leg (segmento) in formato interno
 */
function normalizeLeg(leg) {
  if (!leg) return null;

  try {
    // Estrazione tipo mezzo
    const mode = leg.mode || leg.transport_mode || leg.type ||
                 leg.routeType || "walk";

    const tipo_mezzo = mapModeToItalian(mode, leg);

    // Fermate iniziali e finali
    const from = extractStop(leg.from || leg.origin || leg.start || {});
    const to = extractStop(leg.to || leg.destination || leg.end || {});

    // Durata segmento
    const durata_segmento = extractLegDuration(leg);

    // Nome linea
    // I metadati route/line possono essere presenti anche sulle legs a piedi
    // (es. "FB"), ma non rappresentano un mezzo utilizzabile dall'utente.
    const linea = (tipo_mezzo === "pedibus" || tipo_mezzo === "treno")
      ? null
      : extractLineName(leg);

    // Geometria
    const geometria = extractGeometry(leg);

    // Numero stazioni metro (per segmenti metro)
    const numero_stazioni_metro = tipo_mezzo === "metro"
      ? countMetroStations(leg, from, to)
      : 0;
    const fermate_intermedie = extractIntermediateStops(leg);
    const stazioni_intermedie = tipo_mezzo === "metro"
      ? fermate_intermedie.map(stop => stop.name).filter(Boolean)
      : [];

    // Distanza (se disponibile)
    const distanza_m = Number(leg.distance) || 0;

    return {
      // Tipo mezzo: "pedibus", "autobus", "tram", "metro", "treno"
      tipo_mezzo,

      // Nome/numero linea (es. "64", "Linea A")
      linea,

      // Fermata iniziale
      fermata_iniziale: from,

      // Fermata finale
      fermata_finale: to,

      // Numero stazioni metro (0 se non metro)
      numero_stazioni_metro,
      stazioni_intermedie,
      fermate_intermedie,

      // Durata segmento (secondi)
      durata_segmento,

      // Distanza in metri
      distanza_m,

      // Geometria (GeoJSON LineString) o null
      geometria,

      // Flag: geometria schematica (non reale)?
      geometria_schematica: geometria !== null && !leg.legGeometry?.coordinates,

      // Metadati aggiuntivi
      operator: leg.operator || null,
      headsign: tipo_mezzo === "pedibus" ? null : (leg.headsign || leg.direction || null),
      realtime: leg.realtime || false,
      departure_time: leg.departureTime || leg.startTime || null,
      arrival_time: leg.arrivalTime || leg.endTime || null
    };
  } catch (e) {
    console.warn("[Transitous] Errore normalizzazione leg:", e);
    return null;
  }
}

function extractIntermediateStops(leg) {
  const raw = Array.isArray(leg.intermediateStops)
    ? leg.intermediateStops
    : Array.isArray(leg.stops)
      ? leg.stops.slice(1, -1)
      : [];

  return raw.map(stop => typeof stop === "string"
    ? { name: stop, lat: null, lng: null }
    : extractStop(stop)
  ).filter(Boolean);
}

/**
 * Mappa il tipo mezzo Transitous/MOTIS al tipo italiano interno
 */
function mapModeToItalian(mode, leg) {
  const modeLower = String(mode).toLowerCase();
  const lineCode = String(
    leg?.routeShortName || leg?.route?.shortName || leg?.lineLabel || leg?.shortName || ""
  ).trim().toLowerCase();

  // Alcune risposte Transitous espongono direttamente il codice della
  // categoria/linea ferroviaria invece di "rail" o "train".
  if (["reg", "ic", "icn", "intercity", "regionale", "regional", "fr", "fb", "fa", "frecciarossa", "frecciargento", "frecciabianca", "ter", "re"]
      .some(code => modeLower === code || lineCode === code)) {
    return "treno";
  }

  // 1. Mappa diretta
  if (TRANSITOUS_MODE_MAP[modeLower]) {
    return TRANSITOUS_MODE_MAP[modeLower];
  }

  // 2. Fallback tramite operator/network info
  if (leg?.operator?.name || leg?.routeShortName || leg?.network) {
    const name = String(leg.operator?.name || leg.network || "").toLowerCase();
    if (name.includes("metro") || name.includes("subway")) return "metro";
    if (name.includes("tram")) return "tram";
    if (name.includes("bus")) return "autobus";
    if (name.includes("train") || name.includes("rail") ||
        name.includes("tren") || name.includes("reg") ||
        name.includes("icn") || name.includes("intercity")) return "treno";
  }

  // 3. Fallback default: walking
  return "pedibus";
}

/**
 * Estrae info fermata da oggetto stop
 */
function extractStop(stopObj) {
  if (!stopObj) return null;

  const source = stopObj.stop || stopObj.place || stopObj.stopPoint || stopObj;

  const lat = Number(source.lat ?? source.latitude ?? source.y ?? stopObj.lat ?? stopObj.latitude ?? stopObj.y);
  const lng = Number(source.lng ?? source.lon ?? source.longitude ?? source.x ?? stopObj.lng ?? stopObj.lon ?? stopObj.longitude ?? stopObj.x);

  return {
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    name: source.name || source.stop_name || source.title || stopObj.name || stopObj.stop_name || stopObj.title || "Fermata",
    id: source.id || source.stopId || stopObj.id || stopObj.stopId || null
  };
}

/**
 * Estrae durata da una leg (secondi)
 */
function extractLegDuration(leg) {
  // Formati possibili: duration in secondi, o startTime/endTime epoch
  if (leg.duration && Number.isFinite(Number(leg.duration))) {
    return Number(leg.duration);
  }

  // Calcolo da startTime/endTime (epoch millisecondi o secondi)
  const start = Number(leg.startTime || leg.departureTime);
  const end = Number(leg.endTime || leg.arrivalTime);

  if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
    return Math.round((end - start) / 1000);
  }

  return 0;
}

/**
 * Estrae il nome della linea
 */
function extractLineName(leg) {
  const lineName = leg.routeShortName ||
         leg.route?.shortName ||
         leg.lineLabel ||
         leg.shortName ||
         leg.route?.label ||
         leg.name ||
         null;

  // Transitous identifica le metro romane come MEA/MEB1; nell'interfaccia
  // vogliamo mostrare la sigla comprensibile all'utente: A/B.
  const mode = String(leg.mode || leg.transport_mode || leg.type || leg.routeType || '').toLowerCase();
  if ((mode === 'subway' || mode === 'metro') && typeof lineName === 'string') {
    const romaMetro = lineName.trim().match(/^ME([AB])\d*$/i);
    if (romaMetro) return romaMetro[1].toUpperCase();
  }

  return lineName;
}

/**
 * Estrae la geometria da una leg
 * Restituisce GeoJSON LineString coordinates o null
 */
function extractGeometry(leg) {
  // Formato 1: legGeometry { points: "encoded polyline", length: n }
  if (leg.legGeometry?.points) {
    // Polyline codificata - per semplicità restituiamo null e usiamo
    // schematic between stops, ma documentiamo che è disponibile
    // Nota: la decodifica polyline è implementata in map-renderer.js
    return { type: "PolylineString", points: leg.legGeometry.points };
  }

  // Formato 2: geometry GeoJSON diretto
  if (leg.geometry?.type === "LineString" && leg.geometry.coordinates) {
    return { type: "LineString", coordinates: leg.geometry.coordinates };
  }

  // Formato 3: points array di [lat,lng] o {lat,lng}
  if (Array.isArray(leg.points) && leg.points.length > 1) {
    const coords = leg.points.map(p =>
      Array.isArray(p) ? [p[0], p[1]] : [p.lat, p.lng]
    );
    return { type: "LineString", coordinates: coords };
  }

  // Nessuna geometria disponibile
  return null;
}

/**
 * Conta le stazioni metro attraversate in una leg metro
 * Usa intermediateStops se disponibile, altrimenti stima dalla geometria
 */
function countMetroStations(leg, from, to) {
  // 1. intermediateStops esplicito
  if (leg.intermediateStops && Number.isFinite(Number(leg.intermediateStops))) {
    return Number(leg.intermediateStops);
  }

  // 2. Array di stops intermedi
  if (Array.isArray(leg.intermediateStops)) {
    return leg.intermediateStops.length;
  }

  // 3. Array intermediateStops array (MOTIS format: stops array)
  if (leg.intermediateStops?.length !== undefined && !Array.isArray(leg.intermediateStops)) {
    // formato numerico strano, skip
  } else if (Array.isArray(leg.stops)) {
    // stops array include from + intermediates + to
    return Math.max(0, leg.stops.length - 2);
  }

  // 4. Stima dalla geometria (approssimazione: 1 stazione ogni 800m)
  if (leg.distanza_m > 0) {
    return Math.max(1, Math.round(leg.distanza_m / 800));
  }

  // Fallback: 1 stazione minima
  return from && to ? 1 : 0;
}

/**
 * Estrae durata totale itinerario (secondi)
 */
function extractTotalDuration(raw, legs) {
  // Priorità 1: campo diretto
  if (raw.duration && Number.isFinite(Number(raw.duration))) {
    // Se in millisecondi, converte
    const d = Number(raw.duration);
    return d > 100000 ? Math.round(d / 1000) : d;
  }

  // Priorità 2: startTime/endTime
  const start = Number(raw.startTime || raw.departureTime);
  const end = Number(raw.endTime || raw.arrivalTime);

  if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
    return Math.round((end - start) / 1000);
  }

  // Priorità 3: somma durate legs
  return legs.reduce((sum, l) => sum + (l.durata_segmento || 0), 0);
}

/**
 * Estrae distanza totale in metri
 */
function extractTotalDistance(raw, legs) {
  if (raw.distance && Number.isFinite(Number(raw.distance))) {
    return Number(raw.distance);
  }
  return legs.reduce((sum, l) => sum + (l.distanza_m || 0), 0);
}

/**
 * Genera un ID univoco per itinerario basato sul contenuto
 */
function generateItineraryId(raw) {
  try {
    const str = JSON.stringify(raw);
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i);
      hash |= 0;
    }
    return `it_${Math.abs(hash).toString(36)}`;
  } catch (e) {
    return `it_${Date.now()}`;
  }
}

/**
 * Calcola il tempo residuo all'arrivo
 * tempo_residuo = tempo_arrivo_previsto - adesso
 *
 * @param {Object} itinerario - Itinerario normalizzato
 * @returns {number} Secondi rimanenti
 */
export function calculateRemainingTime(itinerario, now = Date.now()) {
  if (!itinerario?.end_time) {
    return itinerario?.durata_totale || 0;
  }

  const arrivalMs = Number(itinerario.end_time);
  if (!Number.isFinite(arrivalMs)) {
    return itinerario?.durata_totale || 0;
  }

  const remainingSec = Math.round((arrivalMs - now) / 1000);
  return Math.max(0, remainingSec);
}

/**
 * Costruisce una geometria schematica (linea retta) tra due punti
 * Usata quando Transitous non fornisce geometria reale
 *
 * @param {Object} from - { lat, lng }
 * @param {Object} to - { lat, lng }
 * @returns {Object} GeoJSON LineString
 */
export function buildSchematicGeometry(from, to) {
  if (!from || !to || from.lat == null || to.lat == null) return null;
  return {
    type: "LineString",
    coordinates: [
      [from.lng, from.lat],
      [to.lng, to.lat]
    ],
    _schematic: true
  };
}
