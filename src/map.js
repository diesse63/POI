export function createLeafletMap({
  elementId = "map",
  initialView = { lat: 41.9, lng: 12.5, zoom: 6 },
  onClick = null,
  onDblClick = null,
  onMoveEnd = null,
} = {}) {
  if (!window.L) throw new Error("Leaflet (window.L) non caricato");

  const map = window.L.map(elementId, {
    zoomControl: false,
    doubleClickZoom: true,
    attributionControl: true,
  }).setView([initialView.lat, initialView.lng], initialView.zoom);

  window.L.control.zoom({ position: 'bottomright' }).addTo(map);

  window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  map.on("click", (e) => {
    closeAllSpiderfiers();
    if (typeof onClick === "function") onClick(e.latlng, e);
  });

  if (typeof onDblClick === "function") {
    map.on("dblclick", (e) => onDblClick(e.latlng, e));
  }

  if (typeof onMoveEnd === "function") {
    map.on("moveend", () => onMoveEnd());
  }

  const osmTourismLayer = window.L.layerGroup().addTo(map);
  const osmParkingLayer = window.L.layerGroup().addTo(map);
  const storedPane = map.createPane('storedPoiPane'); storedPane.style.zIndex = 650;
  const tourismPane = map.createPane('tourismPane'); tourismPane.style.zIndex = 550;
  const parkingPane = map.createPane('parkingPane'); parkingPane.style.zIndex = 500;
  const searchLayer = window.L.layerGroup().addTo(map);
  const storedLayer = window.L.layerGroup().addTo(map);
  const routingLayer = window.L.layerGroup().addTo(map);
  const userLocationLayer = window.L.layerGroup().addTo(map);

  let popup = null;
  let userMarker = null;
  let coordGroups = new Map();

  function setView({ lat, lng, zoom }) {
    map.setView([lat, lng], zoom ?? map.getZoom());
  }

  function clearStoredMarkers() {
    storedLayer.clearLayers();
  }

  function clearSearchMarkers() {
    searchLayer.clearLayers();
  }

  function clearOsmTourismMarkers() {
    osmTourismLayer.clearLayers();
  }

  function clearOsmParkingMarkers() {
    osmParkingLayer.clearLayers();
  }
  function setOsmTourismVisibility(visible) {
    if (visible) map.addLayer(osmTourismLayer); else map.removeLayer(osmTourismLayer);
  }
  function setOsmParkingVisibility(visible) {
    if (visible) map.addLayer(osmParkingLayer); else map.removeLayer(osmParkingLayer);
  }

  function clearRoute() {
    routingLayer.clearLayers();
    coordGroups.clear();
  }

  function closeAllSpiderfiers() {
    coordGroups.forEach((group, key) => {
      if (group.expanded) toggleSpiderfier(key);
    });
  }

  function toggleSpiderfier(key) {
    const group = coordGroups.get(key);
    if (!group || group.markers.length <= 1) return;

    // Rimuoviamo eventuali linee esistenti prima di procedere
    if (group.lines) {
      group.lines.forEach(l => routingLayer.removeLayer(l));
      group.lines = [];
    } else {
      group.lines = [];
    }

    group.expanded = !group.expanded;
    const zoom = map.getZoom();
    // Raggio dinamico: lo spostamento in gradi aumenta se lo zoom è basso (lontano)
    const radius = 0.0006 * Math.pow(2, 16 - zoom);

    group.markers.forEach((m, i) => {
      if (group.expanded) {
        const angle = (i * 2 * Math.PI) / group.markers.length;
        const lat = group.center.lat + Math.cos(angle) * radius;
        const lng = group.center.lng + Math.sin(angle) * radius;
        m.setLatLng([lat, lng]).setZIndexOffset(2000 + i);

        // Aggiungiamo la linea di collegamento (tratteggiata e sottile)
        const line = window.L.polyline([group.center, [lat, lng]], {
          color: group.color || '#999',
          weight: 1,
          opacity: 0.5,
          dashArray: '4, 4',
          interactive: false
        }).addTo(routingLayer);
        group.lines.push(line);
      } else {
        m.setLatLng(group.center).setZIndexOffset(500 + (m.options.stepIndex || 0));
      }
    });
  }

  function drawRoute(geojson, fit = true, steps = [], color = '#4285F4', routeInfo = "", clear = true, startIdx = 1, weight = 6, onRouteClick = null) {
    if (clear) clearRoute();
    if (!geojson) return;
    const lineWeight = Number(weight) || 6;
    // Avvolgiamo la geometria in una Feature se è una geometria pura (LineString)
    const feature = geojson.type === "Feature" ? geojson : {
        type: "Feature",
        properties: {},
        geometry: geojson
    };
    const line = window.L.geoJSON(feature, {
      style: { color: color, weight: lineWeight, opacity: lineWeight > 6 ? 0.9 : 0.6 }
    }).addTo(routingLayer);

    if (typeof onRouteClick === "function") {
      line.on("click", (e) => {
        window.L.DomEvent.stopPropagation(e);
        onRouteClick();
      });
    }

    // Aggiunge un'etichetta con distanza e tempo a metà percorso
    const coords = geojson.coordinates || (geojson.geometry && geojson.geometry.coordinates);
    if (routeInfo && coords && coords.length > 0) {
      const mid = coords[Math.floor(coords.length / 2)];
      const labelIcon = window.L.divIcon({
        className: 'route-label-container',
        html: `<div style="background:white; border:2px solid ${color}; padding:2px 8px; border-radius:10px; font-size:11px; font-weight:800; color:#333; white-space:nowrap; box-shadow:0 2px 6px rgba(0,0,0,0.2); transform: translate(-50%, -50%); display: inline-block;">${routeInfo}</div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });
      window.L.marker([mid[1], mid[0]], { icon: labelIcon, interactive: false }).addTo(routingLayer);
    }

    // Aggiunge marker numerati per le tappe del percorso
    steps.forEach((s, idx) => {
      const stepNum = startIdx + idx;
      const lat = Number(s.lat);
      const lng = Number(s.lng);
      const key = `${lat.toFixed(6)},${lng.toFixed(6)}`;

      const html = `<div style="width:22px; height:22px; background:white; border:3px solid ${color}; border-radius:50%; display:flex; justify-content:center; align-items:center; font-size:11px; font-weight:800; color:${color}; box-shadow:0 2px 6px rgba(0,0,0,0.3);">${stepNum}</div>`;
      const marker = window.L.marker([lat, lng], {
        icon: makeDivIcon(html), 
        interactive: true,
        zIndexOffset: 500 + stepNum,
        stepIndex: stepNum // Memorizziamo l'indice per il ripristino dello z-index
      }).addTo(routingLayer).bindTooltip(s.poi_name || s.name || `Tappa ${idx + 1}`);

      if (!coordGroups.has(key)) {
        coordGroups.set(key, { markers: [], center: window.L.latLng(lat, lng), expanded: false, lines: [], color: color });
      }
      coordGroups.get(key).markers.push(marker);

      marker.on('click', (e) => {
        window.L.DomEvent.stopPropagation(e);
        const group = coordGroups.get(key);
        if (!group.expanded) {
          closeAllSpiderfiers();
        }
        toggleSpiderfier(key);
      });
    });

    if (fit) map.fitBounds(line.getBounds(), { padding: [50, 50] });
  }

  function updateUserLocationMarker({ lat, lng, html }) {
    if (userMarker) {
      userMarker.setLatLng([lat, lng]);
      userMarker.setIcon(makeDivIcon(html));
    } else {
      userMarker = window.L.marker([lat, lng], { icon: makeDivIcon(html), zIndexOffset: 1000 }).addTo(userLocationLayer);
    }
  }

  function clearUserLocationMarker() {
    userLocationLayer.clearLayers();
    userMarker = null;
  }

  function makeDivIcon(html, className = "") {
    return window.L.divIcon({
      className: className || "",
      html,
      iconSize: [30, 30],
      iconAnchor: [15, 15],
      popupAnchor: [0, -15],
    });
  }

  function addStoredMarker({ lat, lng, html, onSelect, draggable = false, onDragStart = null, onDragEnd = null }) {
    const marker = window.L.marker([lat, lng], { 
      icon: makeDivIcon(html), pane: 'storedPoiPane',
      draggable: draggable 
    }).addTo(storedLayer);
    if (typeof onSelect === "function") marker.on("click", () => onSelect(marker));
    if (draggable && typeof onDragStart === "function") {
      marker.on("dragstart", (e) => onDragStart(e.target.getLatLng()));
    }
    if (draggable && typeof onDragEnd === "function") {
      marker.on("dragend", (e) => onDragEnd(e.target.getLatLng()));
    }
    return marker;
  }

  function addSearchMarker({ lat, lng, html, onSelect }) {
    const marker = window.L.marker([lat, lng], { icon: makeDivIcon(html) }).addTo(searchLayer);
    if (typeof onSelect === "function") marker.on("click", () => onSelect(marker));
    return marker;
  }

  function addOsmMarker({ lat, lng, html, onSelect, type }) {
    const layer = type === 'parking' ? osmParkingLayer : osmTourismLayer;
    const marker = window.L.marker([lat, lng], { icon: makeDivIcon(html), pane: type === 'tourism' ? 'tourismPane' : 'parkingPane' }).addTo(layer);
    if (typeof onSelect === "function") marker.on("click", () => onSelect(marker));
    return marker;
  }
  function openPopup({ lat, lng, contentElOrHtml }) {
    if (popup) {
      try {
        popup.remove();
      } catch {}
    }
    popup = window.L.popup({ closeButton: true, autoPan: true })
      .setLatLng([lat, lng])
      .setContent(contentElOrHtml);
    popup.openOn(map);
    return popup;
  }

  function setBaseLayersVisibility(visible) {
    const layers = [storedLayer, searchLayer, osmTourismLayer, osmParkingLayer];
    layers.forEach(l => {
      if (visible) map.addLayer(l);
      else map.removeLayer(l);
    });
  }

  return {
    map,
    setView,
    clearStoredMarkers,
    clearSearchMarkers,
    clearOsmTourismMarkers,
    clearOsmParkingMarkers,
    setOsmTourismVisibility,
    setOsmParkingVisibility,
    clearRoute,
    updateUserLocationMarker,
    clearUserLocationMarker,
    drawRoute,
    addStoredMarker,
    addSearchMarker,
    addOsmMarker,
    openPopup,
    setBaseLayersVisibility,
  };
}
