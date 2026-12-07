import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const report = await readFile(new URL('../reporte.html', import.meta.url), 'utf8');
const sentinel = await readFile(new URL('../forestal/services/satelliteService.js', import.meta.url), 'utf8');
const backendMain = await readFile(new URL('../backend/main.py', import.meta.url), 'utf8');
const orchestrator = await readFile(new URL('../forestal/services/forestAnalysisService.js', import.meta.url), 'utf8');
const forestReport = await readFile(new URL('../forestal/components/ChangeReport.js', import.meta.url), 'utf8');
const forestTimeline = await readFile(new URL('../forestal/components/ForestTimeline.js', import.meta.url), 'utf8');

test('technical report is responsive on mobile and print layouts', () => {
  assert.match(report, /report-responsive-layout/);
  assert.match(report, /overflow-x:clip;overflow-y:visible/);
  assert.match(report, /@media\(max-width:640px\)/);
  assert.match(report, /@media print/);
  assert.match(report, /\.report-fire-row,\.report-forecast-row\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(report, /\.compatibility-badge\{white-space:normal/);
});

test('technical report reads saved fire detections and local forecast without querying services', () => {
  assert.match(report, /reportSections\['fire-lot'\]/);
  assert.match(report, /reportSections\['fire-forecast'\]/);
  assert.match(report, /Detecciones recientes dentro del lote/);
  assert.match(report, /Pronóstico meteorológico local/);
  assert.doesNotMatch(report, /\/api\/fires\//);
  assert.doesNotMatch(report, /fetch\(/);
});

test('technical report does not redirect to external platforms', () => {
  const anchors = [...report.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi)];
  assert.deepEqual(anchors.map(([, href]) => href).filter(href => /^https?:\/\//i.test(href)), []);
});

test('Sentinel search intersects the actual lot geometry and reports timeouts', () => {
  assert.match(sentinel, /BACKEND_STAC_ENDPOINT = '\/api\/forest\/stac'/);
  assert.match(sentinel, /body: JSON.stringify\(\{[\s\S]*geometry: geojson/);
  assert.match(backendMain, /"intersects": geom_dict/);
  assert.match(sentinel, /AbortController/);
  assert.match(sentinel, /20 segundos/);
  assert.doesNotMatch(orchestrator, /Promise\.race/);
  assert.match(orchestrator, /search: \{ dateA: searchResA, dateB: searchResB \}/);
});

test('forest module exposes Sentinel preview assets in report and timeline', () => {
  assert.match(forestReport, /previewA/);
  assert.match(forestReport, /previewB/);
  assert.match(forestReport, /Vista previa Sentinel-2 Fecha A/);
  assert.match(forestTimeline, /item\.thumbnail/);
  assert.match(orchestrator, /thumbnail: prod\.assets/);
});


test('unified report is read-only for forestry satellite and global forest analyses', () => {
  assert.match(report, /getReportSnapshot/);
  assert.doesNotMatch(report, /runFullForestAnalysis/);
  assert.doesNotMatch(report, /id="gfw-run"|id="hansen-run"|id="jrc-run"/);
  assert.doesNotMatch(report, /\/api\/territorial\/forest\/(gfw-drivers|hansen|jrc)\/analyze/);
  assert.match(report, /este informe no inicia consultas satelitales/i);
  assert.match(report, /No hay un análisis Sentinel-2 guardado para esta geometría/i);
});

test('Forestal lets users select comparison target dates and stores real scene results', async () => {
  const forestPage = await readFile(new URL('../forestal.html', import.meta.url), 'utf8');
  assert.match(forestPage, /id="forest-date-a"/);
  assert.match(forestPage, /id="forest-date-b"/);
  assert.match(forestPage, /persistForestSection\(feature\.geometry, 'forest-sentinel2'/);
  assert.match(forestPage, /saveReportSection\(geometry, section, payload, metadata\)/);
  assert.match(forestPage, /forest-gfw-run/);
  assert.match(forestPage, /forest-hansen-run/);
  assert.match(forestPage, /forest-jrc-run/);
});

test('Forestal presents analysis output but leaves PDF and sharing to unified Reports', () => {
  assert.match(forestReport, /Resultados del análisis forestal y teledetección/);
  assert.doesNotMatch(forestReport, /btn-print-report|btn-share-forest-report/);
});

test('report normalizes shared raw GeoJSON geometry before loading saved results', () => {
  assert.match(report, /Los enlaces históricos pueden transportar una geometría GeoJSON directa/);
  assert.match(report, /parsedGeom = \{ type: 'Feature', properties: \{\}, geometry: parsedGeom \}/);
});

test('technical report consumes Agro analysis snapshots rather than recalculating suitability', () => {
  assert.match(report, /reportSections\['agro-territory'\]/);
  assert.match(report, /reportSections\['agro-environment'\]/);
  assert.match(report, /reportSections\['agro-recommendations'\]/);
  assert.doesNotMatch(report, /generateRecommendations/);
  assert.doesNotMatch(report, /getSoilReport|getClimateData|getClimateHistory/);
});

test('Agro and Fire modules persist their results for the unified report', async () => {
  const agro = await readFile(new URL('../script.js', import.meta.url), 'utf8');
  const fire = await readFile(new URL('../incendios.html', import.meta.url), 'utf8');
  assert.match(agro, /persistAgroReportSection\('agro-territory'/);
  assert.match(agro, /persistAgroReportSection\('agro-environment'/);
  assert.match(agro, /persistAgroReportSection\('agro-recommendations'/);
  assert.match(fire, /persistFireReportSection\('fire-lot'/);
  assert.match(fire, /persistFireReportSection\('fire-forecast'/);
});

test('shared report link discloses that analysis snapshots remain local to the browser', () => {
  assert.match(report, /no viajan dentro del enlace compartido/i);
});


test('unified report renders saved terrain, spectral and Sentinel-1 analyses', () => {
  assert.match(report, /forest-terrain/);
  assert.match(report, /forest-spectral/);
  assert.match(report, /agro-sentinel1/);
  assert.match(report, /Relieve del lote/);
  assert.match(report, /Índices multiespectrales/);
  assert.match(report, /Radar Sentinel-1/);
});

test('raster previews in the report support accessible zoom without querying sources', () => {
  assert.match(report, /data-report-raster-zoom/);
  assert.match(report, /report-raster-zoom-dialog/);
  assert.doesNotMatch(report, /fetch\(/);
});

test('Agro persists successful Sentinel-1 lot results and restores them without rerunning', async () => {
  const agro = await readFile(new URL('../script.js', import.meta.url), 'utf8');
  assert.match(agro, /sections\?\.\['agro-sentinel1'\]/);
  assert.match(agro, /saveReportSection\(geom, 'agro-sentinel1'/);
  assert.match(agro, /if \(!sarRes\) sarRes = await getSentinel1SarAnalysis/);
  assert.ok(agro.indexOf('const savedSar') < agro.indexOf('if (!manual && !savedSar?.stats)'));
});

test('terrain raster previews explain the palette and can be enlarged', async () => {
  const forestPage = await readFile(new URL('../forestal.html', import.meta.url), 'utf8');
  assert.match(forestPage, /data-terrain-zoom/);
  assert.match(forestPage, /Azul: valores bajos/);
  assert.match(forestPage, /Verde: pendientes bajas/);
});


test('unified report includes stored field inventory and photo analysis evidence', () => {
  assert.match(report, /forest-inventory/);
  assert.match(report, /forest-photo-analysis/);
  assert.match(report, /Inventario dasométrico de campo/);
  assert.match(report, /Fotografías de campo/);
  assert.match(report, /coordenadas omitidas/);
});

test('Forestal persists inventory and photo evidence against the active lot', async () => {
  const forestPage = await readFile(new URL('../forestal.html', import.meta.url), 'utf8');
  assert.match(forestPage, /persistForestSection\(activeFeature\.geometry, 'forest-inventory'/);
  assert.match(forestPage, /persistForestSection\(activeFeature\.geometry, 'forest-photo-analysis'/);
  assert.match(forestPage, /previewUrl, \.\.\.analysis/);
  assert.match(forestPage, /gps: undefined/);
  assert.match(forestPage, /split\(' GPS EXIF:'\)/);
  assert.match(forestPage, /GPS EXIF: disponible \(coordenadas omitidas\)/);
});


test('unified report includes saved historical fire analysis summaries', async () => {
  assert.match(report, /fire-history/);
  assert.match(report, /Histórico de focos térmicos/);
  const firePage = await readFile(new URL('../incendios.html', import.meta.url), 'utf8');
  assert.match(firePage, /persistFireReportSection\('fire-history'/);
});


test('unified report includes a static projection of saved spectral 3D samples', () => {
  assert.match(report, /spectralSurfacesHTML/);
  assert.match(report, /Superficie espacial/);
  assert.match(report, /surface\?\.values/);
  assert.match(report, /Celdas sin datos quedan transparentes/);
});


test('unified report includes available GPS sampling quality metadata', () => {
  assert.match(report, /const fieldGps = parsedGeom\?\.properties\?\.gps/);
  assert.match(report, /Precisión GNSS mediana \/ máxima/);
  assert.match(report, /No se conserva una bitácora temporal/);
});


test('unified report exposes an append-only lot history and cautious metric comparisons', () => {
  assert.match(report, /report-history-container/);
  assert.match(report, /getReportHistory/);
  assert.match(report, /compareReportHistoryEvents/);
  assert.match(report, /no se sincronizan entre dispositivos/i);
  assert.match(report, /no pueden reconstruirse/i);
});

test('GPS tracking stores timestamped samples in the lot history', async () => {
  const tracking = await readFile(new URL('../tracking.html', import.meta.url), 'utf8');
  assert.match(tracking, /gpsSamples\\.push\\(\\{\\s*timestamp:/);
  assert.match(tracking, /recordReportHistoryEvent/);
  assert.match(tracking, /section: 'field-tracking'/);
  assert.match(tracking, /accuracyMeters:/);
});
