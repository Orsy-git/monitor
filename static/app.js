const map = L.map('map', { zoomControl: false, zoomSnap: 0.25 }).setView([0, 15], 2.5);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 18,
  attribution: '&copy; OpenStreetMap contributors'
}).addTo(map);

const markers = new Map();
const tracks = new Map();
const globeView = document.getElementById('globe-view');
const mapView = document.getElementById('map');
const mapCard = document.querySelector('.map-card');
const globeInspector = document.getElementById('globe-inspector');
const fleetPagination = document.getElementById('fleet-pagination');
const fleetPageSize = 20;
let regionMode = 'globe';
let selectedMmsi = null;
let selectedTrack = [];
let currentVessels = [];
let currentFleetPage = 1;
let portMarker = null;

function vesselType(type) {
  if (type >= 80 && type < 90) return 'Pétrolier';
  if (type >= 70 && type < 80) return 'Cargo';
  if (type >= 60 && type < 70) return 'Passager';
  if (type >= 30 && type < 40) return 'Pêche';
  if (type >= 50 && type < 60) return 'Service';
  return type ? `Type ${type}` : 'Non renseigné';
}

function formatEta(iso) {
  if (!iso) return '-';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '-';
  const hours = Math.max(0, Math.round((date - Date.now()) / 3600000));
  if (hours < 1) return '< 1 h';
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} j ${hours % 24} h`;
}

function prettyLastSeen(value) {
  if (!value) return '-';
  const age = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  return age < 60 ? `${age}s` : `${Math.floor(age / 60)}m`;
}

function stateFor(vessel) {
  if (vessel.alerts?.length) {
    const alert = vessel.alerts[0];
    return { label: alert.label, className: alert.severity === 'critical' ? 'critical' : 'warning' };
  }
  return { label: 'En route', className: 'neutral' };
}

function markerIcon(vessel) {
  const color = vessel.alerts?.length ? '#d65359' : '#149b91';
  const angle = Number.isFinite(vessel.cog) ? vessel.cog : 0;
  return L.divIcon({
    className: '',
    html: `<div class="vessel-marker ${vessel.alerts?.length ? 'alert' : ''}" style="width:15px;height:15px;background:${color};transform:rotate(${angle}deg)"></div>`,
    iconSize: [15, 15],
    iconAnchor: [7, 7]
  });
}

function drawVessels(vessels) {
  currentVessels = vessels;
  if (selectedMmsi && !vessels.some(vessel => vessel.mmsi === selectedMmsi)) {
    clearVesselSelection();
  }
  const visible = filterVessels(vessels);
  const visibleIds = new Set(visible.map(vessel => vessel.mmsi));
  for (const [mmsi, marker] of markers) {
    if (!visibleIds.has(mmsi)) {
      map.removeLayer(marker);
      markers.delete(mmsi);
    }
  }
  for (const vessel of visible) {
    const name = vessel.name || `MMSI ${vessel.mmsi}`;
    const marker = markers.get(vessel.mmsi);
    const latlng = [vessel.latitude, vessel.longitude];
    if (marker) {
      marker.setLatLng(latlng).setIcon(markerIcon(vessel));
      marker.setPopupContent(`<b>${escapeHtml(name)}</b><br>${vessel.sog.toFixed(1)} nd · ETA Dakar ${formatEta(vessel.eta)}`);
    } else {
      const newMarker = L.marker(latlng, { icon: markerIcon(vessel) }).addTo(map);
      newMarker.bindTooltip(escapeHtml(name), { permanent: false, direction: 'top', className: 'ship-label' });
      newMarker.bindPopup(`<b>${escapeHtml(name)}</b><br>${vessel.sog.toFixed(1)} nd · ETA Dakar ${formatEta(vessel.eta)}`);
      newMarker.on('click', () => selectVessel(vessel.mmsi));
      markers.set(vessel.mmsi, newMarker);
    }
  }
  renderTable(visible);
  renderAlerts(vessels);
  updateMetrics(vessels);
  document.getElementById('map-count').textContent = `${visible.length} navire${visible.length > 1 ? 's' : ''}`;
  document.dispatchEvent(new CustomEvent('harborwatch:vessels', { detail: visible }));
  document.dispatchEvent(new CustomEvent('harborwatch:selection', { detail: selectedMmsi }));
  if (selectedMmsi && vessels.some(vessel => vessel.mmsi === selectedMmsi)) {
    renderDetail(vessels.find(vessel => vessel.mmsi === selectedMmsi));
  }
}

function filterVessels(vessels) {
  const filter = document.getElementById('filter-select').value;
  if (filter === 'alert') return vessels.filter(vessel => vessel.alerts?.length);
  if (filter === 'approach') return vessels.filter(vessel => vessel.distance_to_port_nm <= 20);
  return vessels;
}

function renderTable(vessels) {
  const tbody = document.getElementById('vessel-list');
  if (!vessels.length) {
    currentFleetPage = 1;
    tbody.innerHTML = '<tr><td class="empty-state" colspan="6">Aucun navire pour ce filtre.</td></tr>';
    fleetPagination.hidden = true;
    return;
  }
  const pageCount = Math.ceil(vessels.length / fleetPageSize);
  currentFleetPage = Math.min(currentFleetPage, pageCount);
  const start = (currentFleetPage - 1) * fleetPageSize;
  const pageVessels = vessels.slice(start, start + fleetPageSize);
  tbody.innerHTML = pageVessels.map(vessel => {
    const state = stateFor(vessel);
    return `<tr data-mmsi="${escapeHtml(vessel.mmsi)}" class="${selectedMmsi === vessel.mmsi ? 'selected' : ''}">
      <td><div class="vessel-primary">${escapeHtml(vessel.name || 'Navire sans nom')}</div><div class="vessel-secondary">${escapeHtml(vessel.mmsi)}</div></td>
      <td class="type-tag">${escapeHtml(vesselType(vessel.vessel_type || 0))}</td>
      <td class="speed-val">${Number(vessel.smoothed_sog).toFixed(1)} nd</td>
      <td class="distance-val">${Number(vessel.distance_to_port_nm).toFixed(1)} nm</td>
      <td class="eta-val">${formatEta(vessel.eta)}</td>
      <td><span class="state-tag ${state.className}">${escapeHtml(state.label)}</span></td></tr>`;
  }).join('');
  tbody.querySelectorAll('tr[data-mmsi]').forEach(row => row.addEventListener('click', () => selectVessel(row.dataset.mmsi)));
  fleetPagination.hidden = pageCount <= 1;
  if (pageCount > 1) {
    const firstItem = start + 1;
    const lastItem = Math.min(start + fleetPageSize, vessels.length);
    fleetPagination.innerHTML = `
      <button class="page-button" type="button" data-page="${currentFleetPage - 1}" aria-label="Page précédente"${currentFleetPage === 1 ? ' disabled' : ''}>Précédent</button>
      <span class="page-summary" aria-live="polite">${firstItem}-${lastItem} sur ${vessels.length}</span>
      <button class="page-button" type="button" data-page="${currentFleetPage + 1}" aria-label="Page suivante"${currentFleetPage === pageCount ? ' disabled' : ''}>Suivant</button>`;
    fleetPagination.querySelectorAll('button[data-page]').forEach(button => {
      button.addEventListener('click', () => {
        currentFleetPage = Number(button.dataset.page);
        renderTable(filterVessels(currentVessels));
      });
    });
  }
}

function clearVesselSelection() {
  const previousMmsi = selectedMmsi;
  selectedMmsi = null;
  selectedTrack = [];
  const track = tracks.get(previousMmsi);
  if (track) map.removeLayer(track);
  tracks.delete(previousMmsi);
  document.getElementById('detail-name').textContent = 'Sélectionnez un navire';
  document.getElementById('detail-content').innerHTML =
    '<p class="muted">Choisissez un navire sur la carte ou dans la flotte pour afficher ses informations.</p>';
  document.getElementById('inspector-name').textContent = 'Sélectionnez un navire';
  document.getElementById('inspector-empty').hidden = false;
  const inspectorContent = document.getElementById('globe-inspector-content');
  inspectorContent.hidden = true;
  inspectorContent.innerHTML = '';
  document.dispatchEvent(new CustomEvent('harborwatch:selection', { detail: null }));
}

function renderAlerts(vessels) {
  const alerts = vessels.flatMap(vessel => (vessel.alerts || []).map(alert => ({ vessel, alert })));
  document.getElementById('alert-counter').textContent = alerts.length;
  document.getElementById('metric-alerts').textContent = alerts.length;
  document.getElementById('alert-list').innerHTML = alerts.length
    ? alerts.map(({ vessel, alert }) => `<div class="alert-item ${alert.severity === 'critical' ? '' : 'warning'}" data-mmsi="${escapeHtml(vessel.mmsi)}">
      <div class="alert-title">${escapeHtml(alert.label)}</div>
      <div class="alert-meta">${escapeHtml(vessel.name || vessel.mmsi)} · ${Number(vessel.smoothed_sog).toFixed(1)} nd</div></div>`).join('')
    : '<p class="muted">Aucune alerte détectée.</p>';
  document.querySelectorAll('.alert-item').forEach(item => item.addEventListener('click', () => selectVessel(item.dataset.mmsi)));
}

function updateMetrics(vessels) {
  document.getElementById('metric-vessels').textContent = vessels.length;
  document.getElementById('metric-approach').textContent = vessels.filter(vessel => vessel.distance_to_port_nm <= 20).length;
  const latest = vessels.reduce((max, vessel) => Math.max(max, new Date(vessel.last_seen).getTime()), 0);
  document.getElementById('metric-updated').textContent = latest ? prettyLastSeen(new Date(latest).toISOString()) : '-';
}

async function selectVessel(mmsi) {
  selectedMmsi = String(mmsi);
  selectedTrack = [];
  for (const [trackedMmsi, line] of tracks) {
    if (trackedMmsi !== selectedMmsi) {
      map.removeLayer(line);
      tracks.delete(trackedMmsi);
    }
  }
  const vessel = currentVessels.find(item => item.mmsi === selectedMmsi);
  if (!vessel) return;
  if (document.fullscreenElement === mapCard) {
    globeInspector.hidden = false;
    mapCard.classList.remove('inspector-closed');
  }
  renderTable(filterVessels(currentVessels));
  renderDetail(vessel);
  const marker = markers.get(selectedMmsi);
  if (marker && regionMode === 'map') map.panTo(marker.getLatLng(), { animate: true });
  document.dispatchEvent(new CustomEvent('harborwatch:selection', { detail: selectedMmsi }));
  try {
    const requestedMmsi = selectedMmsi;
    const response = await fetch(`/api/history/${encodeURIComponent(requestedMmsi)}`);
    if (!response.ok) throw new Error(`History request failed: ${response.status}`);
    const data = await response.json();
    if (requestedMmsi !== selectedMmsi) return;
    selectedTrack = data.track;
    drawTrack(requestedMmsi, data.track);
  } catch (error) {
    console.error('Unable to load vessel track', error);
  }
}

function renderDetail(vessel) {
  document.getElementById('detail-name').textContent = vessel.name || `MMSI ${vessel.mmsi}`;
  document.getElementById('inspector-name').textContent = vessel.name || `MMSI ${vessel.mmsi}`;
  const state = stateFor(vessel);
  const detailGrid = `
    <div class="detail-grid">
      <div class="detail-item"><small>MMSI</small><strong>${escapeHtml(vessel.mmsi)}</strong></div>
      <div class="detail-item"><small>Type de navire</small><strong>${escapeHtml(vesselType(vessel.vessel_type || 0))}</strong></div>
      <div class="detail-item"><small>Vitesse lissée</small><strong>${Number(vessel.smoothed_sog).toFixed(1)} nd</strong></div>
      <div class="detail-item"><small>Cap / COG</small><strong>${Number.isFinite(vessel.cog) ? `${Math.round(vessel.cog)}°` : '-'}</strong></div>
      <div class="detail-item"><small>Destination AIS</small><strong>${escapeHtml(vessel.destination || 'Non renseignée')}</strong></div>
      <div class="detail-item"><small>Tirant d’eau</small><strong>${vessel.draught ? `${Number(vessel.draught).toFixed(1)} m` : '-'}</strong></div>
      <div class="detail-item"><small>Distance à Dakar</small><strong>${Number(vessel.distance_to_port_nm).toFixed(1)} nm</strong></div>
      <div class="detail-item"><small>ETA théorique Dakar</small><strong>${formatEta(vessel.eta)}</strong></div>
      <div class="detail-item"><small>Statut</small><strong class="${state.className}">${escapeHtml(state.label)}</strong></div>
      <div class="detail-item"><small>Dernier signal</small><strong>Il y a ${prettyLastSeen(vessel.last_seen)}</strong></div>
    </div>`;
  const inspectorGrid = `
    <div class="detail-grid">
      <div class="detail-item"><small>Type de navire</small><strong>${escapeHtml(vesselType(vessel.vessel_type || 0))}</strong></div>
      <div class="detail-item"><small>Cap / COG</small><strong>${Number.isFinite(vessel.cog) ? `${Math.round(vessel.cog)}°` : '-'}</strong></div>
      <div class="detail-item"><small>Destination AIS</small><strong>${escapeHtml(vessel.destination || 'Non renseignée')}</strong></div>
      <div class="detail-item"><small>Tirant d’eau</small><strong>${vessel.draught ? `${Number(vessel.draught).toFixed(1)} m` : '-'}</strong></div>
      <div class="detail-item"><small>Dernier signal</small><strong>Il y a ${prettyLastSeen(vessel.last_seen)}</strong></div>
    </div>`;
  const speed = `${Number(vessel.smoothed_sog).toFixed(1)} nd`;
  const distance = `${Number(vessel.distance_to_port_nm).toFixed(1)} nm`;
  const eta = formatEta(vessel.eta);
  document.getElementById('detail-content').innerHTML = `
    ${detailGrid}
    <canvas class="track-mini" id="track-canvas" aria-label="Historique récent de vitesse"></canvas>`;
  document.getElementById('inspector-empty').hidden = true;
  const inspectorContent = document.getElementById('globe-inspector-content');
  inspectorContent.hidden = false;
  inspectorContent.innerHTML = `
    <div class="inspector-vessel-id">MMSI ${escapeHtml(vessel.mmsi)}</div>
    <span class="state-tag ${state.className} inspector-state">${escapeHtml(state.label)}</span>
    <div class="inspector-stats">
      <div class="inspector-stat"><small>Vitesse</small><strong>${speed}</strong></div>
      <div class="inspector-stat"><small>Distance Dakar</small><strong>${distance}</strong></div>
      <div class="inspector-stat"><small>ETA Dakar*</small><strong>${eta}</strong></div>
    </div>
    <div class="inspector-section-label">Informations AIS</div>
    ${inspectorGrid}
    <canvas class="track-mini" id="track-canvas-full" aria-label="Historique récent de vitesse"></canvas>`;
  const speeds = selectedTrack.map(point => point.sog).filter(Number.isFinite);
  drawSpeedChart(speeds, 'track-canvas');
  drawSpeedChart(speeds, 'track-canvas-full');
}

function drawTrack(mmsi, points) {
  const previous = tracks.get(mmsi);
  if (previous) map.removeLayer(previous);
  if (points.length < 2) return;
  const line = L.polyline(points.map(point => [point.latitude, point.longitude]), {
    color: '#4386d5', weight: 3, opacity: .8, dashArray: '5 7'
  }).addTo(map);
  tracks.set(mmsi, line);
  const vessel = currentVessels.find(item => item.mmsi === mmsi);
  if (vessel) vessel.track = points;
  if (selectedMmsi === mmsi) {
    const speeds = points.map(point => point.sog);
    drawSpeedChart(speeds, 'track-canvas');
    drawSpeedChart(speeds, 'track-canvas-full');
  }
}

function drawSpeedChart(values, canvasId = 'track-canvas') {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.scale(ratio, ratio);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#8193a1';
  ctx.font = '9px DM Sans, sans-serif';
  ctx.fillText('VITESSE RÉCENTE · nd', 10, 15);
  if (!values.length) {
    ctx.fillText('En attente de points de trajectoire…', 10, 39);
    return;
  }
  const points = values.slice(-40);
  const max = Math.max(5, ...points);
  const left = 10, right = width - 10, top = 29, bottom = height - 12;
  ctx.beginPath();
  points.forEach((value, index) => {
    const x = left + index / Math.max(1, points.length - 1) * (right - left);
    const y = bottom - value / max * (bottom - top);
    if (!index) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = '#149b91';
  ctx.lineWidth = 2;
  ctx.stroke();
}

function setStatus(status) {
  const badge = document.getElementById('source-badge');
  const live = status.source === 'live';
  badge.textContent = live ? (status.connected ? 'AISSTREAM LIVE' : 'RECONNEXION AIS') : 'MODE DÉMO';
  badge.classList.toggle('demo', !live);
  const globeSource = document.getElementById('globe-source');
  globeSource.textContent = live ? 'AISSTREAM LIVE' : 'MODE DÉMO';
  globeSource.classList.toggle('demo', !live);
  document.getElementById('globe-attribution').textContent = regionMode === 'globe'
    ? 'Texture terrestre : Solar System Scope, CC BY 4.0'
    : 'Carte : © OpenStreetMap contributors';
  document.getElementById('connection-text').textContent = live
    ? (status.connected ? 'Flux AISStream connecté' : 'Reconnexion au flux AISStream')
    : 'Données synthétiques de démonstration';
  document.getElementById('port-name').textContent = (status.port_name || 'Afrique de l’Ouest').toUpperCase();
  if (!portMarker && status.port) {
    portMarker = L.circleMarker([status.port.latitude, status.port.longitude], {
      radius: 7, color: '#bd7d19', fillColor: '#f0b858', fillOpacity: 1, weight: 2
    }).addTo(map).bindTooltip('Dakar · repère ETA', {
      permanent: true, direction: 'right', className: 'ship-label'
    });
  }
}

function setRegionView(mode) {
  regionMode = mode;
  const isGlobe = mode === 'globe';
  globeView.hidden = !isGlobe;
  mapView.hidden = isGlobe;
  document.querySelectorAll('.view-button').forEach(button => {
    const active = button.dataset.view === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  document.getElementById('globe-attribution').textContent = isGlobe
    ? 'Texture terrestre : Solar System Scope, CC BY 4.0'
    : 'Carte : © OpenStreetMap contributors';
  if (!isGlobe) requestAnimationFrame(() => map.invalidateSize({ pan: false }));
}

function updateFullscreenState() {
  const isFullscreen = document.fullscreenElement === mapCard;
  document.getElementById('fullscreen-label').textContent = isFullscreen ? 'Quitter' : 'Plein écran';
  document.getElementById('fullscreen-button').setAttribute(
    'aria-label',
    isFullscreen ? 'Quitter le plein écran' : 'Ouvrir la vue régionale en plein écran'
  );
  globeInspector.hidden = !isFullscreen;
  mapCard.classList.toggle('inspector-closed', false);
  if (isFullscreen && selectedMmsi) {
    const vessel = currentVessels.find(item => item.mmsi === selectedMmsi);
    if (vessel) renderDetail(vessel);
  }
  if (!isFullscreen) {
    document.getElementById('fullscreen-status').textContent = '';
  }
  requestAnimationFrame(() => {
    if (regionMode === 'map') map.invalidateSize({ pan: false });
  });
}

async function toggleFullscreen() {
  const status = document.getElementById('fullscreen-status');
  try {
    if (document.fullscreenElement === mapCard) {
      await document.exitFullscreen();
    } else {
      await mapCard.requestFullscreen({ navigationUI: 'hide' });
    }
    status.textContent = '';
  } catch (error) {
    console.error('Unable to change regional view fullscreen state', error);
    status.textContent = 'Le plein écran n’a pas pu être activé dans ce navigateur.';
    setTimeout(() => { status.textContent = ''; }, 5000);
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

async function loadSnapshot() {
  const response = await fetch('/api/vessels');
  if (!response.ok) throw new Error(`Snapshot request failed: ${response.status}`);
  const data = await response.json();
  drawVessels(data.vessels);
  setStatus(data.status);
}

function connect() {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(`${scheme}//${location.host}/ws`);
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.type === 'snapshot') {
      drawVessels(message.vessels);
      setStatus(message.status);
    }
  });
  socket.addEventListener('close', () => setTimeout(connect, 2000));
  socket.addEventListener('error', () => socket.close());
}

document.getElementById('filter-select').addEventListener('change', () => {
  currentFleetPage = 1;
  drawVessels(currentVessels);
});
document.querySelectorAll('.view-button').forEach(button => {
  button.addEventListener('click', () => setRegionView(button.dataset.view));
});
document.getElementById('globe-zoom-in').addEventListener('click', () => {
  document.dispatchEvent(new CustomEvent('harborwatch:zoom', { detail: -0.35 }));
});
document.getElementById('globe-zoom-out').addEventListener('click', () => {
  document.dispatchEvent(new CustomEvent('harborwatch:zoom', { detail: 0.35 }));
});
document.getElementById('globe-reset').addEventListener('click', () => {
  document.dispatchEvent(new CustomEvent('harborwatch:reset-globe'));
});
document.getElementById('fullscreen-button').addEventListener('click', toggleFullscreen);
document.getElementById('inspector-close').addEventListener('click', () => {
  globeInspector.hidden = true;
  mapCard.classList.add('inspector-closed');
});
document.addEventListener('fullscreenchange', updateFullscreenState);
window.selectVessel = selectVessel;
setInterval(() => {
  document.getElementById('clock').textContent = `${new Date().toISOString().slice(11, 16)} UTC`;
}, 1000);
loadSnapshot().catch(error => console.error('Initial data load failed', error));
connect();
