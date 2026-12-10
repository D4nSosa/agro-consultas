/**
 * vegetationService.js - Cálculo de vegetación e índice NDVI
 * Implementa la fórmula oficial: NDVI = (NIR - RED) / (NIR + RED)
 * Exclusivamente con datos reales. No genera muestras sintéticas ni simuladas.
 */

import { computeMatrixStats } from '../utils/raster.js';

/**
 * Calcula el análisis de NDVI para un lote y producto satelital real.
 */
export async function analyzeVegetation(geometry, productInfo) {
  if (!productInfo || !productInfo.id) {
    return {
      available: false,
      indicator: 'NDVI (Normalized Difference Vegetation Index)',
      formula: 'NDVI = (B08_NIR - B04_RED) / (B08_NIR + B04_RED)',
      date: 'NO DISPONIBLE',
      productId: 'NO DISPONIBLE',
      stats: null,
      interpretation: 'NO DISPONIBLE: No se dispone de escena satelital válida para calcular NDVI.',
      gridSample: [],
      message: 'NO DISPONIBLE'
    };
  }

  // 1. Si productInfo ya trae estadísticas ráster previamente procesadas en el backend
  if (productInfo.stats && Number.isFinite(productInfo.stats.mean)) {
    return {
      available: true,
      state: 'NDVI_CALCULADO_RASTER',
      indicator: 'NDVI (Normalized Difference Vegetation Index)',
      formula: 'NDVI = (B08_NIR - B04_RED) / (B08_NIR + B04_RED)',
      bandsUsed: { red: 'B04 (Red, 665 nm)', nir: 'B08 (Near Infrared, 842 nm)' },
      targetDate: productInfo.targetDate || productInfo.date,
      acquisitionDate: productInfo.date,
      cloudCover: typeof productInfo.cloudCover === 'number' ? `${productInfo.cloudCover}%` : (productInfo.cloudCover || 'N/D'),
      productId: productInfo.id,
      source: productInfo.source || 'AWS Earth Search (Sentinel-2 L2A COGs)',
      assets: productInfo.assets || {},
      stats: productInfo.stats,
      interpretation: `RÁSTER PROCESADO - NDVI calculado en ROI a partir de píxeles COG reales. Media: ${productInfo.stats.mean}`,
      gridSample: [],
      message: 'NDVI por píxel calculado con éxito'
    };
  }

  // 2. Si no trae estadísticas, realizar la consulta directa al endpoint serverless /api/forest/ndvi
  try {
    const response = await fetch('/api/forest/ndvi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({
        geometry: geometry.geometry || geometry,
        date: productInfo.date,
        productId: productInfo.id
      })
    });

    if (response.ok) {
      const data = await response.json();
      if (data.status === 'REAL' && data.stats && Number.isFinite(data.stats.mean)) {
        return {
          available: true,
          state: 'NDVI_CALCULADO_RASTER',
          indicator: 'NDVI (Normalized Difference Vegetation Index)',
          formula: 'NDVI = (B08_NIR - B04_RED) / (B08_NIR + B04_RED)',
          bandsUsed: { red: 'B04 (Red, 665 nm)', nir: 'B08 (Near Infrared, 842 nm)' },
          targetDate: data.date || productInfo.date,
          acquisitionDate: data.date || productInfo.date,
          cloudCover: data.cloudCover || `${productInfo.cloudCover}%`,
          productId: data.productId || productInfo.id,
          source: data.source || productInfo.source || 'AWS Earth Search (Sentinel-2 L2A COGs)',
          assets: productInfo.assets || {},
          stats: data.stats,
          interpretation: getVegetationInterpretation(data.stats.mean),
          gridSample: [],
          message: 'NDVI por píxel recortado en ROI calculado con éxito'
        };
      }
    }
  } catch (err) {
    console.warn('[vegetationService] Falló la llamada a /api/forest/ndvi:', err);
  }

  const hasCloudMetadata = typeof productInfo.cloudCover === 'number';
  const cloudText = hasCloudMetadata ? `${productInfo.cloudCover}%` : 'NO DISPONIBLE';

  const assets = productInfo.assets || {};
  const bandRedUrl = assets.b04 || assets.B04 || null;
  const bandNirUrl = assets.b08 || assets.B08 || assets.nir || null;

  return {
    available: false,
    state: 'SCENE_IDENTIFIED',
    indicator: 'NDVI (Normalized Difference Vegetation Index)',
    formula: 'NDVI = (B08_NIR - B04_RED) / (B08_NIR + B04_RED)',
    bandsUsed: {
      red: 'B04 (Red, 665 nm - 10m)',
      nir: 'B08 (Near Infrared, 842 nm - 10m)',
      b04_url: bandRedUrl,
      b08_url: bandNirUrl
    },
    targetDate: productInfo.targetDate || productInfo.date,
    acquisitionDate: productInfo.date,
    date: productInfo.date,
    cloudCover: cloudText,
    productId: productInfo.id,
    source: productInfo.source || 'AWS Earth Search (Sentinel-2 L2A COGs)',
    assets: assets,
    stats: null,
    interpretation: `Escena identificada en catálogo STAC (${productInfo.id}, fecha: ${productInfo.date}). Cobertura de nubes: ${cloudText}. Hay metadatos y enlaces a bandas B04 (Red) y B08 (NIR), pero no se dispone de una matriz NDVI procesada para el AOI.`,
    gridSample: [],
    message: 'Escena identificada en catálogo STAC con enlaces a bandas B04 y B08; NDVI no procesado para el AOI.'
  };
}

/**
 * Retorna la interpretación en lenguaje profesional y prudente
 */
export function getVegetationInterpretation(meanNDVI) {
  if (typeof meanNDVI !== 'number' || !Number.isFinite(meanNDVI)) {
    return 'N/D: no hay estadísticas ráster válidas para describir la respuesta espectral.';
  }
  return `NDVI medio de ${meanNDVI.toFixed(3)} en los píxeles válidos observados. El índice describe respuesta espectral; no determina por sí solo vigor, biomasa, especie ni estado sanitario. La interpretación requiere fecha, fenología, sensor, cobertura y contexto local.`;
}
