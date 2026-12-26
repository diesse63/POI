/**
 * Transitous API Client
 * Client HTTP per comunicare con l'API Transitous (MOTIS 2)
 */

import {
  TRANSITOUS_API_BASE,
  TRANSITOUS_ENDPOINTS,
  STOP_SEARCH_FALLBACK_RADIUS_M,
  USER_AGENT,
  DEFAULT_TIMEOUT,
  MAX_RETRIES,
  RETRY_BASE_DELAY,
  ERROR_MESSAGES
} from "./config.js?v=20261224-2";

/**
 * Esegue una richiesta HTTP con timeout e retry automatico
 * @param {string} url - URL completo
 * @param {Object} options - Opzioni fetch
 * @param {number} timeoutMs - Timeout in millisecondi
 * @param {number} retries - Numero retry rimanenti
 * @returns {Promise<Response>} Response object
 */
async function fetchWithTimeoutAndRetry(url, options = {}, timeoutMs = DEFAULT_TIMEOUT, retries = MAX_RETRIES) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
        ...(options.headers || {})
      }
    });
    clearTimeout(timeoutId);
    return response;
  } catch (err) {
    clearTimeout(timeoutId);

    // Se è l'ultimo tentativo o errore di abort, lancia
    if (retries === 0 || err.name === 'AbortError') {
      if (err.name === 'AbortError') {
        throw new Error(ERROR_MESSAGES.timeout);
      }
      throw err;
    }

    // Backoff esponenziale
    const delay = RETRY_BASE_DELAY * (MAX_RETRIES - retries + 1);
    await new Promise(resolve => setTimeout(resolve, delay));
    console.warn(`[Transitous] Retry (${MAX_RETRIES - retries + 1}/${MAX_RETRIES}) dopo errore: ${err.message}`);
    return fetchWithTimeoutAndRetry(url, options, timeoutMs, retries - 1);
  }
}

/**
 * Costruisce l'URL completo per un endpoint Transitous
 * @param {string} endpoint - Endpoint relativo (es. "route/v1")
 * @param {Object} params - Parametri query string
 * @returns {string} URL completo
 */
function buildUrl(endpoint, params = {}) {
  const url = new URL(`${TRANSITOUS_API_BASE}${endpoint}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, String(value));
    }
  });
  return url.toString();
}

/**
 * Chiama l'endpoint di calcolo percorso Transitous
 *
 * @param {Object} params - Parametri richiesta
 * @param {Object} params.origin - { lat, lng } partenza
 * @param {Object} params.destination - { lat, lng } destinazione
 * @param {string[]} [params.modes] - Mezzi ammessi (es. ["bus", "subway", "tram", "rail"])
 * @param {string[]} [params.excludedModes] - Mezzi da escludere
 * @param {number} [params.maxTransfers] - Massimo numero cambi
 * @param {number} [params.maxWalkingDistance] - Max distanza a piedi (metri)
 * @param {boolean} [params.wheelchairAccessible] - Accessibilità sedia a rotelle
 * @param {string} [params.arrivalTime] - Ora arrivo ISO (default: now)
 * @param {string} [params.departureTime] - Ora partenza ISO (default: now)
 * @returns {Promise<Object>} Risposta Transitous parsata
 */
export async function calculateRoute({
  origin,
  destination,
  modes = ["bus", "tram", "subway", "rail"],
  excludedModes = [],
  maxTransfers,
  maxWalkingDistance,
  wheelchairAccessible = false,
  arrivalTime,
  departureTime
}) {
  // Validazione coordinate
  if (!origin || !origin.lat || !origin.lng) {
    throw new Error(ERROR_MESSAGES.missingOrigin);
  }
  if (!destination || !destination.lat || !destination.lng) {
    throw new Error(ERROR_MESSAGES.missingDestination);
  }

  const originValid = validateCoords(origin.lat, origin.lng);
  const destValid = validateCoords(destination.lat, destination.lng);

  if (!originValid || !destValid) {
    throw new Error(ERROR_MESSAGES.invalidCoordinates);
  }

  // Costruzione parametri
  const params = {
    // Formato: "lat,lon"
    fromPlace: `${origin.lat},${origin.lng}`,
    toPlace: `${destination.lat},${destination.lng}`,

    // Mezzi di trasporto
    transitModes: modes.filter(mode => mode.toLowerCase() !== "walk").map(mode => mode.toUpperCase()).join(","),
    // WALK come viaggio diretto è distinto dai tratti a piedi di accesso/uscita.
    directModes: modes.some(mode => mode.toLowerCase() === "walk") ? "WALK" : "",
    preTransitModes: "WALK",
    postTransitModes: "WALK",
    // Chiediamo geometrie dettagliate per la mappa.
    detailedLegs: "true"
  };

  // Parametri opzionali
  if (excludedModes.length > 0) {
    // Transitous supporta exclude_modes
    // L'API MOTIS v6 non usa exclude_modes: il filtro è già applicato a modes.
  }
  if (maxTransfers !== undefined) {
    params.maxTransfers = maxTransfers;
  }
  if (maxWalkingDistance !== undefined) {
    // Non esiste un parametro v6 equivalente diretto; il ranking locale gestisce
    // la preferenza per i tratti a piedi.
  }
  if (arrivalTime) {
    params.time = arrivalTime;
  }
  if (departureTime) {
    params.time = departureTime;
  }

  const url = buildUrl(TRANSITOUS_ENDPOINTS.route, params);

  console.log("[Transitous] Richiesta calcolo percorso:", url);

  try {
    const response = await fetchWithTimeoutAndRetry(url, {
      method: "GET"
    });

    if (!response.ok) {
      const status = response.status;
      let message = ERROR_MESSAGES.httpError;

      if (status === 400) {
        message = ERROR_MESSAGES.invalidResponse;
      } else if (status === 404) {
        message = ERROR_MESSAGES.noItinerary;
      } else if (status >= 500) {
        message = ERROR_MESSAGES.serviceUnavailable;
      }

      console.error(`[Transitous] Errore HTTP ${status}:`, await response.text().catch(() => ""));
      throw new Error(message);
    }

    const data = await response.json();
    // Se il motore stradale non trova connessioni, prova un raggio di
    // accesso alle fermate. Transitous stima questi tratti in linea d'aria.
    if (!data.itineraries?.length && modes.some(mode => mode.toLowerCase() !== "walk")) {
      try {
        const fallbackUrl = buildUrl(TRANSITOUS_ENDPOINTS.route, {
          ...params,
          radius: STOP_SEARCH_FALLBACK_RADIUS_M
        });
        const fallback = await fetchWithTimeoutAndRetry(fallbackUrl, { method: "GET" });
        if (fallback.ok) {
          const expanded = await fallback.json();
          if (expanded.itineraries?.length) {
            console.info("[Transitous] Itinerario trovato con raggio di recupero.");
            return expanded;
          }
        }
      } catch (error) {
        console.warn("[Transitous] Recupero con raggio non riuscito:", error);
      }
    }
    console.log("[Transitous] Risposta ricevuta:", data);
    return data;
  } catch (err) {
    if (err.message === ERROR_MESSAGES.timeout ||
        err.message === ERROR_MESSAGES.httpError ||
        err.message === ERROR_MESSAGES.invalidResponse ||
        err.message === ERROR_MESSAGES.noItinerary ||
        err.message === ERROR_MESSAGES.serviceUnavailable ||
        err.message === ERROR_MESSAGES.invalidCoordinates ||
        err.message === ERROR_MESSAGES.missingOrigin ||
        err.message === ERROR_MESSAGES.missingDestination) {
      throw err;
    }
    console.error("[Transitous] Errore imprevisto:", err);
    throw new Error(ERROR_MESSAGES.generic);
  }
}

/**
 * Valida coordinate numeriche
 */
function validateCoords(lat, lng) {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  return Number.isFinite(latNum) && Number.isFinite(lngNum) &&
         latNum >= -90 && latNum <= 90 &&
         lngNum >= -180 && lngNum <= 180;
}

/**
 * Recupera fermate vicine a una coordinata
 * Utile per validazione/suggerimento partenza/destinazione
 *
 * @param {number} lat - Latitudine
 * @param {number} lng - Longitudine
 * @param {number} [radius=500] - Raggio in metri
 * @returns {Promise<Object>} Lista fermate
 */
export async function fetchNearbyStops(lat, lng, radius = 500) {
  if (!validateCoords(lat, lng)) {
    throw new Error(ERROR_MESSAGES.invalidCoordinates);
  }

  const params = {
    point: `${lat},${lng}`,
    radius
  };

  const url = buildUrl(TRANSITOUS_ENDPOINTS.stops, params);

  try {
    const response = await fetchWithTimeoutAndRetry(url);
    if (!response.ok) throw new Error(ERROR_MESSAGES.httpError);
    return await response.json();
  } catch (err) {
    console.error("[Transitous] Errore fetchNearbyStops:", err);
    throw new Error(ERROR_MESSAGES.generic);
  }
}

/**
 * Verifica connettività al servizio Transitous
 * @returns {Promise<boolean>} true se raggiungibile
 */
export async function checkTransitousHealth() {
  try {
    const response = await fetchWithTimeoutAndRetry(
      `${TRANSITOUS_API_BASE}health`,
      { method: "GET" },
      5000, // timeout ridotto per health check
      0     // no retry per health check
    );
    return response.ok;
  } catch (e) {
    return false;
  }
}

/**
 * Classe wrapper per gestire stato e cache
 */
export class TransitousClient {
  constructor(options = {}) {
    this.timeout = options.timeout || DEFAULT_TIMEOUT;
    this.cache = new Map();
    this.cacheTTL = options.cacheTTL || 300000; // 5 minuti default
  }

  /**
   * Calcola percorso con cache opzionale
   */
  async getRoute(params, useCache = false) {
    const cacheKey = JSON.stringify(params);

    if (useCache && this.cache.has(cacheKey)) {
      const cached = this.cache.get(cacheKey);
      if (Date.now() - cached.timestamp < this.cacheTTL) {
        console.log("[Transitous] Cache hit");
        return cached.data;
      }
      this.cache.delete(cacheKey);
    }

    const data = await calculateRoute(params);

    if (useCache) {
      this.cache.set(cacheKey, { data, timestamp: Date.now() });
      // Pulizia cache vecchia
      if (this.cache.size > 50) {
        const firstKey = this.cache.keys().next().value;
        this.cache.delete(firstKey);
      }
    }

    return data;
  }

  /**
   * Pulisce la cache
   */
  clearCache() {
    this.cache.clear();
  }
}

// Esporta istanza singleton per uso comune
export const transitousClient = new TransitousClient();
