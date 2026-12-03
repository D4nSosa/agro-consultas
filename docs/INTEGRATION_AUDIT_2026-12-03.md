# Auditoría de integración analítica e informes — 3 de diciembre de 2026

## Alcance
Revisión de la base de producción `main` en `4ba726fcb4d399fe2276937c1dd809ca38b818c8`, centrada en continuidad de análisis entre módulos, persistencia por geometría, contenido del informe y lectura de rásteres forestales. No se agregan módulos ni fuentes.

## Hallazgos confirmados
1. `services/reportAnalysisStore.js` conserva secciones por huella determinista de geometría. Agro y Forestal ya escriben resultados en ese almacén.
2. Forestal ya guarda `forest-terrain` y `forest-spectral`, además de `forest-sentinel2`, `gfw-drivers`, `hansen` y `jrc`.
3. El informe unificado leía Sentinel-2, GFW, Hansen, JRC, incendios y Agro, pero no renderizaba los payloads guardados `forest-terrain` ni `forest-spectral`.
4. Agro ejecutaba Sentinel-1 bajo acción explícita, pero `renderSarRadarUI` no guardaba el resultado exitoso en `reportAnalysisStore` ni lo recuperaba al volver al módulo.
5. Las vistas ráster de elevación y pendiente mostraban imagen y rango numérico, pero no leyenda de color ni acción de ampliación.

## Correcciones incluidas en esta rama
- Persistir Sentinel-1 exitoso como `agro-sentinel1`, asociado a la geometría del lote.
- Recuperar ese resultado al volver a Agro sin repetir automáticamente la consulta; una ejecución manual fuerza actualización.
- Incorporar al informe las secciones guardadas de relieve, índices multiespectrales y Sentinel-1, con estado explícito cuando no existe resultado.
- Incluir una proyección 2D estática de las muestras espaciales usadas por el visor espectral 3D, con valores NoData transparentes y rango de muestra declarado.
- Incluir metadatos, estadísticas, distribución, fuente y limitaciones del relieve; mostrar los PNG guardados con leyendas correspondientes a las paletas del backend.
- Persistir el inventario dasométrico ingresado en campo aunque todavía no exista una comparación Sentinel-2, y reproducirlo en el informe.
- Persistir las métricas y observaciones RGB/EXIF de fotografías de campo asociadas al lote; se omiten URLs blob temporales y coordenadas GPS EXIF del snapshot compartible.
- Persistir y mostrar el resumen por período/sensor de las consultas históricas de focos, sin guardar toda la lista de detecciones ni tratar faltantes de cobertura como ausencia.
- Habilitar ampliación de rásteres en Forestal e Informes.
- Agregar pruebas estáticas de regresión.

## Límites
- La persistencia sigue siendo local al navegador; no se incorpora sincronización remota entre dispositivos.
- Los rásteres son vistas previas PNG de hasta 512 px, no los COG/GeoTIFF originales ni un visor de píxeles a resolución nativa.
- El relieve usa Copernicus DEM GLO-30 DSM: incluye vegetación y construcciones y no sustituye topografía de precisión.
- Sentinel-1 se presenta como sigma0 elipsoidal; no es RTC gamma0-terrain ni medición directa de humedad, biomasa o sanidad.
- El informe sigue siendo de solo lectura y no vuelve a consultar fuentes.
- Tracking aporta la geometría y los metadatos GNSS de precisión disponibles; no existe una bitácora temporal persistente de posiciones y marcas de tiempo para reproducir el recorrido.
- El informe de fotografías conserva metadatos y métricas, no incrusta los archivos originales; las coordenadas EXIF se excluyen por privacidad.
- CI y despliegue deben confirmarse antes de cerrar la auditoría.
