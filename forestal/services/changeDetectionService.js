/**
 * changeDetectionService.js - Detección preliminar de cambios de cobertura/vegetación
 * Compara NDVI Fecha A vs NDVI Fecha B: deltaNDVI = NDVI_B - NDVI_A
 * Funciona exclusivamente con observaciones comparables reales.
 */

import { calculateArea } from '../utils/geo.js';

/**
 * Detecta cambios temporales entre dos análisis NDVI (Fecha A y Fecha B)
 */
export function detectChanges(analysisA, analysisB, geometry) {
  // Una observación válida exige una escena real y confirmada. El objeto de
  // respuesta vacío de analyzeVegetation no debe confundirse con una escena.
  const hasSceneA = Boolean(analysisA?.productId && analysisA.productId !== 'NO DISPONIBLE');
  const hasSceneB = Boolean(analysisB?.productId && analysisB.productId !== 'NO DISPONIBLE');
  const hasObsA = Boolean(hasSceneA && analysisA.available === true);
  const hasObsB = Boolean(hasSceneB && analysisB.available === true);

  if (!hasSceneA || !hasSceneB) {
    return {
      success: false,
      status: 'UNAVAILABLE',
      primaryMessage: 'NO DISPONIBLE CON LOS DATOS DISPONIBLES',
      description: 'Se requieren observaciones satelitales Sentinel-2 válidas en ambas fechas para ejecutar el cálculo de variación espectral y detección de cambios.',
      deltaNDVI: 'NO DISPONIBLE',
      breakdown: {
        decrease: { percent: 'N/D', hectares: 'N/D' },
        stable: { percent: 'N/D', hectares: 'N/D' },
        increase: { percent: 'N/D', hectares: 'N/D' }
      },
      limitations: [
        'Se requieren imágenes satelitales multiespectrales procesadas para ambas fechas comparadas.',
        'No se generan porcentajes ni superficies simuladas cuando falta evidencia directa de matriz de píxeles.'
      ]
    };
  }

  const dateA = analysisA.acquisitionDate || analysisA.date || analysisA.targetDate || 'Fecha A';
  const dateB = analysisB.acquisitionDate || analysisB.date || analysisB.targetDate || 'Fecha B';
  const productA = analysisA.productId || 'Escena A';
  const productB = analysisB.productId || 'Escena B';
  const dayA = String(dateA).slice(0, 10);
  const dayB = String(dateB).slice(0, 10);
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(dayA) ||
      !/^\\d{4}-\\d{2}-\\d{2}$/.test(dayB) || dayB <= dayA) {
    return {
      success: false,
      status: 'UNAVAILABLE',
      spatialComparisonAvailable: false,
      period: { dateA, dateB, productA, productB },
      deltaNDVI: 'N/D',
      classification: 'PAR_NO_TEMPORAL',
      primaryMessage: 'No hay dos fechas de adquisición distintas y ordenadas para comparar.',
      description: 'Las escenas seleccionadas resolvieron a la misma fecha, a fechas fuera de orden o sin fecha de adquisición verificable.',
      breakdown: {
        decrease: { percent: 'N/D', hectares: 'N/D' },
        stable: { percent: 'N/D', hectares: 'N/D' },
        increase: { percent: 'N/D', hectares: 'N/D' }
      },
      limitations: ['No se calcula variación temporal cuando las dos escenas corresponden a la misma fecha de adquisición.']
    };
  }

  const areaInfo = calculateArea(geometry);
  const totalAreaHa = areaInfo.hectares || 0;

  // Una escena identificada no equivale a una observación NDVI procesada.
  if (!hasObsA || !hasObsB) {
    return {
      success: true,
      status: 'SCENE_IDENTIFIED',
      spatialComparisonAvailable: false,
      period: { dateA, dateB, productA, productB },
      deltaNDVI: 'Pendiente de procesamiento ráster',
      totalAreaHa,
      classification: 'PENDIENTE_PROCESAMIENTO_RASTER',
      primaryMessage: 'Escenas identificadas; comparación NDVI todavía no disponible.',
      description: 'El catálogo confirmó productos satelitales, pero no hay estadísticas NDVI procesadas para ambas fechas.',
      breakdown: {
        decrease: { percent: 'N/D', hectares: 'N/D' },
        stable: { percent: 'N/D', hectares: 'N/D' },
        increase: { percent: 'N/D', hectares: 'N/D' }
      },
      limitations: ['La identificación de una escena STAC no equivale al procesamiento de píxeles NDVI.']
    };
  }

  // Si ambas observaciones cuentan con estadísticas cuantitativas de NDVI
  if (typeof analysisA.stats?.mean === 'number' && typeof analysisB.stats?.mean === 'number') {
    const meanA = analysisA.stats.mean;
    const meanB = analysisB.stats.mean;
    const deltaNDVI = Math.round((meanB - meanA) * 100) / 100;

    let diffs = [];
    const crsA = analysisA.stats?.crs;
    const crsB = analysisB.stats?.crs;
    const trA = analysisA.stats?.transform;
    const trB = analysisB.stats?.transform;

    const gridMatches = Boolean(
      crsA && crsB && crsA === crsB &&
      Array.isArray(trA) && Array.isArray(trB) &&
      JSON.stringify(trA) === JSON.stringify(trB)
    );
    const matrixA = analysisA.stats?.ndviMatrix;
    const matrixB = analysisB.stats?.ndviMatrix;
    const sameMatrixShape = Array.isArray(matrixA) && Array.isArray(matrixB) &&
      matrixA.length > 0 && matrixA.length === matrixB.length &&
      matrixA.every((row, index) =>
        Array.isArray(row) && Array.isArray(matrixB[index]) && row.length === matrixB[index].length
      );

    if (gridMatches && sameMatrixShape) {
      for (let row = 0; row < matrixA.length; row++) {
        for (let col = 0; col < matrixA[row].length; col++) {
          const vA = matrixA[row][col];
          const vB = matrixB[row][col];
          if (Number.isFinite(vA) && Number.isFinite(vB)) diffs.push(vB - vA);
        }
      }
    }

    let classification;
    let primaryMessage;
    let detailedDescription;
    if (deltaNDVI < 0) {
      classification = 'DISMINUCION_DEL_NDVI_MEDIO';
      primaryMessage = 'Disminución del NDVI medio entre ambas observaciones.';
      detailedDescription = 'La media espectral disminuyó; esto no confirma pérdida de biomasa ni deterioro sanitario.';
    } else if (deltaNDVI > 0) {
      classification = 'AUMENTO_DEL_NDVI_MEDIO';
      primaryMessage = 'Aumento del NDVI medio entre ambas observaciones.';
      detailedDescription = 'La media espectral aumentó; esto no confirma aumento de biomasa ni regeneración.';
    } else {
      classification = 'SIN_VARIACION_EN_NDVI_MEDIO';
      primaryMessage = 'Sin variación en el NDVI medio al redondeo informado.';
      detailedDescription = 'Las medias espectrales coinciden al redondeo; no implica estabilidad de cada píxel.';
    }

    if (diffs.length > 0) {
      let decreasePoints = 0;
      let stablePoints = 0;
      let increasePoints = 0;

      for (const diff of diffs) {
        if (diff <= -0.15) decreasePoints++;
        else if (diff >= 0.15) increasePoints++;
        else stablePoints++;
      }

      const totalPoints = diffs.length;
      const decreasePct = Math.round((decreasePoints / totalPoints) * 1000) / 10;
      const stablePct = Math.round((stablePoints / totalPoints) * 1000) / 10;
      const increasePct = Math.round((increasePoints / totalPoints) * 1000) / 10;

      const roiPixelCounts = [analysisA.stats?.roiPixelCount, analysisB.stats?.roiPixelCount]
        .filter(value => Number.isFinite(value) && value > 0);
      const roiPixelCount = roiPixelCounts.length ? Math.max(...roiPixelCounts) : null;
      const sceneCoverages = [
        analysisA.stats?.aoiCoveragePercent,
        analysisB.stats?.aoiCoveragePercent
      ];
      const sceneCoveragePercent = sceneCoverages.every(value =>
        Number.isFinite(value) && value >= 0 && value <= 100
      ) ? Math.min(...sceneCoverages) : null;
      const validPairCoveragePercent = roiPixelCount && sceneCoveragePercent !== null
        ? Math.min(100, Math.round((sceneCoveragePercent * totalPoints / roiPixelCount) * 10) / 10)
        : null;
      const observedAreaHa = validPairCoveragePercent !== null
        ? Math.round(totalAreaHa * validPairCoveragePercent) / 100
        : null;
      const unobservedAreaHa = observedAreaHa !== null
        ? Math.round((totalAreaHa - observedAreaHa) * 100) / 100
        : null;
      const decreaseHa = observedAreaHa !== null
        ? Math.round((decreasePct / 100) * observedAreaHa * 100) / 100
        : null;
      const increaseHa = observedAreaHa !== null
        ? Math.round((increasePct / 100) * observedAreaHa * 100) / 100
        : null;
      const stableHa = observedAreaHa !== null
        ? Math.round((observedAreaHa - decreaseHa - increaseHa) * 100) / 100
        : null;

      detailedDescription += ' Distribución de píxeles válidos: ' + decreasePct + '% por debajo de -0,15, ' + stablePct + '% dentro de ±0,15 y ' + increasePct + '% por encima de +0,15 NDVI.';

      return {
        success: true,
        status: 'REAL',
        spatialComparisonAvailable: true,
        period: { dateA, dateB, productA, productB },
        deltaNDVI: deltaNDVI,
        ndviA: meanA,
        ndviB: meanB,
        totalAreaHa,
        observedAreaHa,
        unobservedAreaHa,
        validPairPixels: totalPoints,
        roiPixelCount,
        sceneCoveragePercent,
        validPairCoveragePercent,
        pixelChangeThreshold: 0.15,
        pixelChangeThresholdUnit: 'NDVI',
        pixelChangeThresholdStatus: 'UMBRAL_OPERATIVO_NO_VALIDADO',
        areaMethod: 'Prorrateo por proporción de píxeles válidos pareados respecto del ROI; la superficie sin observación no se extrapola.',
        classification: classification,
        primaryMessage: primaryMessage,
        description: detailedDescription,
        breakdown: {
          decrease: { percent: decreasePct, hectares: decreaseHa },
          stable: { percent: stablePct, hectares: stableHa },
          increase: { percent: increasePct, hectares: increaseHa }
        },
        confidence: 'Población real de muestras de píxeles',
        limitations: [
          'Factores atmosféricos y ángulo solar influyen en la reflectancia.',
          'Los porcentajes se calculan sobre píxeles válidos pareados, no sobre píxeles sin observación.',
          'La cobertura pareada combina las huellas STAC con la proporción de píxeles válidos; sin ambas huellas no se informa superficie observada.',
          'Las hectáreas se limitan al área observada según la proporción de píxeles pareados válidos; el resto del lote se informa como no observado.',
          'El umbral de ±0,15 NDVI es operativo y descriptivo; no es significancia estadística ni está calibrado para una especie o región.',
          'Requiere validación agronómica o forestal de terreno.'
        ]
      };
    } else {
      return {
        success: true,
        status: 'REAL',
        spatialComparisonAvailable: false,
        period: { dateA, dateB, productA, productB },
        deltaNDVI: deltaNDVI,
        ndviA: meanA,
        ndviB: meanB,
        totalAreaHa: totalAreaHa,
        classification: classification,
        primaryMessage: primaryMessage,
        description: `${detailedDescription} (Comparación espacial píxel a píxel no disponible).`,
        breakdown: {
          decrease: { percent: 'N/D', hectares: 'N/D (Comparación espacial no disponible)' },
          stable: { percent: 'N/D', hectares: 'N/D (Comparación espacial no disponible)' },
          increase: { percent: 'N/D', hectares: 'N/D (Comparación espacial no disponible)' }
        },
        confidence: 'Variación entre medias espectrales generales del lote',
        limitations: [
          'Comparación espacial por píxeles no disponible debido a falta de matrices de píxeles alineadas.',
          'Se reporta la variación de la media espectral del lote.'
        ]
      };
    }
  }

  // Si no disponemos de matriz ráster calculada de ambas fechas (stats.mean ausente), reportar status SCENE_IDENTIFIED sin desgloses sintéticos
  let classification = 'PENDIENTE_PROCESAMIENTO_RASTER';
  let primaryMessage = 'Escenas satelitales identificadas en catálogo STAC. Extracción de píxeles ráster pendiente.';
  let detailedDescription = `Se identificaron escenas Sentinel-2 en catálogo STAC para ${dateA} (${productA}) y ${dateB} (${productB}). La cuantificación espacial por categoría de cambio (aumento, estabilidad, disminución) requiere la descarga de bandas multiespectrales B04 y B08 y el procesamiento espacial por píxel en el servidor backend.`;

  return {
    success: true,
    status: 'SCENE_IDENTIFIED',
    period: { dateA, dateB, productA, productB },
    deltaNDVI: 'Pendiente de extracción de píxeles ráster',
    totalAreaHa: totalAreaHa,
    classification: classification,
    primaryMessage: primaryMessage,
    description: detailedDescription,
    breakdown: {
      decrease: { percent: 'Pendiente', hectares: 'Pendiente' },
      stable: { percent: 'Pendiente', hectares: 'Pendiente' },
      increase: { percent: 'Pendiente', hectares: 'Pendiente' }
    },
    confidence: 'Metadatos y enlaces a bandas B04 y B08 recuperados desde catálogo STAC',
    limitations: [
      'La cuantificación espacial por categoría de cambio requiere la descarga y procesamiento espacial por píxel en el servidor backend.'
    ]
  };
}
