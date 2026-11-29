/**
 * Motor de recomendación territorial de Agro Consultas
 */

import { calcularCompatibilidad } from '../utils/scoring.js';
import { normalizeKey } from '../utils/normalization.js';

let cultivosData = null;

/**
 * Carga la base de datos de cultivos de manera asíncrona.
 */
export async function loadCultivosData() {
  if (!cultivosData) {
    const [resCultivos, resForestales] = await Promise.all([
      fetch('/data/cultivos.json').then(r => r.ok ? r.json() : {}),
      fetch('/data/forestales.json').then(r => r.ok ? r.json() : {})
    ]);
    const merged = {};
    for (const [k, v] of Object.entries(resCultivos)) {
      merged[k] = { id: k, ...v };
    }
    for (const [k, v] of Object.entries(resForestales)) {
      if (merged[k]) {
        merged[k] = { ...merged[k], ...v };
      } else {
        merged[k] = { id: k, ...v };
      }
    }
    cultivosData = merged;
  }
  return cultivosData;
}

/**
 * Retorna el catálogo normalizado completo.
 */
export async function getNormalizedCatalog() {
  return await loadCultivosData();
}

/**
 * Retorna exclusivamente el catálogo de cultivos agrícolas/hortícolas/frutícolas/regionales.
 */
export async function getCropCatalog() {
  const catalog = await loadCultivosData();
  const res = {};
  for (const [k, v] of Object.entries(catalog)) {
    if (v.categoria !== 'Forestal' && !v.pino_eucalyptus) {
      res[k] = v;
    }
  }
  return res;
}

/**
 * Retorna los nombres de los cultivos agrícolas aptos a evaluar para una ubicación/provincia.
 * Si no hay restricción provincial, retorna la totalidad de los cultivos agrícolas del catálogo.
 *
 * @param {string} [provinciaKey] - Clave opcional de la provincia.
 * @returns {Promise<Array<string>>} Lista de nombres de cultivos a evaluar.
 */
const REGIONAL_CROP_ALIASES = {
  naranja: [['naranja'], ['citrus'], ['citricos']],
  mandarina: [['mandarina'], ['citrus'], ['citricos']],
  limon: [['limon'], ['citrus'], ['citricos']],
  'pino taeda': [['pino', 'taeda']],
  'pino elliottii': [['pino', 'elliottii']],
  'eucalyptus grandis': [['eucalyptus', 'grandis'], ['eucalipto', 'grandis']],
  'yerba mate': [['yerba', 'mate'], ['yerba']],
  te: [['te'], ['camellia']],
  arroz: [['arroz']]
};

function cropIsNamedByRegionalProfile(cropName, regionalText) {
  const profileWords = normalizeKey(regionalText || '').split(/[^a-z0-9]+/).filter(Boolean);
  const crop = normalizeKey(cropName || '');
  if (!profileWords.length || !crop) return false;
  const aliasGroups = REGIONAL_CROP_ALIASES[crop] || [[crop]];
  return aliasGroups.some(group => group.every(word => profileWords.includes(normalizeKey(word))));
}

/**
 * Devuelve candidatos provinciales y, si hay un perfil subregional explícito,
 * prioriza solo los cultivos mencionados en él. Esto no afirma aptitud puntual.
 */
export async function getCropsToEvaluate(provinciaKey = null, subregion = null) {
  const cropCatalog = await getCropCatalog();
  if (provinciaKey) {
    const provKeyNorm = normalizeKey(provinciaKey);
    try {
      const resProvincias = await fetch('/data/provincias.json').then(r => r.ok ? r.json() : {}).catch(() => ({}));
      const provData = resProvincias[provKeyNorm];
      if (provData && provData.nombre && Array.isArray(provData.nombre.cultivos)) {
        const cultivosProv = provData.nombre.cultivos;
        const nombresValidos = [];
        cultivosProv.forEach(cName => {
          const cKey = normalizeKey(cName);
          if (cropCatalog[cKey]) {
            nombresValidos.push(cropCatalog[cKey].nombre || cName);
          } else {
            const foundKey = Object.keys(cropCatalog).find(k => normalizeKey(cropCatalog[k].nombre) === cKey || k === cKey);
            if (foundKey) {
              nombresValidos.push(cropCatalog[foundKey].nombre);
            }
          }
        });
        if (nombresValidos.length > 0) {
          const regionalProfile = subregion?.suelo?.aptitud || '';
          if (regionalProfile.trim()) {
            const regionalCandidates = Object.values(cropCatalog)
              .map(item => item.nombre)
              .filter(name => name && cropIsNamedByRegionalProfile(name, regionalProfile));
            const provincialMatches = nombresValidos.filter(name =>
              cropIsNamedByRegionalProfile(name, regionalProfile)
            );
            // The regional profile can explicitly name crops omitted from the
            // provincial shortlist (e.g. yerba mate in northern Corrientes).
            const matched = [...new Set([...provincialMatches, ...regionalCandidates])];
            if (matched.length) return matched;
          }
          // A regional text profile is indicative, not an exclusion rule.
          // If it does not match the provincial shortlist, retain the shortlist
          // rather than returning an empty set and hiding all crop candidates.
          return nombresValidos;
        }
      }
    } catch (e) {
      console.warn("Fallo al consultar provincias.json:", e);
    }
  }
  // Nunca ampliar silenciosamente a todo el catálogo nacional cuando falta provincia o perfil.
  return [];
}

/**
 * Retorna exclusivamente el catálogo de especies forestales.
 */
export async function getForestCatalog() {
  const catalog = await loadCultivosData();
  const res = {};
  for (const [k, v] of Object.entries(catalog)) {
    if (v.categoria === 'Forestal' || v.pino_eucalyptus) {
      res[k] = v;
    }
  }
  return res;
}


/**
 * Devuelve especies forestales declaradas en el catálogo de la provincia.
 * La pertenencia al catálogo provincial solo habilita su evaluación; no implica
 * aptitud del sitio ni reemplaza la comprobación de condiciones locales.
 */
export async function getForestToEvaluate(provinciaKey = null) {
  if (!provinciaKey) return [];
  const [forestCatalog, provinces] = await Promise.all([
    getForestCatalog(),
    fetch('/data/provincias.json').then(r => r.ok ? r.json() : {}).catch(() => ({}))
  ]);
  const province = provinces[normalizeKey(provinciaKey)];
  const provinceCandidates = province?.nombre?.cultivos;
  if (!Array.isArray(provinceCandidates)) return [];

  return provinceCandidates.flatMap(name => {
    const key = normalizeKey(name);
    const matchKey = Object.keys(forestCatalog).find(candidate =>
      normalizeKey(candidate) === key ||
      normalizeKey(forestCatalog[candidate].nombre) === key
    );
    return matchKey ? [forestCatalog[matchKey].nombre || name] : [];
  });
}

/**
 * Genera el listado de cultivos recomendados para una provincia y coordenadas dadas.
 * Combina datos locales del suelo y clima de fuentes reales.
 *
 * @param {Array<string>} listadoNombres - Lista de cultivos recomendados por la provincia.
 * @param {Object} soilReport - Datos del suelo consolidado.
 * @param {Object} climateReport - Datos de clima consolidado.
 * @returns {Promise<Array<Object>>} Lista de objetos de cultivo enriquecidos con compatibilidad y sostenibilidad.
 */
export async function generateRecommendations(listadoNombres, soilReport, climateReport) {
  await loadCultivosData();

  // Garantizar que fallas o demoras en reportes de suelo o clima no detengan la evaluación de cultivos
  const safeSoil = soilReport || { status: 'UNAVAILABLE', message: 'Datos de suelo pendientes de verificación' };
  const safeClimate = climateReport || { status: 'UNAVAILABLE', message: 'Datos climáticos pendientes de verificación' };

  return listadoNombres.map(nombre => {
    try {
      const key = normalizeKey(nombre);
      const hasFicha = Boolean(cultivosData && cultivosData[key]);
      const cropData = (cultivosData && cultivosData[key]) ? cultivosData[key] : {
        nombre: nombre,
        descripcion: "Información técnica en proceso de verificación.",
        siembra: "Información técnica no disponible",
        cosecha: "Información técnica no disponible",
        reqSuelo: "Información técnica no disponible",
        reqClima: "Información técnica no disponible",
        requerimientos: null
      };

      // Calcular compatibilidad cualitativa atrapando excepciones locales
      let compat;
      try {
        compat = hasFicha
          ? calcularCompatibilidad({ nombre, ...cropData }, safeSoil, safeClimate)
          : {
              categoria: "INFORMACIÓN PENDIENTE DE VERIFICACIÓN",
              motivos: ["Información técnica del cultivo en proceso de verificación."],
              riesgos: ["Falta de ficha agronómica de referencia."],
              datosFaltantes: ["Ficha técnica agronómica"]
            };
      } catch (errEval) {
        console.warn(`[recommendationEngine] Excepción al evaluar ${nombre}:`, errEval);
        compat = {
          categoria: "INFORMACIÓN PENDIENTE DE VERIFICACIÓN",
          motivos: ["Faltan variables edáficas o climáticas para completar el cálculo."],
          riesgos: ["Evaluación sujeta a verificación de campo."],
          datosFaltantes: ["Datos ambientales locales"]
        };
      }

      // Obtener recomendaciones de manejo y rotación sostenible
      const sostenibilidad = obtenerPracticasSostenibles(key);

      const soilStatus = (safeSoil?.status || '').toUpperCase();
      const climateStatus = String(safeClimate?.climatologyStatus || 'UNAVAILABLE').toUpperCase();

      const isUnavailable = soilStatus === 'UNAVAILABLE' || climateStatus === 'UNAVAILABLE';
      const isBothReal = soilStatus === 'REAL' && String(safeClimate?.climatologyStatus || '').toUpperCase() === 'REAL';

      const bothRegional = soilStatus === 'REGIONAL' && climateStatus === 'REGIONAL';
      const hasPartialEvidence = !isUnavailable && !isBothReal && !bothRegional;
      const labelConfianza = isUnavailable
        ? 'Información histórica o edáfica insuficiente'
        : (isBothReal ? 'Datos puntuales e históricos' : (bothRegional ? 'Referencias agroambientales regionales' : 'Evidencia mixta o parcial'));
      const classConfianza = isUnavailable ? 'none' : (isBothReal ? 'high' : (hasPartialEvidence ? 'medium' : 'regional'));

      return {
        id: key,
        categoriaCatalogo: cropData.categoria || 'Agrícola',
        nombre: nombre.charAt(0).toUpperCase() + nombre.slice(1),
        descripcion: cropData.descripcion || "Descripción técnica no disponible.",
        siembra: cropData.siembra || "Información pendiente",
        cosecha: cropData.cosecha || "Información pendiente",
        reqSuelo: cropData.reqSuelo || "Información técnica no disponible.",
        reqClima: cropData.reqClima || "Información técnica no disponible.",
        compatibilidad: compat.categoria || "INFORMACIÓN PENDIENTE DE VERIFICACIÓN",
        motivos: compat.motivos || ["Factor de desarrollo bajo análisis"],
        riesgos: compat.riesgos || [],
        datosFaltantes: compat.datosFaltantes || [],
        variedades: cropData.variedades || [],
        fuenteVariedades: cropData.fuenteVariedades || null,
        rendimientoEstimado: cropData.rendimientoEstimado || null,
        rendimientoReferencia: cropData.rendimientoEstimado ? {
          valor: cropData.rendimientoEstimado,
          tipo: 'REFERENCIA_DE_CATALOGO',
          escala: 'NO_ESPECIFICADA',
          aplicableAlLote: false,
          fuenteEspecifica: cropData.fuenteRendimiento || null,
          limitacion: 'No es una predicción del lote ni un escenario de rendimiento. No se deriva de registros de cosecha, inventario productivo ni calibración local.'
        } : null,
        calidadEvidencia: compat.calidadEvidencia || 'EVIDENCIA NO CLASIFICADA',
        confianza: labelConfianza,
        nivelConfianza: classConfianza,
        sostenibilidad: sostenibilidad,
        fichaTecnica: cropData.fichaTecnica || null,
        requerimientos: cropData.requerimientos || {},
        sueloObservado: {
          ph: typeof safeSoil?.ph === 'number' && Number.isFinite(safeSoil.ph) ? safeSoil.ph : null,
          textura: safeSoil?.textura && !/no disponible|no especificad/i.test(String(safeSoil.textura)) ? safeSoil.textura : null,
          drenaje: safeSoil?.drenaje && !/no disponible|no especificad/i.test(String(safeSoil.drenaje)) ? safeSoil.drenaje : null,
          fuente: safeSoil?.fuente || 'Fuente edáfica no disponible',
          status: safeSoil?.status || 'UNAVAILABLE'
        }
      };
    } catch (e) {
      console.error(`[recommendationEngine] Fallo al procesar cultivo ${nombre}:`, e);
      return {
        nombre: nombre,
        descripcion: "Análisis de aptitud no disponible.",
        siembra: "Información pendiente",
        cosecha: "Información pendiente",
        reqSuelo: "Información técnica no disponible.",
        reqClima: "Información técnica no disponible.",
        compatibilidad: "INFORMACIÓN PENDIENTE DE VERIFICACIÓN",
        motivos: ["Información ambiental pendiente de verificación"],
        riesgos: [],
        datosFaltantes: [],
        confianza: "Información pendiente de verificación",
        nivelConfianza: "none",
        calidadEvidencia: "EVIDENCIA INSUFICIENTE PARA CLASIFICAR",
        rendimientoEstimado: null,
        rendimientoReferencia: null,
        sostenibilidad: { rotacion: "Manejo estándar", manejo: "Alineado a buenas prácticas agronómicas." }
      };
    }
  });
}

/**
 * Obtiene recomendaciones de rotación y manejo sostenible para un cultivo.
 */
export function obtenerPracticasSostenibles(cultivoKey) {
  const rotaciones = {
    "soja": {
      rotacion: "Rotar con Maíz o Trigo/Soja de segunda para evitar el monocultivo y fijar nitrógeno.",
      manejo: "Siembra Directa estricta para mitigar erosión hídrica, y cultivos de cobertura invernales (como Vicia)."
    },
    "maiz": {
      rotacion: "Rotar con Soja o Leguminosas. El rastrojo de maíz aporta alta relación C/N protegiendo el suelo.",
      manejo: "Fertilización nitrogenada fraccionada y siembra directa para captar humedad."
    },
    "trigo": {
      rotacion: "Secuencia Trigo/Soja de segunda o rotación con pasturas plurianuales en suelos pampeanos.",
      manejo: "Monitoreo temprano de roya y fertilización con fósforo al inicio de la siembra."
    },
    "yerba mate": {
      rotacion: "Consorciar con cubiertas verdes perennes (ej. leguminosas rastreras) para no dejar el suelo rojo expuesto.",
      manejo: "Sistematización de suelos en curvas de nivel para frenar la fuerte erosión hídrica de laderas misiones."
    },
    "te": {
      rotacion: "Consociar con árboles de sombra leguminosos en bordes.",
      manejo: "Mantener mulching de rastrojo para conservar acidez, humedad y evitar erosión."
    },
    "pino taeda": {
      rotacion: "Sistemas silvopastoriles intercalados con pasturas megatérmicas.",
      manejo: "Podas tempranas a partir del año 3 para maximizar madera libre de nudos."
    },
    "pino elliottii": {
      rotacion: "Sistemas silvopastoriles con hacienda vacuna en lomas bajas.",
      manejo: "Raleo sistemático y control del sotobosque para prevenir incendios forestales."
    },
    "eucalyptus grandis": {
      rotacion: "Sistemas silvopastoriles con pastoreo rotativo intensivo en los callejones.",
      manejo: "Tratamiento de hormigas cortadoras de forma estricta los primeros 2 años."
    },
    "eucalyptus globulus": {
      rotacion: "Rotaciones madereras largas con intercalado de verdeos invernales.",
      manejo: "Control del escarabajo del eucalipto y fajas amortiguadoras de erosión."
    },
    "mani": {
      rotacion: "Rotar obligatoriamente 1 año de Maní cada 4-5 años con Gramíneas (Maíz/Sorgo) para evitar degradación física.",
      manejo: "Siembra inmediata de cultivos de cobertura (Centeno) tras el arrancado para frenar la erosión eólica."
    },
    "vid": {
      rotacion: "Mantener cubiertas verdes espontáneas o sembradas entre hileras (Cereales/Leguminosas).",
      manejo: "Riego presurizado por goteo de alta eficiencia para mitigar el déficit crónico."
    },
    "olivo": {
      rotacion: "Cubiertas vegetales de gramíneas para proteger el suelo de escorrentías en laderas.",
      manejo: "Poda de rejuvenecimiento bien planificada y riego localizado."
    },
    "citrus": {
      rotacion: "Manejo integrado de malezas interfilares sin labranza intensiva.",
      manejo: "Monitoreo estricto de HLB y protección contra heladas con riego por aspersión."
    },
    "limon": {
      rotacion: "Suelos cubiertos en entre líneas para mitigar erosión en laderas tucumanas.",
      manejo: "Podas sanitarias preventivas post-cosecha."
    }
  };

  return rotaciones[cultivoKey] || {
    rotacion: "Rotar con gramíneas locales y leguminosas para sostener la fertilidad biológica.",
    manejo: "Asegurar cobertura permanente del suelo y rotación de principios activos agrícolas."
  };
}
