/**
 * Transitous Configuration Module
 * Configurazione centralizzata per il modulo Trasporto Pubblico
 */

// ============================================================================
// ENDPOINT E API
// ============================================================================

/**
 * Endpoint base Transitous API pubblica MOTIS 2
 * Non richiede chiave API per uso base
 */
export const TRANSITOUS_API_BASE = "https://api.transitous.org/api/";

/**
 * Endpoint specifici per calcolo percorsi
 * Vedi documentazione Transitous: https://github.com/transitous/transitous
 */
export const TRANSITOUS_ENDPOINTS = {
  // Route planning endpoint (MOTIS 2)
  // MOTIS 2 stable journey planning endpoint (Transitous currently exposes v6)
  route: "v6/plan",
  // Alternative: could be used for isochrones, nearby stops, etc.
  nearby: "nearby/v1",
  stops: "v6/map/stops"
};

// Recupero generale quando il calcolo standard non trova itinerari.
export const STOP_SEARCH_FALLBACK_RADIUS_M = 1500;

/**
 * User-Agent identificativo dell'applicazione
 * Formato: NomeApp/Versione (URL/Contatto)
 */
export const USER_AGENT = "POI-Manager/1.0 (https://github.com/diesse63/POI/issues)";

// ============================================================================
// TIMEOUT E RETRY
// ============================================================================

/**
 * Timeout predefinito per richieste HTTP (millisecondi)
 */
export const DEFAULT_TIMEOUT = 15000;

/**
 * Numero massimo di retry per richieste fallite
 */
export const MAX_RETRIES = 2;

/**
 * Delay base per backoff esponenziale (millisecondi)
 */
export const RETRY_BASE_DELAY = 500;

// ============================================================================
// GPS E AGGIORNAMENTO POSIZIONE
// ============================================================================

/**
 * Intervallo aggiornamento GPS (millisecondi) = 1 minuto
 * Come da vincolo: "Il GPS deve aggiornare la posizione ogni minuto"
 */
export const GPS_UPDATE_INTERVAL = 60000;

/**
 * Soglia di deviazione per scatenare ricalcolo percorso (metri)
 * Come da vincolo: "Usa come soglia iniziale una deviazione di 100 metri"
 */
export const DEVIATION_THRESHOLD_M = 100;

/**
 * Opzioni navigator.geolocation.watchPosition
 */
export const GPS_WATCH_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 10000,
  maximumAge: 30000 // Accetta posizione fino a 30s vecchia per evitare request eccessivi
};

// ============================================================================
// ITINERARI E VISUALIZZAZIONE
// ============================================================================

/**
 * Massimo numero di itinerari da mostrare all'utente
 * Come da vincolo: "Quando Transitous restituisce più itinerari, mostra al massimo due risultati"
 */
export const MAX_ITINERARI_DISPLAY = 2;

/**
 * Soglia di differenza percentuale per mostrare il secondo itinerario
 * Come da vincolo: "la durata differisce di almeno il 25%"
 */
export const DIFFERENCE_THRESHOLD_PERCENT = 25;

// ============================================================================
// STILI SEGMENTI PER TIPO MEZZO
// ============================================================================

/**
 * Stili di visualizzazione per ogni tipo di mezzo
 * Colori distintivi per mappa e schema lineare
 */
export const SEGMENT_STYLES = {
  pedibus: {
    color: "#37474F",
    weight: 4,
    dashArray: "8, 4",
    opacity: 0.8,
    icon: "fa-person-walking",
    label: "A piedi"
  },
  autobus: {
    color: "#1E88E5", // Blu
    weight: 5,
    dashArray: null,
    opacity: 0.9,
    icon: "fa-bus",
    label: "Autobus"
  },
  tram: {
    color: "#F39C12", // Arancio
    weight: 5,
    dashArray: null,
    opacity: 0.9,
    icon: "fa-tram",
    label: "Tram"
  },
  metro: {
    color: "#9B59B6", // Viola
    weight: 5,
    dashArray: null,
    opacity: 0.9,
    icon: "fa-subway",
    label: "Metro"
  },
  treno: {
    color: "#27AE60", // Verde
    weight: 5,
    dashArray: null,
    opacity: 0.9,
    icon: "fa-train",
    label: "Treno"
  }
};

/**
 * Mappa tipi Transitous/MOTIS → nostri tipi interni
 * Transitous usa termini come "bus", "tram", "subway", "rail", "walk"
 */
export const TRANSITOUS_MODE_MAP = {
  walk: "pedibus",
  foot: "pedibus",
  walking: "pedibus",
  bus: "autobus",
  tram: "tram",
  subway: "metro",
  metro: "metro",
  rail: "treno",
  train: "treno",
  regional: "treno",
  intercity: "treno",
  highspeed: "treno"
};

// Mappa nomi italiani dei mezzi → nomi attesi dall'API Transitous/MOTIS 2.
export const ITALIAN_TO_API_MODE = {
  pedibus: "walk",
  autobus: "bus",
  tram: "tram",
  metro: "subway",
  treno: "rail"
};

// Mezzi di trasporto supportati dall'API Transitous (ordine per la richiesta)
// Include WALK so Transitous can return itineraries made entirely on foot,
// not only walking access legs attached to public transport.
export const TRANSITOUS_API_MODES = ["walk", "bus", "tram", "subway", "rail"];

// ============================================================================
// PREFERENZE PREDEFINITE
// ============================================================================

/**
 * Preferenze di default per l'utente
 * Salvate in localStorage con chiave "transitous_preferences"
 */
export const DEFAULT_PREFERENCES = {
  // Mezzi preferiti in ordine di gradimento (primo = più preferito)
  // Valori validi: "metro", "tram", "treno", "autobus", "pedibus"
  preferredModes: ["metro", "tram", "treno", "autobus", "pedibus"],

  // Mezzi da escludere completamente dagli itinerari
  excludedModes: [],

  // Priorità di ordinamento (true = attiva)
  priorityShortestDuration: true,   // Durata più breve
  priorityFewestTransfers: false,   // Meno cambi
  priorityLeastWalking: false,      // Meno tratti a piedi
  priorityOrder: ["priorityShortestDuration", "priorityFewestTransfers", "priorityLeastWalking"],

  // Impostazioni GPS/ricalcolo
  deviationThreshold: DEVIATION_THRESHOLD_M, // Soglia deviazione in metri
  autoRecalculate: true,             // Ricalcolo automatico su deviazione

  // Visualizzazione
  defaultView: "map",                // "map" | "linear"
  showSchematicWarning: true         // Avviso per geometrie schematiche
};

/**
 * Chiave localStorage per le preferenze
 */
export const PREFERENCES_STORAGE_KEY = "transitous_preferences";

function getPreferencesStorageKey() {
  try {
    const user = JSON.parse(localStorage.getItem("poi_user") || "null");
    const userId = user?.ID ?? user?.id ?? "anonymous";
    return `${PREFERENCES_STORAGE_KEY}:${String(userId)}`;
  } catch (e) {
    return `${PREFERENCES_STORAGE_KEY}:anonymous`;
  }
}

// ============================================================================
// MESSAGGI ERRORE UTENTE
// ============================================================================

/**
 * Messaggi di errore user-friendly
 * Come da vincolo: "Mostra messaggi comprensibili"
 */
export const ERROR_MESSAGES = {
  timeout: "Il servizio di trasporto pubblico non è momentaneamente raggiungibile.",
  httpError: "Il servizio di trasporto pubblico non è momentaneamente raggiungibile.",
  invalidResponse: "Nessun itinerario disponibile con le preferenze selezionate.",
  noItinerary: "Nessun itinerario disponibile con le preferenze selezionate.",
  invalidCoordinates: "Coordinate di partenza o destinazione non valide.",
  noConnection: "Connessione di rete richiesta per il trasporto pubblico.",
  serviceUnavailable: "Il servizio di trasporto pubblico non è momentaneamente raggiungibile.",
  missingGeometry: "Rappresentazione schematica: geometria reale non disponibile.",
  modeUnavailable: "La combinazione di mezzi selezionati non è attualmente disponibile.",
  sameOriginDestination: "Partenza e destinazione non possono coincidere.",
  missingOrigin: "Seleziona una partenza.",
  missingDestination: "Seleziona una destinazione.",
  generic: "Si è verificato un errore imprevisto. Riprova più tardi."
};

// ============================================================================
// VALIDAZIONE COORDINATE
// ============================================================================

/**
 * Valida che le coordinate siano numeri validi nei range corretti
 */
export function validateCoordinates(lat, lng) {
  const latNum = Number(lat);
  const lngNum = Number(lng);

  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
    return { valid: false, error: ERROR_MESSAGES.invalidCoordinates };
  }

  if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
    return { valid: false, error: ERROR_MESSAGES.invalidCoordinates };
  }

  return { valid: true, lat: latNum, lng: lngNum };
}

/**
 * Verifica che partenza e destinazione siano diverse (soglia minima)
 */
export function validateDifferentPoints(origin, destination, minDistanceM = 10) {
  if (!origin || !destination) return { valid: false };

  const R = 6371e3;
  const φ1 = origin.lat * Math.PI / 180;
  const φ2 = destination.lat * Math.PI / 180;
  const Δφ = (destination.lat - origin.lat) * Math.PI / 180;
  const Δλ = (destination.lng - origin.lng) * Math.PI / 180;
  const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ/2) * Math.sin(Δλ/2);
  const distance = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));

  if (distance < minDistanceM) {
    return { valid: false, error: ERROR_MESSAGES.sameOriginDestination };
  }

  return { valid: true, distance };
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Formatta durata in secondi in stringa leggibile (hh:mm o mm min)
 */
export function formatDuration(seconds) {
  if (!seconds || seconds < 0) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes} min`;
}

/**
 * Formatta tempo rimanente come conto alla rovescia
 */
export function formatRemainingTime(seconds) {
  if (!seconds || seconds <= 0) return "Arrivato";
  return formatDuration(seconds);
}

/**
 * Ottiene preferenze utente (da localStorage o default)
 */
export function getUserPreferences() {
  try {
    const stored = localStorage.getItem(getPreferencesStorageKey());
    if (stored) {
      const parsed = JSON.parse(stored);
      // Merge con default per garantire tutte le chiavi
      return { ...DEFAULT_PREFERENCES, ...parsed };
    }
  } catch (e) {
    console.warn("Errore lettura preferenze Transitous:", e);
  }
  return { ...DEFAULT_PREFERENCES };
}

/**
 * Salva preferenze utente in localStorage
 */
export function saveUserPreferences(prefs) {
  try {
    const current = getUserPreferences();
    const merged = { ...current, ...prefs };
    localStorage.setItem(getPreferencesStorageKey(), JSON.stringify(merged));
    return true;
  } catch (e) {
    console.error("Errore salvataggio preferenze Transitous:", e);
    return false;
  }
}

/**
 * Resetta preferenze ai valori di default
 */
export function resetUserPreferences() {
  try {
    localStorage.removeItem(getPreferencesStorageKey());
    return true;
  } catch (e) {
    console.error("Errore reset preferenze Transitous:", e);
    return false;
  }
}
