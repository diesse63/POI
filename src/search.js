/**
 * Helpers di normalizzazione e tokenizzazione per la ricerca POI.
 * Forniti a `src/api.js` che li importa da "./search.js".
 *
 * - normalizeSearchText: testo normalizzato per confronto (accenti, apostrofi,
 *   abbreviazioni, stopword, spazi collassati). Accetta stringa o array.
 * - tokenizeSearch: token significativi della query, ordine irrilevante.
 * - normalizeSearchResult: campi omogeni per un risultato esterno (Photon/Nominatim).
 * - translatePoiType: classe/tipo OSM -> etichetta leggibile in italiano.
 */

const STOPWORDS = new Set([
  "di", "del", "dello", "della", "delle", "degli", "dei", "dd",
  "il", "lo", "la", "i", "gli", "le", "un", "uno", "una",
  "e", "ed", "a", "da", "in", "con", "su", "per", "tra", "fra",
  "the", "of", "and", "de", "du", "des", "el", "los", "las", "y"
]);

const TYPE_IT = {
  place_of_worship: "Luogo di culto",
  church: "Chiesa",
  cathedral: "Cattedrale",
  basilica: "Basilica",
  sanctuary: "Santuario",
  abbey: "Abbazia",
  convent: "Convento",
  museum: "Museo",
  gallery: "Galleria d'arte",
  castle: "Castello",
  tower: "Torre",
  fortress: "Fortezza",
  monument: "Monumento",
  memorial: "Memoriale",
  historic: "Sito storico",
  ruins: "Rovine",
  attraction: "Attrazione",
  theatre: "Teatro",
  cinema: "Cinema",
  zoo: "Zoo",
  aquarium: "Acquario",
  viewpoint: "Belvedere",
  tourism: "Attrazione turistica",
  hotel: "Hotel",
  motel: "Motel",
  hostel: "Ostello",
  restaurant: "Ristorante",
  cafe: "Bar",
  bar: "Bar",
  pub: "Pub",
  parking: "Parcheggio",
  park: "Parco",
  playground: "Area giochi",
  natural: "Area naturale",
  leisure: "Area ricreativa",
  shop: "Negozio",
  supermarket: "Supermercato",
  pharmacy: "Farmacia",
  amenity: "Servizio",
  highway: "Strada",
  building: "Edificio",
  place: "Località",
  locality: "Località",
  suburb: "Quartiere",
  neighbourhood: "Quartiere",
};

// Nomi geografici comuni in italiano (mappa da lowercase a italiano)
const GEO_IT = {
  italy: "Italia",
  tuscany: "Toscana",
  florence: "Firenze",
  rome: "Roma",
  milan: "Milano",
  naples: "Napoli",
  turin: "Torino",
  bologna: "Bologna",
  palermo: "Palermo",
  venice: "Venezia",
  verona: "Verona",
  genoa: "Genova",
  brescia: "Brescia",
  padua: "Padova",
  vicenza: "Vicenza",
  trieste: "Trieste",
  trento: "Trento",
  bolzano: "Bolzano",
  italian: "Italiano",
};

export function translateKind(kind) {
  if (!kind) return "Punto interesse";
  const parts = kind.split(" · ");
  const typePart = translatePoiType(parts[0]);
  if (parts.length < 2) return typePart;
  const locParts = parts[1].split(", ").map(l => {
    const lower = l.toLowerCase().trim();
    return GEO_IT[lower] ?? l;
  });
  return `${typePart} · ${locParts.join(", ")}`;
}

/**
 * Normalizza un singolo frammento: rimuove accenti, apostrofi, punteggiatura,
 * espande abbreviazioni tipo "S." -> "San", collassa gli spazi.
 */
function normalizeToken(text) {
  return String(text ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/\b(?:s|san)\.\s*/gi, "san ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Testo normalizzato per la ricerca. Accetta una stringa o un array di
 * stringhe che vengono unite prima della normalizzazione.
 */
export function normalizeSearchText(text) {
  const parts = Array.isArray(text) ? text.filter(Boolean) : [text == null ? "" : String(text)];
  return parts.map(normalizeToken).join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Ritorna i token significativi della query (stopword escluse).
 * Se la query contiene solo stopword, vengono restituiti tutti i token.
 */
export function tokenizeSearch(text) {
  const all = normalizeSearchText(text ?? "").split(/\s+/).filter(Boolean);
  const core = all.filter(t => !STOPWORDS.has(t));
  return [...new Set(core.length ? core : all)];
}

/**
 * Normalizza i campi comuni di un risultato di ricerca esterno
 * (Photon / Nominatim) in una forma omogenea per l'app.
 */
export function normalizeSearchResult(result, source = "Photon/OpenStreetMap") {
  const name = String(result?.name ?? result?.display_name ?? "").trim();
  const type = String(result?.type ?? "Località").trim();
  return {
    name,
    type,
    kind: translatePoiType(type),
    locality: String(result?.locality ?? "").trim(),
    source: String(source ?? "Photon/OpenStreetMap"),
  };
}

/**
 * Traduce una classe/tipo OSM in un'etichetta leggibile in italiano.
 */
export function translatePoiType(type = "Località") {
  const t = String(type ?? "").trim().toLowerCase();
  if (!t) return "Località";
  return TYPE_IT[t] ?? t.charAt(0).toUpperCase() + t.slice(1);
}
