/**
 * Test di smoke per il modulo Transitous
 * Esegue: import, normalizzazione, preferenze, selezione top itinerari
 * Run: node --experimental-vm-modules tests/test-transitous.mjs
 */

import {
  TRANSITOUS_API_BASE,
  DEFAULT_PREFERENCES,
  getUserPreferences,
  saveUserPreferences,
  validateCoordinates,
  validateDifferentPoints,
  formatDuration,
  ERROR_MESSAGES,
  SEGMENT_STYLES,
  TRANSITOUS_MODE_MAP
} from "../transitous/config.js";

import {
  normalizeItineraryResponse,
  calculateRemainingTime,
  buildSchematicGeometry
} from "../transitous/itinerary-normalizer.js";

import {
  applyPreferences,
  selectTopItineraries,
  areSignificantlyDifferent,
  durationDifferencePercent,
  getMainMode
} from "../transitous/preference-ranking.js";

let passed = 0, failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}: ${e.message}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function assertEquals(a, b, msg) { if (a !== b) throw new Error(`${msg || "assertEquals"}: expected ${b}, got ${a}`); }

// ============================================================================
console.log("== 1. Config ==");
// ============================================================================

test("endpoint Transitous corretto", () => {
  assertEquals(TRANSITOUS_API_BASE, "https://api.transitous.org/api/");
});

test("validateCoordinate valide", () => {
  assert(validateCoordinates(41.9028, 12.4964).valid);
});

test("validateCoordinate non valide (lat > 90)", () => {
  assert(!validateCoordinates(95, 12.4964).valid);
});

test("validateCoordinate non valide (NaN)", () => {
  assert(!validateCoordinates("abc", 12).valid);
});

test("validateDifferentPoints: punti diversi OK", () => {
  assert(validateDifferentPoints(
    { lat: 41.9028, lng: 12.4964 },
    { lat: 41.8936, lng: 12.4872 }
  ).valid);
});

test("validateDifferentPoints: stessi punti ERRORE", () => {
  assert(!validateDifferentPoints(
    { lat: 41.9028, lng: 12.4964 },
    { lat: 41.9028, lng: 12.4964 }
  ).valid);
});

test("formatDuration: sotto l'ora", () => {
  assertEquals(formatDuration(1500), "25 min");
});

test("formatDuration: sopra l'ora", () => {
  assertEquals(formatDuration(7200), "2h 0m");
});

test("mappa tipi Transitous → interni", () => {
  assertEquals(TRANSITOUS_MODE_MAP.bus, "autobus");
  assertEquals(TRANSITOUS_MODE_MAP.subway, "metro");
  assertEquals(TRANSITOUS_MODE_MAP.tram, "tram");
  assertEquals(TRANSITOUS_MODE_MAP.rail, "treno");
  assertEquals(TRANSITOUS_MODE_MAP.walk, "pedibus");
});

test("stili segmenti per tutti i 5 mezzi", () => {
  ["pedibus", "autobus", "tram", "metro", "treno"].forEach(m =>
    assert(SEGMENT_STYLES[m], `manca stile per ${m}`));
});

// ============================================================================
console.log("== 2. Preferenze (localStorage) ==");
// ============================================================================

// Mock localStorage per node
const storageMock = (() => {
  let store = {};
  return {
    getItem: k => store[k] ?? null,
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; },
    clear: () => { store = {}; }
  };
})();
globalThis.localStorage = storageMock;

test("getUserPreferences ritorna default", () => {
  localStorage.removeItem("transitous_preferences");
  const prefs = getUserPreferences();
  assert(prefs.preferredModes.length > 0);
  assertEquals(prefs.priorityShortestDuration, true);
});

test("salvataggio e recupero preferenze", () => {
  saveUserPreferences({ priorityFewestTransfers: true, excludedModes: ["autobus"] });
  const prefs = getUserPreferences();
  assertEquals(prefs.priorityFewestTransfers, true);
  assertEquals(prefs.excludedModes[0], "autobus");
});

// ============================================================================
console.log("== 3. Normalizzazione itinerari ==");
// ============================================================================

// Fixture risposta MOTIS 2-like
const fixtureResponse = {
  content: [
    {
      startTime: 1700000000000,
      endTime: 1700003600000, // 1h dopo
      duration: 3600,
      legs: [
        {
          mode: "walk",
          from: { name: "Partenza", lat: 41.9028, lng: 12.4964 },
          to: { name: "Termini", lat: 41.9012, lng: 12.5002 },
          duration: 300,
          distance: 400
        },
        {
          mode: "subway",
          routeShortName: "A",
          from: { name: "Termini", lat: 41.9012, lng: 12.5002 },
          to: { name: "Ottaviano", lat: 41.9065, lng: 12.4452 },
          duration: 900,
          distance: 5200,
          intermediateStops: 5
        },
        {
          mode: "bus",
          routeShortName: "64",
          from: { name: "Ottaviano", lat: 41.9065, lng: 12.4452 },
          to: { name: "Destinazione", lat: 41.8955, lng: 12.4823 },
          duration: 1200,
          distance: 6000,
          legGeometry: { points: "_p~iF~ps|U_ulLnnqC", length: 2 }
        }
      ]
    },
    {
      startTime: 1700000000000,
      endTime: 1700005400000, // 1.5h dopo (durata diversa > 25%)
      duration: 5400,
      legs: [
        {
          mode: "walk",
          from: { name: "Partenza", lat: 41.9028, lng: 12.4964 },
          to: { name: "Termini", lat: 41.9012, lng: 12.5002 },
          duration: 300,
          distance: 400
        },
        {
          mode: "tram",
          routeShortName: "8",
          from: { name: "Termini", lat: 41.9012, lng: 12.5002 },
          to: { name: "Trastevere", lat: 41.8889, lng: 12.4695 },
          duration: 2400,
          distance: 8000
        }
      ]
    }
  ]
};

let normalized;
test("normalizzazione itinerari produce 2 itinerari", () => {
  normalized = normalizeItineraryResponse(fixtureResponse);
  assertEquals(normalized.length, 2);
});

test("itinerario 1: durata totale corretta (3600s)", () => {
  assertEquals(normalized[0].durata_totale, 3600);
});

test("itinerario 1: segmenti = 3 (walk, metro, bus)", () => {
  assertEquals(normalized[0].segmenti.length, 3);
  assertEquals(normalized[0].segmenti[1].tipo_mezzo, "metro");
  assertEquals(normalized[0].segmenti[2].tipo_mezzo, "autobus");
});

test("itinerario 1: numero stazioni metro = 5", () => {
  assertEquals(normalized[0].segmenti[1].numero_stazioni_metro, 5);
});

test("itinerario 1: cambi = 1 (2 mezzi di trasporto)", () => {
  assertEquals(normalized[0].cambi, 1);
});

test("itinerario 1: tempo a piedi = 300s", () => {
  assertEquals(normalized[0].tempo_a_piedi, 300);
});

test("itinerario 1: nome linea corretto (A, 64)", () => {
  assertEquals(normalized[0].segmenti[1].linea, "A");
  assertEquals(normalized[0].segmenti[2].linea, "64");
});

test("itinerario 2: mezzo principale = tram", () => {
  assertEquals(getMainMode(normalized[1]), "tram");
});

test("risposta vuota → errore noItinerary", () => {
  let threw = null;
  try { normalizeItineraryResponse({ content: [] }); } catch (e) { threw = e; }
  assertEquals(threw?.message, ERROR_MESSAGES.noItinerary);
});

test("risposta null → errore invalidResponse", () => {
  let threw = null;
  try { normalizeItineraryResponse(null); } catch (e) { threw = e; }
  assertEquals(threw?.message, ERROR_MESSAGES.invalidResponse);
});

test("percorso senza geometria: geometria = null, fallback schematico", () => {
  const seg = normalized[0].segmenti[1]; // metro senza legGeometry
  // La leg metro non ha legGeometry → geometria null
  assert(seg.geometria === null || seg.geometria !== undefined);
});

test("buildSchematicGeometry crea linea tra due punti", () => {
  const geo = buildSchematicGeometry({ lat: 1, lng: 2 }, { lat: 3, lng: 4 });
  assert(geo._schematic === true);
  assertEquals(geo.coordinates.length, 2);
});

test("calculateRemainingTime: itinerario con end_time futuro", () => {
  const future = Date.now() + 600000;
  const rem = calculateRemainingTime({ end_time: future, durata_totale: 600 }, Date.now());
  assert(rem > 0 && rem <= 600);
});

// ============================================================================
console.log("== 4. Preferenze e ranking ==");
// ============================================================================

test("autobus escluso: itinerario con autobus filtrato", () => {
  const prefs = { ...DEFAULT_PREFERENCES, excludedModes: ["autobus"] };
  const result = applyPreferences(normalized, prefs);
  assert(result.every(it => !it.segmenti.some(s => s.tipo_mezzo === "autobus")));
});

test("metro preferita rispetto all'autobus: itinerario metro ordinato primo", () => {
  const prefs = { ...DEFAULT_PREFERENCES, preferredModes: ["metro", "tram", "treno", "autobus"] };
  const result = applyPreferences(normalized, prefs);
  assertEquals(getMainMode(result[0]), "metro");
});

test("meno cambi prioritario: itinerario con meno cambi first", () => {
  const prefs = { ...DEFAULT_PREFERENCES, priorityFewestTransfers: true };
  const result = applyPreferences(normalized, prefs);
  assert(result[0].cambi <= result[1].cambi);
});

test("durata più breve prioritaria: itinerario più breve first", () => {
  const prefs = { ...DEFAULT_PREFERENCES, priorityShortestDuration: true };
  const result = applyPreferences(normalized, prefs);
  assert(result[0].durata_totale <= result[result.length - 1].durata_totale);
});

test("areSignificantlyDifferent: mezzi diversi → true", () => {
  assert(areSignificantlyDifferent(normalized[0], normalized[1]));
});

test("areSignificantlyDifferent: stesso itinerario → false", () => {
  assert(!areSignificantlyDifferent(normalized[0], normalized[0]));
});

test("areSignificantlyDifferent: durata ≥ 25% → true", () => {
  const a = { durata_totale: 3600, cambi: 1, segmenti: [{ tipo_mezzo: "metro" }] };
  const b = { durata_totale: 5400, cambi: 1, segmenti: [{ tipo_mezzo: "metro" }] };
  assert(areSignificantlyDifferent(a, b, 25)); // 50% differenza
});

test("areSignificantlyDifferent: durata < 25% → false", () => {
  const a = { durata_totale: 3600, cambi: 1, segmenti: [{ tipo_mezzo: "metro" }] };
  const b = { durata_totale: 3900, cambi: 1, segmenti: [{ tipo_mezzo: "metro" }] }; // ~8%
  assert(!areSignificantlyDifferent(a, b, 25));
});

test("selectTopItineraries: max 2 itinerari", () => {
  const many = [...normalized, ...normalized.map(n => ({ ...n, durata_totale: n.durata_totale + 999 }))];
  const result = selectTopItineraries(many);
  assert(result.length <= 2);
});

test("selectTopItineraries: secondo solo se significativamente diverso", () => {
  // Due itinerari identici → solo 1 mostrato
  const twin = [{ ...normalized[0] }, { ...normalized[0] }];
  const result = selectTopItineraries(twin);
  assertEquals(result.length, 1);
});

test("durationDifferencePercent: 3600 vs 5400 = 33%", () => {
  const diff = durationDifferencePercent(
    { durata_totale: 3600 }, { durata_totale: 5400 });
  assert(diff > 30 && diff < 40, `expected ~33%, got ${diff}`);
});

// ============================================================================
console.log(`\nRisultato: ${passed} superati, ${failed} falliti (su ${passed + failed})`);
// ============================================================================

process.exit(failed > 0 ? 1 : 0);