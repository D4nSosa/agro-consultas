/**
 * Control flotante y reutilizable de capas para mapas Leaflet.
 * Mantiene un único mapa base activo y permite combinar capas temáticas.
 */
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

function ensureStyles() {
  if (document.getElementById('agro-leaflet-layer-control-styles')) return;
  const style = document.createElement('style');
  style.id = 'agro-leaflet-layer-control-styles';
  style.textContent = `
    .agro-layer-control{position:relative}
    .agro-layer-trigger{width:44px;height:44px;border:2px solid rgba(0,0,0,.2);border-radius:9px;background:#fff;color:#26332c;display:grid;place-items:center;box-shadow:0 1px 5px rgba(0,0,0,.28);cursor:pointer;font-size:22px}
    .agro-layer-trigger[aria-expanded="true"]{outline:2px solid #16a36a;outline-offset:1px}
    .agro-layer-panel{position:absolute;right:0;top:52px;width:min(290px,calc(100vw - 76px));max-height:min(65vh,440px);overflow:auto;background:var(--bg-principal,#fff);color:var(--texto-principal,#1c2821);border:1px solid var(--borde-suave,#cbd5ce);border-radius:12px;padding:12px;box-shadow:0 8px 26px rgba(0,0,0,.28);z-index:1000}
    .agro-layer-panel[hidden]{display:none}
    .agro-layer-heading{font-size:13px;font-weight:800;margin:2px 0 8px;color:var(--verde-principal,#15945d)}
    .agro-layer-base{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:12px}
    .agro-layer-base button{border:1px solid var(--borde-suave,#cbd5ce);border-radius:8px;background:var(--gris-fondo,#f3f6f4);color:inherit;padding:8px 6px;font-size:12px;cursor:pointer}
    .agro-layer-base button[aria-pressed="true"]{background:#159d68;color:#fff;border-color:#159d68;font-weight:700}
    .agro-layer-row{display:flex;align-items:flex-start;gap:8px;padding:8px 2px;border-top:1px solid var(--borde-suave,#d8ded9);font-size:12px;line-height:1.35}
    .agro-layer-row input{margin-top:2px;accent-color:#159d68}
    .agro-layer-row small{display:block;color:var(--texto-secundario,#66736b);margin-top:2px}
    .agro-layer-empty{font-size:12px;color:var(--texto-secundario,#66736b);margin:4px 0}
    .agro-layer-count{font-size:11px;color:var(--texto-secundario,#66736b);margin:8px 0 0}
  `;
  document.head.appendChild(style);
}

export function installLeafletLayerControl(map, options = {}) {
  if (!map || !globalThis.L?.Control) return null;
  ensureStyles();
  const baseLayers = options.baseLayers || {};
  const overlays = options.overlays || {};
  const baseEntries = Object.entries(baseLayers);
  if (!baseEntries.length) return null;
  const getLayer = value => value && value.layer ? value.layer : value;
  const getBaseName = (key, value) => value?.name || options.baseLabels?.[key] || ({ normal: '🗺️ Normal', satellite: '🛰️ Satelital', relief: '⛰️ Relieve', hybrid: '🌐 Híbrido', '3d_topo': '⛰️ Topográfico' }[key] || key);
  let activeBase = baseEntries.find(([, value]) => map.hasLayer(getLayer(value)))?.[0] || baseEntries[0][0];
  let expanded = false;

  const Control = L.Control.extend({
    options: { position: options.position || 'topright' },
    onAdd() {
      const root = L.DomUtil.create('div', 'agro-layer-control leaflet-control');
      root.innerHTML = `
        <button type="button" class="agro-layer-trigger" aria-label="Seleccionar capas del mapa" aria-expanded="false" title="Capas del mapa">▱</button>
        <section class="agro-layer-panel" hidden aria-label="Capas del mapa">
          <div class="agro-layer-heading">Mapa base</div>
          <div class="agro-layer-base"></div>
          <div class="agro-layer-heading">Capas temáticas</div>
          <div class="agro-layer-overlays"></div>
          <p class="agro-layer-count" aria-live="polite"></p>
        </section>`;
      L.DomEvent.disableClickPropagation(root);
      L.DomEvent.disableScrollPropagation(root);
      const trigger = root.querySelector('.agro-layer-trigger');
      trigger.addEventListener('click', () => {
        expanded = !expanded;
        this.refresh();
      });
      root.addEventListener('change', event => {
        const key = event.target?.dataset?.overlay;
        if (!key || !Object.prototype.hasOwnProperty.call(overlays, key)) return;
        const layer = overlays[key].layer || overlays[key];
        if (!layer) return;
        if (event.target.checked) layer.addTo(map);
        else map.removeLayer(layer);
        this.refresh();
      });
      root.addEventListener('click', event => {
        const key = event.target?.dataset?.base;
        if (!key || !baseLayers[key]) return;
        baseEntries.forEach(([, value]) => { const layer = getLayer(value); if (map.hasLayer(layer)) map.removeLayer(layer); });
        getLayer(baseLayers[key]).addTo(map);
        activeBase = key;
        options.onBaseChange?.(key);
        this.refresh();
      });
      this._root = root;
      this.refresh();
      return root;
    },
    refresh() {
      if (!this._root) return;
      const root = this._root;
      const trigger = root.querySelector('.agro-layer-trigger');
      const panel = root.querySelector('.agro-layer-panel');
      trigger.setAttribute('aria-expanded', String(expanded));
      panel.hidden = !expanded;
      root.querySelector('.agro-layer-base').innerHTML = baseEntries.map(([key, item]) => {
        const label = getBaseName(key, item);
        const layer = getLayer(item);
        return `<button type="button" data-base="${escapeHtml(key)}" aria-pressed="${String(key === activeBase && map.hasLayer(layer))}">${escapeHtml(label)}</button>`;
      }).join('');
      const entries = Object.entries(overlays).filter(([, item]) => item && (item.available !== false) && (item.layer || item.addTo));
      root.querySelector('.agro-layer-overlays').innerHTML = entries.length ? entries.map(([key, item]) => {
        const layer = item.layer || item;
        const checked = map.hasLayer(layer);
        return `<label class="agro-layer-row"><input type="checkbox" data-overlay="${escapeHtml(key)}" ${checked ? 'checked' : ''}><span>${escapeHtml(item.name || key)}${item.category ? `<small>${escapeHtml(item.category)}</small>` : ''}</span></label>`;
      }).join('') : '<p class="agro-layer-empty">No hay capas temáticas disponibles en esta vista.</p>';
      const active = entries.filter(([, item]) => map.hasLayer(item.layer || item)).length;
      root.querySelector('.agro-layer-count').textContent = active + ' capa(s) temática(s) activa(s)';
    }
  });
  const control = new Control();
  control.addTo(map);
  return {
    refresh: () => control.refresh(),
    setOverlays(next) {
      Object.assign(overlays, next || {});
      control.refresh();
    },
    destroy: () => map.removeControl(control)
  };
}
