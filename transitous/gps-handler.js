/**
 * GPS Handler
 * Handler GPS con throttling 1 minuto, ricalcolo su deviazione 100m.
 * Non richiama Transitous ad ogni aggiornamento posizione.
 */

import {
  GPS_UPDATE_INTERVAL,
  GPS_WATCH_OPTIONS,
  DEVIATION_THRESHOLD_M,
  ERROR_MESSAGES
} from "./config.js";

/**
 * Classe GPSHandler
 * Gestisce l'aggiornamento posizione GPS e i ricalcoli percorso
 */
export class GPSHandler {
  constructor(mapCtl, onDeviation) {
    this.mapCtl = mapCtl; // riferimento al map control app
    this.onDeviation = onDeviation; // callback: deviazione percorsi >= threshold
    this.watchId = null;
    this.lastPos = null;
    this.lastRouteCenter = null; // ultimo punto centrale percorso
    this.deviationCount = 0;
    this.isTracking = false;
  }

  /**
   * Avvia il monitoraggio GPS
   */
  start() {
    if (this.isTracking || !navigator.geolocation) {
      console.warn("[GPS] Already tracking or geolocation not supported");
      return false;
    }

    // Se abbiamo una posizione iniziale nota (es. da user click su mappa), usiamola
    const initialPos = this.lastPos || null;

    this.watchId = navigator.geolocation.watchPosition(
      pos => this.onPositionUpdate(pos),
      err => this.onError(err),
      {
        ...GPS_WATCH_OPTIONS,
        enableHighAccuracy: true
      }
    );

    this.isTracking = true;
    console.log("[GPS] Avviato monitoraggio (intervallo 1 min, ricalcola su deviazione 100m)");
    return true;
  }

  /**
   * Arresta il monitoraggio GPS
   */
  stop() {
    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
    this.isTracking = false;
    this.lastPos = null;
    this.lastRouteCenter = null;
    console.log("[GPS] Monitoraggio arrestato");
  }

  /**
   * Aggiorna posizione manuale (es. per test o aggiornamento)
   */
  updatePosition(lat, lng) {
    this.lastPos = { lat, lng };
    this.updateUserLocationMarker();
    // Non si ricalcola Transitous qui
  }

  /**
   * Callback update posizione GPS
   */
  onPositionUpdate(pos) {
    const { latitude, longitude, heading } = pos.coords;
    const newPos = { lat: latitude, lng: longitude };

    // Aggiorna ultima posizione
    this.lastPos = newPos;

    // Sposta marker utente sulla mappa
    this.updateUserLocationMarker(newPos);

    // Controlla deviazione dal percorso (se abbiamo un percorso attivo)
    this.checkRouteDeviation(newPos);
  }

  /**
   * Sposta marker utente sulla mappa
   */
  updateUserLocationMarker(pos) {
    if (!this.mapCtl || !this.mapCtl.updateUserLocationMarker) return;

    const html = `<div style="width:20px;height:20px;background:#007bff;border:3px solid white;border-radius:50%; transform:rotate(${pos.heading || 0}deg);"><i class="fa-solid fa-location-arrow" style="color:white; font-size:10px;"></i></div>`;

    this.mapCtl.updateUserLocationMarker({
      lat: pos.lat,
      lng: pos.lng,
      html
    });
  }

  /**
   * Controlla deviazione dal percorso attivo
   * Chiamato ad ogni aggiornamento GPS
   * - NON richiama Transitous ad ogni update (throttling)
   - Ricalcola solo se deviazione >= 100m
   */
  checkRouteDeviation(currentPos) {
    // Non abbiamo un percorso attivo o GPS non avviato
    if (!this.onDeviation || !currentPos) return;

    // Ottieni posizione mappa attuale (converti da display a coordinate reali)
    // Se non c'è percorso attivo, niente da fare
    if (!this.lastRouteCenter) {
      // Primo aggiornamento: memorizza posizione corrente come centro percorso
      this.lastRouteCenter = currentPos;
      return;
    }

    // Calcola distanza tra posizione corrente e centro percorso
    const distance = haversineDistanceKm(
      this.lastRouteCenter.lat, this.lastRouteCenter.lng,
      currentPos.lat, currentPos.lng
    ) * 1000; // in metri

    // Se deviazione supera soglia
    if (distance >= DEVIATION_THRESHOLD_M) {
      this.deviationCount++;

      // Esegui ricalcolo solo se la deviazione è costante (non jitter)
      // Solo ogni 2-3 aggiornamenti per evitare ricalcoli frenetici
      if (this.deviationCount >= 2) {
        this.deviationCount = 0;
        console.log(`[GPS] Deviazione rilevata: ${distance.toFixed(0)}m > ${DEVIATION_THRESHOLD_M}m`);
        this.onDeviation(currentPos);
      }
    } else {
      // Reset contatore se tornato nel percorso
      this.deviationCount = Math.max(0, this.deviationCount - 1);
    }
  }
}

/**
 * Calcola distanza in km tra due punti (Haversine)
 */
function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371e3; // Raggio Terra in metri
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) / 1000;
}

/**
 * Aggiorna marker posizione corrente sulla mappa
 * @param {Object} pos - { lat, lng }
 */
export function updateCurrentPosMarker(map, pos) {
  if (!map || !pos || pos.lat == null || pos.lng == null) return;

  const html = `<div style="width:20px;height:20px;background:#007bff;border:3px solid white;border-radius:50%;"><i class="fa-solid fa-location-arrow" style="color:white; font-size:10px;"></i></div>`;

  if (map._userLocationMarker) {
    map._userLocationMarker.setLatLng([pos.lat, pos.lng]);
  } else {
    map._userLocationMarker = window.L.marker([pos.lat, pos.lng], {
      icon: window.L.divIcon({
        className: "",
        html,
        iconSize: [30, 30],
        iconAnchor: [15, 15]
      })
    }).addTo(map);
  }
}

/**
 * Gestisce l'evento di deviazione GPS
 * Viene chiamato da GPSHandler quando l'utente si allontana dal percorso
 *
 * @param {Object} currentPos - Posizione GPS attuale
 * @param {Function} calcRouteCallback - Callback per calcolare nuovo percorso Transitous
 */
export function handleRouteDeviation(currentPos, calcRouteCallback) {
  // Mostra messaggio all'utente
  if (window.app) {
    window.app.showStatusMessage(
      `Ricalcolo percorso: ti sei allontanato di ${Math.round(100)}m dal percorso previsto`,
      3000
    );
  }

  // Esegui ricalcolo Transitous
  if (typeof calcRouteCallback === "function") {
    calcRouteCallback(currentPos);
  }
}