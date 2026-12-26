const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.openstreetmap.fr/api/interpreter",
];
const overpassCache = new Map();

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

export async function fetchWithTimeout(url, options = {}, timeoutMs = 15000, retries = 2) {
  for (let i = 0; i <= retries; i++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      clearTimeout(timeoutId);
      return response;
    } catch (err) {
      clearTimeout(timeoutId);
      // Se è l'ultimo tentativo o se l'utente ha annullato, lancia l'errore
      if (i === retries || err.name === 'AbortError') throw err;
      // Piccolo delay prima del retry (utile per ERR_NETWORK_CHANGED)
      await sleep(500 * (i + 1));
      console.warn(`Riprovo fetch (${i + 1}/${retries}) dopo errore: ${err.message}`);
    }
  }
}

/**
 * Esegue una query Overpass ruotando tra i mirror disponibili in caso di errore 429 (Too Many Requests).
 */
export async function fetchOverpass(query) {
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetchWithTimeout(endpoint, {
        method: "POST",
        body: "data=" + encodeURIComponent(query),
      });
      if (res.status === 429) continue; // Prova il mirror successivo
      if (!res.ok) throw new Error(`Overpass error: ${res.status}`);
      return await res.json();
    } catch (e) {
      console.warn(`Mirror ${endpoint} non raggiungibile, provo il prossimo...`);
    }
  }
  throw new Error("Tutti i mirror Overpass sono saturi o non disponibili.");
}

/**
 * Photon API per ricerca veloce.
 * Genera una 'key' univoca per evitare confusioni tra POI simili.
 */
export async function fetchGlobalPlacesPhoton(queryText, limit = 10, bbox = null, lat = null, lng = null) {
  const q = String(queryText ?? "").trim();
  if (!q) return [];
  // Photon demo endpoint expects a trailing slash (`/api/`), see e.g. leaflet.photon defaults.
  const u = new URL("https://photon.komoot.io/api/");
  u.searchParams.set("q", q);
  u.searchParams.set("limit", String(limit));
  u.searchParams.set("lang", "default");
  if (lat != null && lng != null) {
    u.searchParams.set("lat", Number(lat).toFixed(6));
    u.searchParams.set("lon", Number(lng).toFixed(6));
  }

  if (bbox) {
    const west = Number(bbox.west);
    const south = Number(bbox.south);
    const east = Number(bbox.east);
    const north = Number(bbox.north);
    if ([west, south, east, north].every(Number.isFinite)) {
      // Photon expects: minLon,minLat,maxLon,maxLat
      u.searchParams.set("bbox", `${west},${south},${east},${north}`);
    }
  }

  try {
    const res = await fetchWithTimeout(u.toString());
    if (!res.ok) {
      // Photon often returns a helpful message in the body for 400s; surface it for debugging.
      try {
        const msg = await res.text();
        console.warn("[Photon] HTTP", res.status, u.toString(), msg.slice(0, 300));
      } catch {
        console.warn("[Photon] HTTP", res.status, u.toString());
      }
      return [];
    }
    const json = await res.json();
    return (json.features || [])
      .map(f => {
      const p = f.properties;
      const [lon, lat] = f.geometry.coordinates;
      const key = `${p.osm_type}${p.osm_id}`;
      
      const loc = [p.city || p.town || p.village, p.state, p.country].filter(Boolean).join(", ");
      const category = p.osm_value ? (p.osm_value.charAt(0).toUpperCase() + p.osm_value.slice(1)) : "Località";
      
      return {
        key,
        osm: { type: p.osm_type, id: p.osm_id || 0 },
        name: p.name || 'Località sconosciuta',
        kind: loc ? `${category} · ${loc}` : category,
        lat, lng: lon,
        tags: { ...p }
      };
    });
  } catch (e) { return []; }
}

export async function reverseGeocodePhoton(lat, lng) {
  const url = `https://photon.komoot.io/reverse/?lon=${lng}&lat=${lat}&lang=default`;
  try {
    const res = await fetchWithTimeout(url, {
      headers: { "Accept-Language": "it,it-IT;q=0.9,en;q=0.5" },
    });
    const json = await res.json();
    const p = json.features?.[0]?.properties;
    if (!p) return null;
    // Priorità al nome specifico dell'oggetto (POI) rispetto alla località
    return { name: p.name || p.city || p.town || p.village || "Punto sulla mappa", tags: p };
  } catch { return null; }
}

/**
 * Recupera il riassunto Wikipedia per una specifica lingua
 */
async function fetchSummaryMultiLang(title, prefLang = 'it') {
  try {
    const url = `https://${prefLang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
    const res = await fetchWithTimeout(url, {}, 5000, 0);
    if (res.ok) {
      return await res.json();
    }
  } catch (e) {
    console.debug(`Summary fallito per ${title} in ${prefLang}`);
  }
  return null;
}

/**
 * Mappa il country code alla lingua Wikipedia corretta
 */
export function getWikipediaLang(countryCode) {
  const map = {
    it: 'it', fr: 'fr', gb: 'en', us: 'en', de: 'de', es: 'es', 
    pt: 'pt', ch: 'de', at: 'de', be: 'fr', ca: 'en'
  };
  return map[countryCode?.toLowerCase()] || 'it';
}

/**
 * Recupera il riassunto Wikipedia partendo dai tag (name o wikipedia tag)
 */
export async function fetchWikipediaSummaryFromTags(tags, prefLang = 'it') {
  let lang = prefLang;
  let title = tags.name;

  if (tags.wikipedia && tags.wikipedia.includes(':')) {
    const parts = tags.wikipedia.split(':');
    lang = parts[0];
    title = parts[1];
  } else if (tags.wikipedia) {
    title = tags.wikipedia;
  }

  if (!title) return null;
  return fetchSummaryMultiLang(title, lang);
}

export async function fetchPoisByName(params) {
  return fetchGlobalPlacesPhoton(params.queryText, params.limit, params.bbox, params.lat, params.lng);
}

/**
 * Ricerca POI per nome tramite Wikidata/Wikipedia (Wikimap) - Ricerca primaria.
 * Elimina Overpass, ricerca SOLO su Wikimap per articoli Wikipedia.
 * Multi-lingua e multi-fallback per massima copertura.
 */
export async function fetchOsmByNameNearby(name, lat, lng, radius = 5000) {
  try {
    const info = await reverseGeocodePhoton(lat, lng);
    const lang = getWikipediaLang(info?.tags?.country_code);
    // Ricerca geografica primaria su Wikipedia multi-lingua
    const geoSearch = await fetchWikipediaGeoSearch(lat, lng, radius, lang);
    const geoResults = geoSearch?.query?.geosearch || [];
    
    if (geoResults.length > 0) {
      const enriched = [];
      for (const item of geoResults) {
        const summary = await fetchWikipediaSummaryFromTags({ name: item.title }, item.sourceLang || 'it')
          .catch(() => null);
        
        if (summary?.extract) {
          enriched.push({
            id: `wiki_${item.pageid}`,
            label: item.title,
            description: summary.extract,
            image: summary.thumbnail?.url || null,
            contenturl: summary.content_urls?.desktop?.page || null,
            distance: item.dist || 0,
            lat: item.lat,
            lng: item.lon,
            enriched: true,
            source: 'wikipedia'
          });
        }
        await sleep(50); // Piccola pausa per rispettare i limiti API
      }

      const filtered = enriched.filter(item => item !== null);
      if (filtered.length > 0) {
        return { 
          elements: filtered.sort((a, b) => a.distance - b.distance)
        };
      }
    }

    // Fallback: ricerca per nome su Wikidata
    const search = await fetchWikidataSearch(name, 'it');
    if (search?.search && search.search.length > 0) {
      return processWikidataResults(search.search);
    }

    return { elements: [] };
  } catch (e) {
    console.error('Errore in fetchOsmByNameNearby:', e);
    return { elements: [] };
  }
}

/**
 * Helper: elabora risultati Wikidata
 */
async function processWikidataResults(items) {
  const enriched = await Promise.all(
    items.map(async (item) => {
      const details = await fetchWikidataDetails(item.id);
      
      if (!details?.entities?.[item.id]) return null;
      
      const entity = details.entities[item.id];
      const hasSitelinks = entity.sitelinks && Object.keys(entity.sitelinks).length > 0;
      if (!hasSitelinks) return null;
      
      const wikis = entity.sitelinks || {};
      const wikipediaLinks = Object.entries(wikis)
        .filter(([key]) => key.startsWith('it') || key === 'en' || key === 'fr')
        .map(([lang, data]) => ({
          lang,
          title: data.title,
          url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(data.title)}`
        }));

      const label = entity.labels?.it?.value || entity.labels?.en?.value || item.label;
      const description = entity.descriptions?.it?.value || entity.descriptions?.en?.value || '';

      return {
        id: item.id,
        label,
        description,
        wikis: wikipediaLinks,
        sitelinksCount: Object.keys(wikis).length,
        enriched: true,
        source: 'wikidata'
      };
    })
  );

  return {
    elements: enriched
      .filter(item => item !== null)
      .sort((a, b) => b.sitelinksCount - a.sitelinksCount)
  };
}

/**
 * Recupera attrazioni turistiche da Wikimap (Wikipedia geografica)
 */
export async function fetchOsmData(bbox, type) {
  // Chiave basata su tipo e bbox arrotondato (circa 100m di tolleranza)
  const cacheKey = `${type}:${bbox.south.toFixed(3)},${bbox.west.toFixed(3)},${bbox.north.toFixed(3)},${bbox.east.toFixed(3)}`;
  
  if (overpassCache.has(cacheKey)) return overpassCache.get(cacheKey);

  if (type === 'parking') {
    const b = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
    const query = `[out:json][timeout:25][bbox:${b}];(node["amenity"="parking"];way["amenity"="parking"];);out center;`;
    const res = await fetchOverpass(query);
    overpassCache.set(cacheKey, res);
    return res;
  } else {
    // Attrazioni turistiche da Wikipedia (Wikimap)
    const centerLat = (bbox.north + bbox.south) / 2;
    const centerLng = (bbox.east + bbox.west) / 2;
    const radius = Math.min(10000, Math.floor(Math.max(Math.abs(bbox.north - bbox.south), Math.abs(bbox.east - bbox.west)) * 55000));
    
    const info = await reverseGeocodePhoton(centerLat, centerLng);
    const lang = getWikipediaLang(info?.tags?.country_code);
    const geoSearch = await fetchWikipediaGeoSearch(centerLat, centerLng, radius, lang);
    
    const elements = (geoSearch?.query?.geosearch || []).map(item => ({
      type: 'node',
      id: item.pageid,
      lat: item.lat,
      lon: item.lon,
      tags: { 
        name: item.title,
        wikipedia: `${item.sourceLang}:${item.title}`
      }
    }));
    
    const res = { elements };
    overpassCache.set(cacheKey, res);
    if (overpassCache.size > 100) overpassCache.delete(overpassCache.keys().next().value);
    return res;
  }
}

/**
 * Cerca articoli Wikipedia entro un raggio dalla coordinata
 */
export async function fetchOsmNearby(lat, lng, radius = 100) {
  const cacheKey = `nearby:${lat.toFixed(4)},${lng.toFixed(4)},${radius}`;
  if (overpassCache.has(cacheKey)) return overpassCache.get(cacheKey);

  try {
    const query = `[out:json][timeout:25];(node(around:${radius},${lat},${lng});way(around:${radius},${lat},${lng}););out center;`;
    const res = await fetchOverpass(query);
    overpassCache.set(cacheKey, res);
    return res;
  } catch (e) {
    console.error('Errore in fetchOsmNearby:', e);
    return { elements: [] };
  }
}

/**
 * Ricerca entità su Wikidata per ottenere ID e varianti linguistiche.
 */
export async function fetchWikidataSearch(text, lang = "it") {
  const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(text)}&language=${lang}&format=json&origin=*`;
  try {
    const res = await fetchWithTimeout(url);
    return await res.json();
  } catch { return null; }
}

/**
 * Ricerca su Nominatim (OpenStreetMap) come fallback di Photon.
 */
export async function fetchNominatim(query, limit = 5) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=${limit}&addressdetails=1`;
  try {
    const res = await fetchWithTimeout(url, {
      headers: { "Accept-Language": "it,en" }
    });
    if (!res.ok) return [];
    return await res.json();
  } catch { return []; }
}

export async function fetchWikidataDetails(id) {
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${id}&props=labels|sitelinks|aliases&languages=it|en|fr|de|es|pt&format=json&origin=*`;
  try {
    const res = await fetchWithTimeout(url);
    return await res.json();
  } catch { return null; }
}

export async function fetchWikipediaGeoSearch(lat, lng, radius = 100, lang = 'it') {
  // Cerchiamo nella lingua locale e aggiungiamo l'inglese come fallback universale
  const langs = (lang === 'en') ? ['en'] : [lang, 'en'];
  const allResults = [];

  for (const l of langs) {
    const url = `https://${l}.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${lat}|${lng}&gsradius=${radius}&gslimit=50&format=json&origin=*`;
    try {
      const res = await fetchWithTimeout(url);
      const json = await res.json();
      if (json?.query?.geosearch) {
        for (const item of json.query.geosearch) {
          // Evitiamo duplicati: se abbiamo già un articolo alle stesse coordinate (approssimate), saltiamo
          const isDuplicate = allResults.some(prev => 
            Math.abs(prev.lat - item.lat) < 0.0001 && Math.abs(prev.lon - item.lon) < 0.0001
          );
          
          if (!isDuplicate) {
            allResults.push({ ...item, lng: item.lon, sourceLang: l });
          }
        }
      }
    } catch (e) {
      console.warn(`Wikipedia Geosearch ${l} fallito:`, e.message);
    }
  }

  return { query: { geosearch: allResults } };
}

/**
 * Calcola il percorso tra due punti usando OSRM
 */
export async function fetchRoute(startLat, startLng, endLat, endLng, profile = "driving") {
  const sLat = Number(startLat).toFixed(6);
  const sLng = Number(startLng).toFixed(6);
  const eLat = Number(endLat).toFixed(6);
  const eLng = Number(endLng).toFixed(6);

  const baseUrl = profile === "walking"
    ? "https://routing.openstreetmap.de/routed-foot/route/v1/foot"
    : "https://routing.openstreetmap.de/routed-car/route/v1/driving";
  const url = `${baseUrl}/${sLng},${sLat};${eLng},${eLat}?overview=full&geometries=geojson&continue_straight=false&approaches=unrestricted;unrestricted`;
  try {
    const res = await fetchWithTimeout(url);
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

/**
 * Calcola un percorso multi-tappa (per il riepilogo del viaggio)
 */
export async function fetchMultiRoute(coords, profile = "driving") {
  if (coords.length < 2) return null;
  const points = coords.map(c => `${Number(c.lng).toFixed(6)},${Number(c.lat).toFixed(6)}`).join(';');
  // Il programma viaggio usa esclusivamente il percorso automobilistico.
  const url = `https://routing.openstreetmap.de/routed-car/route/v1/driving/${points}?overview=full&geometries=geojson`;
  try {
    const res = await fetchWithTimeout(url);
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}
