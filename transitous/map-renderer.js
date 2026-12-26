/**
 * Map Renderer
 * Renderizza i segmenti Transitous sulla mappa Leaflet con colori distintivi per tipo mezzo
 */

import { SEGMENT_STYLES, TRANSITOUS_MODE_MAP } from "./config.js";
import { fetchRoute } from "../src/api.js";

/**
 * Crea un layer Leaflet con i segmenti del percorso Transitous
 *
 * @param {L.Map} map - Mappa Leaflet istanziata
 * @param {Object[]} segmenti - Array di segmenti normalizzati
 * @param {Object} [mapState] - Stato mappa corrente
 * @returns {L.LayerGroup} Layer con tutti i segmenti
 */
export function createRouteLayer(map, segmenti = [], mapState = {}) {
  const routingLayer = window.L.layerGroup().addTo(map);

  if (!segmenti || segmenti.length === 0) return routingLayer;

  segmenti.forEach((seg, idx) => {
    drawSegment(routingLayer, seg, idx);
  });

  return routingLayer;
}

/** Disegna solo i blocchi con mezzo come rette colorate con freccia direzionale. */
export async function createVehicleBlocksLayer(map, segmenti = []) {
  const layer = window.L.layerGroup().addTo(map);
  for (const seg of segmenti) {
    const from = seg.fermata_iniziale;
    const to = seg.fermata_finale;
    if (!from || !to || from.lat == null || from.lng == null || to.lat == null || to.lng == null) continue;

    const style = SEGMENT_STYLES[seg.tipo_mezzo] || SEGMENT_STYLES.pedibus;
    const a = [Number(from.lat), Number(from.lng)];
    const b = [Number(to.lat), Number(to.lng)];

    // I tratti a piedi seguono la rete stradale/pedonale OSRM. In caso di
    // errore si mantiene il fallback schematico, come per i mezzi.
    if (seg.tipo_mezzo === "pedibus") {
      let walkingGeometry = null;
      try {
        const response = await fetchRoute(a[0], a[1], b[0], b[1], "walking");
        walkingGeometry = response?.routes?.[0]?.geometry || null;
      } catch (error) {
        console.warn("[Transitous] Routing pedonale non disponibile:", error);
      }

      if (walkingGeometry?.coordinates?.length >= 2) {
        window.L.geoJSON(walkingGeometry, {
          style: {
            color: style.color,
            weight: Math.max(3, style.weight || 4),
            opacity: 0.9,
            dashArray: style.dashArray || "8, 8"
          }
        }).bindPopup(createSegmentPopup(seg, style)).addTo(layer);
        continue;
      }
    }

    window.L.polyline([a, b], {
      color: style.color,
      weight: Math.max(4, style.weight || 4),
      opacity: 0.9,
      interactive: true
    }).bindPopup(createSegmentPopup(seg, style)).addTo(layer);

    window.L.circleMarker(a, {
      radius: 6,
      color: style.color,
      fillColor: style.color,
      fillOpacity: 1,
      weight: 2,
      interactive: false
    }).addTo(layer);

    const screenA = map.latLngToLayerPoint(a);
    const screenB = map.latLngToLayerPoint(b);
    const angle = Math.atan2(screenB.y - screenA.y, screenB.x - screenA.x) * 180 / Math.PI;
    window.L.marker(b, {
      interactive: false,
      icon: window.L.divIcon({
        className: "transitous-direction-arrow",
        html: `<span style="display:block; color:${style.color}; font-size:22px; line-height:20px; transform:rotate(${angle}deg);">➤</span>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      })
    }).addTo(layer);
  }
  return layer;
}

/**
 * Disegna un singolo segmento sulla mappa
 *
 * @param {L.LayerGroup} routingLayer - Layer routing dove disegnare
 * @param {Object} seg - Oggetto segmento normalizzato
 * @param {number} idx - Indice per z-index/univoco
 */
function getRefCoords(fermata_iniziale, fermata_finale) {
  // Restituisce le coordinate di riferimento per l'orientamento: di solito la fermata di partenza
  if (fermata_iniziale && fermata_iniziale.lat != null && fermata_iniziale.lng != null) {
    return [fermata_iniziale.lat, fermata_iniziale.lng];
  }
  if (fermata_finale && fermata_finale.lat != null && fermata_finale.lng != null) {
    return [fermata_finale.lat, fermata_finale.lng];
  }
  return null;
}

function drawSegment(routingLayer, seg, idx) {
  const { tipo_mezzo, geometria, distanza_m, durata_segmento, linea,
    fermata_iniziale, fermata_finale, numero_stazioni_metro, geometria_schematica } = seg;

  // Determina stile dal tipo mezzo
  const style = SEGMENT_STYLES[tipo_mezzo] || SEGMENT_STYLES.pedibus;

  // Costruisce l'oggetto geometria (sempre coordinate in ordine Leaflet [lat, lng])
  let geoObj = null;

  if (geometria) {
    // Passa le coordinate della fermata di partenza per orientare correttamente l'array raw
    const refCoords = getRefCoords(fermata_iniziale, fermata_finale);
    geoObj = processGeometry(geometria, refCoords ? refCoords[0] : null, refCoords ? refCoords[1] : null);
  }

  // Se non c'è geometria utilizzabile ma ci sono le fermate, crea linea schematica
  if (!geoObj && fermata_iniziale && fermata_finale) {
    const intermediate = (seg.fermate_intermedie || [])
      .filter(stop => stop && stop.lat != null && stop.lng != null)
      .map(stop => [stop.lat, stop.lng]);
    geoObj = {
      type: "LineString",
      coordinates: [
        [fermata_iniziale.lat, fermata_iniziale.lng],
        ...intermediate,
        [fermata_finale.lat, fermata_finale.lng]
      ],
      _schematic: true,
      _segmentIdx: idx
    };
  }

  if (!geoObj || !geoObj.coordinates || geoObj.coordinates.length < 2) return;

  // Crea la polyline (coordinate già in ordine Leaflet [lat, lng])
  const line = window.L.polyline(geoObj.coordinates, {
    color: style.color,
    weight: style.weight,
    opacity: style.opacity,
    dashArray: style.dashArray,
    interactive: true
  }).addTo(routingLayer);

  // Aggiungi popup al click sulla linea (non auto-aprirlo)
  if (fermata_iniziale || fermata_finale) {
    const info = createSegmentPopup(seg, style);
    if (info) {
      line.bindPopup(info, { closeButton: true, autoPan: true });
    }
  }

  // Aggiungi il flag _schematic al layer per riferimento
  line._schematic = geoObj._schematic || false;
  line._segmentType = tipo_mezzo;
  line._segmentIdx = idx;
}

/**
function orientCoords(coords, refLat, refLng) {
  // Determina l'ordine [lat,lng] o [lng,lng] confrontando la prima coordinata
  // con la fermata di riferimento: sceglie l'orientamento che pone la prima
  // geometria più vicina (a distanza di Manhattan) alla fermata di partenza.
  if (!coords || coords.length === 0) return coords;
  const p0 = coords[0];
  // Interpretazione A: [lat, lng] → distanza = |p0[0]-refLat| + |p0[1]-refLng|
  const distA = Math.abs(p0[0] - refLat) + Math.abs(p0[1] - refLng);
  // Interpretazione B: [lng, lat] → distanza = |p0[1]-refLat| + |p0[0]-refLng|
  const distB = Math.abs(p0[1] - refLat) + Math.abs(p0[0] - refLng);
  // Sceglie l'interpretazione con minore distanza
  if (distB < distA) {
    return coords.map(c => [c[1], c[0]]);
  }
  return coords.map(c => [c[0], c[1]]);
}

/**
 * Processa geometria per compatibilità
 * Restituisce coordinate in ordine Leaflet [lat, lng].
 * Accetta coordinate GeoJSON, polyline codificate o array raw.
 * Accetta parametri di riferimento refLat/refLng per orientare correttamente
 * coordinate ambigue (es. coordinate europee dove lat e lng sono entrambe < 90).
 */
function processGeometry(geometria, refLat, refLng) {
  if (!geometria) return null;

  // GeoJSON LineString: coordinates sono in [lng, lat] → convertirli in [lat, lng]
  if (geometria.type === "LineString" && Array.isArray(geometria.coordinates)) {
    return {
      type: "LineString",
      coordinates: geometria.coordinates.map(c => [c[1], c[0]]),
      _schematic: geometria._schematic || false
    };
  }

  // Polyline codificata stringa: decodifica [lng/1e5, lat/1e5] → convertirli in [lat, lng]
  if (typeof geometria === "string") {
    const decoded = decodePolyline(geometria);
    return decoded.length > 1
      ? { type: "LineString", coordinates: decoded.map(c => [c[1], c[0]]) }
      : null;
  }

  // Oggetto PolylineString: decodifica [lng/1e5, lat/1e5] → [lat, lng]
  if (geometria.type === "PolylineString" && geometria.points) {
    const decoded = decodePolyline(geometria.points);
    return decoded.length > 1
      ? { type: "LineString", coordinates: decoded.map(c => [c[1], c[0]]) }
      : null;
  }

  // Array di coordinate raw: usa orientamento basato sulla fermata di partenza
  if (Array.isArray(geometria)) {
    // Se c'è una fermata di partenza nota, usala per orientare
    if (refLat != null && refLng != null) {
      return { type: "LineString", coordinates: orientCoords(geometria, refLat, refLng) };
    }
    // Altrimenti euristica: per dati MOTIS europei default a [lat, lng]
    return {
      type: "LineString",
      coordinates: geometria.map(c => [c[0], c[1]])
    };
  }

  return null;
}

/** Decodifica una Google/encoded polyline in coordinate [lng, lat]. */
function decodePolyline(encoded) {
  const coordinates = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);

    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);

    coordinates.push([lng / 1e5, lat / 1e5]);
  }

  return coordinates;
}

/**
 * Normalizza coordinate: supporta sia [lat, lng] che [lng, lat]
 */
function geometryToLngLat(coords) {
  // MOTIS di Transitous usa tipicamente [lat, lng] nella risposta API
  // Ma i GeoJSON standards usano [lng, lat]
  // Rileviamo il formato dall'orientamento

  if (coords.length >= 2) {
    const first = coords[0];
    const second = coords[1];

    // Se latitudine assoluta è maggiore di 90, è [lng, lat] normalizzato
    // Se sembra un indice latitudine standard, manteniamo [lat, lng]
    if (typeof first === "number" && Math.abs(first) <= 180 && Math.abs(second) <= 90) {
      // Probabilmente [lat, lng], convertiamo in [lng, lat] per GeoJSON
      return [second, first];
    }
  }

  // Default: restituisci come sono (assumendo [lng, lat])
  return coords;
}

/**
 * Crea popup informativo per un segmento
 *
 * @param {Object} seg - Oggetto segmento
 * @param {Object} style - Stile segmento
 * @returns {string} HTML del popup
 */
function createSegmentPopup(seg, style) {
  const { tipo_mezzo, linea, fermata_iniziale, fermata_finale,
    durata_segmento, distanza_m, numero_stazioni_metro } = seg;

  const modeLabel = style.label || tipo_mezzo.charAt(0).toUpperCase() + tipo_mezzo.slice(1);
  const lineInfo = linea ? `Linea: ${linea}` : "";
  const durationInfo = durata_segmento > 0 ? `Durata: ${Math.round(durata_segmento / 60)} min` : "";
  const distanceInfo = distanza_m > 0 ? `Dist: ${(distanza_m / 1000).toFixed(1)} km` : "";
  const metroStations = numero_stazioni_metro > 0 ? `Stazioni metro: ${numero_stazioni_metro}` : "";

  let content = `<div style="min-width: 180px; font-family: sans-serif;">
    <div style="background: ${style.color}; color: white; padding: 8px 12px; border-radius: 6px 6px 0 0; font-weight: bold; font-size: 13px;">
      ${modeLabel}
    </div>`;

  if (lineInfo) {
    content += `<div style="padding: 6px 12px; font-size: 11px; color: #555;">${lineInfo}</div>`;
  }

  // Informazioni fermate
  let stopsInfo = "";
  if (fermata_iniziale && fermata_finale) {
    stopsInfo = `<div style="padding: 6px 12px; font-size: 11px; color: #555;">
      Da: ${fermata_iniziale.name || "Inizio"}
      A: ${fermata_finale.name || "Fine"}
    </div>`;
  }
  if (stopsInfo) content += stopsInfo;

  // Dati tecnici
  const techInfo = [];
  if (durationInfo) techInfo.push(durationInfo);
  if (distanceInfo) techInfo.push(distanceInfo);
  if (metroStations) techInfo.push(metroStations);

  if (techInfo.length > 0) {
    content += `<div style="padding: 6px 12px; font-size: 11px; color: #555; border-top: 1px solid #eee;">
      ${techInfo.join(" | ")}
    </div>`;
  }

  // Avviso se geometria schematica
  if (seg.geometria_schematica) {
    content += `<div style="padding: 6px 12px; font-size: 10px; color: #888; font-style: italic; margin-top: 4px;">
      Rappresentazione schematica
    </div>`;
  }

  content += `</div>`;

  return content;
}

/**
 * Aggiunge un marker per una fermata all'estremità di un segmento
 *
 * @param {L.Map} map - Mappa Leaflet
 * @param {Object} stop - { lat, lng, name }
 * @param {string} tipo - "start" o "end"
 * @returns {L.Marker} Marker creato
 */
export function addStopMarker(map, stop, tipo = "start") {
  if (!stop || stop.lat == null || stop.lng == null) return null;

  const label = tipo === "start" ? "▲" : "▼";
  const html = `<div style="width: 28px; height: 28px; background: white; border: 3px solid #555; border-radius: 50%; display: flex; justify-content: center; align-items: center; font-weight: bold; font-size: 12px; color: #555;">${label}</div>`;

  return window.L.marker([stop.lat, stop.lng], {
    icon: window.L.divIcon({
      className: "",
      html,
      iconSize: [30, 30],
      iconAnchor: [15, 15]
    })
  }).addTo(map);
}

/**
 * Crea un popup di scelta itinerario quando vengono mostrati 2 risultati
 *
 * @param {Object[]} itineraries - I due itinerari tra cui scegliere
 * @param {Function} onSelect - Callback quando utente sceglie
 * @returns {L.Control} Control HTML con le opzioni
 */
export function createRouteChoiceControl(itineraries, onSelect) {
  const container = document.createElement("div");
  container.style.cssText = `
    position: fixed;
    bottom: 20px;
    left: 50%;
    transform: translateX(-50%);
    background: white;
    padding: 20px;
    border-radius: 12px;
    box-shadow: 0 10px 30px rgba(0,0,0,0.3);
    z-index: 10000;
    min-width: 280px;
    font-family: sans-serif;
  `;

  if (itineraries.length === 0) {
    container.innerHTML = `<div style="text-align: center; color: #666;">Nessun itinerario disponibile</div>`;
    return container;
  }

  if (itineraries.length === 1) {
    const itin = itineraries[0];
    container.innerHTML = `
      <div style="text-align: center; margin-bottom: 15px;">
        <div style="background: var(--primary); color: white; padding: 8px 16px; border-radius: 20px; font-weight: bold; margin-bottom: 10px;">
          Seleziona itinerario (1 disponibile)
        </div>
        <button onclick="window.app.selectTransitousItinerary(0)"
                style="width:100%; padding:10px; background:#1a73e8; color:white; border:none; border-radius:8px; font-weight:700; cursor:pointer;">
          Segui questo itinerario
        </button>
      </div>
    `;
    return container;
  }

  // Due itinerari: mostrare entrambi con opzione scelta
  const itin1 = itineraries[0];
  const itin2 = itineraries[1];

  const mode1 = getMainModeLabel(itin1);
  const mode2 = getMainModeLabel(itin2);

  const diffPercent = durationDifferencePercent(itin1, itin2);

  container.innerHTML = `
    <div style="text-align: center; margin-bottom: 15px; font-size: 13px;">
      <div style="background: #f0f7ff; color: var(--primary); padding: 8px 16px; border-radius: 20px; font-weight: bold; margin-bottom: 10px;">
        Risposta Transitous: ${Math.round(diffPercent)}% diverse
      </div>
      <div style="background: #f8f9fa; padding: 8px 16px; border-radius: 12px; margin-bottom: 8px; font-size: 11px;">
        <i class="fa-solid fa-bus" style="color:#1E88E5; margin-right:4px;"></i> ${mode1}
        <span style="margin-left:10px;"><i class="fa-solid fa-subway" style="color:#9B59B6; margin-right:4px;"></i> ${mode2}</span>
      </div>
    </div>

    <button onclick="window.app.selectTransitousItinerary(0)"
            style="width:100%; padding:12px; background:#1a73e8; color:white; border:none; border-radius:8px; font-weight:700; cursor:pointer; margin-bottom:8px;">
      Segui l'itinerario 1 (più breve)
    </button>

    <button onclick="window.app.selectTransitousItinerary(1)"
            style="width:100%; padding:12px; background:#e8f0fe; color:#1a73e8; border:2px solid #1a73e8; border-radius:8px; font-weight:700; cursor:pointer; margin-bottom:8px;">
      Segui l'itinerario 2
    </button>

    ${diffPercent >= 25 ? `
      <div style="padding: 8px; background: #e8f5e9; border-radius: 8px; margin-top: 10px; font-size: 11px; color: #2e7d32;">
        ✓ Itinerario 2 è significativamente diverso (durata differente di ${Math.round(diffPercent)}%)
      </div>
    ` : `
      <div style="padding: 8px; background: #fffde7; border-radius: 8px; margin-top: 10px; font-size: 11px; color: #b09638;">
        ✓ Mostrato per completezza (differenza durata < 25%)
      </div>
    `}
  `;

  return container;
}

/**
 * Converte il main mode in label leggibile
 */
function getMainModeLabel(itinerario) {
  const mode = getMainMode(itinerario);
  if (!mode) return "Percorso";
  return mode.charAt(0).toUpperCase() + mode.slice(1);
}
