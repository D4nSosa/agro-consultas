# Estado técnico y auditoría funcional — 1 de diciembre de 2026

## Resumen ejecutivo

La publicación de producción confirmada por Vercel está en estado READY sobre el commit `c914666fd424347313e42a4bffa4df28d11669b6`. Esto acredita que el despliegue se construyó y quedó disponible en Vercel; no acredita que todos los flujos hayan sido validados con datos externos actuales, geometrías reales y dispositivos de campo.

Las correcciones de este documento se preparan en la rama `fix/audit-integral-final-2026-12`. No están integradas en `main`, no se fusionaron y no se publicaron.

## Correcciones de coherencia aplicadas en esta rama

### Sentinel-1

- El backend utiliza LUT ESA por polarización para calibrar VV/VH a sigma0 elipsoidal.
- Se corrigió la interpretación que todavía describía los valores como DN sin calibración.
- La interfaz ya no afirma que Sentinel-1 mide humedad del suelo o biomasa.
- Se documenta que sigma0 elipsoidal no es RTC gamma0-terrain.
- La corrección de ruido térmico depende de la disponibilidad e interpretación de anotaciones; el resultado informa si se aplicó y las advertencias.
- La salida conserva `interpretation.status = NOT_INFERRED`: calibrar retrodispersión no constituye calibración biofísica de humedad, biomasa, especie o sanidad.

### Tracking GPS

- La interfaz y sus metadatos describen el área y el perímetro como estimaciones geométricas basadas en posiciones GNSS.
- Se explicita que no reemplaza mensura catastral ni levantamiento topográfico.
- El cálculo geodésico sobre WGS84 calcula el polígono registrado; no garantiza exactitud posicional del límite recorrido.

### Documentación

- README actualizado al commit de producción confirmado el 29-11-2026.
- Se separa estado de producción y cambios de esta rama aún no publicados.
- Se corrigen las descripciones de Sentinel-1 que indicaban DN crudos y ausencia de calibración.
- El informe del 28-11-2026 se conserva como auditoría histórica, sin reescribir retrospectivamente sus conclusiones.
- Se amplía la nota de endurecimiento geoespacial para describir sigma0 y sus límites de interpretación.

## Estado por módulo: evidencia disponible y límites

| Módulo | Estado que puede sostenerse | Evidencia necesaria para declarar validación integral |
|---|---|---|
| Aptitud territorial | Hay interfaz y motores de consulta de clima, suelo y recomendaciones. Los valores dependen de resolución, cobertura y fecha de cada fuente. | Ejecutar análisis sobre lotes de referencia; verificar procedencia, escala, NoData, unidad y correspondencia espacial de cada variable. Confirmar que perfiles y escenarios no se presentan como mediciones ni predicciones locales sin calibración. |
| Forestal Sentinel-2/Landsat | El backend implementa búsqueda STAC, lectura de activos, calibración de reflectancia y máscaras de calidad. El código corrige el caso de arrays enteros enmascarados con NaN. | Procesar escenas reales para un polígono pequeño y contrastar índices, píxeles válidos, máscaras, fechas y resolución. Una escena de catálogo no demuestra que el ráster se haya procesado. |
| Forestal Sentinel-1 | El backend implementa calibración sigma0 elipsoidal por LUT ESA para VV/VH. El endpoint es síncrono y acotado; no existe cola persistente. | Ejecutar una escena real, comprobar muestras válidas por polarización, anotaciones, advertencias de ruido y tiempos. No inferir humedad, biomasa o sanidad sin metodología y calibración independientes. |
| Incendios | Existen flujos para FIRMS, GOES-19, consulta por lote y pronóstico meteorológico orientativo. | Verificar respuestas actuales de cada proveedor, credenciales NASA FIRMS en producción, fechas, geometrías y manejo de fallos/NoData. Un foco térmico no confirma un incendio. |
| Tracking GPS | El frontend registra posiciones y calcula métricas geométricas a partir del recorrido. | Probar en un teléfono real con permisos, señal, pantalla bloqueada, pérdida de señal, reinicio y exportación. Comparar contra una geometría de referencia; no tratarlo como mensura. |
| Informes y persistencia | El PDF se genera mediante impresión del navegador. La persistencia principal es local al navegador y no equivale a sincronización remota. | Probar guardar, cambiar de módulo, restaurar, exportar/importar y abrir en otro dispositivo; verificar que los resultados permanezcan asociados al mismo lote. |

## Pruebas y despliegues

- En los primeros commits de la rama se generaron seis previews automáticos de Vercel: dos terminaron READY y cuatro CANCELED. Ninguno fue un despliegue de producción.
- Después se configuró en el proyecto Vercel un Ignored Build Step que omite builds únicamente cuando `VERCEL_GIT_COMMIT_REF` es `fix/audit-integral-final-2026-12`. Los commits posteriores `189b451`, `4fa83fd` y `0985b0e` no generaron nuevos despliegues; el listado de Vercel permaneció en seis. No se hicieron despliegues manuales.
- La última producción continúa siendo el commit `c914666fd424347313e42a4bffa4df28d11669b6`, estado READY. La rama no se publicó en producción.
- El commit de producción `c914666fd424347313e42a4bffa4df28d11669b6` incorporó el workflow `.github/workflows/geospatial-backend-tests.yml`, que se activa en pull requests hacia `main` cuando cambian rutas geoespaciales relevantes o mediante ejecución manual.
- Ese workflow ejecuta únicamente `tests/test_raster_mask_handling.py`; no es una suite integral del producto.
- En el commit `0985b0e4f69def0f3661b2c26050fea13b091506`, el workflow de regresión geoespacial (#9) terminó SUCCESS y la regresión de recomendaciones territoriales (#440) terminó SUCCESS.
- En la validación integral (#690), los tres jobs terminaron SUCCESS: `frontend-geometry`, `backend-tests` (170 tests passed) y `live-source-smoke`.
- La regresión geoespacial (#9) y la regresión de recomendaciones territoriales (#440) también terminaron SUCCESS.
- Estas pruebas no sustituyen una ejecución de Sentinel-1/Sentinel-2 sobre un lote de usuario ni una prueba física del GPS; esos flujos siguen pendientes de validación extremo a extremo.

## Criterio de cierre

No fusionar ni publicar esta rama hasta revisar el diff completo, ejecutar las pruebas automatizadas disponibles, resolver los fallos y realizar una prueba de extremo a extremo con un GeoJSON real. No declarar un módulo como completamente validado solo por la existencia de una ruta, componente, endpoint o despliegue READY.

El repositorio puede pasar a privado sin afectar por sí mismo al sitio ya desplegado en Vercel, pero deben revisarse las integraciones Git de Vercel y los permisos del equipo después del cambio de visibilidad.


## Visibilidad del repositorio

Al corte de esta actualización el repositorio sigue siendo público. La integración GitHub disponible en esta sesión no expone una operación para cambiar la visibilidad del repositorio; el cambio a privado debe confirmarse desde GitHub: Settings → General → Danger Zone → Change repository visibility. Antes de confirmar, verificar que la GitHub App de Vercel conserve acceso al repositorio privado para no interrumpir futuras integraciones. El sitio ya desplegado permanece en Vercel, pero los despliegues futuros dependen de que la conexión Git mantenga permisos.


## Smoke test de fuentes públicas — 01-12-2026 13:45 UTC

El workflow integral #690 terminó SUCCESS. El reporte consultó endpoints públicos y muestras puntuales; no constituye certificación de cobertura nacional ni de precisión analítica.

| Fuente / servicio | Resultado observado | Límite de interpretación |
|---|---|---|
| AWS Earth Search STAC | Colecciones Sentinel-1 GRD y Sentinel-2 L2A disponibles (HTTP 200). 24/24 puntos provinciales consultados devolvieron al menos un ítem para Sentinel-1, Sentinel-2 y Landsat: 72/72 consultas de colección HTTP 200. | Son consultas en centroides de 24 jurisdicciones; no demuestran cobertura de cada lote ni acceso correcto a todos los activos. |
| Microsoft Planetary Computer Landsat | Token SAS anónimo disponible; lectura parcial del COG de muestra HTTP 206 y firma GeoTIFF reconocida. | Confirma acceso a un activo de muestra, no procesamiento NDVI de cualquier AOI. |
| MapBiomas Argentina | API pública detectó región activa; subtema anual de cobertura Collection 3 1985–2025, leyenda de 25 clases y tesela XYZ de muestra HTTP 200 (PNG). | La prueba de tesela no valida estadísticas zonales por lote. Tres capas contextuales de un endpoint GeoServer compartido no resolvieron por DNS; URLs directas de dos GeoTIFF antiguos respondieron 403. |
| INTA nacional | WMS central HTTP 200; 24/24 consultas puntuales GetFeatureInfo HTTP 200; cuatro leyendas PNG HTTP 200; 12/12 nodos regionales WMS HTTP 200. | Los valores GetFeatureInfo se recibieron como GRAY_INDEX; no se interpretan como pH o salinidad en unidades físicas sin verificar leyenda, escala y NoData. La prueba de centroide no acredita cobertura zonal del lote. |
| IGN / INDEC / IDERA | WFS de provincias, departamentos IGN e INDEC HTTP 200; dos mapas oficiales renderizaron PNG válido; seis de siete servicios OGC descubiertos vía IDERA respondieron HTTP 200. | La disponibilidad de metadatos o una muestra WFS no valida todos los atributos ni todas las capas. |
| CONAE | WMS de áreas quemadas AQM respondió HTTP 200; 24/24 consultas puntuales AQM HTTP 200; WMS SMAP/SMOS y burned-area adicionales HTTP 200. | Varios servicios CONAE de focos, combustibles y SAOCOM agotaron tiempo; dos endpoints antiguos respondieron 404. La disponibilidad varía por servicio. |
| IDECorr | El WMS oficial falló validación TLS por certificado no verificable. | No se deshabilitó la validación TLS ni se degradó a HTTP. |
| NASA FIRMS | Omitido del smoke test. | La clave MAP_KEY es un secreto de producción y no se expuso a GitHub Actions. |

El JSON completo del smoke test se publicó como artefacto temporal de GitHub Actions en el run #690 (retención hasta 08-12-2026). Los resultados son una fotografía de disponibilidad de servicios a la hora indicada; pueden cambiar.
