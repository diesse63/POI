/**
 * Preference Ranking
 * Ordinamento e filtraggio itinerari secondo le preferenze utente
 */

import { DEFAULT_PREFERENCES } from "./config.js";

/**
 * Ranking mode: mezzo preferito (mezzo ammesso ma favorito)
 * vs mezzo escluso (mezzo non usato)
 */
export const PREFERENCE_MODE = {
  PREFERRED: "preferred",   // Il mezzo è ammesso ma favorito
  EXCLUDED: "excluded"      // Il mezzo è escluso
};

/**
 * Applica preferenze a una lista di itinerari normalizzati
 *
 * @param {Object[]} itineraries - Lista itinerari normalizzati
 * @param {Object} prefs - Preferenze utente
 * @returns {Object[]} Itinerari filtrati e ordinati secondo le preferenze
 */
export function applyPreferences(itineraries, prefs = DEFAULT_PREFERENCES) {
  if (!itineraries || itineraries.length === 0) return [];

  const preferences = { ...DEFAULT_PREFERENCES, ...prefs };

  // FASE 1: Filtra itinerari che contengono mezzi esclusi
  let filtered = itineraries.filter(itin =>
    !containsExcludedMode(itin, preferences.excludedModes)
  );

  if (filtered.length === 0) {
    // Se tutti sono filtrati, torna alla lista originale (meglio qualcosa che niente)
    filtered = [...itineraries];
  }

  // FASE 2: Applica bonus per mezzi preferiti
  const scored = filtered.map(itin => ({
    itinerario: itin,
    score: computeScore(itin, preferences)
  }));

  // FASE 3: Ordina per punteggio (decrescente)
  scored.sort((a, b) => b.score - a.score);

  return scored.map(s => s.itinerario);
}

/**
 * Calcola un punteggio per un itinerario basato sulle preferenze utente
 * Punteggio più alto = più preferito
 *
 * @param {Object} itinerario - Itinerario normalizzato
 * @param {Object} prefs - Preferenze utente
 * @returns {number} Punteggio (più alto = meglio)
 */
function computeScore(itinerario, prefs) {
  let score = 0;
  const weights = {
    durata: prefs.priorityShortestDuration ? 100 : 0,
    transfers: prefs.priorityFewestTransfers ? 80 : 0,
    walking: prefs.priorityLeastWalking ? 70 : 0,
    preferredMode: 160,
    excludedMode: -200
  };

  // La posizione nella lista determina la forza relativa della priorità.
  const priorityOrder = prefs.priorityOrder || ["priorityShortestDuration", "priorityFewestTransfers", "priorityLeastWalking"];
  const rankWeight = (key, base) => {
    const index = priorityOrder.indexOf(key);
    return index < 0 || !prefs[key] ? 0 : base * (priorityOrder.length - index);
  };

  // Durata: durata più breve = punteggio più alto (inverso)
  const durataSec = itinerario.durata_totale || 0;
  score += rankWeight("priorityShortestDuration", weights.durata) * (1 / (1 + durataSec / 3600)); // Normalizzato per ora

  // Cambi: meno cambi = punteggio più alto
  const cambi = itinerario.cambi || 0;
  score += rankWeight("priorityFewestTransfers", weights.transfers) * (1 / (1 + cambi));

  // Tratti a piedi: meno walking = punteggio più alto
  const walkingSec = itinerario.tempo_a_piedi || 0;
  score += rankWeight("priorityLeastWalking", weights.walking) * (1 / (1 + walkingSec / 300));

  // Mezzo preferito: bonus se segmento principale usa mezzo preferito
  const preferredBonus = getPreferredModeBonus(itinerario, prefs);
  score += weights.preferredMode * preferredBonus;

  return score;
}

/**
 * Verifica se un itinerario contiene mezzi esclusi
 */
function containsExcludedMode(itinerario, excludedModes) {
  if (!excludedModes || excludedModes.length === 0) return false;

  const segments = itinerario.segmenti || [];
  return segments.some(seg =>
    excludedModes.includes(seg.tipo_mezzo)
  );
}

/**
 * Calcola il bonus per mezzo preferito
 * Ritorna 0-1 (1 = usa il mezzo più preferito come mezzo principale)
 */
function getPreferredModeBonus(itinerario, prefs) {
  const { preferredModes = [] } = prefs;

  if (preferredModes.length === 0) return 0;

  const segments = itinerario.segmenti || [];
  const transportSegments = segments.filter(s => s.tipo_mezzo !== "pedibus");

  if (transportSegments.length === 0) return 0;

  // Il mezzo principale è il primo segmento non-pedibus (o il segmento più lungo)
  const mainSegment = transportSegments[0];
  const mainModeIndex = preferredModes.indexOf(mainSegment.tipo_mezzo);

  if (mainModeIndex === -1) {
    // Mezzo principale non è nella lista preferita
    // Controlla se almeno uno dei segmenti è preferito
    const hasPreferred = transportSegments.some(s =>
      preferredModes.includes(s.tipo_mezzo)
    );
    return hasPreferred ? 0.3 : 0;
  }

  // Bonus inversamente proporzionale all'indice (primo = più bonus)
  return 1 - (mainModeIndex / preferredModes.length);
}

/**
 * Determina il mezzo principale di un itinerario
 * Ritorna il primo mezzo di trasporto non-pedibus
 */
export function getMainMode(itinerario) {
  if (!itinerario?.segmenti) return null;
  const transportSeg = itinerario.segmenti.find(s => s.tipo_mezzo !== "pedibus");
  return transportSeg ? transportSeg.tipo_mezzo : null;
}

/**
 * Determina se due itinerari sono "significativamente diversi"
 * Come da vincolo: cambia mezzo principale, numero cambi, o durata differisce >= 25%
 *
 * @param {Object} itin1 - Primo itinerario
 * @param {Object} itin2 - Secondo itinerario
 * @param {number} thresholdPercent - Soglia percentuale per durata (default 25%)
 * @returns {boolean} true se significativamente diversi
 */
export function areSignificantlyDifferent(itin1, itin2, thresholdPercent = 25) {
  if (!itin1 || !itin2) return false;

  // 1. Mezzo principale diverso
  const mode1 = getMainMode(itin1);
  const mode2 = getMainMode(itin2);
  if (mode1 !== mode2) return true;

  // 2. Numero cambi diverso
  const changes1 = itin1.cambi || 0;
  const changes2 = itin2.cambi || 0;
  if (changes1 !== changes2) return true;

  // 3. Durata differisce >= threshold%
  const dur1 = itin1.durata_totale || 0;
  const dur2 = itin2.durata_totale || 0;
  if (dur1 === 0 && dur2 === 0) return false;
  if (dur1 === 0 || dur2 === 0) return true;

  const diffPercent = Math.abs(dur1 - dur2) / Math.max(dur1, dur2) * 100;
  return diffPercent >= thresholdPercent;
}

/**
 * Seleziona i migliori itinerari da mostrare
 * Al massimo 2. Il secondo solo se significativamente diverso.
 *
 * @param {Object[]} itineraries - Lista itinerari ordinata per preferenza
 * @param {Object} prefs - Preferenze utente
 * @returns {Object[]} fino a 2 itinerari selezionati
 */
export function selectTopItineraries(itineraries, prefs = DEFAULT_PREFERENCES) {
  if (!itineraries || itineraries.length === 0) return [];

  const threshold = prefs?.priorityFewestTransfers !== undefined
    ? 25 // default
    : 25;

  const result = [itineraries[0]]; // Primo è sempre il migliore secondo preferenze

  // Cerca un secondo itinerario significativamente diverso
  for (let i = 1; i < itineraries.length; i++) {
    if (areSignificantlyDifferent(itineraries[0], itineraries[i], threshold)) {
      result.push(itineraries[i]);
      break;
    }
  }

  return result;
}

/**
 * Ordina preferenze mezzi: applica ordine preferito + esclusione
 * Usato per popolare UI della sezione Preferenze
 *
 * @param {string[]} allModes - Tutti i mezzi disponibili
 * @param {Object} prefs - Preferenze utente
 * @returns {Object[]} Mezzi ordinati con flag preferito/escluso
 */
export function rankModesForUI(allModes, prefs = DEFAULT_PREFERENCES) {
  const { preferredModes = [], excludedModes = [] } = prefs;

  return allModes.map(mode => {
    const prefIndex = preferredModes.indexOf(mode);
    const isPreferred = prefIndex >= 0;
    const isExcluded = excludedModes.includes(mode);

    return {
      mode,
      label: mode.charAt(0).toUpperCase() + mode.slice(1),
      preferred: isPreferred,
      excluded: isExcluded,
      priority: isPreferred ? prefIndex : preferredModes.length,
      // Mezzi esclusi vanno in fondo, mezzi preferiti in alto
      sortOrder: isExcluded ? 999 : (isPreferred ? prefIndex : 100)
    };
  }).sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * Calcola la differenza di durata percentuale tra due itinerari
 */
export function durationDifferencePercent(itin1, itin2) {
  const d1 = itin1?.durata_totale || 0;
  const d2 = itin2?.durata_totale || 0;
  if (d1 === 0 && d2 === 0) return 0;
  if (d1 === 0 || d2 === 0) return 100;
  return Math.abs(d1 - d2) / Math.max(d1, d2) * 100;
}
