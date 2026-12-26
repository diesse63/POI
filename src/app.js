import { fetchPoisByName, fetchGlobalPlacesPhoton, reverseGeocodePhoton, fetchWikipediaSummaryFromTags, fetchOsmData, fetchRoute, fetchMultiRoute, fetchOsmNearby, fetchWikidataDetails, fetchWikipediaGeoSearch, fetchWikidataSearch, fetchNominatim, fetchOsmByNameNearby, getWikipediaLang, fetchWithTimeout } from "./api.js";
import { createLeafletMap } from "./map.js";
import { translateKind } from "./search.js";
// Modulo Transitous (facilmente rimovibile: eliminare cartella transitous/ + voce menu + handler)
import { openTransitousPage } from "../transitous/ui-transitous.js";

const qs = (id) => document.getElementById(id);
const setLoader = (on, text = "Attendere...") => {
    const el = qs("loader"); if (el) { el.innerText = text; el.style.display = on ? "block" : "none"; }
};

function haversineDistance(lat1, lon1, lat2, lon2) {
    const R = 6371e3;
    const φ1 = lat1 * Math.PI/180, φ2 = lat2 * Math.PI/180;
    const Δφ = (lat2-lat1) * Math.PI/180, Δλ = (lon2-lon1) * Math.PI/180;
    const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ/2) * Math.sin(Δλ/2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
};

const escapeHtml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function formatDateDisplay(dateString) {
    if (!dateString) return '';
    const parts = dateString.split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : dateString;
}

function formatDurationHHMM(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.round((seconds % 3600) / 60);
    return `${hours}h ${minutes}m`;
}

/**
 * Cerca in Wikipedia (italiano, poi inglese, poi lingua del paese)
 * un articolo nelle vicinanze delle coordinate (raggio 500m).
 * Restituisce { url, label } oppure null.
 */
async function resolveWikipediaLink(lat, lng, countryCode = null) {
    const langs = [];
    if (countryCode) {
        const cl = getWikipediaLang(countryCode);
        if (cl !== 'it' && cl !== 'en') langs.push(cl);
    }
    const order = ['it', 'en', ...langs];
    for (const lang of order) {
        try {
            const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${lat}|${lng}&gsradius=500&gslimit=10&format=json&origin=*`;
            const res = await fetchWithTimeout(url);
            const json = await res.json();
            const results = json?.query?.geosearch || [];
            if (results.length > 0) {
                const title = results[0].title;
                return {
                    url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title)}`,
                    label: lang === 'it' ? 'Wiki' : `Wiki (${lang})`,
                };
            }
        } catch (e) { /* prova la prossima lingua */ }
    }
    return null;
}

const app = {
    user: null, mapCtl: null,
    data: { pois: [], secondo: [], tipologie: [], programma: [] },
    currentLayer: "primo", routingWatchId: null, navigationActive: false, navigationToken: 0, firstRouteCalculated: false, locationWatchId: null, lastPos: null, navProfile: "driving", lastRoutingPoi: null, targetLat: null, targetLng: null,
    osmTourismActive: false, osmParkingActive: false, deferredPrompt: null,
    tempOldPos: null, undoTimeout: null,
    searchUi: { suggestions: [], debounce: null },
    wikidataCache: {},
    travelFilterOnlyLevel1: false,
    dayColors: ['#1a73e8', '#34a853', '#f4b400', '#db4437', '#9c27b0', '#ff6d00', '#2e7d32', '#c2185b'],

    getPassInputState() {
        const show = localStorage.getItem("poi_show_password") === "true";
        return {
            type: show ? "text" : "password",
            icon: show ? "fa-eye-slash" : "fa-eye"
        };
    },

    init() {
        const savedUser = localStorage.getItem("poi_user");
        if (savedUser) {
            try { this.user = JSON.parse(savedUser); this.showApp(); } catch(e) { localStorage.removeItem("poi_user"); }
        }

        if ("serviceWorker" in navigator) {
            navigator.serviceWorker.register("./sw.js").catch(err => console.warn("Errore SW:", err));
        }

        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault(); this.deferredPrompt = e;
            qs("btn-install-pwa").style.display = "flex";
        });

        qs("btn-install-pwa").onclick = async () => {
            if (!this.deferredPrompt) return;
            this.deferredPrompt.prompt();
            const { outcome } = await this.deferredPrompt.userChoice;
            if (outcome === 'accepted') this.deferredPrompt = null;
            qs("btn-install-pwa").style.display = "none";
        };

        // Eventi UI Principali
        qs("btn-toggle-sidebar").onclick = () => this.toggleSidebar();
        qs("pac-input").oninput = () => {
            qs("clear-search").style.display = qs("pac-input").value ? "block" : "none";
            this.queueSuggestions();
        };
        qs("btn-search").onclick = () => this.searchPoiByName(qs("pac-input").value);
        qs("pac-input").onkeydown = (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                this.searchPoiByName(qs("pac-input").value);
            }
        };
        qs("clear-search").onclick = () => { qs("pac-input").value = ""; this.hideSuggestions(); };
        // Chiude solo i suggerimenti quando si clicca fuori dalla ricerca;
        // il clic esterno non seleziona né modifica alcun risultato.
        document.addEventListener("click", (e) => {
            const searchWrapper = document.querySelector(".search-wrapper");
            if (searchWrapper && !searchWrapper.contains(e.target)) {
                this.hideSuggestions();
            }
        });
        qs("tgl-luoghi").onclick = () => this.switchLayer("primo");
        qs("tgl-poi").onclick = () => this.switchLayer("secondo");
        qs("btn-toggle-tourism").onclick = () => this.toggleOsm('tourism');
        qs("btn-toggle-parking").onclick = () => this.toggleOsm('parking');
        qs("btn-locate").onclick = () => this.locateMe();
        qs("btn-center-me").onclick = () => this.centerMapOnMe();
        qs("btn-login").onclick = () => this.doLogin();
        qs("btn-logout").onclick = () => this.logout();
        
        // Inserimento dinamico del pulsante "Nuovo Utente" nella schermata di login
        const btnLogin = qs("btn-login");
        if (btnLogin && !qs("btn-reg-trigger")) {
            const regBtn = document.createElement("button");
            regBtn.id = "btn-reg-trigger";
            regBtn.innerText = "Nuovo Utente";
            regBtn.style = "display:block; width:100%; margin-top:12px; padding:12px; background:none; color:var(--primary); border:2px solid var(--primary); border-radius:12px; font-weight:800; cursor:pointer; font-size:14px; transition:all 0.2s;";
            regBtn.onclick = () => this.openRegisterModal();
            btnLogin.after(regBtn);
        }

        // Applica preferenza visibilità password al login
        const lp = qs("login-pass");
        if (lp) {
            const ps = this.getPassInputState();
            lp.type = ps.type;
            const icon = lp.nextElementSibling;
            if (icon && icon.classList.contains("fa-solid")) {
                icon.classList.remove("fa-eye", "fa-eye-slash");
                icon.classList.add(ps.icon);
            }
        }

        qs("btn-travel-mgmt").onclick = () => this.openTravelModal();
        qs("btn-user-mgmt").onclick = () => this.openUserModal();
        qs("btn-type-mgmt").onclick = () => this.openTypeModal();
        qs("btn-transitous").onclick = () => this.openTransitousPage();
        qs("overlay").onclick = () => this.toggleSidebar(false);
        qs("btn-guide").onclick = () => this.openGuideModal();
        
        const loginGuide = qs("login-link-guide");
        if (loginGuide) loginGuide.onclick = () => this.openGuideModal();

        if (qs("poi-filter")) {
            qs("poi-filter").oninput = () => {
                qs("clear-poi-filter").style.display = qs("poi-filter").value ? "block" : "none";
                this.renderStoredMarkers();
            };
            qs("clear-poi-filter").onclick = () => { qs("poi-filter").value = ""; this.renderStoredMarkers(); };
        }

        if (!qs("routing-toolbar")) {
            const rt = document.createElement("div"); rt.id = "routing-toolbar";
            rt.style = "position:fixed; bottom:30px; left:50%; transform:translateX(-50%); background:white; padding:10px 20px; border-radius:30px; box-shadow:0 10px 25px rgba(0,0,0,0.2); display:none; align-items:center; gap:15px; z-index:1001;";
            rt.innerHTML = `<i id="route-profile-icon" class="fa-solid fa-car" style="color:var(--primary);"></i><span id="route-calculation-label" style="font-weight:bold; font-size:14px;">Automobile</span><span id="route-distance-text" style="font-weight:bold; font-size:14px;"></span><i class="fa-solid fa-circle-xmark" onclick="window.app.clearRouteUI()" style="cursor:pointer; color:#999; font-size:20px;"></i>`;
            rt.querySelector("#route-profile-icon").style.cursor = "pointer";
            rt.querySelector("#route-profile-icon").title = "Cambia modalità di percorso";
            rt.querySelector("#route-profile-icon").onclick = () => this.setNavProfile(this.navProfile === "driving" ? "walking" : "driving");
            document.body.appendChild(rt);
        }

        // Bottone Hard Refresh in basso a sinistra
        if (!qs("btn-hard-refresh")) {
            const hr = document.createElement("div");
            hr.id = "btn-hard-refresh";
            hr.innerHTML = `<i class="fa-solid fa-arrows-rotate"></i>`;
            hr.title = "Aggiorna forzatamente (Pulisce Cache)";
            hr.style = "position:fixed; bottom:20px; left:20px; width:36px; height:36px; background:white; border:1px solid #eee; border-radius:50%; display:flex; justify-content:center; align-items:center; cursor:pointer; z-index:9999; color:#bbb; box-shadow:0 2px 10px rgba(0,0,0,0.1); transition:all 0.2s;";
            hr.onmouseover = () => hr.style.color = "var(--primary)";
            hr.onmouseout = () => hr.style.color = "#bbb";
            hr.onclick = () => this.hardRefresh();
            document.body.appendChild(hr);
        }
    },

    showApp() {
        qs("login-screen").style.display = "none";
        qs("app-container").style.display = "block";
        if (this.user) {
            qs("u-name").innerText = this.user.username;
            qs("u-role").innerText = this.user.Ruolo || "Membro";

            // Aggiunta dinamica pulsante cambio password accanto allo username
            if (!qs("btn-chpass-trigger")) {
                const btn = document.createElement("i");
                btn.id = "btn-chpass-trigger";
                btn.className = "fa-solid fa-key";
                btn.style = "margin-left:10px; cursor:pointer; font-size:12px; color:var(--primary); vertical-align:middle;";
                btn.title = "Cambia la tua password";
                btn.onclick = () => this.changePasswordUI();
                qs("u-name").after(btn);
            }

            qs("btn-user-mgmt").style.display = (this.user.Ruolo === 'admin') ? "flex" : "none";
            qs("btn-type-mgmt").style.display = (this.user.Ruolo === 'admin') ? "flex" : "none";
        }
        this.initMap();
        this.syncData();
    },

    async syncData() {
        try {
            const r = await fetch(`api.php?user_id=${this.user.ID}`);
            this.data = await r.json();
            this.renderStoredMarkers();
            if (qs("modal-travel-content")) this.renderTravelProgram("modal-travel-content");
        } catch(e) { console.error("Sync Error:", e); }
    },

    // --- DRAGGABLE FIX ---
    makeDraggable(el, handle) {
        let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;
        handle.onmousedown = dragMouseDown;
        handle.ontouchstart = dragMouseDown;
        function dragMouseDown(e) {
            if (e.target.closest('button') || e.target.closest('i') || e.target.closest('input') || e.target.closest('select')) return;
            if (e.type === 'mousedown') e.preventDefault();
            if (el.style.transform !== "none") {
                const rect = el.getBoundingClientRect();
                el.style.transform = "none";
                el.style.top = rect.top + "px"; el.style.left = rect.left + "px";
                el.style.margin = "0";
            }
            pos3 = e.clientX || (e.touches && e.touches[0].clientX);
            pos4 = e.clientY || (e.touches && e.touches[0].clientY);
            document.onmouseup = closeDragElement;
            document.ontouchend = closeDragElement;
            document.onmousemove = elementDrag;
            document.ontouchmove = elementDrag;
        }
        function elementDrag(e) {
            const clientX = e.clientX || (e.touches && e.touches[0].clientX);
            const clientY = e.clientY || (e.touches && e.touches[0].clientY);
            pos1 = pos3 - clientX; pos2 = pos4 - clientY;
            pos3 = clientX; pos4 = clientY;
            el.style.top = (el.offsetTop - pos2) + "px";
            el.style.left = (el.offsetLeft - pos1) + "px";
        }
        function closeDragElement() {
            document.onmouseup = null; document.onmousemove = null;
            document.ontouchend = null; document.ontouchmove = null;
        }
    },

    // --- VIAGGIO ---
    async openTravelModal() {
        this.toggleSidebar(false); 
        if (qs("modal-travel-root")) return;

        // All'apertura del modale, mostriamo i POI archiviati solo se il filtro è già attivo
        this.mapCtl.setBaseLayersVisibility(this.travelFilterOnlyLevel1);
        if (this.travelFilterOnlyLevel1) {
            this.currentLayer = "primo";
            this.renderStoredMarkers();
        }
        this.mapCtl.map.closePopup(); // Chiude eventuali popup POI aperti
        this.togglePoiControls(false); // Disattiva UI gestione POI

        const modal = document.createElement('div');
        modal.id = "modal-travel-root";
        modal.style = "position:fixed; inset:0; z-index:10000; pointer-events:none;";
        modal.innerHTML = `
            <div id="travel-modal-container" style="position:absolute; top:50%; left:50%; transform:translate(-50%, -50%); background:white; width:90%; max-width:480px; max-height:85vh; border-radius:24px; display:flex; flex-direction:column; overflow:hidden; box-shadow: 0 20px 50px rgba(0,0,0,0.3); pointer-events:auto;">
                <div id="travel-modal-handle" style="padding:18px 20px; border-bottom:1px solid #eee; display:flex; justify-content:space-between; align-items:center; cursor:move; background:#f0f7ff; user-select:none;">
                    <h3 style="margin:0; font-size:17px;"><i class="fa-solid fa-route"></i> Gestione Viaggio</h3>
                    <div style="display:flex; gap:12px; align-items:center;">
                        <i class="fa-solid ${this.travelFilterOnlyLevel1 ? 'fa-filter-circle-xmark' : 'fa-filter'}" id="btn-toggle-filter-l1" style="cursor:pointer; font-size:18px; color:${this.travelFilterOnlyLevel1 ? 'var(--primary)' : '#999'};" title="${this.travelFilterOnlyLevel1 ? 'Rimuovi Filtro' : 'Filtra: Solo Luoghi (Liv. 1)'}"></i>
                        <i class="fa-solid fa-window-minimize" id="btn-minimize-travel" style="cursor:pointer; font-size:18px; color:#999;"></i>
                        <i class="fa-solid fa-circle-xmark" style="cursor:pointer; font-size:22px; color:#ccc;" onclick="window.app.closeTravelModal()"></i>
                    </div>
                </div>
                <div id="travel-modal-body" style="display:flex; flex-direction:column; overflow:hidden; flex:1;">
                    <div style="padding:15px; border-bottom:1px solid #eee; position: relative;">
                        <div style="position: relative; display: flex; align-items: center;">
                            <input type="text" id="travel-item-filter" class="form-input" placeholder="Cerca o seleziona punto..." style="margin: 0; padding-right: 60px;" autocomplete="off">
                            <div style="position: absolute; right: 10px; display: flex; gap: 8px; align-items: center;">
                                <i class="fa-solid fa-circle-xmark" id="clear-travel-filter" style="color: #999; cursor: pointer; display: none;"></i>
                                <i class="fa-solid fa-chevron-down" id="toggle-travel-list" style="color: #999; cursor: pointer;"></i>
                            </div>
                        </div>
                        <div id="travel-item-results" style="position: absolute; top: 55px; left: 15px; right: 15px; background: white; border-radius: 12px; box-shadow: 0 8px 25px rgba(0,0,0,0.15); z-index: 100; max-height: 250px; overflow-y: auto; display: none; border: 1px solid #eee;"></div>
                        <input type="hidden" id="travel-selected-value">
                        <input type="date" id="travel-search-date" class="form-input" value="${new Date().toISOString().split('T')[0]}" style="margin-top: 10px;">
                        <button id="btn-confirm-add-step" style="width:100%; padding:10px; background:var(--primary); color:white; border:none; border-radius:10px; font-weight:700; margin-top:5px;">Aggiungi Tappa</button>
                        <button onclick="window.app.drawFullTrip()" style="width:100%; padding:10px; background:#34a853; color:white; border:none; border-radius:10px; font-weight:700; margin-top:5px;"><i class="fa-solid fa-arrows-to-eye"></i> Visualizza Tutto</button>
                        <button onclick="window.app.openGoogleMapsFullTrip()" style="width:100%; padding:10px; background:#4285F4; color:white; border:none; border-radius:10px; font-weight:700; margin-top:5px;"><i class="fa-brands fa-google"></i> Intero Viaggio su GMaps</button>
                    </div>
                    <div id="modal-travel-content" style="flex:1; overflow-y:auto; padding:15px; background:#f2f2f7;"></div>
                    <div style="padding: 10px 15px; background: #fffde7; border-top: 1px solid #fff59d; font-size: 11px; color: #856404; display: flex; align-items: center; gap: 8px;">
                        <i class="fa-solid fa-circle-exclamation"></i>
                        <span>La gestione POI sulla mappa è temporaneamente disattivata per focalizzare la visualizzazione sull'itinerario.</span>
                    </div>
                </div>
            </div>`;
        document.body.appendChild(modal);
        this.makeDraggable(qs("travel-modal-container"), qs("travel-modal-handle"));
        this.renderTravelProgram("modal-travel-content");
        this.drawFullTrip();

        qs("btn-toggle-filter-l1").onclick = () => {
            this.travelFilterOnlyLevel1 = !this.travelFilterOnlyLevel1;
            const btn = qs("btn-toggle-filter-l1");
            btn.style.color = this.travelFilterOnlyLevel1 ? 'var(--primary)' : '#999';
            btn.className = `fa-solid ${this.travelFilterOnlyLevel1 ? 'fa-filter-circle-xmark' : 'fa-filter'}`;
            btn.title = this.travelFilterOnlyLevel1 ? 'Rimuovi Filtro' : 'Filtra: Solo Luoghi (Liv. 1)';
            
            // Logica per visualizzare/nascondere tutti i Luoghi (Livello 1) archiviati sulla mappa
            if (this.travelFilterOnlyLevel1) {
                this.currentLayer = "primo"; // Forza la visualizzazione dei nomi dei luoghi
                this.renderStoredMarkers();
                this.mapCtl.setBaseLayersVisibility(true);
            } else {
                this.mapCtl.setBaseLayersVisibility(false);
            }

            this.renderTravelProgram("modal-travel-content");
            this.drawFullTrip();
        };

        qs("btn-minimize-travel").onclick = () => {
            const body = qs("travel-modal-body");
            body.style.display = body.style.display === "none" ? "flex" : "none";
        };

        const filterInput = qs("travel-item-filter");
        const clearFilter = qs("clear-travel-filter");
        const resBox = qs("travel-item-results");

        const updateResults = (forceShowAll = false) => {
            const val = filterInput.value.toLowerCase();
            if (clearFilter) clearFilter.style.display = val ? "block" : "none";
            
            if (!forceShowAll && val.length < 1) { 
                resBox.style.display = "none"; 
                resBox.dataset.all = "false";
                return; 
            }
            
            resBox.dataset.all = forceShowAll ? "true" : "false";
            resBox.innerHTML = "";
            let hasResults = false;

            this.data.pois.forEach(p => {
                const children = (this.data.secondo || []).filter(s => String(s.IDLevel) === String(p.id));
                const filteredChildren = children.filter(s => s.name.toLowerCase().includes(val));
                const parentMatches = p.name.toLowerCase().includes(val);

                if (parentMatches || filteredChildren.length > 0 || forceShowAll) {
                    hasResults = true;
                    const group = document.createElement('div');
                    group.innerHTML = `<div style="background:#f8f9fa; padding:6px 15px; font-size:10px; font-weight:800; color:#999; text-transform:uppercase; border-bottom:1px solid #eee;">${this.highlightText(p.name, val)}</div>`;
                    
                    if (parentMatches || forceShowAll) {
                        const item = document.createElement('div');
                        item.style = "padding:10px 15px; cursor:pointer; font-size:14px; border-bottom:1px solid #f9f9f9;";
                        item.innerHTML = `<b>${this.highlightText(p.name, val)}</b> <small style="color:#999">(Centro)</small>`;
                        item.onclick = () => this.selectTravelItem(p.name, `primo|${p.id}`, p.lat, p.lng);
                        group.appendChild(item);
                    }
                    
                    (forceShowAll ? children : filteredChildren).forEach(s => {
                        const item = document.createElement('div');
                        item.style = "padding:10px 15px; cursor:pointer; font-size:14px; border-bottom:1px solid #f9f9f9;";
                        item.innerHTML = this.highlightText(s.name, val);
                        item.onclick = () => this.selectTravelItem(s.name, `secondo|${s.id}`, s.lat, s.lng);
                        group.appendChild(item);
                    });
                    resBox.appendChild(group);
                }
            });
            resBox.style.display = hasResults ? "block" : "none";
        };

        filterInput.oninput = () => updateResults(false);
        qs("toggle-travel-list").onclick = () => {
            const isVisible = resBox.style.display === "block";
            const isShowingAll = resBox.dataset.all === "true";
            
            if (isVisible && isShowingAll) {
                resBox.style.display = "none";
                resBox.dataset.all = "false";
            } else {
                updateResults(true);
            }
        };
        
        if (clearFilter) {
            clearFilter.onclick = () => { filterInput.value = ""; qs("travel-selected-value").value = ""; updateResults(false); };
        }

        qs("btn-confirm-add-step").onclick = async () => {
            const val = qs("travel-selected-value").value;
            if (!val) return;
            const [livello, id_poi] = val.split("|");
            setLoader(true);
            await fetch("api.php", { method: "POST", body: JSON.stringify({ action: "addStep", user_id: this.user.ID, id_poi, livello, data: qs("travel-search-date").value }) });
            await this.syncData(); setLoader(false); this.drawFullTrip();
        };
    },

    selectTravelItem(name, val, lat, lng) {
        qs("travel-item-filter").value = name; 
        qs("travel-selected-value").value = val;
        qs("travel-item-results").style.display = "none";
        if (lat && lng) this.mapCtl.setView({ lat: Number(lat), lng: Number(lng), zoom: 17 });
    },

    closeTravelModal() {
        if (qs('modal-travel-root')) qs('modal-travel-root').remove();
        this.mapCtl.setBaseLayersVisibility(true); // Ripristina visione normale
        this.togglePoiControls(true); // Riattiva UI gestione POI
        this.mapCtl.clearRoute();
    },

    async renderTravelProgram(targetId) {
        const container = qs(targetId);
        if (!container || !this.data.programma) return;
        const program = this.travelFilterOnlyLevel1 
            ? this.data.programma.filter(s => s.livello_poi === 'primo')
            : this.data.programma;
        const groups = {};
        program.forEach(s => { if (!groups[s.data_visita]) groups[s.data_visita] = []; groups[s.data_visita].push(s); });
        
        container.innerHTML = "";
        let globalStepIdx = 1;
        const sortedDates = Object.keys(groups).sort();

        sortedDates.forEach((date, dayIdx) => {
            const steps = groups[date];
            const color = this.dayColors[dayIdx % this.dayColors.length];
            const card = document.createElement('div');
            card.style = `margin-bottom: 15px; background: white; border-radius: 12px; overflow: hidden; border-left: 5px solid ${color};`;
            
            let stepsHtml = "";
            steps.forEach((s, idx) => {
                const currentIdx = globalStepIdx++;
                stepsHtml += `
                    <div style="display:flex; align-items:center; padding:10px 15px; border-bottom:1px solid #f9f9f9;">
                        <div style="width:22px; height:22px; border-radius:50%; background:${color}; color:white; display:flex; justify-content:center; align-items:center; font-size:11px; font-weight:bold; margin-right:10px;">${currentIdx}</div>
                        <div style="flex:1; font-size:14px;">${escapeHtml(s.poi_name)}</div>
                        <div style="display:flex; gap:10px;">
                            <i class="fa-solid fa-chevron-up" style="color:#ccc; cursor:pointer;" onclick="window.app.moveStepUI(${s.id}, '${date}', -1)"></i>
                            <i class="fa-solid fa-chevron-down" style="color:#ccc; cursor:pointer;" onclick="window.app.moveStepUI(${s.id}, '${date}', 1)"></i>
                            <i class="fa-solid fa-trash" style="color:#ffcccc; cursor:pointer;" onclick="window.app.deleteStep(${s.id})"></i>
                        </div>
                    </div>`;
                if (idx < steps.length - 1) {
                    stepsHtml += `<div id="leg-${date}-${idx}" style="margin-left:25px; border-left:2px solid #eee; padding:5px 20px; font-size:11px; color:#888; display:flex; justify-content:space-between; align-items:center;">...</div>`;
                }
            });

            card.innerHTML = `
                <div style="padding:12px; background:#fcfcfc; border-bottom:1px solid #eee; display:flex; justify-content:space-between; align-items:center;">
                    <span style="font-weight:700; cursor:pointer;" onclick="window.app.editTravelDate('${date}')">${formatDateDisplay(date)}</span>
                    <div style="display:flex; gap:10px; align-items:center;">
                        <i class="fa-brands fa-google" style="color:#4285F4; cursor:pointer;" title="Invia giorno a Google Maps" onclick="window.app.openGoogleMapsRouteByDate('${date}')"></i>
                        <i class="fa-solid fa-map-location-dot" style="color:${color}; cursor:pointer;" onclick="window.app.drawFullTrip('${date}')"></i>
                        <span id="stats-${date}" style="font-size:11px; color:#666; font-weight:bold;">...</span>
                    </div>
                </div>
                <div>${stepsHtml}</div>`;
            container.appendChild(card);
            this.updateDayStats(date, steps, color, globalStepIdx - steps.length);
        });
    },

    async updateDayStats(date, steps, color, startIdx) {
        if (steps.length < 2) { qs(`stats-${date}`).innerText = "Punto singolo"; return; }
        const res = await fetchMultiRoute(steps, "driving");
        if (res?.routes?.[0]) {
            const r = res.routes[0];
            qs(`stats-${date}`).innerHTML = `${(r.distance/1000).toFixed(1)}km · ${formatDurationHHMM(r.duration)}`;
            r.legs.forEach((leg, idx) => {
                const legEl = qs(`leg-${date}-${idx}`);
                if (legEl) {
                    legEl.innerHTML = `<span>${(leg.distance/1000).toFixed(1)}km · ${formatDurationHHMM(leg.duration)}</span>
                        <div style="display:flex; gap:8px;"><i class="fa-brands fa-google" style="color:#4285F4; cursor:pointer; font-size:10px;" title="Invia tappa a Google Maps" onclick="window.app.openGoogleMapsRouteByLeg('${date}', ${idx})"></i>
                        <i class="fa-solid fa-route" style="color:${color}; cursor:pointer;" onclick="window.app.drawFullTrip('${date}', ${idx})"></i></div>`;
                }
            });
        }
    },

    async drawFullTrip(targetDate = null, targetLegIdx = null) {
        this.mapCtl.clearRoute();
        if (!this.data.programma.length) return;
        setLoader(true, "Mappa itinerario...");
        try {
            const program = this.travelFilterOnlyLevel1 
                ? this.data.programma.filter(s => s.livello_poi === 'primo')
                : this.data.programma;
            if (!program.length) return;

            const groups = {};
            program.forEach(s => { if (!groups[s.data_visita]) groups[s.data_visita] = []; groups[s.data_visita].push(s); });
            const sortedDates = Object.keys(groups).sort();
            let allBounds = window.L.latLngBounds([]);
            let focusBounds = null;
            let currentIdx = 1;

            for (let i = 0; i < sortedDates.length; i++) {
                const date = sortedDates[i];
                const steps = groups[date];
                const color = this.dayColors[i % this.dayColors.length];
                
                if (steps.length >= 2) {
                        const res = await fetchMultiRoute(steps, "driving");
                    if (res?.routes?.[0]) {
                        const r = res.routes[0];
                        const isTargetDay = (targetDate === date && targetLegIdx === null);
                        const weight = targetDate === null ? 5 : (isTargetDay ? 10 : 2);
                        const label = isTargetDay ? `${(r.distance/1000).toFixed(1)}km · ${formatDurationHHMM(r.duration)}` : "";

                        this.mapCtl.drawRoute(r.geometry, false, steps, color, label, false, currentIdx, weight, () => this.drawFullTrip(date));
                        
                        const dayLayer = window.L.geoJSON(r.geometry);
                        allBounds.extend(dayLayer.getBounds());
                        if (isTargetDay) focusBounds = dayLayer.getBounds();

                        if (targetDate === date && targetLegIdx !== null && r.legs[targetLegIdx]) {
                            const leg = r.legs[targetLegIdx];
                            const legInfo = `${(leg.distance/1000).toFixed(1)}km · ${formatDurationHHMM(leg.duration)}`;
                            const legRes = await fetchRoute(steps[targetLegIdx].lat, steps[targetLegIdx].lng, steps[targetLegIdx+1].lat, steps[targetLegIdx+1].lng, "driving");
                            if (legRes?.routes?.[0]) {
                                this.mapCtl.drawRoute(legRes.routes[0].geometry, false, [steps[targetLegIdx], steps[targetLegIdx+1]], color, legInfo, false, currentIdx + targetLegIdx, 14, () => this.drawFullTrip(date, targetLegIdx));
                                focusBounds = window.L.geoJSON(legRes.routes[0].geometry).getBounds();
                            }
                        }
                    }
                }
                currentIdx += steps.length;
            }
            if (focusBounds) this.mapCtl.map.fitBounds(focusBounds, { padding: [50, 50] });
            else if (allBounds.isValid()) this.mapCtl.map.fitBounds(allBounds, { padding: [50, 50] });
        } catch (e) { console.error(e); } finally { setLoader(false); }
    },

    // --- ALTRE FUNZIONI VIAGGIO ---
    async moveStepUI(stepId, date, delta) {
        const daySteps = this.data.programma.filter(s => s.data_visita === date);
        const idx = daySteps.findIndex(s => s.id == stepId);
        const targetIdx = idx + delta;
        if (targetIdx < 0 || targetIdx >= daySteps.length) return;
        const ids = daySteps.map(s => s.id); [ids[idx], ids[targetIdx]] = [ids[targetIdx], ids[idx]];
        setLoader(true);
        await fetch("api.php", { method: "POST", body: JSON.stringify({ action: "reorderSteps", user_id: this.user.ID, ids }) });
        await this.syncData(); setLoader(false); this.drawFullTrip();
    },

    async deleteStep(id) {
        if (!confirm("Rimuovere questa tappa?")) return;
        setLoader(true);
        try {
            const response = await fetch("api.php", { method: "POST", body: JSON.stringify({ action: "deleteStep", user_id: this.user.ID, id }) });
            const result = await response.json();
            if (result.status !== "success") throw new Error(result.message || "Impossibile rimuovere la tappa");
            await this.syncData();
            this.drawFullTrip();
        } catch (error) {
            console.error("Errore rimozione tappa:", error);
            alert(error.message || "Impossibile rimuovere la tappa");
        } finally {
            setLoader(false);
        }
    },

    openGoogleMapsRoute(steps) {
        if (!steps || steps.length < 2) {
            alert("Seleziona almeno due tappe per generare un percorso.");
            return;
        }
        const origin = `${steps[0].lat},${steps[0].lng}`;
        const destination = `${steps[steps.length - 1].lat},${steps[steps.length - 1].lng}`;
        let waypoints = "";
        if (steps.length > 2) {
            // Google Maps supporta fino a 9 waypoint nelle URL standard
            const pts = steps.slice(1, -1).map(s => `${s.lat},${s.lng}`);
            waypoints = "&waypoints=" + encodeURIComponent(pts.join('|'));
        }
        const url = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}${waypoints}&travelmode=driving`;
        window.open(url, '_blank');
    },

    openGoogleMapsFullTrip() {
        this.openGoogleMapsRoute(this.data.programma);
    },

    openGoogleMapsRouteByDate(date) {
        const daySteps = this.data.programma.filter(s => s.data_visita === date);
        this.openGoogleMapsRoute(daySteps);
    },

    openGoogleMapsRouteByLeg(date, idx) {
        const daySteps = this.data.programma.filter(s => s.data_visita === date);
        if (daySteps[idx] && daySteps[idx+1]) {
            this.openGoogleMapsRoute([daySteps[idx], daySteps[idx+1]]);
        }
    },

    async editTravelDate(oldDate) {
        const modal = document.createElement('div');
        modal.id = "modal-edit-date-root";
        modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:10000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter:blur(4px);";
        modal.innerHTML = `
            <div style="background:white; width:100%; max-width:350px; border-radius:24px; padding:25px; box-shadow:0 20px 50px rgba(0,0,0,0.3);">
                <h3 style="margin-top:0; margin-bottom:20px; font-weight:800; color:var(--primary);">Sposta Data Viaggio</h3>
                
                <p style="font-size:13px; color:#666; margin-bottom:15px;">Tutte le tappe a partire da questa data verranno spostate proporzionalmente.</p>

                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Seleziona Nuova Data</label>
                <input type="date" id="new-travel-date" class="form-input" value="${oldDate}">
                
                <div style="display:flex; gap:10px; margin-top:10px;">
                    <button id="btn-save-new-date" style="flex:2; padding:14px; background:var(--primary); color:white; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Salva</button>
                    <button onclick="this.closest('#modal-edit-date-root').remove()" style="flex:1; padding:14px; background:#eee; color:#666; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Annulla</button>
                </div>
            </div>`;
        
        document.body.appendChild(modal);

        qs("btn-save-new-date").onclick = async () => {
            const newDate = qs("new-travel-date").value;
            if (!newDate || newDate === oldDate) return modal.remove();
            
            setLoader(true);
            await fetch("api.php", { 
                method: "POST", 
                body: JSON.stringify({ 
                    action: "shiftDates", 
                    user_id: this.user.ID, 
                    old_date: oldDate, 
                    new_date: newDate 
                }) 
            });
            modal.remove();
            await this.syncData(); 
            setLoader(false);
        };
    },

    // --- TRASPORTO PUBBLICO (Transitous) ---
    // Pagina autonoma raggiungibile SOLO dal menu hamburger.
    // Il modulo è separato: per rimuoverlo eliminare la cartella transitous/,
    // la voce #btn-transitous in index.html e questo handler.
    openTransitousPage() {
        this.toggleSidebar(false);
        if (qs("modal-travel-root")) this.closeTravelModal();
        this.mapCtl.map.closePopup();
        openTransitousPage({
            // Interfaccia minima per il modulo Transitous (nessuna dipendenza dal routing esistente)
            map: this.mapCtl.map,
            drawRoute: (geo, fit) => this.mapCtl.drawRoute(geo, fit),
            lastPos: this.lastPos,
        }, {
            // Contesto dati POI: riusato come sorgente partenza/destinazione (sola lettura)
            data: this.data,
        });
    },

    // --- GESTIONE ADMIN (UTENTI & TIPI) ---
    openUserModal() {
        this.toggleSidebar(false);
        const modal = document.createElement('div');
        modal.id = "modal-user-root";
        modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:10000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter:blur(4px);";
        modal.innerHTML = `
            <div style="background:white; width:100%; max-width:420px; border-radius:24px; display:flex; flex-direction:column; overflow:hidden; box-shadow: 0 20px 50px rgba(0,0,0,0.3);">
                <div style="padding:18px 20px; background:#f8f9fa; border-bottom:1px solid #eee; display:flex; justify-content:space-between; align-items:center;">
                    <h3 style="margin:0; font-size:17px;"><i class="fa-solid fa-users-gear" style="color:var(--primary)"></i> Gestione Utenti</h3>
                    <div style="display:flex; gap:15px; align-items:center;">
                        <i class="fa-solid fa-user-plus" id="btn-add-user-modal" style="cursor:pointer; font-size:18px; color:var(--primary);" title="Aggiungi Utente"></i>
                        <i class="fa-solid fa-circle-xmark" style="cursor:pointer; font-size:22px; color:#ccc;" onclick="this.closest('#modal-user-root').remove()"></i>
                    </div>
                </div>
                <div id="user-list-container" style="flex:1; max-height:60vh; overflow-y:auto; padding:5px;"></div>
            </div>`;
        document.body.appendChild(modal);
        qs("btn-add-user-modal").onclick = () => this.showUserEditModal();
        this.renderUserList();
    },

    renderUserList() {
        const container = qs("user-list-container");
        if (!container || !this.data.utenti) return;
        
        container.innerHTML = "";
        this.data.utenti.forEach(u => {
            const isMe = String(u.ID) === String(this.user.ID);
            const row = document.createElement("div");
            row.style = "padding:15px 20px; border-bottom:1px solid #f0f0f0; display:flex; justify-content:space-between; align-items:center;";
            row.innerHTML = `
                <div>
                    <div style="font-weight:700; color:var(--text);">${escapeHtml(u.User)} ${isMe ? '<small style="color:var(--primary)">(Io)</small>' : ''}</div>
                    <div style="font-size:11px; color:#999; text-transform:uppercase; font-weight:800; margin-top:2px;">${u.Ruolo}</div>
                </div>
                <div style="display:flex; gap:15px;">
                    <i class="fa-solid fa-rotate-left btn-reset-u" style="color:#f4b400; cursor:pointer;" title="Reset Password e invia mail"></i>
                    <i class="fa-solid fa-user-pen btn-edit-u" style="color:var(--primary); cursor:pointer;" title="Modifica"></i>
                    ${!isMe ? '<i class="fa-solid fa-trash-can btn-del-u" style="color:var(--danger); cursor:pointer;" title="Elimina"></i>' : ''}
                </div>`;
            
            row.querySelector(".btn-edit-u").onclick = () => this.showUserEditModal(u);
            row.querySelector(".btn-reset-u").onclick = () => {
                if (confirm(`Vuoi resettare la password di "${u.User}"?\n\nVerrà generata una nuova password casuale e inviata immediatamente al suo indirizzo email.`)) {
                    this.resetUserPassword(id = u.ID);
                }
            };

            const delBtn = row.querySelector(".btn-del-u");
            if (delBtn) {
                delBtn.onclick = () => {
                    if (confirm(`⚠️ ELIMINAZIONE DEFINITIVA\n\nStai eliminando l'utente "${u.User}".\n\nVerranno cancellati PER SEMPRE tutti i suoi Luoghi (Liv. 1), POI (Liv. 2) e Programmi Viaggio.\n\nQuesta operazione non è reversibile. Confermi?`)) this.deleteUserUI(u.ID);
                };
            }
            container.appendChild(row);
        });
    },

    showUserEditModal(u = null) {
        const isEdit = !!u;
        const modal = document.createElement('div');
        modal.id = "modal-edit-user-root";
        modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:11000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter:blur(4px);";
        modal.innerHTML = `
            <div style="background:white; width:100%; max-width:360px; border-radius:24px; padding:25px; box-shadow:0 20px 50px rgba(0,0,0,0.3);">
                <h3 style="margin-top:0; margin-bottom:20px; font-weight:800; color:var(--primary);">${isEdit ? 'Modifica Utente' : 'Nuovo Utente'}</h3>
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Username</label>
                <input id="edit-u-name" class="form-input" value="${isEdit ? escapeHtml(u.User) : ''}" placeholder="utente@example.invalid">
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Password ${isEdit ? '(lascia vuoto per non cambiare)' : ''}</label>
                <div style="position:relative;">
                    <input type="${this.getPassInputState().type}" id="edit-u-pass" class="form-input" placeholder="Password" style="padding-right:40px;">
                    <i class="fa-solid ${this.getPassInputState().icon}" onclick="window.app.togglePassVisibility('edit-u-pass', this)" style="position:absolute; right:12px; top:17px; cursor:pointer; color:#999;"></i>
                </div>
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Ruolo</label>
                <select id="edit-u-role" class="form-input">
                    <option value="user" ${isEdit && u.Ruolo === 'user' ? 'selected' : ''}>User</option>
                    <option value="admin" ${isEdit && u.Ruolo === 'admin' ? 'selected' : ''}>Admin</option>
                </select>
                <div style="display:flex; gap:10px; margin-top:10px;">
                    <button id="btn-save-user-final" style="flex:2; padding:14px; background:var(--primary); color:white; border:none; border-radius:12px; font-weight:700; cursor:pointer;">${isEdit ? 'Aggiorna' : 'Crea'}</button>
                    <button onclick="this.closest('#modal-edit-user-root').remove()" style="flex:1; padding:14px; background:#eee; color:#666; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Annulla</button>
                </div>
            </div>`;
        document.body.appendChild(modal);
        qs("btn-save-user-final").onclick = async () => {
            const user_name = qs("edit-u-name").value.trim();
            const pass = qs("edit-u-pass").value.trim();
            const role = qs("edit-u-role").value;
            if (!user_name) return alert("Inserisci username");
            if (!isEdit && !pass && role === 'admin') return alert("La password è obbligatoria per gli amministratori");
            setLoader(true, "Salvataggio...");
            const r = await fetch("api.php", { method: "POST", body: JSON.stringify({ action: "saveUser", user_id: this.user.ID, id: isEdit ? u.ID : null, user_name, pass, role }) });
            const res = await r.json();
            if (res.status === "error") {
                alert(res.message);
                setLoader(false);
            } else {
                modal.remove(); 
                await this.syncData(); 
                this.renderUserList(); 
                setLoader(false);
            }
        };
    },

    openRegisterModal() {
        const modal = document.createElement('div');
        modal.id = "modal-register-root";
        modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:11000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter:blur(4px);";
        modal.innerHTML = `
            <div style="background:white; width:100%; max-width:360px; border-radius:24px; padding:25px; box-shadow:0 20px 50px rgba(0,0,0,0.3);">
                <h3 style="margin-top:0; margin-bottom:20px; font-weight:800; color:var(--primary);">Registrazione Nuovo Utente</h3>
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Indirizzo Email (Username)</label>
                <input type="email" id="reg-email" class="form-input" placeholder="utente@example.invalid">
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Password (Consigliata)</label>
                <div style="position:relative;">
                    <input type="${this.getPassInputState().type}" id="reg-pass" class="form-input" placeholder="Password" style="padding-right:40px;">
                    <i class="fa-solid ${this.getPassInputState().icon}" onclick="window.app.togglePassVisibility('reg-pass', this)" style="position:absolute; right:12px; top:17px; cursor:pointer; color:#999;"></i>
                </div>
                <div style="display:flex; gap:10px; margin-top:10px;">
                    <button id="btn-do-register" style="flex:2; padding:14px; background:var(--primary); color:white; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Registrati</button>
                    <button onclick="this.closest('#modal-register-root').remove()" style="flex:1; padding:14px; background:#eee; color:#666; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Annulla</button>
                </div>
            </div>`;
        document.body.appendChild(modal);

        qs("btn-do-register").onclick = async () => {
            const email = qs("reg-email").value.trim();
            const pass = qs("reg-pass").value.trim();
            const btn = qs("btn-do-register");
            
            if (!email) return alert("L'indirizzo email è obbligatorio");
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return alert("Inserisci un formato email valido");
            
            if (!pass) {
                if (!confirm("⚠️ ATTENZIONE: Password mancante\n\nNon hai inserito una password. Anche se la registrazione è possibile, i tuoi dati non saranno protetti.\n\nVuoi davvero procedere senza password?")) return;
            }

            const originalHtml = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin"></i> Verifica in corso...`;

            setLoader(true, "Registrazione in corso...");
            try {
                const r = await fetch("api.php", { method: "POST", body: JSON.stringify({ action: "register", email, pass }) });
                const res = await r.json();
                if (res.status === "success") {
                    alert("Registrazione completata! Ora puoi effettuare il login.");
                    modal.remove();
                } else alert(res.message);
            } catch (e) {
                alert("Errore durante la connessione al server.");
            } finally {
                setLoader(false);
                btn.disabled = false;
                btn.innerHTML = originalHtml;
            }
        };
    },

    changePasswordUI() {
        if (qs("modal-chpass-root")) return;
        const modal = document.createElement('div');
        modal.id = "modal-chpass-root";
        modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:11000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter:blur(4px);";
        modal.innerHTML = `
            <div style="background:white; width:100%; max-width:350px; border-radius:24px; padding:25px; box-shadow:0 20px 50px rgba(0,0,0,0.3);">
                <h3 style="margin-top:0; margin-bottom:20px; font-weight:800; color:var(--primary);">Cambia Password</h3>
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Nuova Password</label>
                <div style="position:relative;">
                    <input type="${this.getPassInputState().type}" id="new-chpass" class="form-input" placeholder="Minimo 6 caratteri" style="padding-right:40px;">
                    <i class="fa-solid ${this.getPassInputState().icon}" onclick="window.app.togglePassVisibility('new-chpass', this)" style="position:absolute; right:12px; top:17px; cursor:pointer; color:#999;"></i>
                </div>
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Conferma Password</label>
                <div style="position:relative;">
                    <input type="${this.getPassInputState().type}" id="conf-chpass" class="form-input" placeholder="Ripeti la password" style="padding-right:40px;">
                    <i class="fa-solid ${this.getPassInputState().icon}" onclick="window.app.togglePassVisibility('conf-chpass', this)" style="position:absolute; right:12px; top:17px; cursor:pointer; color:#999;"></i>
                </div>
                <div style="display:flex; gap:10px; margin-top:10px;">
                    <button id="btn-save-chpass" style="flex:2; padding:14px; background:var(--primary); color:white; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Aggiorna</button>
                    <button onclick="this.closest('#modal-chpass-root').remove()" style="flex:1; padding:14px; background:#eee; color:#666; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Annulla</button>
                </div>
            </div>`;
        document.body.appendChild(modal);

        qs("btn-save-chpass").onclick = async () => {
            const pass = qs("new-chpass").value;
            const conf = qs("conf-chpass").value;
            
            if (!pass || pass.length < 6) return alert("La password deve essere di almeno 6 caratteri");
            if (pass !== conf) return alert("Le password non coincidono");

            setLoader(true, "Aggiornamento...");
            try {
                const r = await fetch("api.php", { 
                    method: "POST", 
                    body: JSON.stringify({ action: "changePassword", user_id: this.user.ID, new_pass: pass }) 
                });
                const res = await r.json();
                if (res.status === "success") {
                    alert("Password aggiornata con successo!");
                    modal.remove();
                } else alert(res.message);
            } catch (e) { alert("Errore di connessione al server"); }
            finally { setLoader(false); }
        };
    },

    togglePassVisibility(inputId, icon) {
        const el = qs(inputId);
        if (!el) return;
        const show = el.type === "password";
        el.type = show ? "text" : "password";
        localStorage.setItem("poi_show_password", show);
        icon.classList.toggle("fa-eye", !show);
        icon.classList.toggle("fa-eye-slash", show);
    },

    async resetUserPassword(id) {
        setLoader(true, "Reset in corso...");
        try {
            const r = await fetch("api.php", { 
                method: "POST", 
                body: JSON.stringify({ action: "resetPasswordAdmin", user_id: this.user.ID, id }) 
            });
            const res = await r.json();
            alert(res.message);
        } catch (e) { alert("Errore di connessione"); }
        finally { setLoader(false); }
    },

    async deleteUserUI(id) {
        setLoader(true, "Eliminazione...");
        const r = await fetch("api.php", { method: "POST", body: JSON.stringify({ action: "deleteUser", user_id: this.user.ID, id }) });
        const res = await r.json();
        if (res.status === "error") alert(res.message);
        await this.syncData(); this.renderUserList(); setLoader(false);
    },

    openTypeModal() {
        this.toggleSidebar(false);
        const modal = document.createElement('div');
        modal.id = "modal-type-root";
        modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:10000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter:blur(4px);";
        modal.innerHTML = `
            <div style="background:white; width:100%; max-width:420px; border-radius:24px; display:flex; flex-direction:column; overflow:hidden; box-shadow: 0 20px 50px rgba(0,0,0,0.3);">
                <div style="padding:18px 20px; background:#f8f9fa; border-bottom:1px solid #eee; display:flex; justify-content:space-between; align-items:center;">
                    <h3 style="margin:0; font-size:17px;"><i class="fa-solid fa-tags" style="color:var(--primary)"></i> Tipologie POI</h3>
                    <div style="display:flex; gap:15px; align-items:center;">
                        <i class="fa-solid fa-plus-circle" id="btn-add-type-modal" style="cursor:pointer; font-size:18px; color:var(--primary);" title="Aggiungi Tipologia"></i>
                        <i class="fa-solid fa-circle-xmark" style="cursor:pointer; font-size:22px; color:#ccc;" onclick="this.closest('#modal-type-root').remove()"></i>
                    </div>
                </div>
                <div id="type-list-container" style="flex:1; max-height:60vh; overflow-y:auto; padding:5px;"></div>
            </div>`;
        document.body.appendChild(modal);
        qs("btn-add-type-modal").onclick = () => this.showTypeEditModal();
        this.renderTypeList();
    },

    renderTypeList() {
        const container = qs("type-list-container");
        if (!container || !this.data.tipologie) return;
        container.innerHTML = "";
        this.data.tipologie.forEach(t => {
            const row = document.createElement("div");
            row.style = "padding:12px 20px; border-bottom:1px solid #f0f0f0; display:flex; justify-content:space-between; align-items:center;";
            row.innerHTML = `
                <div style="display:flex; align-items:center; gap:15px;">
                    <i class="${t.icona}" style="color:${t.colore}; font-size:18px; width:24px; text-align:center;"></i>
                    <span style="font-weight:600;">${escapeHtml(t.tipo)}</span>
                </div>
                <div style="display:flex; gap:15px;">
                    <i class="fa-solid fa-pen-to-square btn-edit-t" style="color:var(--primary); cursor:pointer;" title="Modifica"></i>
                    <i class="fa-solid fa-trash-can btn-del-t" style="color:var(--danger); cursor:pointer;" title="Elimina"></i>
                </div>`;
            row.querySelector(".btn-edit-t").onclick = () => this.showTypeEditModal(t);
            row.querySelector(".btn-del-t").onclick = () => {
                if (confirm(`Eliminare la tipologia ${t.tipo}?`)) this.deleteTypeUI(t.ID);
            };
            container.appendChild(row);
        });
    },

    showTypeEditModal(t = null) {
        const isEdit = !!t;
        const modal = document.createElement('div');
        modal.id = "modal-edit-type-root";
        modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:11000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter:blur(4px);";
        modal.innerHTML = `
            <div style="background:white; width:100%; max-width:350px; border-radius:24px; padding:25px; box-shadow:0 20px 50px rgba(0,0,0,0.3);">
                <h3 style="margin-top:0; margin-bottom:20px; font-weight:800; color:var(--primary);">${isEdit ? 'Modifica Tipologia' : 'Nuova Tipologia'}</h3>
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Nome</label>
                <input id="edit-t-name" class="form-input" value="${isEdit ? escapeHtml(t.tipo) : ''}" placeholder="Esempio: Museo">
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Colore (HEX)</label>
                <input type="color" id="edit-t-color" class="form-input" value="${isEdit ? t.colore : '#1a73e8'}" style="height:50px;">
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Icona FontAwesome</label>
                <input id="edit-t-icon" class="form-input" value="${isEdit ? t.icona : 'fa-solid fa-location-dot'}" placeholder="fa-solid fa-...">
                <div style="display:flex; gap:10px; margin-top:10px;">
                    <button id="btn-save-type-final" style="flex:2; padding:14px; background:var(--primary); color:white; border:none; border-radius:12px; font-weight:700; cursor:pointer;">${isEdit ? 'Aggiorna' : 'Crea'}</button>
                    <button onclick="this.closest('#modal-edit-type-root').remove()" style="flex:1; padding:14px; background:#eee; color:#666; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Annulla</button>
                </div>
            </div>`;
        document.body.appendChild(modal);
        qs("btn-save-type-final").onclick = async () => {
            const tipo = qs("edit-t-name").value.trim();
            const colore = qs("edit-t-color").value;
            const icona = qs("edit-t-icon").value.trim();
            if (!tipo) return alert("Inserisci nome");
            setLoader(true, "Salvataggio...");
            const r = await fetch("api.php", { method: "POST", body: JSON.stringify({ action: "saveType", user_id: this.user.ID, id: isEdit ? t.ID : null, tipo, colore, icona }) });
            const res = await r.json();
            if (res.status === "error") alert(res.message);
            modal.remove(); await this.syncData(); this.renderTypeList(); setLoader(false);
        };
    },

    async deleteTypeUI(id) {
        setLoader(true, "Eliminazione...");
        const r = await fetch("api.php", { method: "POST", body: JSON.stringify({ action: "deleteType", user_id: this.user.ID, id }) });
        const res = await r.json();
        if (res.status === "error") alert(res.message);
        await this.syncData(); this.renderTypeList(); setLoader(false);
    },

    // --- IDENTIFICAZIONE & WIKIPEDIA ---
    initMap() { 
        this.mapCtl = createLeafletMap({ 
            elementId: "map", 
            onDblClick: async (ll) => {
                if (qs("modal-travel-root")) return;
                setLoader(true, "Identificazione POI...");
                const info = await reverseGeocodePhoton(ll.lat, ll.lng);
                const bestMatch = await this.identifyBestWikipediaMatch(ll.lat, ll.lng, info?.name, info?.tags?.country_code);
                setLoader(false);
                this.renderExternalPoiResult(bestMatch || { lat: ll.lat, lng: ll.lng, name: info?.name || "Punto sulla mappa", kind: "Coordinate" }, "Mappa");
            },
            onMoveEnd: () => {
                if (qs("modal-travel-root")) return;
                if (this.osmTourismActive) this.loadOsmFeatures('tourism');
                if (this.osmParkingActive) this.loadOsmFeatures('parking');
            }
        }); 
    },

    async identifyBestWikipediaMatch(lat, lng, refName, countryCode) {
        try {
            const lang = getWikipediaLang(countryCode);
            const geo = await fetchWikipediaGeoSearch(lat, lng, 150, lang);
            const candidates = geo?.query?.geosearch || [];
            if (!candidates.length) return null;
            
            // Trova il candidato più vicino o con nome simile
            const best = candidates.sort((a, b) => a.dist - b.dist)[0];
            return { lat: best.lat, lng: best.lon, name: best.title, kind: "Wikipedia" };
        } catch(e) { return null; }
    },

    // --- RICERCA & SUGGESTIONS ---
    async searchPoiByName(q) {
        if (qs("modal-travel-root")) return;
        if (!q || q.length < 3) return;
        this.hideSuggestions(); setLoader(true, "Ricerca...");
        try {
            const center = this.mapCtl.map.getCenter();
            let hits = await fetchPoisByName({ queryText: q, limit: 5, lat: center.lat, lng: center.lng });
            if (!hits.length) {
                const variants = await fetchWikidataSearch(q);
                if (variants?.search?.length) {
                    hits = await fetchPoisByName({ queryText: variants.search[0].label, limit: 1, lat: center.lat, lng: center.lng });
                }
            }
            if (hits.length) this.renderExternalPoiResult(hits[0], "Trovato");
            else alert("Nessun risultato soddisfacente");
        } finally { setLoader(false); }
    },

    async renderExternalPoiResult(poi, meta) {
        const { lat, lng, name, kind } = poi;
        this.mapCtl.setView({ lat, lng, zoom: 17 });
        const div = document.createElement("div"); div.className = "popup-wrapper";

        let wikiUrl = `https://it.wikipedia.org/wiki/${encodeURIComponent(name)}`;
        let wikiLabel = "Wiki";
        try {
            if (this.currentLayer === "primo") {
                wikiUrl = `https://it.wikipedia.org/wiki/${encodeURIComponent(name)}`;
            } else {
            const info = await reverseGeocodePhoton(Number(lat), Number(lng));
            const resolved = await resolveWikipediaLink(Number(lat), Number(lng), info?.tags?.country_code);
            if (resolved) { wikiUrl = resolved.url; wikiLabel = resolved.label; }
            }
        } catch (e) {}

        div.innerHTML = `<b style="color:var(--primary)">${escapeHtml(name)}</b><br><small>${escapeHtml(kind || "Punto interesse")}</small>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:5px; margin-top:10px;">
                <button class="p-btn btn-add" style="background:var(--primary); color:white; grid-column:span 2;">Salva in Archivio</button>
                <button class="p-btn btn-nav" style="background:#4285F4; color:white;">Vai</button>
                <button class="p-btn btn-wiki" style="background:#f8f9fa;" onclick="window.open('${wikiUrl}', '_blank')">${escapeHtml(wikiLabel)}</button>
            </div>`;
        div.querySelector(".btn-add").onclick = () => {
            this.mapCtl.map.closePopup();
            if (this.currentLayer === "primo") this.showPoiPrimoModal(poi); else this.showPoiSecondoModal(poi);
        };
        div.querySelector(".btn-nav").onclick = () => this.startRouting(poi);
        this.mapCtl.openPopup({ lat, lng, contentElOrHtml: div });
    },

    highlightText(text, query) {
        if (!query) return escapeHtml(text);
        try {
            const escapedText = escapeHtml(text);
            const escapedQuery = escapeHtml(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(`(${escapedQuery})`, "gi");
            return escapedText.replace(regex, '<mark style="background: #fff59d; color: #000; padding: 0 2px; border-radius: 2px;">$1</mark>');
        } catch (e) { return escapeHtml(text); }
    },

    // --- ARCHIVIO (SIDEBAR & ACCORDION) ---
    renderStoredMarkers() {
        this.mapCtl.clearStoredMarkers();
        const side = qs("sidebar-list"); side.innerHTML = "";
        const filterText = (qs("poi-filter")?.value || "").toLowerCase();
        const isFiltering = filterText.length > 0;

        if (this.currentLayer === "primo") {
            this.data.pois.filter(p => p.name.toLowerCase().includes(filterText)).forEach(p => {
                const hasChildren = (this.data.secondo || []).some(s => String(s.IDLevel) === String(p.id));
                const isOwner = String(p.created_by) === String(this.user.ID);
                const labelHtml = `<div style="background:white; border:2px solid var(--primary); padding:4px 12px; border-radius:20px; font-weight:800; color:var(--primary); white-space:nowrap; box-shadow:0 2px 12px rgba(0,0,0,0.15); font-size:13px; transform:translate(-50%, -50%); display:inline-block;">${escapeHtml(p.name)}</div>`;

                this.mapCtl.addStoredMarker({ 
                    lat: Number(p.lat), 
                    lng: Number(p.lng), 
                    html: labelHtml, 
                    onSelect: () => this.openStoredPopup(p)
                });
                const item = document.createElement("div"); item.className = "menu-item";
                item.innerHTML = `<span style="flex:1">${this.highlightText(p.name, filterText)}</span>
                    <div style="display:flex; gap:10px;">
                        <i class="fa-solid fa-map-location-dot btn-maps" style="color:#34a853; cursor:pointer;" title="Apri in Google Maps"></i>
                        ${isOwner ? '<i class="fa-solid fa-pen btn-edit" style="color:#ccc; cursor:pointer;"></i>' : ''}
                        ${isOwner && !hasChildren ? '<i class="fa-solid fa-trash btn-del" style="color:#ffcccc; cursor:pointer;"></i>' : ''}
                    </div>`;
                item.querySelector(".btn-maps").onclick = (e) => { e.stopPropagation(); window.open(`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`); };
                item.querySelector(".btn-edit").onclick = (e) => { e.stopPropagation(); this.editPoiUI(p, 'primo'); };
                const btnDel = item.querySelector(".btn-del");
                if (btnDel) btnDel.onclick = (e) => { e.stopPropagation(); this.deletePoiUI(p, 'primo'); };
                item.onclick = () => { this.mapCtl.setView({ lat: p.lat, lng: p.lng, zoom: 17 }); this.toggleSidebar(false); };
                side.appendChild(item);
            });
        } else {
            // Accordion per il secondo livello
            this.data.pois.forEach(loc => {
                const children = (this.data.secondo || []).filter(s => String(s.IDLevel) === String(loc.id) && s.name.toLowerCase().includes(filterText));
                // Il menu deve mantenere tutte le località, anche quando una località
                // non ha POI di secondo livello.
                if (!children.length && !loc.name.toLowerCase().includes(filterText)) return;

                const group = document.createElement("div");
                group.className = "menu-group" + (isFiltering ? "" : " collapsed");
                
                const header = document.createElement("div");
                header.className = "menu-item group-header";
                header.innerHTML = `<i class="fa-solid fa-chevron-down arrow" style="margin-right:10px; transition: transform 0.2s; transform: ${isFiltering ? 'rotate(0deg)' : 'rotate(-90deg)'};"></i> <span style="flex:1; font-weight:800;">${this.highlightText(loc.name, filterText)}</span>`;
                
                const subList = document.createElement("div");
                subList.className = "menu-sub-list";
                subList.style.display = isFiltering ? "block" : "none";

                header.onclick = () => {
                    const isHidden = subList.style.display === "none";
                    subList.style.display = isHidden ? "block" : "none";
                    header.querySelector(".arrow").style.transform = isHidden ? "rotate(0deg)" : "rotate(-90deg)";
                };

                children.forEach(p => {
                    const t = this.data.tipologie.find(x => String(x.ID) === String(p.type));
                    const isOwner = String(p.created_by) === String(this.user.ID);
                    const color = t?.colore || "#1a73e8", icon = (t?.icona || "fa-location-dot").replace("fa-solid ", "");
                    this.mapCtl.addStoredMarker({ 
                        lat: Number(p.lat), 
                        lng: Number(p.lng), 
                        html: `<div style="width:32px;height:32px;background:${color};border:2px solid white;border-radius:50%;display:flex;justify-content:center;align-items:center;color:white;"><i class="fa-solid ${icon}"></i></div>`, 
                        onSelect: () => this.openStoredPopup(p)
                    });
                    
                    const item = document.createElement("div"); 
                    item.className = "menu-item";
                    item.style.paddingLeft = "35px";
                    item.innerHTML = `<i class="fa-solid ${icon}" style="color:${color}; width:20px;"></i>
                        <span style="flex:1">${this.highlightText(p.name, filterText)}</span>
                        <div style="display:flex; gap:10px;">
                            <i class="fa-solid fa-map-location-dot btn-maps" style="color:#34a853; cursor:pointer;" title="Apri in Google Maps"></i>
                            ${isOwner ? '<i class="fa-solid fa-pen btn-edit" style="color:#ccc; cursor:pointer;"></i>' : ''}
                            ${isOwner ? '<i class="fa-solid fa-trash btn-del" style="color:#ffcccc; cursor:pointer;"></i>' : ''}
                        </div>`;
                    item.querySelector(".btn-maps").onclick = (e) => { e.stopPropagation(); window.open(`https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`); };
                    item.querySelector(".btn-edit").onclick = (e) => { e.stopPropagation(); this.editPoiUI(p, 'secondo'); };
                    item.querySelector(".btn-del").onclick = (e) => { e.stopPropagation(); this.deletePoiUI(p, 'secondo'); };
                    item.onclick = () => { this.mapCtl.setView({ lat: p.lat, lng: p.lng, zoom: 17 }); this.toggleSidebar(false); };
                    subList.appendChild(item);
                });
                group.appendChild(header);
                group.appendChild(subList); 
                side.appendChild(group);
            });
        }
    },

    async openStoredPopup(p) {
        const isPrimo = this.currentLayer === "primo";
        const isOwner = String(p.created_by) === String(this.user.ID);
        const div = document.createElement("div"); div.className = "popup-wrapper";
        const noteHtml = p.note ? escapeHtml(p.note).replace(/\n/g, "<br>") : "Nessuna nota";
        const navBtnHtml = isPrimo ? "" : `<button class="p-btn btn-nav" style="background:#4285F4; color:white; grid-column:span 2;">Naviga</button>`;
        const editBtnHtml = isOwner ? `<button class="p-btn btn-edit" style="background:var(--primary); color:white;">Modifica</button>` : "";

        let wikiUrl = `https://it.wikipedia.org/wiki/${encodeURIComponent(p.name)}`;
        let wikiLabel = "Wiki";
        try {
            if (isPrimo) {
                wikiUrl = `https://it.wikipedia.org/wiki/${encodeURIComponent(p.name)}`;
            } else {
            const info = await reverseGeocodePhoton(Number(p.lat), Number(p.lng));
            const resolved = await resolveWikipediaLink(Number(p.lat), Number(p.lng), info?.tags?.country_code);
            if (resolved) { wikiUrl = resolved.url; wikiLabel = resolved.label; }
            }
        } catch(e) {}

        div.innerHTML = `<b style="color:var(--primary)">${escapeHtml(p.name)}</b><br>
            <div style="font-size:12px; color:#555; margin-top:5px; line-height:1.4;">${noteHtml}</div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:5px; margin-top:10px;">
                ${navBtnHtml}
                ${editBtnHtml}
                <button class="p-btn btn-wiki" style="background:#f8f9fa;" onclick="window.open('${wikiUrl}', '_blank')">${escapeHtml(wikiLabel)}</button>
            </div>`;
        if (!isPrimo) div.querySelector(".btn-nav").onclick = () => this.startRouting(p);
        div.querySelector(".btn-edit").onclick = () => this.editPoiUI(p, this.currentLayer);
        this.mapCtl.openPopup({ lat: p.lat, lng: p.lng, contentElOrHtml: div });
    },

    // --- CRUD POI ---
    async showPoiPrimoModal(poi) {
        const modal = document.createElement('div');
        modal.id = "modal-add-poi1-root";
        modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:10000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter:blur(4px);";
        modal.innerHTML = `
            <div style="background:white; width:100%; max-width:400px; border-radius:24px; padding:25px; box-shadow:0 20px 50px rgba(0,0,0,0.3);">
                <h3 style="margin-top:0; margin-bottom:20px; font-weight:800; color:var(--primary);">Nuovo Luogo (Liv. 1)</h3>
                
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Nome</label>
                <input id="poi1-name" class="form-input" value="${escapeHtml(poi.name)}">
                
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Note</label>
                <textarea id="poi1-note" class="form-input" style="height:80px; resize:none;" placeholder="Esempio: Partenza viaggio, base hotel..."></textarea>
                
                <div style="display:flex; gap:10px; margin-top:10px;">
                    <button id="btn-save-poi1" style="flex:2; padding:14px; background:var(--primary); color:white; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Salva Luogo</button>
                    <button onclick="this.closest('#modal-add-poi1-root').remove()" style="flex:1; padding:14px; background:#eee; color:#666; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Annulla</button>
                </div>
            </div>`;
        
        document.body.appendChild(modal);

        qs("btn-save-poi1").onclick = async () => {
            const name = qs("poi1-name").value.trim();
            if (!name) return alert("Inserisci un nome");
            
            const body = {
                action: "addPoi", user_id: this.user.ID, name,
                note: qs("poi1-note").value.trim(),
                lat: poi.lat, lng: poi.lng
            };

            setLoader(true);
            await fetch("api.php", { method: "POST", body: JSON.stringify(body) });
            modal.remove();
            await this.syncData(); setLoader(false);
        };
    },

    async showPoiSecondoModal(poi) {
        if (!this.data.pois || this.data.pois.length === 0) {
            alert("Devi creare almeno un Luogo (1° Livello) prima di poter aggiungere dei POI.");
            return;
        }

        // Calcolo del luogo di 1 livello più vicino per il default
        let closestId = this.data.pois[0]?.id;
        if (this.data.pois.length > 0) {
            let minD = Infinity;
            this.data.pois.forEach(p => {
                const d = haversineDistance(Number(poi.lat), Number(poi.lng), Number(p.lat), Number(p.lng));
                if (d < minD) { minD = d; closestId = p.id; }
            });
        }

        const modal = document.createElement('div');
        modal.id = "modal-add-poi2-root";
        modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:10000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter:blur(4px);";
        modal.innerHTML = `
            <div style="background:white; width:100%; max-width:400px; border-radius:24px; padding:25px; box-shadow:0 20px 50px rgba(0,0,0,0.3);">
                <h3 style="margin-top:0; margin-bottom:20px; font-weight:800; color:var(--primary);">Nuovo POI (Liv. 2)</h3>
                
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Nome</label>
                <input id="poi2-name" class="form-input" value="${escapeHtml(poi.name)}">
                
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Note</label>
                <textarea id="poi2-note" class="form-input" style="height:80px; resize:none;" placeholder="Aggiungi dettagli..."></textarea>
                
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Tipologia</label>
                <select id="poi2-type" class="form-input">
                    ${this.data.tipologie.map(t => `<option value="${t.ID}">${escapeHtml(t.tipo)}</option>`).join("")}
                </select>
                
                <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Luogo collegato (1° Livello)</label>
                <select id="poi2-parent" class="form-input">
                    ${this.data.pois.map(p => `<option value="${p.id}" ${p.id == closestId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join("")}
                </select>
                
                <div style="display:flex; gap:10px; margin-top:10px;">
                    <button id="btn-save-poi2" style="flex:2; padding:14px; background:var(--primary); color:white; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Salva POI</button>
                    <button onclick="this.closest('#modal-add-poi2-root').remove()" style="flex:1; padding:14px; background:#eee; color:#666; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Annulla</button>
                </div>
            </div>`;
        
        document.body.appendChild(modal);

        qs("btn-save-poi2").onclick = async () => {
            const name = qs("poi2-name").value.trim();
            if (!name) return alert("Inserisci un nome");
            
            const body = {
                action: "addPoiSecondo",
                user_id: this.user.ID,
                name: name,
                note: qs("poi2-note").value.trim(),
                lat: poi.lat, lng: poi.lng,
                type: qs("poi2-type").value,
                IDLevel: qs("poi2-parent").value
            };

            setLoader(true);
            await fetch("api.php", { method: "POST", body: JSON.stringify(body) });
            modal.remove();
            this.mapCtl.clearSearchMarkers();
            await this.syncData();
            this.switchLayer("secondo");
            setLoader(false);
        };
    },

    async editPoiUI(p, level) {
        if (qs("modal-travel-root")) return;
        if (level === 'secondo') {
            const modal = document.createElement('div');
            modal.id = "modal-edit-poi2-root";
            modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:10000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter:blur(4px);";
            modal.innerHTML = `
                <div style="background:white; width:100%; max-width:400px; border-radius:24px; padding:25px; box-shadow:0 20px 50px rgba(0,0,0,0.3);">
                    <h3 style="margin-top:0; margin-bottom:20px; font-weight:800; color:var(--primary);">Modifica POI (Liv. 2)</h3>
                    
                    <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Nome</label>
                    <input id="edit-poi2-name" class="form-input" value="${escapeHtml(p.name)}">
                    
                    <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Note</label>
                    <textarea id="edit-poi2-note" class="form-input" style="height:80px; resize:none;">${escapeHtml(p.note)}</textarea>
                    
                    <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Tipologia</label>
                    <select id="edit-poi2-type" class="form-input">
                        ${this.data.tipologie.map(t => `<option value="${t.ID}" ${t.ID == p.type ? 'selected' : ''}>${escapeHtml(t.tipo)}</option>`).join("")}
                    </select>
                    
                    <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Luogo collegato</label>
                    <select id="edit-poi2-parent" class="form-input">
                        ${this.data.pois.map(loc => `<option value="${loc.id}" ${loc.id == p.IDLevel ? 'selected' : ''}>${escapeHtml(loc.name)}</option>`).join("")}
                    </select>
                    
                    <div style="display:flex; gap:10px; margin-top:10px;">
                        <button id="btn-update-poi2" style="flex:2; padding:14px; background:var(--primary); color:white; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Aggiorna</button>
                        <button onclick="this.closest('#modal-edit-poi2-root').remove()" style="flex:1; padding:14px; background:#eee; color:#666; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Annulla</button>
                    </div>
                </div>`;
            document.body.appendChild(modal);
            qs("btn-update-poi2").onclick = async () => {
                const name = qs("edit-poi2-name").value.trim();
                if (!name) return alert("Inserisci un nome");
                const body = {
                    action: "editPoi", user_id: this.user.ID, id: p.id, level: 'secondo', name,
                    note: qs("edit-poi2-note").value.trim(),
                    type: qs("edit-poi2-type").value,
                    IDLevel: qs("edit-poi2-parent").value
                };
                setLoader(true);
                await fetch("api.php", { method: "POST", body: JSON.stringify(body) });
                modal.remove();
                await this.syncData(); 
                const updated = (this.data.secondo || []).find(x => String(x.id) === String(p.id));
                if (updated) this.openStoredPopup(updated);
                setLoader(false);
            };
        } else {
            const modal = document.createElement('div');
            modal.id = "modal-edit-poi1-root";
            modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:10000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter:blur(4px);";
            modal.innerHTML = `
                <div style="background:white; width:100%; max-width:400px; border-radius:24px; padding:25px; box-shadow:0 20px 50px rgba(0,0,0,0.3);">
                    <h3 style="margin-top:0; margin-bottom:20px; font-weight:800; color:var(--primary);">Modifica Luogo (Liv. 1)</h3>
                    
                    <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Nome</label>
                    <input id="edit-poi1-name" class="form-input" value="${escapeHtml(p.name)}">
                    
                    <label style="font-size:11px; font-weight:700; color:#999; text-transform:uppercase;">Note</label>
                    <textarea id="edit-poi1-note" class="form-input" style="height:80px; resize:none;">${escapeHtml(p.note)}</textarea>
                    
                    <div style="display:flex; gap:10px; margin-top:10px;">
                        <button id="btn-update-poi1" style="flex:2; padding:14px; background:var(--primary); color:white; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Aggiorna</button>
                        <button onclick="this.closest('#modal-edit-poi1-root').remove()" style="flex:1; padding:14px; background:#eee; color:#666; border:none; border-radius:12px; font-weight:700; cursor:pointer;">Annulla</button>
                    </div>
                </div>`;
            
            document.body.appendChild(modal);

            qs("btn-update-poi1").onclick = async () => {
                const name = qs("edit-poi1-name").value.trim();
                if (!name) return alert("Inserisci un nome");
                
                const body = {
                    action: "editPoi", user_id: this.user.ID, id: p.id, level: 'primo', name,
                    note: qs("edit-poi1-note").value.trim()
                };

                setLoader(true);
                await fetch("api.php", { method: "POST", body: JSON.stringify(body) });
                modal.remove();
                await this.syncData(); 
                const updated = (this.data.pois || []).find(x => String(x.id) === String(p.id));
                if (updated) this.openStoredPopup(updated);
                setLoader(false);
            };
        }
    },

    async deletePoiUI(p, level) {
        if (qs("modal-travel-root")) return;
        if (!confirm(`Vuoi eliminare ${p.name}?`)) return;
        setLoader(true);
        await fetch("api.php", { method: "POST", body: JSON.stringify({ action: "deletePoi", user_id: this.user.ID, id: p.id, level }) });
        await this.syncData(); setLoader(false);
    },

    // --- GEOLOCALIZZAZIONE ---
    locateMe() {
        if (this.locationWatchId) {
            navigator.geolocation.clearWatch(this.locationWatchId); this.locationWatchId = null;
            qs("btn-locate").classList.remove("active"); 
            this.mapCtl.clearUserLocationMarker();
            this.updateCenterBtnVisibility();
            return;
        }
        setLoader(true, "GPS...");
        this.locationWatchId = navigator.geolocation.watchPosition(p => {
            setLoader(false);
            const { latitude, longitude, heading } = p.coords;
            this.lastPos = { lat: latitude, lng: longitude };
            this.mapCtl.updateUserLocationMarker({ lat: latitude, lng: longitude, html: `<div style="width:20px;height:20px;background:#007bff;border:3px solid white;border-radius:50%; transform:rotate(${heading||0}deg);"><i class="fa-solid fa-location-arrow" style="color:white; font-size:10px;"></i></div>` });
            qs("btn-locate").classList.add("active");
            this.updateCenterBtnVisibility();
        }, () => setLoader(false), { enableHighAccuracy: true });
    },

    startRouting(p) {
        if (!navigator.geolocation) return;
        if (this.navigationActive) {
            this.clearRouteUI();
            return;
        }
        // Chiudi eventuali popup POI aperti quando si avvia la navigazione
        this.mapCtl.map.closePopup();
        this.navigationActive = true;
        const navigationToken = ++this.navigationToken;
        this.firstRouteCalculated = false;
        setLoader(true, "Calcolo percorso...");
        this.setNavProfile("driving");
        this.lastRoutingPoi = p;
        this.targetLat = p.lat;
        this.targetLng = p.lng;
        qs("routing-toolbar").style.display = "flex";
        this.routingWatchId = navigator.geolocation.watchPosition(async pos => {
            this.lastPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            await this.recalcRoute(navigationToken);
        }, null, { enableHighAccuracy: true });
        if (this.lastPos) this.recalcRoute(navigationToken);
    },

    async recalcRoute(navigationToken = this.navigationToken) {
        if (!this.lastPos || this.targetLat == null || this.targetLng == null) return;
        try {
            const res = await fetchRoute(this.lastPos.lat, this.lastPos.lng, this.targetLat, this.targetLng, this.navProfile);
            if (this.navigationActive && navigationToken === this.navigationToken && res?.routes?.[0]) {
                this.mapCtl.drawRoute(res.routes[0].geometry, false);
                qs("route-distance-text").innerText = `${(res.routes[0].distance / 1000).toFixed(1)}km`;
            }
        } catch (error) {
            console.warn("Errore calcolo percorso:", error);
        } finally {
            if (!this.firstRouteCalculated) {
                this.firstRouteCalculated = true;
                setLoader(false);
            }
            this.updateCenterBtnVisibility();
        }
    },

    clearRouteUI() {
        this.navigationActive = false;
        this.navigationToken++;
        this.firstRouteCalculated = false;
        this.mapCtl.clearRoute();
        if (this.routingWatchId) {
            navigator.geolocation.clearWatch(this.routingWatchId);
            this.routingWatchId = null;
        }
        this.targetLat = null;
        this.targetLng = null;
        this.lastRoutingPoi = null;
        qs("routing-toolbar").style.display = "none";
        this.updateCenterBtnVisibility();
    },

    setNavProfile(profile) {
        if (profile !== "driving" && profile !== "walking") return;
        this.navProfile = profile;
        const iconEl = qs("route-profile-icon");
        if (iconEl) iconEl.className = `fa-solid ${profile === "walking" ? "fa-person-walking" : "fa-car"}`;
        const labelEl = qs("route-calculation-label");
        if (labelEl) labelEl.innerText = profile === "walking" ? "Pedonale" : "Automobile";
        if (this.routingWatchId && this.lastPos && this.targetLat != null) this.recalcRoute();
    },

    // --- OSM LAYERS ---
    async toggleOsm(type) {
        if (qs("modal-travel-root")) return;
        const active = type === 'tourism' ? !this.osmTourismActive : !this.osmParkingActive;
        if(type === 'tourism') this.osmTourismActive = active; else this.osmParkingActive = active;
        qs(`btn-toggle-${type}`).classList.toggle("active", active);
        if (!active) {
            if(type === 'tourism') {
                this.mapCtl.clearOsmTourismMarkers();
                this.mapCtl.setOsmTourismVisibility(false);
            }
            else { this.mapCtl.clearOsmParkingMarkers(); this.mapCtl.setOsmParkingVisibility(false); }
        } else {
            if (type === 'tourism') { this.mapCtl.setOsmTourismVisibility(true); }
            else this.mapCtl.setOsmParkingVisibility(true);
            await this.loadOsmFeatures(type);
        }
    },

    async loadOsmFeatures(type) {
        const b = this.mapCtl.map.getBounds();
        const bbox = { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
        try {
            const res = await fetchOsmData(bbox, type);
            (res.elements || []).forEach(el => {
                const lat = el.lat || el.center?.lat, lng = el.lon || el.center?.lon;
                this.mapCtl.addOsmMarker({
                    lat, lng, type, html: `<div style="width:26px;height:26px;background:${type==='parking'?'#0033ff':'#ff3300'};border:2px solid white;border-radius:50%;display:flex;justify-content:center;align-items:center;color:white;"><i class="fa-solid ${type==='parking'?'fa-square-parking':'fa-landmark'}"></i></div>`,
                    onSelect: () => this.renderExternalPoiResult({ lat, lng, name: el.tags?.name || "POI", kind: type }, "OSM")
                });
            });
        } catch(e) {
            console.error(`Errore caricamento livello ${type}:`, e);
        }
    },

    // --- SUGGESTIONS ---
    queueSuggestions() {
        const q = qs("pac-input").value; clearTimeout(this.searchUi.debounce); if (q.length < 3) return this.hideSuggestions();
        this.searchUi.debounce = setTimeout(async () => { this.searchUi.suggestions = await fetchGlobalPlacesPhoton(q, 5); this.renderSuggestions(); }, 300);
    },
    renderSuggestions() {
        const box = qs("search-suggestions"); if (!this.searchUi.suggestions.length) { box.style.display = "none"; return; }
        box.innerHTML = this.searchUi.suggestions.map(s => `
            <div style="padding:12px 15px; border-bottom:1px solid #f0f0f0; cursor:pointer;" onclick="window.app.pickSuggestion('${s.key}')">
                <div style="font-weight:600; font-size:14px; color:var(--text);">${escapeHtml(s.name)}</div>
                <div style="font-size:11px; color:#666; margin-top:2px;">${escapeHtml(translateKind(s.kind))}</div>
            </div>`).join("");
        box.style.display = "block";
    },
    pickSuggestion(key) {
        const s = this.searchUi.suggestions.find(x => x.key === key);
        if (s) { qs("pac-input").value = s.name; this.hideSuggestions(); this.renderExternalPoiResult(s, "Trovato"); }
    },
    hideSuggestions() { qs("search-suggestions").style.display = "none"; },

    // --- ALTRE ---
    switchLayer(l) { 
        if (qs("modal-travel-root")) return;
        this.currentLayer = l; qs("tgl-luoghi").classList.toggle("active", l === "primo"); qs("tgl-poi").classList.toggle("active", l === "secondo"); this.renderStoredMarkers(); 
    },
    toggleSidebar(f) { const o = f !== undefined ? f : !qs("sidebar").classList.contains("open"); qs("sidebar").classList.toggle("open", o); qs("overlay").style.display = o ? "block" : "none"; },
    async doLogin() {
        const u = qs("login-user").value, p = qs("login-pass").value;
        const btn = qs("btn-login");
        if (btn) { btn.disabled = true; btn.dataset.oldText = btn.innerText; btn.innerText = "Accesso..."; }
        try {
            const r = await fetch("api.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "login", user: u, pass: p }) });
            const raw = await r.text();
            let res; try { res = JSON.parse(raw); } catch { throw new Error(`api.php ha restituito HTTP ${r.status} invece di JSON.`); }
            if (!r.ok || res.status !== "success") throw new Error(res.debug ? `${res.message} (${res.debug})` : (res.message || `Errore server HTTP ${r.status}`));
            this.user = res.user;
            localStorage.setItem("poi_user", JSON.stringify(res.user));
            this.showApp();
        } catch (e) {
            console.error("Login error:", e);
            alert(`Accesso non disponibile: ${e.message}`);
        } finally {
            if (btn) { btn.disabled = false; btn.innerText = btn.dataset.oldText || "Accedi"; }
            setLoader(false);
        }
    },
    logout() { localStorage.removeItem("poi_user"); location.reload(); },

    async hardRefresh() {
        if (!confirm("Svuotare la cache e ricaricare l'applicazione dal server?\n\nQuesta operazione rimuoverà i dati temporanei e richiederà un nuovo login.")) return;
        setLoader(true, "Pulizia...");
        try {
            if ('serviceWorker' in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                for (let r of regs) await r.unregister();
            }
            if ('caches' in window) {
                const keys = await caches.keys();
                for (let k of keys) await caches.delete(k);
            }
            localStorage.clear();
            sessionStorage.clear();
            window.location.reload(true);
        } catch (e) { window.location.reload(true); }
    },

    openGuideModal() {
        this.toggleSidebar(false);
        const modal = document.createElement('div');
        modal.id = "modal-guide-root";
        modal.style = "position:fixed; inset:0; background:rgba(0,0,0,0.8); z-index:10000; display:flex; align-items:center; justify-content:center; padding:15px; backdrop-filter: blur(5px);";
        
        const guideHtml = `
            <div class="guide-container">
                <div style="padding:18px 20px; border-bottom:1px solid #eee; display:flex; justify-content:space-between; align-items:center; background: #fff; position: sticky; top: 0; z-index: 10;">
                    <h3 style="margin:0; font-size:17px;"><i class="fa-solid fa-circle-info" style="color:var(--primary)"></i> Guida POI Manager</h3>
                    <div style="display: flex; gap: 15px; align-items: center;">
                        <i class="fa-solid fa-print no-print" style="cursor:pointer; font-size:20px; color:var(--primary);" title="Stampa o PDF" onclick="window.print()"></i>
                        <i class="fa-solid fa-circle-xmark no-print" style="cursor:pointer; font-size:22px; color:#ccc;" onclick="this.closest('#modal-guide-root').remove()"></i>
                    </div>
                </div>
                <div class="guide-body">
                    <h1 style="margin-top:0; color: #333; font-size: 22px; border-bottom: 2px solid var(--primary); padding-bottom: 10px;">Guida all'utilizzo del POI Manager</h1>
                    
                    <section class="guide-card">
                        <h2><i class="fa-solid fa-map"></i> Introduzione</h2>
                        <p>POI Manager è uno strumento che consente di creare, organizzare e consultare una raccolta personalizzata di Punti di Interesse (POI) direttamente sulla mappa.</p>
                        <p>La struttura del database è organizzata su due livelli gerarchici:</p>
                        
                        <h3><i class="fa-solid fa-location-dot"></i> Luoghi (POI di primo livello)</h3>
                        <p>I Luoghi rappresentano le destinazioni principali (es. città) e costituiscono il livello superiore dell'archivio. Sono visualizzati come etichette testuali bianche sulla mappa.</p>
                        
                        <h3><i class="fa-solid fa-map-pin"></i> POI (POI di secondo livello)</h3>
                        <p>I POI rappresentano elementi associati ad un Luogo specifico (es. monumenti, hotel). Sono visualizzati come marker circolari colorati.</p>
                    </section>

                    <section class="guide-card">
                        <h2><i class="fa-solid fa-magnifying-glass"></i> Ricerca di località</h2>
                        <p>Nella parte superiore è presente una barra di ricerca per individuare rapidamente città, indirizzi e punti di interesse globali.</p>
                        <ol>
                            <li>Inserire il nome della località desiderata.</li>
                            <li>Selezionare il risultato tra quelli proposti.</li>
                            <li>La mappa verrà centrata sulla posizione per permetterti il salvataggio.</li>
                        </ol>
                    </section>

                    <section class="guide-card">
                        <h2><i class="fa-solid fa-circle-plus"></i> Creazione di un nuovo Luogo o POI</h2>
                        <p><b>Tramite mappa:</b> Effettua un doppio clic sulla posizione desiderata, compila i dati nel modale e scegli il livello.</p>
                        <p><b>Tramite ricerca:</b> Cerca una località e usa il pulsante "Salva in Archivio" nel popup che appare sulla mappa.</p>
                    </section>

                    <section class="guide-card">
                        <h2><i class="fa-solid fa-camera"></i> Ricerca Wikipedia</h2>
                        <p>Il sistema può cercare automaticamente gli articoli Wikipedia nell'area visualizzata. Utile per scoprire la storia di monumenti e attrazioni culturali circostanti.</p>
                    </section>

                    <section class="guide-card">
                        <h2><i class="fa-solid fa-square-parking"></i> Ricerca dei parcheggi</h2>
                        <p>Consente di individuare i parcheggi disponibili nell'area visualizzata, facilitando la pianificazione logistica dei tuoi spostamenti.</p>
                    </section>

                    <section class="guide-card">
                        <h2><i class="fa-solid fa-location-crosshairs"></i> Geolocalizzazione</h2>
                        <p>Attiva il GPS per visualizzare la tua posizione in tempo reale sulla mappa e orientarti durante la visita.</p>
                    </section>

                    <section class="guide-card">
                        <h2><i class="fa-solid fa-route"></i> Costruzione di un viaggio</h2>
                        <p>Crea itinerari multi-giorno personalizzati. Il sistema calcola automaticamente la <b>distanza</b> e il <b>tempo di percorrenza</b> stimato tra le tappe.</p>
                    </section>

                    <section class="guide-card">
                        <h2><i class="fa-solid fa-map-location-dot"></i> Invio POI a Google Maps</h2>
                        <p>Ogni elemento salvato può essere inviato direttamente a <b>Google Maps</b> cliccando sull'icona della mappa con puntatore per avviare la navigazione stradale nativa.</p>
                    </section>

                    <section class="guide-card">
                        <h2><i class="fa-solid fa-envelope"></i> Contatti e Assistenza</h2>
                        <p>Per segnalazioni, suggerimenti o assistenza tecnica, puoi contattare lo sviluppatore direttamente via email:</p>
                        <p style="text-align:center; margin-top:15px;"><a href="https://github.com/diesse63/POI/issues" style="color:var(--primary); font-weight:700; text-decoration:none; font-size:16px;"><i class="fa-solid fa-paper-plane"></i> Contatti del progetto</a></p>
                    </section>

                    <section class="guide-tip">
                        <h2 style="margin-top:0; font-size: 16px;">Suggerimenti operativi</h2>
                        <ul style="padding-left: 20px;">
                            <li>Salva sempre prima il Luogo principale (Livello 1) per raggruppare meglio i futuri POI.</li>
                            <li>Utilizza la ricerca Wikipedia per scoprire curiosità locali che non conoscevi.</li>
                            <li>Puoi trascinare i marker di 2° livello sulla mappa per correggerne la posizione millimetricamente.</li>
                        </ul>
                    </section>
                </div>
                <div class="no-print" style="padding: 15px 20px; border-top: 1px solid #eee; background: #fafafa; text-align: center;">
                    <button onclick="this.closest('#modal-guide-root').remove()" style="padding: 10px 30px; background: var(--primary); color: white; border: none; border-radius: 10px; font-weight: 700; cursor: pointer;">Ho capito</button>
                </div>
            </div>`;
        
        modal.innerHTML = guideHtml;
        document.body.appendChild(modal);
    },

    async updatePoiCoords(id, level, latlng, isUndo = false) {
        setLoader(true, "Aggiornamento posizione...");
        try {
            await fetch("api.php", { 
                method: "POST", 
                body: JSON.stringify({ action: "updatePoiCoords", user_id: this.user.ID, id, level, lat: latlng.lat, lng: latlng.lng }) 
            });

            if (!isUndo && this.tempOldPos) {
                const list = level === 'secondo' ? this.data.secondo : this.data.pois;
                const poi = list.find(x => String(x.id) === String(id));
                this.showUndoToast(id, level, this.tempOldPos, poi?.name || "POI");
            }
            this.tempOldPos = null;

            await this.syncData();
            const list = level === 'secondo' ? this.data.secondo : this.data.pois;
            const updated = list.find(x => String(x.id) === String(id));
            if (updated) this.openStoredPopup(updated);
        } catch(e) { console.error(e); }
        finally { setLoader(false); }
    },

    showUndoToast(id, level, oldPos, name) {
        if (this.undoTimeout) clearTimeout(this.undoTimeout);
        let toast = qs("undo-toast");
        if (!toast) {
            toast = document.createElement("div");
            toast.id = "undo-toast";
            toast.style = "position:fixed; bottom:30px; left:50%; transform:translateX(-50%); background:#323232; color:white; padding:12px 24px; border-radius:12px; box-shadow:0 10px 25px rgba(0,0,0,0.3); display:none; align-items:center; gap:20px; z-index:10001; font-size:14px;";
            document.body.appendChild(toast);
        }
        toast.innerHTML = `<span>Spostato: <b>${escapeHtml(name)}</b></span><button style="background:none; border:none; color:#bb86fc; font-weight:800; cursor:pointer; padding:0; font-size:13px; text-transform:uppercase;" onclick="window.app.undoUpdate('${id}', '${level}', ${oldPos.lat}, ${oldPos.lng})">Annulla</button>`;
        toast.style.display = "flex";
        this.undoTimeout = setTimeout(() => { toast.style.display = "none"; }, 10000);
    },

    undoUpdate(id, level, lat, lng) {
        const toast = qs("undo-toast");
        if (toast) toast.style.display = "none";
        if (this.undoTimeout) clearTimeout(this.undoTimeout);
        this.updatePoiCoords(id, level, { lat, lng }, true);
    },

    togglePoiControls(enabled) {
        const list = ["pac-input", "tgl-luoghi", "tgl-poi", "btn-toggle-tourism", "btn-toggle-parking", "btn-locate"];
        list.forEach(id => {
            const el = qs(id);
            if (el) {
                el.style.opacity = enabled ? "1" : "0.5";
                el.style.pointerEvents = enabled ? "auto" : "none";
            }
        });
    },

    updateCenterBtnVisibility() {
        const btn = qs("btn-center-me");
        if (btn) btn.style.display = (this.locationWatchId || this.routingWatchId) ? "flex" : "none";
    },

    centerMapOnMe() {
        if (!this.lastPos) return;
        // Doppio clic rilevato: centro la posizione e resetta lo zoom al predefinito (17)
        if (this.centerClickTimer) {
            clearTimeout(this.centerClickTimer);
            this.centerClickTimer = null;
            this.mapCtl.setView({ lat: this.lastPos.lat, lng: this.lastPos.lng, zoom: 17 });
            return;
        }
        // Prima click: aggiorna la posizione al centro della mappa, mantenendo lo zoom attuale
        this.mapCtl.setView({ lat: this.lastPos.lat, lng: this.lastPos.lng });
        // Timer per riconoscere un eventuale doppio click
        this.centerClickTimer = setTimeout(() => { this.centerClickTimer = null; }, 300);
    }
};

window.app = app;
window.onload = () => app.init();
