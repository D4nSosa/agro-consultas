# Agro-Consultas — Plataforma de consulta territorial agropecuaria y forestal

Agro-Consultas es un desarrollo independiente orientado a explorar información territorial y apoyar el análisis preliminar de áreas agropecuarias y forestales. Integra herramientas de georreferenciación, consulta de fuentes climáticas y edáficas, catálogos satelitales, registro GPS y monitoreo exploratorio de anomalías térmicas.

**Demo pública:** https://agro-consultas.vercel.app  
**Repositorio:** https://github.com/D4nSosa/agro-consultas

> Estado de referencia: 1 de diciembre de 2026. La última publicación de producción confirmada por Vercel está en estado READY sobre el commit `c914666fd424347313e42a4bffa4df28d11669b6` (29-11-2026). La rama `fix/audit-integral-final-2026-12` contiene correcciones de coherencia de interfaz y documentación en preparación; no está integrada en `main` ni publicada. READY confirma que Vercel completó el despliegue, no que todas las fuentes externas y flujos estén validados con lotes reales. Estado y alcance de verificación: [docs/TECHNICAL_STATUS_2026-12-01.md](docs/TECHNICAL_STATUS_2026-12-01.md).

## Alcance y estado de los módulos

| Módulo | Alcance implementado | Qué debe tenerse en cuenta |
|---|---|---|
| Aptitud territorial | Catálogos agrícolas y forestales, selección provincial, motor multicriterio y consulta de variables climáticas/edáficas. Se incorpora consulta cartográfica nacional INTA-CIRN de pH a 0–30 y 30–100 cm y capas de suelos afectados por sales. | Los perfiles forestales provinciales se muestran por separado de los agrícolas. Los valores pH son modelos cartográficos de 1 km, no análisis de laboratorio; las clases de salinidad se muestran sin interpretación hasta verificar su leyenda. |
| Forestal | Delimitación de lotes; importación directa de archivos GeoJSON/JSON y KML con polígonos WGS84 (incluidos anillos interiores y multipolígonos), además de pegado manual GeoJSON; búsqueda STAC centralizada en backend, Sentinel-2 L2A, NDVI con escala/offset y máscara SCL, Landsat 8/9 C2 L2 mediante Planetary Computer con escala/offset y QA_PIXEL, fallback automático entre sensores y comparación temporal con sensor consistente. Sentinel-1 procesa retrodispersión VV/VH con calibración radiométrica sigma0 elipsoidal mediante LUT ESA por polarización. | Landsat se procesa a 30 m y Sentinel-2 a la resolución del activo consultado. Sentinel-1 no aplica RTC gamma0-terrain; la corrección de ruido térmico depende de la disponibilidad e interpretación de las anotaciones. La retrodispersión calibrada no permite inferir por sí sola humedad del suelo, biomasa, especie ni sanidad. El NDVI no es medición directa de biomasa ni inventario. El inventario manual usa supuestos orientativos; no es inventario dasométrico validado. |
| Incendios | Vista nacional de anomalías térmicas recientes NASA FIRMS MODIS/VIIRS y GOES-19; consulta por lote; consulta histórica automática NASA FIRMS mediante API en backend, con importación local de CSV como herramienta offline secundaria; previsión meteorológica orientativa. | El histórico integrado consulta automáticamente NASA FIRMS desde el backend mediante `POST /api/fires/history`, selecciona productos SP/NRT según disponibilidad publicada y recorta los resultados a la geometría del lote. La importación CSV permanece como alternativa offline. Un foco satelital no confirma un incendio ni representa un perímetro quemado. |
| Tracking GPS | Geolocalización, registro de recorridos y geometrías, estimación geométrica de superficie/perímetro y exportación. | El GeoJSON conserva muestras y precisión GNSS declarada (mediana y máximo) cuando el dispositivo la informa. La superficie es estimada y no es una mensura. |
| Selección territorial | Dibujo e importación de polígonos GeoJSON y contexto de lote compartido entre módulos compatibles. | La geometría representa el área de interés; no certifica límites parcelarios ni titularidad. |

## Cobertura nacional

La arquitectura y la validación se diseñan para las 23 provincias y CABA, sin limitarse al NEA. Cada dataset declara su cobertura real, resolución/escala, período y limitaciones. La disponibilidad en una provincia se verifica por producto y no se deduce de que el proveedor tenga un portal nacional.

El muestreo automatizado de INTA-CIRN consultó centroides de las 23 provincias: obtuvo pH válido en 23/23 y NoData en CABA. Esto valida consultas puntuales distribuidas nacionalmente, no cobertura uniforme de cada provincia.

Auditoría técnica y matriz de cobertura: [docs/NATIONAL_SOURCE_AUDIT.md](docs/NATIONAL_SOURCE_AUDIT.md).  
Auditoría histórica (28-11-2026): [docs/PRODUCTION_AUDIT_2026-11-28.md](docs/PRODUCTION_AUDIT_2026-11-28.md). Estado técnico actualizado (01-12-2026): [docs/TECHNICAL_STATUS_2026-12-01.md](docs/TECHNICAL_STATUS_2026-12-01.md).

## Monitoreo de incendios

La vista de incendios presenta capas independientes:

- **NASA FIRMS MODIS/VIIRS:** detecciones de los archivos públicos NRT de las últimas 24 horas para Sudamérica, recortadas a Argentina y su entorno.
- **NOAA GOES-19 ABI L2 FDCF:** última escena disponible, con atributos que pueden incluir categoría, hora, potencia radiativa, temperatura y área de píxel.
- **Consulta por lote:** intenta utilizar los servicios WFS de CONAE para MODIS y VIIRS. Si ambas consultas fallan, utiliza FIRMS como alternativa y filtra por la geometría del lote. GOES se consulta por separado.
- **Histórico:** permite importar CSV detallados de CONAE o NASA FIRMS. El procesamiento del archivo se realiza en el navegador; el CSV no se carga al servidor.
- **Meteorología:** consulta el pronóstico de Open-Meteo para tres días y calcula un indicador orientativo basado en cuatro umbrales transparentes: temperatura máxima, humedad relativa mínima, viento máximo y precipitación.

Los sensores se mantienen separados porque sus resoluciones, tiempos de observación y atributos no son equivalentes. Los agrupamientos MODIS/VIIRS son exploratorios: mismo día y distancia máxima de 1 km, sin representar equivalencia física de píxeles ni una metodología oficial.

El indicador meteorológico suma hasta 25 puntos por cada condición disponible que supere el umbral configurado. Si faltan todas las variables, devuelve “No evaluable”. No es el Fire Weather Index (FWI), no incorpora humedad del combustible ni topografía y no estima probabilidad de ignición, velocidad o dirección de propagación.

Documentación detallada: [FIRE_MONITORING.md](FIRE_MONITORING.md).

## Fuentes y servicios identificados en el código

| Fuente | Uso |
|---|---|
| NASA FIRMS | Integrado: detecciones MODIS/VIIRS recientes e histórico automático SP/NRT mediante API backend; CSV offline secundario. |
| NOAA GOES-19 Open Data | Integrado: ABI L2 FDCF para alertas térmicas rápidas. |
| CONAE | AQM de áreas quemadas: GetMap PNG y metadatos verificados. WFS de focos y disponibilidad de combustibles/SAOCOM/anomalías: servicios en validación; algunos endpoints presentan timeouts. |
| Sentinel-2 / AWS Earth Search STAC | Integrado: catálogo backend, bandas RED/NIR, escala/offset STAC y máscara SCL. |
| Landsat 8/9 / Microsoft Planetary Computer | Integrado en `main` (PR #94): C2 L2, escala/offset, QA_PIXEL y token SAS público temporal; prueba NDVI de punto en Mendoza. |
| Sentinel-1 / AWS Earth Search STAC | Integrado con limitaciones: calibración sigma0 elipsoidal mediante LUT ESA para VV/VH; sin RTC gamma0-terrain. No habilita inferencias biofísicas directas. |
| INTA-CIRN | Integrado en `main` (PR #94): pH 0–30/30–100 cm y clases crudas de salinidad; pH modelado 1 km, salinidad pendiente de leyenda. |
| GAEZ / GFW / Hansen / JRC | Servicios de análisis territoriales existentes en el backend; la disponibilidad y los resultados dependen de la fuente, AOI y período consultados. No se deben interpretar como inventarios de campo ni como mediciones de rendimiento. |
| MapBiomas Argentina | Colección 3 integrada como teselas XYZ anuales en el visor (1985–2025, 30 m), además de WMS contextuales de unidades de vegetación, ecorregiones, regiones forestales y áreas protegidas. La capa anual es visual: no equivale a estadística zonal por lote ni habilita exportación de assets. |
| IDERA / IGN / INDEC | Catálogo IDERA dinámico; capas WMS de IGN e INTA descubiertas en el visor. La selección de capas WFS/INDEC y otras capas nacionales sigue pendiente de validación por producto. |
| IDECorr | Servicio identificado; disponibilidad WMS/SSL inestable en las pruebas actuales. |
| Open-Meteo | Geocodificación y pronóstico meteorológico. |
| NASA POWER | Variables climatológicas e históricas de escala de grilla. |
| IGN Georef | Referencias geográficas y geocodificación administrativa. |

La disponibilidad, latencia, cobertura, licencias y condiciones de uso de cada proveedor deben comprobarse para cada caso de aplicación. La presencia de una fuente en el código no constituye aval institucional ni convenio con el organismo proveedor.

## Principios de interpretación

1. No convertir datos faltantes en valores favorables ni completar observaciones ausentes con valores ficticios.
2. Distinguir observaciones, estimaciones derivadas y datos ingresados por el usuario.
3. Mostrar fuente, fecha, unidad y limitaciones cuando esos metadatos estén disponibles.
4. No presentar detecciones satelitales como incendios confirmados.
5. No presentar índices espectrales como inventarios de campo ni estimaciones como mediciones directas.
6. Identificar expresamente cuando una consulta puntual representa un área mediante un centroide o coordenada de referencia.

## Validación y estado operativo

En Tracking, cada posición aceptada se conserva junto con la precisión que informa el dispositivo; el resumen muestra mediana y máximo. No se eliminan puntos automáticamente por un umbral arbitrario. En Forestal, una escena STAC sin estadísticas ráster no se considera NDVI disponible.

El repositorio incluye pruebas automatizadas de integridad de datos, contexto GeoJSON, servicios de incendios, endpoints forestales y sintaxis de módulos del frontend. La ejecución de CI no reemplaza una prueba funcional de punta a punta con datos externos actuales, dispositivos móviles y geometrías reales.

Para una evaluación piloto se recomienda validar:
- disponibilidad y tiempos de respuesta de cada fuente;
- consistencia de fechas, coordenadas, unidades y metadatos;
- comportamiento ante respuestas vacías, parciales y errores HTTP;
- resultados sobre lotes conocidos y comparaciones con observaciones de campo;
- usabilidad en teléfonos y conectividad limitada.

## Instalación local

Frontend estático:

```bash
python3 -m http.server 8000
```

Backend FastAPI (cuando se necesiten los endpoints geoespaciales):

```bash
pip install -r requirements.txt
uvicorn backend.main:app --reload --port 8000
```

Pruebas:

```bash
python self_created_tools/validate_datasets.py
python -m pytest tests/ -q
node --experimental-default-type=module --test tests/lotContext.test.mjs tests/fireMonitoring.test.mjs
```

## Licencia

El repositorio incluye licencia MIT. Revisar las condiciones de cada fuente de datos y servicio externo por separado.
