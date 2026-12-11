/**
 * ForestMap.js - Componente para la gestión interactiva del mapa Leaflet en el módulo Forestal
 */

import { calculateArea, calculateCentroid, validateGeoJSON, toGeoJSONFeature } from '../utils/geo.js';
import { installLeafletLayerControl } from '../../services/leafletLayerControl.js';

export class ForestMap {
  constructor(mapContainerId, onLotChangedCallback) {
    this.containerId = mapContainerId;
    this.onLotChanged = onLotChangedCallback;
    this.map = null;
    this.currentLayer = null;
    this.drawPolygonPoints = [];
    this.isDrawing = false;
    this.currentFeature = null;
    this.userGpsMarker = null;
    this.watchGpsTrackingId = null;
    this.gpsTrackPoints = [];
    this.gpsTrackPolyline = null;

    this.initMap();
  }

  startGpsTracking() {
    if (!navigator.geolocation) {
      alert("La geolocalización no está disponible en este navegador.");
      return;
    }

    this.gpsTrackPoints = [];
    if (this.gpsTrackPolyline) {
      this.map.removeLayer(this.gpsTrackPolyline);
      this.gpsTrackPolyline = null;
    }

    alert("🚶 MODO CAMINATA GPS ACTIVO:\n1. Comenzá a caminar alrededor del perímetro de tu lote.\n2. La app irá trazando tu recorrido en tiempo real en el mapa.\n3. Al dar la vuelta completa, presioná '🔴 Finalizar y Cerrar Lote' para calcular la superficie exacta.");

    this.watchGpsTrackingId = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        const pt = [longitude, latitude];
        const latLng = [latitude, longitude];

        this.gpsTrackPoints.push(pt);

        if (!this.gpsTrackPolyline) {
          this.gpsTrackPolyline = L.polyline([latLng], { color: '#e67e22', weight: 4, dashArray: '5, 10' }).addTo(this.map);
        } else {
          this.gpsTrackPolyline.addLatLng(latLng);
        }

        if (this.userGpsMarker) {
          this.userGpsMarker.setLatLng(latLng);
        } else {
          this.userGpsMarker = L.circleMarker(latLng, {
            radius: 8,
            color: '#d35400',
            fillColor: '#e67e22',
            fillOpacity: 1
          }).addTo(this.map);
        }

        this.map.setView(latLng, 17);
      },
      (err) => {
        console.warn("Error en tracking GPS:", err);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }

  stopGpsTrackingAndCloseLot() {
    if (this.watchGpsTrackingId !== null) {
      navigator.geolocation.clearWatch(this.watchGpsTrackingId);
      this.watchGpsTrackingId = null;
    }

    if (this.gpsTrackPolyline) {
      this.map.removeLayer(this.gpsTrackPolyline);
      this.gpsTrackPolyline = null;
    }

    if (this.gpsTrackPoints.length < 3) {
      alert(`⚠️ Puntos insuficientes (${this.gpsTrackPoints.length}). Se necesitan al menos 3 puntos registrados para cerrar la superficie del lote.`);
      return false;
    }

    // Cerrar el polígono
    const closedCoords = [...this.gpsTrackPoints, this.gpsTrackPoints[0]];
    const geom = {
      type: "Polygon",
      coordinates: [closedCoords]
    };

    const feature = toGeoJSONFeature(geom, { name: `Lote Caminado por GPS (${this.gpsTrackPoints.length} Puntos)` });
    return this.setGeoJSON(feature);
  }

  initMap() {
    const el = document.getElementById(this.containerId);
    if (!el) return;

    // Centro inicial: Argentina (sin lote pre-cargado)
    const defaultLat = -38.4161;
    const defaultLng = -63.6167;

    this.map = L.map(this.containerId).setView([defaultLat, defaultLng], 4);

    const baseNormal = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© OpenStreetMap contributors | Sentinel-2 STAC | IGN Argentina'
    }).addTo(this.map);
    const baseSatellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 18, attribution: 'Tiles © Esri'
    });
    const baseRelief = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      maxZoom: 17, attribution: '© OpenTopoMap · © OpenStreetMap contributors'
    });

    // Cobertura de vegetación boscosa nativa publicada por CONAE para Argentina (mapa 2020).
    // Es una referencia nacional histórica; no representa plantaciones ni estado forestal actual.
    const conaeForestCover = L.tileLayer.wms(
      'https://geoservicios2.conae.gov.ar/geoserver/Bosques/wms',
      {
        layers: 'Bosques:CoberturaBosque_Argentina_2020',
        styles: '',
        format: 'image/png',
        transparent: true,
        version: '1.1.1',
        opacity: 0.62,
        attribution: '© CONAE · Cobertura de bosques Argentina 2020'
      }
    );
    // Dataset nacional de pérdida de bosque nativo argentino publicado por GFW.
    // Cobertura histórica 2007–2022; no es una alerta de pérdida en tiempo real.
    const gfwArgentinaForestLoss = L.tileLayer(
      'https://tiles.globalforestwatch.org/arg_otbn_forest_loss/v2022/dynamic/{z}/{x}/{y}.png',
      {
        maxZoom: 18,
        opacity: 0.68,
        attribution: '© Global Forest Watch · Sistema Nacional de Monitoreo de Bosques Nativos (Argentina, 2007–2022)'
      }
    );
    // Unión nacional de los OTBN provinciales publicada por MAyDS; versión histórica julio 2016.
    // Es una capa de contexto visual, no permite identificar la categoría legal vigente de un lote.
    const otbnArgentina2016 = L.tileLayer(
      'https://tiles.arcgis.com/tiles/RTK5Unh1Z71JKIiR/arcgis/rest/services/OTBN_MAyDS2016/MapServer/tile/{z}/{y}/{x}',
      {
        maxNativeZoom: 13,
        maxZoom: 18,
        opacity: 0.55,
        attribution: '© Ministerio de Ambiente y Desarrollo Sustentable · OTBN Argentina (julio 2016; referencia histórica)'
      }
    );
    this.layerControl = installLeafletLayerControl(this.map, {
      baseLayers: { normal: baseNormal, satellite: baseSatellite, relief: baseRelief },
      overlays: {
        conaeForestCover: { layer: conaeForestCover, name: 'Bosques nativos · CONAE 2020', category: 'Cobertura histórica' },
        gfwArgentinaForestLoss: { layer: gfwArgentinaForestLoss, name: 'Pérdida histórica de bosque nativo · GFW 2007–2022', category: 'Cambio histórico' },
        otbnArgentina2016: { layer: otbnArgentina2016, name: 'OTBN nacional · referencia histórica 2016', category: 'Referencia normativa histórica' }
      }
    });
    conaeForestCover.on('tileerror', () => {
      console.warn('[ForestMap] No se pudo cargar la capa nacional de cobertura de bosques CONAE 2020.');
    });
    gfwArgentinaForestLoss.on('tileerror', () => {
      console.warn('[ForestMap] No se pudo cargar el mosaico nacional GFW de pérdida de bosque nativo 2007–2022.');
    });
    otbnArgentina2016.on('tileerror', () => {
      console.warn('[ForestMap] No se pudo cargar la capa OTBN nacional histórica 2016.');
    });

    L.control.scale({ imperial: false, metric: true }).addTo(this.map);

    // Eventos de click para dibujo interactivo
    this.map.on('click', (e) => this.handleMapClick(e));
  }

  handleMapClick(e) {
    const { lat, lng } = e.latlng;

    if (this.isDrawing) {
      this.drawPolygonPoints.push([lng, lat]);
      L.circleMarker([lat, lng], { radius: 5, color: '#27ae60', fillColor: '#2ecc71', fillOpacity: 1 }).addTo(this.map);

      if (this.drawPolygonPoints.length >= 3) {
        const closedCoords = [...this.drawPolygonPoints, this.drawPolygonPoints[0]];
        const geom = {
          type: "Polygon",
          coordinates: [closedCoords]
        };
        const feature = toGeoJSONFeature(geom, { name: "Lote Dibujado" });
        this.setGeoJSON(feature);
        this.isDrawing = false;
      }
    } else {
      // Si hace clic directamente en el mapa sin modo dibujo activo, registra/actualiza un PUNTO de consulta
      const geom = { type: "Point", coordinates: [lng, lat] };
      const feature = toGeoJSONFeature(geom, { name: `Punto de Consulta (${lat.toFixed(4)}, ${lng.toFixed(4)})` });
      this.setGeoJSON(feature);
    }
  }

  startDrawing() {
    this.isDrawing = true;
    this.drawPolygonPoints = [];
    if (this.currentLayer) {
      this.map.removeLayer(this.currentLayer);
    }
    alert("✏️ MODO DIBUJO ACTIVO:\n1. Hacé clic en cada uno de los vértices del lote.\n2. Al hacer clic en el 3er punto, el polígono se cerrará y validará automáticamente.");
  }

  setGeoJSON(geojson) {
    const validation = validateGeoJSON(geojson);
    if (!validation.valid) {
      alert(`GeoJSON inválido: ${validation.error}`);
      return false;
    }

    this.currentFeature = validation.feature;

    if (this.currentLayer) {
      this.map.removeLayer(this.currentLayer);
    }

    // Estilo Leaflet para el polígono forestal
    this.currentLayer = L.geoJSON(this.currentFeature, {
      style: {
        color: '#27ae60',
        weight: 3,
        opacity: 0.9,
        fillColor: '#2ecc71',
        fillOpacity: 0.25
      }
    }).addTo(this.map);

    // Ajustar vista del mapa al lote con zoom coherente
    const bounds = this.currentLayer.getBounds();
    if (bounds.isValid()) {
      this.map.fitBounds(bounds, { padding: [35, 35], maxZoom: 16 });
    }

    const centroid = calculateCentroid(this.currentFeature);
    const area = calculateArea(this.currentFeature);

    if (area.warning) {
      alert(area.warning);
    }

    if (this.onLotChanged) {
      this.onLotChanged(this.currentFeature, centroid, area);
    }

    return true;
  }

  useUserGPSLocation() {
    if (!navigator.geolocation) {
      alert("La geolocalización no está disponible en este navegador.");
      return;
    }

    const btnGps = document.getElementById("btn-gps-loc");
    if (btnGps) {
      btnGps.disabled = true;
      btnGps.innerText = "📡 Consultando GPS...";
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        const accText = accuracy ? ` (±${Math.round(accuracy)}m)` : '';

        this.map.setView([latitude, longitude], 14);

        if (this.userGpsMarker) {
          this.map.removeLayer(this.userGpsMarker);
        }
        this.userGpsMarker = L.circleMarker([latitude, longitude], {
          radius: 8,
          color: '#2980b9',
          fillColor: '#3498db',
          fillOpacity: 0.9
        }).addTo(this.map).bindPopup(`<b>📍 UBICACIÓN GPS CAPTURADA</b><br>Tipo de geometría: PUNTO<br>Precisión:${accText}`).openPopup();

        // Registrar un PUNTO GPS real sin polígono inventado
        const geom = { type: "Point", coordinates: [longitude, latitude] };
        const feature = toGeoJSONFeature(geom, { name: `Punto GPS (${latitude.toFixed(4)}, ${longitude.toFixed(4)})` });
        this.setGeoJSON(feature);

        if (btnGps) {
          btnGps.disabled = false;
          btnGps.innerText = `🟢 Ubicación GPS${accText}`;
        }
      },
      (err) => {
        console.warn("Error GPS en campo:", err);
        let msg = "No se pudo obtener la ubicación GPS.";
        if (err.code === err.PERMISSION_DENIED) {
          msg = "Permiso de ubicación rechazado. Podés seleccionar manualmente un punto en el mapa.";
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          msg = "La ubicación GPS no está disponible actualmente. Podés seleccionar un punto en el mapa.";
        } else if (err.code === err.TIMEOUT) {
          msg = "Tiempo de espera agotado al consultar GPS. Podés seleccionar manualmente un punto en el mapa.";
        }

        alert(msg);

        if (btnGps) {
          btnGps.disabled = false;
          btnGps.innerText = "📍 Mi Ubicación GPS (Campo)";
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }

  centerAt(lat, lng, zoomLevel = 14, title = null) {
    if (!this.map) return;
    this.map.setView([lat, lng], zoomLevel);
    const geom = { type: "Point", coordinates: [lng, lat] };
    const feature = toGeoJSONFeature(geom, { name: title || `Ubicación (${lat.toFixed(4)}, ${lng.toFixed(4)})` });
    this.setGeoJSON(feature);
  }

  clearGeoJSON() {
    if (this.currentLayer) {
      this.map?.removeLayer(this.currentLayer);
      this.currentLayer = null;
    }
    this.currentFeature = null;
    this.drawPolygonPoints = [];
    this.isDrawing = false;
    if (this.onLotChanged) this.onLotChanged(null, null, null);
  }

  getCurrentFeature() {
    return this.currentFeature;
  }
}
