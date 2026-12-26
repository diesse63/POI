/**
 * UI Transitous
 * Pagina autonoma per il trasporto pubblico
 */

import {
  getUserPreferences,
  saveUserPreferences,
  ERROR_MESSAGES,
  formatDuration,
  formatRemainingTime,
  SEGMENT_STYLES
  ,TRANSITOUS_API_MODES
} from "./config.js";
import { fetchGlobalPlacesPhoton } from "../src/api.js";
import {
  normalizeItineraryResponse,
  calculateRemainingTime
} from "./itinerary-normalizer.js";
import {
  applyPreferences,
  selectTopItineraries
} from "./preference-ranking.js";
import { createVehicleBlocksLayer, addStopMarker } from "./map-renderer.js";

// Stato della pagina
const state = {
  origin: null,
  destination: null,
  preferences: getUserPreferences(),
  itineraries: [],      // lista normalizzata (massimo 2)
  selectedIndex: 0,     // indice dell'itinerario scelto
  isCalculating: false,
  mapCtl: null,         // riferimento al mapCtl dell'app
  transitMap: null,     // mappa Leaflet dedicata al pannello Transitous
  gpsMarkers: {},       // marker GPS per target ("origin" | "destination")
  mapLayer: null,       // layer Leaflet con il percorso
};

// Riferimento al modal
let transitousModal = null;

/**
 * Apri la pagina Transitous (autonoma)
 * Deve essere chiamato dal menu hamburger
 *
 * @param {Object} mapCtl - Riferimento al map control dell'app
 * @param {Object} appContext - Contesto dell'app (data, etc.)
 */
export function openTransitousPage(mapCtl, appContext) {
  // Salva riferimenti per uso successivo
  state.mapCtl = mapCtl;
  state.appContext = appContext || {};

  // Se il modal esiste già, riapri e aggiorna
  if (transitousModal) {
    transitousModal.style.display = "flex";
    return transitousModal;
  }

  transitousModal = createTransitousModal();
  return transitousModal;
}

/**
 * Crea il modal della pagina Transitous
 */
function createTransitousModal() {
  const modal = document.createElement("div");
  modal.id = "transitous-root";
  modal.style = "position:fixed; inset:0; z-index:10001; background:#e9eef2; display:block;";

  modal.innerHTML = `
    <div id="transitous-map-container" style="position:absolute; inset:0; border:0; border-radius:0; overflow:hidden;"></div>
    <div id="transitous-panel" style="position:absolute; z-index:2000; top:18px; left:18px; width:min(520px, calc(100vw - 36px)); max-height:calc(100vh - 36px); background:white; border-radius:18px; display:flex; flex-direction:column; overflow:hidden; box-shadow:0 12px 35px rgba(0,0,0,0.28);">
      <div id="transitous-panel-header" style="padding:18px 20px; border-bottom:1px solid #eee; display:flex; justify-content:space-between; align-items:center; background:#f0f7ff; cursor:move; user-select:none;">
        <h3 style="margin:0; font-size:17px;"><i class="fa-solid fa-bus"></i> Trasporto pubblico</h3>
        <div style="display:flex; gap:15px; align-items:center;">
          <button id="btn-min-transitous" type="button" style="border:0; background:none; cursor:pointer; color:#777; font-size:18px; padding:2px 6px;" title="Riduci pannello">−</button>
          <button id="btn-close-transitous" type="button" style="border:0; background:#ddd; cursor:pointer; color:#555; font-size:16px; line-height:20px; width:24px; height:24px; border-radius:50%; padding:0;" title="Chiudi">×</button>
        </div>
      </div>
      <div id="transitous-body" style="display:flex; flex-direction:column; overflow:hidden; flex:1; min-height:0;">
        <div id="transitous-content" style="padding:15px; overflow-y:auto; flex:1;"></div>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  // Bind UI events
  const btnMin = modal.querySelector("#btn-min-transitous");
  const btnClose = modal.querySelector("#btn-close-transitous");
  if (btnMin) {
    btnMin.onclick = () => {
      const body = modal.querySelector("#transitous-body");
      body.style.display = body.style.display === "none" ? "flex" : "none";
    };
    btnMin.onpointerdown = event => event.stopPropagation();
  }
  if (btnClose) {
    btnClose.onclick = () => {
      if (transitousModal) {
        transitousModal.remove();
        transitousModal = null;
      }
    };
    btnClose.onpointerdown = event => event.stopPropagation();
  }

  const panel = modal.querySelector("#transitous-panel");
  const handle = modal.querySelector("#transitous-panel-header");
  let dragging = false, offsetX = 0, offsetY = 0;
  handle.onpointerdown = (event) => {
    if (event.target.closest("button")) return;
    dragging = true;
    const rect = panel.getBoundingClientRect();
    offsetX = event.clientX - rect.left;
    offsetY = event.clientY - rect.top;
    handle.setPointerCapture(event.pointerId);
  };
  handle.onpointermove = (event) => {
    if (!dragging) return;
    panel.style.left = `${Math.max(0, Math.min(window.innerWidth - panel.offsetWidth, event.clientX - offsetX))}px`;
    panel.style.top = `${Math.max(0, Math.min(window.innerHeight - panel.offsetHeight, event.clientY - offsetY))}px`;
  };
  handle.onpointerup = () => { dragging = false; };
  handle.onpointercancel = () => { dragging = false; };
  handle.onlostpointercapture = () => { dragging = false; };

  // Popola la pagina
  populatePage();

  return modal;
}

/**
 * Popola il contenuto della pagina
 */
function populatePage() {
  const content = document.getElementById("transitous-content");
  if (!content) return;

  content.innerHTML = `
    <div id="transitous-main">
      <h4 style="margin:0 0 10px 0; font-size:15px; font-weight:800;">Partenza e destinazione</h4>
      <div style="margin-bottom: 12px;">
        <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase; display:block; margin-bottom:4px;">Partenza</label>
        <div id="origin-point-row" style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:4px 8px; border:1px solid #eee; border-radius:6px; background:#fafafa; font-size:12px;">
          <span id="origin-point-label">Non selezionato</span>
          <button id="origin-choose-btn" style="min-width:60px; font-size:12px; padding:4px 12px; background:var(--primary); color:white; border:none; border-radius:6px; cursor:pointer;">Scegli...</button>
          <span id="origin-point-coordinates" style="font-size:11px; color:#555; overflow-wrap:anywhere; user-select:text;" aria-label="Coordinate partenza"></span>
        </div>
        <div id="origin-fields" style="display:none; margin-top:8px;"></div>
      </div>
      <div style="margin-bottom: 12px;">
        <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase; display:block; margin-bottom:4px;">Destinazione</label>
        <div id="destination-point-row" style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:4px 8px; border:1px solid #eee; border-radius:6px; background:#fafafa; font-size:12px;">
          <span id="destination-point-label">Non selezionato</span>
          <button id="destination-choose-btn" style="min-width:60px; font-size:12px; padding:4px 12px; background:var(--primary); color:white; border:none; border-radius:6px; cursor:pointer;">Scegli...</button>
          <span id="destination-point-coordinates" style="font-size:11px; color:#555; overflow-wrap:anywhere; user-select:text;" aria-label="Coordinate destinazione"></span>
        </div>
        <div id="destination-fields" style="display:none; margin-top:8px;"></div>
      </div>
      <div style="margin-bottom: 12px;">
        <button id="btn-calc-transitous" style="width:100%; padding:14px; background:var(--primary); color:white; border:none; border-radius:12px; font-weight:800; cursor:pointer;">Calcola percorso</button>
        <div id="transitous-result-status" style="text-align:center; margin-top:8px; font-size:12px; color:#666; min-height:16px;"></div>
        <div style="text-align:center; font-size:11px; margin-top:5px;">
          Dati: <a href="https://transitous.org/sources/" target="_blank" rel="noopener noreferrer">Transitous e fonti</a> ·
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>
        </div>
      </div>

      <h4 style="margin:0 0 10px 0; font-size:15px; font-weight:800;">Preferenze</h4>
      <div style="margin-bottom: 8px;">
        <details style="border:1px solid #eee; border-radius:12px; padding:10px; background:#fafafa;">
          <summary style="font-size:13px; font-weight:700; cursor:pointer;">Espandi Preferenze</summary>
          <div style="margin-top:10px; font-size:12px;">
            <div style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase; margin-bottom:6px;">Mezzi (ordine di preferenza)</div>
            <div id="pref-modes-list" style="display:grid; gap:5px; margin-bottom:6px;"></div>
            <div style="font-size:10px; color:#999; margin-bottom:8px;">Spunta i mezzi da ammettere e ordinali col più gradito in alto (frecce ↑ ↓). I mezzi non spuntati sono esclusi dal percorso.</div>
            <div style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase; margin-bottom:6px;">Priorità ordinamento</div>
            <div id="pref-priority-list" style="display:grid; gap:5px;"></div>
          </div>
        </details>
      </div>

      <h4 style="margin:0 0 10px 0; font-size:15px; font-weight:800;">Risultati itinerari</h4>
      <div id="transitous-results"></div>


    </div>
  `;

  bindUI();
  initializeTransitousMap();
}

/**
 * Bind degli event handler della pagina
 */
function bindUI() {
  const content = document.getElementById("transitous-content");
  if (!content) return;

  const btnCalc = content.querySelector("#btn-calc-transitous");
  if (btnCalc) {
    btnCalc.onclick = () => calculateTransitous();
  }

  const originBtn = content.querySelector("#origin-choose-btn");
  if (originBtn) originBtn.onclick = () => openPointChooser("origin");

  const destBtn = content.querySelector("#destination-choose-btn");
  if (destBtn) destBtn.onclick = () => openPointChooser("destination");

  renderModesList();
  renderPriorityList();
}

/**
 * Lega gli handler di una sezione punto (partenza o destinazione) in modo
 * completamente indipendente dall'altra.
 *
 * @param {"origin"|"destination"} target
 */
function bindPointSection(target) {
  const btnId = target === "origin" ? "origin-choose-btn" : "destination-choose-btn";
  const btn = document.getElementById(btnId);
  if (btn) {
    btn.onclick = () => openPointChooser(target);
  }
}

/**
 * Costruisce le <option> dei POI salvati raggruppati per livello 1.
 * Ogni livello 1 è selezionabile; i suoi POI di livello 2 stanno nell'optgroup.
 */
function buildSavedPoiOptionsHtml() {
  const data = (state.appContext && state.appContext.data) || {};
  const level1 = data.pois || [];
  const level2 = data.secondo || [];
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  let html = `<option value="">Seleziona un POI...</option>`;
  level1.forEach(l1 => {
    html += `<option value="poi:${l1.id}">${esc(l1.name)} (Luogo)</option>`;
    const children = level2.filter(l2 => String(l2.IDLevel) === String(l1.id));
    if (children.length > 0) {
      html += `<optgroup label="${esc(l1.name)}">`;
      children.forEach(l2 => {
        html += `<option value="poi:${l2.id}">${esc(l2.name)}</option>`;
      });
      html += `</optgroup>`;
    }
  });
  level2.forEach(l2 => {
    if (!level1.some(l1 => String(l1.id) === String(l2.IDLevel))) {
      html += `<option value="poi:${l2.id}">${esc(l2.name)}</option>`;
    }
  });
  return html;
}

/**
 * Mostra il modulo di selezione per il punto (partenza o destinazione).
 */
function openPointChooser(target) {
  const fieldsId = target === "origin" ? "origin-fields" : "destination-fields";
  const fields = document.getElementById(fieldsId);
  if (!fields) return;

  fields.style.display = "block";
  fields.innerHTML = `
    <select id="${fieldsId}-type" class="form-input" style="margin-bottom:8px;">
      <option value="">Scegli modalità...</option>
      <option value="gps">Posizione GPS attuale</option>
      <option value="saved">Seleziona POI salvato (per livello 1)</option>
      <option value="temp">Seleziona POI temporaneo (ricerca)</option>
    </select>
    <div id="${fieldsId}-saved" style="display:none;">
      <select id="${fieldsId}-saved-select" class="form-input" style="margin-bottom:8px;">
        ${buildSavedPoiOptionsHtml()}
      </select>
    </div>
    <div id="${fieldsId}-temp" style="display:none;">
      <div id="${fieldsId}-sug" style="position:relative; margin-bottom:5px;"></div>
      <input type="text" id="${fieldsId}-input" placeholder="Cerca un punto..." style="width:100%; padding:8px; border:1px solid #ddd; border-radius:6px; margin-bottom:5px;">
      <button id="${fieldsId}-search-btn" style="width:100%; padding:8px; background:var(--primary); color:white; border:none; border-radius:6px; font-weight:700; cursor:pointer;">Cerca</button>
    </div>
    <button id="${fieldsId}-cancel" style="width:100%; padding:6px; background:#eee; color:#666; border:none; border-radius:6px; font-weight:700; cursor:pointer; margin-top:6px;">Annulla</button>
  `;

  const typeSel = document.getElementById(`${fieldsId}-type`);
  const savedBox = document.getElementById(`${fieldsId}-saved`);
  const tempBox = document.getElementById(`${fieldsId}-temp`);
  const savedSel = document.getElementById(`${fieldsId}-saved-select`);
  const tempInput = document.getElementById(`${fieldsId}-input`);
  const sugBox = document.getElementById(`${fieldsId}-sug`);
  const searchBtn = document.getElementById(`${fieldsId}-search-btn`);
  const cancelBtn = document.getElementById(`${fieldsId}-cancel`);

  let debounce = null;
  const hideSug = () => { if (sugBox) { sugBox.style.display = "none"; sugBox.innerHTML = ""; } };
  const closeChooser = () => { fields.style.display = "none"; fields.innerHTML = ""; };

  const renderSug = (items) => {
    if (!sugBox || !items || items.length === 0) { hideSug(); return; }
    sugBox.innerHTML = "";
    items.forEach(s => {
      const row = document.createElement("div");
      row.style = "padding:10px 16px; border-bottom:1px solid #eee; cursor:pointer; color:#333; background:#fff;";

      const name = document.createElement("div");
      name.style.cssText = "font-size:14px; font-weight:600; color:#222;";
      name.textContent = s.name || "Località sconosciuta";

      const kind = document.createElement("div");
      kind.style.cssText = "font-size:11px; color:#666; margin-top:3px;";
      kind.textContent = s.kind || "Località";

      row.append(name, kind);
      row.onclick = (e) => {
        e.stopPropagation();
        const lat = Number(s.lat), lng = Number(s.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        selectPoint(target, { lat, lng }, s.name || "Ricerca");
        closeChooser();
      };
      sugBox.appendChild(row);
    });
    sugBox.style.display = "block";
  };

  typeSel.onchange = () => {
    const v = typeSel.value;
    savedBox.style.display = v === "saved" ? "block" : "none";
    tempBox.style.display = v === "temp" ? "block" : "none";
    if (v === "gps") {
      activateGpsPoint(target).then(() => closeChooser());
    }
  };

  savedSel.onchange = () => {
    if (!savedSel.value.startsWith("poi:")) return;
    const poi = findPoiById(savedSel.value.split(":")[1]);
    if (poi && poi.lat != null && poi.lng != null) {
      selectPoint(target, { lat: Number(poi.lat), lng: Number(poi.lng) }, poi.name || "POI");
      closeChooser();
    } else {
      setStatus("POI non trovato.");
    }
  };

  tempInput.addEventListener("input", () => {
    const q = tempInput.value.trim();
    clearTimeout(debounce);
    if (q.length < 3) { hideSug(); return; }
    debounce = setTimeout(async () => {
      try {
        const api = await import("../src/api.js");
        const results = await api.fetchGlobalPlacesPhoton(q, 5);
        renderSug(results || []);
      } catch (e) { hideSug(); }
    }, 300);
  });
  tempInput.addEventListener("blur", () => setTimeout(hideSug, 150));

  searchBtn.onclick = async () => {
    const query = tempInput.value.trim();
    if (!query) return;
    try {
      const api = await import("../src/api.js");
      const results = await api.fetchPoisByName({ queryText: query, limit: 5 });
      if (results && results.length > 0) {
        const p = results[0];
        selectPoint(target, { lat: Number(p.lat), lng: Number(p.lng) }, p.name || "Ricerca");
        closeChooser();
      } else {
        setStatus("Nessun risultato trovato per la ricerca.");
      }
    } catch (e) {
      console.error("Errore ricerca:", e);
      setStatus("Errore durante la ricerca.");
    }
  };

  cancelBtn.onclick = () => closeChooser();
}

/** Mostra le coordinate complete utilizzate per il calcolo. */
function showPointCoordinates(target, point) {
  const el = document.getElementById(`${target}-point-coordinates`);
  if (!el) return;
  const valid = point?.lat != null && point?.lng != null &&
    Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng));
  el.textContent = valid ? `${point.lat}, ${point.lng}` : "";
}

/**
 * Azzera il calcolo precedente quando cambia uno dei due estremi.
 * Non modifica il centro/zoom corrente della mappa.
 */
function resetTransitousCalculation() {
  state.itineraries = [];
  state.selectedIndex = 0;

  if (state.mapLayer) {
    try { state.mapLayer.remove(); } catch (e) {}
    state.mapLayer = null;
  }

  const results = document.getElementById("transitous-results");
  if (results) results.innerHTML = "";
  if (state.transitMap) state.transitMap.closePopup();
}

/**
 * Imposta il punto scelto, aggiorna l'etichetta della riga e mostra il marker.
 */
function selectPoint(target, point, label) {
  resetTransitousCalculation();
  state[target] = { ...point, name: label || "Punto selezionato" };
  showPointCoordinates(target, state[target]);
  const labelEl = document.getElementById(target === "origin" ? "origin-point-label" : "destination-point-label");
  if (labelEl) labelEl.textContent = label || "Punto selezionato";
  initializeTransitousMap();
  if (state.transitMap) showPointOnMap(target, point, label);
  setStatus(`${target === "origin" ? "Partenza" : "Destinazione"}: ${label || "selezionato"}`);
}

/**
 * Acquisisce la posizione GPS una tantum e la imposta come punto.
 */
async function activateGpsPoint(target) {
  if (!navigator.geolocation) {
    setStatus("Geolocalizzazione non disponibile.");
    return;
  }
  setStatus(`Rilevamento posizione GPS per ${target === "origin" ? "la partenza" : "la destinazione"}...`);
  try {
    const gpsPos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000
      });
    });
    const point = { lat: gpsPos.coords.latitude, lng: gpsPos.coords.longitude };
    resetTransitousCalculation();
    state[target] = point;
    showPointCoordinates(target, point);
    const labelEl = document.getElementById(target === "origin" ? "origin-point-label" : "destination-point-label");
    if (labelEl) labelEl.textContent = "Posizione GPS";
    if (state.mapCtl) state.mapCtl.lastPos = point;

    initializeTransitousMap();
    if (state.transitMap) showPointOnMap(target, point, "Posizione GPS");
    setStatus(`${target === "origin" ? "Partenza" : "Destinazione"} impostata sulla posizione GPS.`);
  } catch (e) {
    setStatus("Nessuna posizione GPS disponibile. Seleziona un punto.");
  }
}

/**
 * Trova un POI (luogo di 1° o 2° livello) dall'id nell'oggetto dati app.
 */
function findPoiById(id) {
  const data = (state.appContext && state.appContext.data) || {};
  const list = [...(data.pois || []), ...(data.secondo || [])];
  return list.find(p => String(p.id) === String(id)) || null;
}

/**
 * Rimuove il marker del punto (partenza o destinazione) dalla mappa.
 */
function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * Rimuove il marker del punto (partenza o destinazione) dalla mappa.
 */
function clearPointMarker(target) {
  if (state.gpsMarkers && state.gpsMarkers[target]) {
    state.gpsMarkers[target].remove();
    delete state.gpsMarkers[target];
  }
}

/**
 * Mostra il punto (partenza/destinazione) sulla mappa Transitous con colori
 * distintivi e popup descrittivo. Adatta la vista per includere entrambi i punti
 * se presenti.
 */
function showPointOnMap(target, point, label) {
  if (!window.L || !point) return;
  if (!state.transitMap) initializeTransitousMap();
  if (!state.transitMap) return;

  const isOrigin = target === "origin";
  if (state.gpsMarkers && state.gpsMarkers[target]) {
    state.gpsMarkers[target].remove();
  }

  state.gpsMarkers[target] = window.L.circleMarker([point.lat, point.lng], {
    radius: 10,
    color: "#ffffff",
    weight: 3,
    fillColor: isOrigin ? "#1a73e8" : "#d93025",
    fillOpacity: 1
  }).addTo(state.transitMap);

  state.gpsMarkers[target].bindPopup(
    `<b>${isOrigin ? "Punto di partenza" : "Punto di arrivo"}</b><br>${escapeHtml(label || "")}`,
    { autoPan: true, maxWidth: 200 }
  ).openPopup();

  state.gpsMarkers[target].bindTooltip(
    isOrigin ? "Partenza" : "Arrivo",
    { permanent: false, direction: "top" }
  );

  fitMapToPoints();
}

/**
 * Adatta i bounds della mappa Transitous per inquadrare tutti i punti
 * impostati (partenza e/o destinazione).
 */
function fitMapToPoints() {
  if (!state.transitMap) return;
  const pts = [];
  if (state.origin) pts.push([state.origin.lat, state.origin.lng]);
  if (state.destination) pts.push([state.destination.lat, state.destination.lng]);
  if (pts.length === 0) return;
  if (pts.length === 1) {
    state.transitMap.setView(pts[0], 16);
    return;
  }
  const bounds = window.L.latLngBounds(pts);
  state.transitMap.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
}

/**
 * Acquisisce immediatamente la posizione GPS selezionata e mostra il punto
 * sulla mappa Transitous (colore e popup specifico per partenza/destinazione).
 */
/**
 * Setta lo stato della UI con un messaggio
 */
function setStatus(msg) {
  const status = document.getElementById("transitous-result-status");
  if (status) status.textContent = msg || "";
}

/**
 * Inizializza la mappa (unica modalità di visualizzazione)
 */
function initializeTransitousMap() {
  const container = document.getElementById("transitous-map-container");
  if (!container || state.transitMap || !window.L) return;
  state.transitMap = window.L.map(container, { zoomControl: true })
    .setView([41.9, 12.48], 12);
  window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' ,
    maxZoom: 19
  }).addTo(state.transitMap);
}

/**
 * Calcola il percorso Transitous con le preferenze applicate
 */
async function calculateTransitous() {
  // 1. Leggi partenza e destinazione dallo stato (impostate dai selettori)
  let origin = state.origin;
  let destination = state.destination;

  // Validazione base
  if (!origin || origin.lat == null || origin.lng == null) {
    setStatus(ERROR_MESSAGES.missingOrigin);
    return;
  }
  if (!destination || destination.lat == null || destination.lng == null) {
    setStatus(ERROR_MESSAGES.missingDestination);
    return;
  }

  // Validazione coordinate
  const { validateCoordinates, validateDifferentPoints } = await import("./config.js");
  if (!validateCoordinates(origin.lat, origin.lng).valid ||
      !validateCoordinates(destination.lat, destination.lng).valid) {
    setStatus(ERROR_MESSAGES.invalidCoordinates);
    return;
  }

  // Verifica differenza partenza/destinazione
  const diff = validateDifferentPoints(origin, destination);
  if (!diff.valid) {
    setStatus(diff.error || ERROR_MESSAGES.sameOriginDestination);
    return;
  }

  // 2. Leggi preferenze (aggiorna lo stato)
  state.preferences = getUserPreferences();
  updatePrefCheckboxes(state.preferences);

  // 3. Applica i checkbox delle preferenze
  updatePrefCheckboxesFromUI();

  // 4. Determina mezzi (preferiti) ed esclusi
  const { ITALIAN_TO_API_MODE, TRANSITOUS_API_MODES } = await import("./config.js");
  const excludedApiModes = (state.preferences.excludedModes || [])
    .map(m => ITALIAN_TO_API_MODE[m])
    .filter(Boolean);

  // Passa tutti i mezzi supportati dall'API meno quelli esclusi
  // Le preferenze (preferredModes) vengono usate solo per il ranking locale,
  // non per filtrare la richiesta all'API (per non escludere mezzi che l'utente vuole)
  const modes = TRANSITOUS_API_MODES.filter(m => !excludedApiModes.includes(m));


  // 5. Importa il service di calcolo
  const { calculateRoute } = await import("./api-client.js?v=20261224-2");

  // 6. Call API con timeout gestito
  try {
    const response = await calculateRoute({
      origin,
      destination,
      modes,
      excludedModes: excludedApiModes,
      maxTransfers: state.preferences.priorityFewestTransfers ? 1 : undefined,
      maxWalkingDistance: state.preferences.priorityLeastWalking ? 1000 : undefined
    });

    // 7. Normalizza le risposte
    let itinerariesRaw;
    try {
      itinerariesRaw = normalizeItineraryResponse(response, { includeDirect: modes.includes("walk") });
    } catch (e) {
      if (e.message === ERROR_MESSAGES.noItinerary) {
        const selectedLabels = (state.preferences.preferredModes || [])
          .map(mode => MODE_LABELS[mode] || mode)
          .join(", ");
        const missingLabels = ALL_MODES
          .filter(mode => !(state.preferences.preferredModes || []).includes(mode))
          .map(mode => MODE_LABELS[mode] || mode)
          .join(", ");
        setStatus(selectedLabels
          ? `Nessun itinerario con i mezzi selezionati (${selectedLabels}).${missingLabels ? ` Prova ad abilitare anche: ${missingLabels}.` : ""}`
          : "Nessun itinerario disponibile. Seleziona almeno un mezzo di trasporto.");
      } else {
        setStatus(e.message || ERROR_MESSAGES.noItinerary);
      }
      return;
    }

    // 8. Applica preferenze (filtraggio mezzi esclusi + ordinamento)
    let itineraries = applyPreferences(itinerariesRaw, state.preferences);

    // 9. Seleziona al massimo 2 itinerari (secondo solo se significativamente diverso)
    itineraries = selectTopItineraries(itineraries, state.preferences);

    // Aggiorna stato
    state.itineraries = itineraries;
    state.selectedIndex = 0;

    // 10. Renderizza risultati
    renderResults(itineraries);

    // 11. Renderizza percorso sulla mappa
    renderRouteOnMap(itineraries);
  } catch (e) {
    console.error("Errore calcolo Transitous:", e);
    if (e.message === ERROR_MESSAGES.noItinerary) {
      const selectedLabels = (state.preferences.preferredModes || [])
        .map(mode => MODE_LABELS[mode] || mode)
        .join(", ");
      const missingLabels = ALL_MODES
        .filter(mode => !(state.preferences.preferredModes || []).includes(mode))
        .map(mode => MODE_LABELS[mode] || mode)
        .join(", ");
      setStatus(selectedLabels
        ? `Nessun itinerario con i mezzi selezionati (${selectedLabels}).${missingLabels ? ` Prova ad abilitare anche: ${missingLabels}.` : ""}`
        : "Nessun itinerario disponibile. Seleziona almeno un mezzo di trasporto.");
    } else {
      setStatus(e.message || ERROR_MESSAGES.serviceUnavailable);
    }
  }
}

/**
 * Aggiorna le checkbox delle preferenze dal stato
 */
function updatePrefCheckboxes(prefs) {
  renderPriorityList();
}

/**
 * Leggi i checkbox e salva le preferenze
 */
function updatePrefCheckboxesFromUI() {
  // Leggi i checkbox e aggiorna lo stato
  const container = document.getElementById("pref-priority-list");
  if (container) {
    const rows = [...container.querySelectorAll(".pref-priority-row")];
    state.preferences.priorityOrder = rows.map(row => row.dataset.priority);
    rows.forEach(row => {
      state.preferences[row.dataset.priority] = row.querySelector("input").checked;
    });
  }

  // Salva le preferenze in localStorage
  saveUserPreferences(state.preferences);
}

const PRIORITY_LABELS = {
  priorityShortestDuration: "Durata più breve",
  priorityFewestTransfers: "Meno cambi",
  priorityLeastWalking: "Meno tratti a piedi"
};

function renderPriorityList() {
  const container = document.getElementById("pref-priority-list");
  if (!container) return;
  const fallback = Object.keys(PRIORITY_LABELS);
  const order = Array.isArray(state.preferences.priorityOrder)
    ? [...state.preferences.priorityOrder, ...fallback.filter(x => !state.preferences.priorityOrder.includes(x))]
    : fallback;
  container.innerHTML = "";
  order.forEach((key, idx) => {
    const row = document.createElement("div");
    row.className = "pref-priority-row";
    row.dataset.priority = key;
    const isSelected = !!state.preferences[key];
    row.style.cssText = `display:flex; align-items:center; gap:8px; padding:5px 8px; border:1px solid ${isSelected ? "#cfe0ff" : "#eee"}; border-radius:8px; background:${isSelected ? "#f0f7ff" : "#fafafa"};`;
    row.innerHTML = `<input type="checkbox" ${isSelected ? "checked" : ""}><span style="flex:1; font-size:13px; ${isSelected ? "" : "color:#bbb;"}">${PRIORITY_LABELS[key]}</span><i class="fa-solid fa-chevron-up priority-up" title="Sposta su" style="cursor:${idx ? "pointer" : "default"}; color:#999; ${idx ? "" : "opacity:0.25;"}"></i><i class="fa-solid fa-chevron-down priority-down" title="Sposta giù" style="cursor:${idx < order.length - 1 ? "pointer" : "default"}; color:#999; ${idx < order.length - 1 ? "" : "opacity:0.25;"}"></i>`;
    row.querySelector("input").onchange = () => { updatePrefCheckboxesFromUI(); setStatus("Preferenze salvate."); };
    row.querySelector(".priority-up").onclick = () => movePriority(idx, -1);
    row.querySelector(".priority-down").onclick = () => movePriority(idx, 1);
    container.appendChild(row);
  });
}

function movePriority(idx, delta) {
  const order = [...(state.preferences.priorityOrder || Object.keys(PRIORITY_LABELS))];
  const next = idx + delta;
  if (next < 0 || next >= order.length) return;
  [order[idx], order[next]] = [order[next], order[idx]];
  state.preferences.priorityOrder = order;
  saveUserPreferences(state.preferences);
  renderPriorityList();
}

// --- Lista mezzi modificabile (ordine di preferenza) ---
const ALL_MODES = ["autobus", "metro", "tram", "treno", "pedibus"];
const MODE_LABELS = { autobus: "Autobus", metro: "Metro", tram: "Tram", treno: "Treno", pedibus: "A piedi" };

/**
 * Ordine della lista UI: usa modesOrder salvato, altrimenti preferredModes + resto.
 */
function getModesListOrder() {
  const saved = state.preferences.modesOrder;
  if (Array.isArray(saved) && saved.length === ALL_MODES.length &&
      ALL_MODES.every(m => saved.includes(m))) {
    return saved.slice();
  }
  const preferred = (state.preferences.preferredModes || []).filter(m => ALL_MODES.includes(m));
  return [...preferred, ...ALL_MODES.filter(m => !preferred.includes(m))];
}

/**
 * Rende la lista modi (checkbox + frecce ↑/↓).
 * Spuntati = ammessi (preferredModes in quell'ordine); non spuntati = esclusi.
 */
function renderModesList() {
  const container = document.getElementById("pref-modes-list");
  if (!container) return;

  const order = getModesListOrder();
  const selected = new Set(state.preferences.preferredModes || []);
  const lastIdx = order.length - 1;

  container.innerHTML = "";
  order.forEach((mode, idx) => {
    const isSel = selected.has(mode);
    const row = document.createElement("div");
    row.style.cssText = `display:flex; align-items:center; gap:8px; padding:5px 8px; border:1px solid ${isSel ? "#cfe0ff" : "#eee"}; border-radius:8px; background:${isSel ? "#f0f7ff" : "#fafafa"};`;
    row.innerHTML = `
      <input type="checkbox" class="pref-mode-check" data-mode="${mode}" ${isSel ? "checked" : ""}>
      <span style="flex:1; font-size:13px; ${isSel ? "" : "color:#bbb;"}">${MODE_LABELS[mode] || mode}</span>
      <i class="fa-solid fa-chevron-up pref-mode-up" data-idx="${idx}" title="Sposta su" style="cursor:${idx === 0 ? "default" : "pointer"}; color:#999; ${idx === 0 ? "opacity:0.25;" : ""}"></i>
      <i class="fa-solid fa-chevron-down pref-mode-down" data-idx="${idx}" title="Sposta giù" style="cursor:${idx === lastIdx ? "default" : "pointer"}; color:#999; ${idx === lastIdx ? "opacity:0.25;" : ""}"></i>
    `;
    container.appendChild(row);
  });

  container.querySelectorAll(".pref-mode-check").forEach(ch =>
    ch.addEventListener("change", applyModesFromList));
  container.querySelectorAll(".pref-mode-up").forEach(el =>
    el.addEventListener("click", () => moveModeInList(parseInt(el.dataset.idx, 10), -1)));
  container.querySelectorAll(".pref-mode-down").forEach(el =>
    el.addEventListener("click", () => moveModeInList(parseInt(el.dataset.idx, 10), 1)));
}

/**
 * Applicare la selezione checkbox: i checkati diventano preferredModes (in ordine),
 * gli altri diventano excludedModes.
 */
function applyModesFromList() {
  const container = document.getElementById("pref-modes-list");
  if (!container) return;
  const checks = Array.from(container.querySelectorAll(".pref-mode-check"));
  const order = checks.map(ch => ch.dataset.mode);
  const selected = checks.filter(ch => ch.checked).map(ch => ch.dataset.mode);
  state.preferences.modesOrder = order;
  state.preferences.preferredModes = selected;
  state.preferences.excludedModes = order.filter(m => !selected.includes(m));
  saveUserPreferences(state.preferences);
  renderModesList();
  setStatus("Preferenze salvate.");
}

/**
 * Sposta un modalità di una posizione all'altra (riordina l'ordine della lista)
 */
function moveModeInList(idx, delta) {
  const order = getModesListOrder();
  const j = idx + delta;
  if (j < 0 || j >= order.length) return;
  [order[idx], order[j]] = [order[j], order[idx]];
  state.preferences.modesOrder = order;
  // preferredModes conservano la nuova posizione dei checkati
  const selected = new Set(state.preferences.preferredModes || []);
  state.preferences.preferredModes = order.filter(m => selected.has(m));
  state.preferences.excludedModes = order.filter(m => !selected.has(m));
  saveUserPreferences(state.preferences);
  renderModesList();
  setStatus("Preferenze salvate.");
}

/**
 * Renderizza i risultati (max 2 itinerari)
 */
function renderResults(itineraries) {
  const resultsDiv = document.getElementById("transitous-results");
  if (!resultsDiv) return;

  if (!itineraries || itineraries.length === 0) {
    resultsDiv.innerHTML = `<div style="color:#999; padding:20px; text-align:center;">${ERROR_MESSAGES.noItinerary}</div>`;
    return;
  }

  resultsDiv.innerHTML = "";

  itineraries.forEach((itin, idx) => {
    const isSelected = (idx === state.selectedIndex);
    const card = document.createElement("div");
    card.style.cssText = `
      margin-bottom: 12px;
      padding: 15px;
      border-radius: 12px;
      border: 2px solid ${isSelected ? "var(--primary)" : "#eee"};
      background: ${isSelected ? "#f0f7ff" : "white"};
      cursor: pointer;
    `;

    const durationLabel = formatDuration(itin.durata_totale || 0);
    const changesLabel = itin.cambi > 0 ? `${itin.cambi} cambio/i` : "0 cambi";
    const sosteLabel = Number.isFinite(itin.soste) ? ` · ${itin.soste} soste` : "";
    const metroLabel = itin.stazioni_metro > 0 ? ` · ${itin.stazioni_metro} stazioni metro` : "";

    card.innerHTML = `
      <div style="font-weight: bold; font-size:14px; margin-bottom:8px;">
        Itinerario ${idx + 1}
      </div>
      <div style="font-size:12px; color:#555; margin-bottom:10px;">
         Durata: ${durationLabel} · Cambi: ${changesLabel}${sosteLabel}${metroLabel}
      </div>
      ${renderItineraryDiagram(itin)}
    `;

    // Click per selezionare l'itinerario
    card.onclick = () => {
      state.selectedIndex = idx;
      // Aggiorna visualizzazione
      renderResults(itineraries);
      // Re-render mappa con il nuovo percorso scelto
      renderRouteOnMap([itineraries[idx]]);
    };

    resultsDiv.appendChild(card);
  });
}

/**
 * Helper per ottenere label del tipo mezzo
 */
function getModeLabel(tipoMezzo) {
  const map = {
    pedibus: "A piedi",
    autobus: "Autobus",
    tram: "Tram",
    metro: "Metro",
    treno: "Treno"
  };
  return map[tipoMezzo] || tipoMezzo || "Percorso";
}

/**
 * Titolo di un segmento (es. "Tram 8", "Metro A", "Autobus 64", "A piedi").
 */
function segmentTitle(seg) {
  const style = SEGMENT_STYLES[seg.tipo_mezzo] || SEGMENT_STYLES.pedibus;
  const base = style.label || getModeLabel(seg.tipo_mezzo);
  return seg.linea ? `${base} ${seg.linea}` : base;
}

/**
 * Dettaglio sotto il segmento: durata + fermate/direzione.
 */
function segmentDetail(seg, isLast = false, finalDestination = null) {
  const mins = Math.max(1, Math.round((seg.durata_segmento || 0) / 60));
  const parts = [`${mins} min`];
  if (seg.tipo_mezzo === "metro" && seg.numero_stazioni_metro > 0) {
    parts.push(`${seg.numero_stazioni_metro} stazioni`);
  } else if (["autobus", "tram", "treno"].includes(seg.tipo_mezzo)) {
    // Direzione e fermate/stazioni sono mostrate nel riquadro dedicato.
  } else if (seg.headsign) {
    parts.push(`Dir. ${seg.headsign}`);
  } else if (seg.tipo_mezzo === "pedibus") {
    const dest = seg.fermata_finale?.name;
    const displayDest = isLast && finalDestination?.name && (!dest || dest === "END")
      ? finalDestination.name
      : dest;
    parts.push(displayDest ? `fino a ${displayDest}` : "a piedi");
  } else if (seg.fermata_finale?.name) {
    parts.push(seg.fermata_finale.name);
  }
  return parts.join(" · ");
}

function transitStopsHtml(seg) {
  if (!["metro", "autobus", "tram", "treno"].includes(seg.tipo_mezzo)) return "";
  const stopNames = seg.tipo_mezzo === "metro"
    ? [seg.fermata_iniziale?.name, ...(seg.stazioni_intermedie || []), seg.fermata_finale?.name]
    : [seg.fermata_iniziale?.name, seg.fermata_finale?.name];
  const lastStopIndex = stopNames.filter(Boolean).length - 1;
  const stops = stopNames
    .filter(Boolean)
    .filter((name, index, list) => index === 0 || name !== list[index - 1])
    .map((name, index, list) => `<li style="font-weight:${seg.tipo_mezzo === "metro" && index > 0 && index < list.length - 1 ? "400" : "700"};">${escapeUiHtml(name)}</li>`)
    .join("");
  if (!stops) return "";
  const direction = seg.headsign ? `<div style="font-size:12px; color:#687b9d; margin-bottom:8px;">Direzione ${escapeUiHtml(seg.headsign)}</div>` : "";
  const label = ["metro", "treno"].includes(seg.tipo_mezzo) ? "" : "FERMATE";
  return `<div style="margin-top:8px; padding:10px 12px; border:1px solid #ddd0ff; border-radius:14px; background:#f7f4ff; color:#5425b8; text-align:left; font-size:12px; line-height:1.45; width:max-content; max-width:180px; box-sizing:border-box;">
    ${direction}${label ? `<div style="font-weight:800; letter-spacing:.3px; margin-bottom:4px;">${label}</div>` : ""}
    <ul style="margin:0; padding-left:16px;">${stops}</ul>
  </div>`;
}

/**
 * Rappresentazione schematica orizzontale del tragitto (come una timeline):
 * pillole colorate per ogni segmento + linea di collegamento + dettagli.
 */
function renderItineraryDiagram(itin) {
  const segs = itin.segmenti || [];
  if (segs.length === 0) return "";

  let html = `<div style="display:flex; align-items:flex-start; overflow-x:auto; padding:4px 0 6px 0; -webkit-overflow-scrolling:touch;">`;

  segs.forEach((seg, i) => {
    const style = SEGMENT_STYLES[seg.tipo_mezzo] || SEGMENT_STYLES.pedibus;
    const title = segmentTitle(seg);
    const detail = segmentDetail(seg, i === segs.length - 1, state.destination);
    const metroStops = transitStopsHtml(seg);

    // Blocco segmento: pillola + dettaglio
    html += `
      <div style="display:flex; flex-direction:column; align-items:center; min-width:76px; max-width:110px; flex-shrink:0;">
        <div style="display:flex; align-items:center; gap:4px; border:1.5px solid ${style.color}; border-radius:16px; padding:4px 10px; color:${style.color}; font-weight:700; font-size:11px; white-space:nowrap; background:#fff;">
          <i class="fa-solid ${style.icon}" style="font-size:12px;"></i>
          <span>${escapeUiHtml(title)}</span>
        </div>
        <div style="font-size:10px; color:#666; margin-top:5px; text-align:center; line-height:1.25;">
          ${escapeUiHtml(detail)}
        </div>
        ${metroStops}
      </div>
    `;

    // Linea di collegamento colorata verso il prossimo segmento
    if (i < segs.length - 1) {
      html += `<div style="flex:1 1 auto; min-width:20px; height:6px; background:${style.color}; align-self:flex-start; margin-top:13px; border-radius:3px;"></div>`;
    }
  });

  html += `</div>`;
  return html;
}

/**
 * Escape minimo per testo inserito in HTML.
 */
function escapeUiHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Renderizza il percorso sulla mappa (per la vista Mappa)
 */
async function renderRouteOnMap(itineraries) {
  // Garantisce dimensioni minime per il container Leaflet
  const container = document.getElementById("transitous-map-container");
  if (container) {
    container.style.minHeight = "320px";
    container.style.minWidth = "320px";
  }
  initializeTransitousMap();
  const routeMap = state.transitMap;
  if (!routeMap) return;

  // Pulisce il layer esistente
  if (state.mapLayer) {
    try { state.mapLayer.remove(); } catch (e) {}
    state.mapLayer = null;
  }

  // Seleziona l'itinerario attivo
  if (!itineraries || itineraries.length === 0) return;
  const selected = itineraries[state.selectedIndex] || itineraries[0];

  // Completa gli estremi mancanti usando i punti scelti dall'utente.
  const segments = (selected?.segmenti || []).map((seg, index, all) => ({
    ...seg,
    fermata_iniziale: seg.fermata_iniziale?.lat != null
      ? seg.fermata_iniziale
      : (index === 0 && state.origin ? { ...state.origin, name: state.origin.name || "Partenza" } : seg.fermata_iniziale),
    fermata_finale: seg.fermata_finale?.lat != null
      ? seg.fermata_finale
      : (index === all.length - 1 && state.destination ? { ...state.destination, name: state.destination.name || "Destinazione" } : seg.fermata_finale)
  }));

  state.mapLayer = await createVehicleBlocksLayer(routeMap, segments);

  if (state.origin) addStopMarker(routeMap, state.origin, "start");
  if (state.destination) addStopMarker(routeMap, state.destination, "end");


  setTimeout(() => {
    routeMap.invalidateSize();

    // Inquadra l'intero percorso
    if (state.mapLayer?.getBounds) {
      const bounds = state.mapLayer.getBounds();
      if (bounds.isValid()) {
        routeMap.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
      } else if (state.origin && state.origin.lat != null && state.origin.lng != null) {
        routeMap.setView([state.origin.lat, state.origin.lng], 14);
      }
    }
  }, 100);
}

/**
 * Chiude la pagina Transitous
 */
export function closeTransitousPage() {
  if (transitousModal) {
    transitousModal.remove();
    transitousModal = null;
  }
}
