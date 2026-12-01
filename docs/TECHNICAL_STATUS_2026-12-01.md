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

- No se ejecutaron despliegues ni builds de Vercel para esta rama.
- La configuración de Vercel agrega esta rama a `git.deploymentEnabled: false` para impedir previews automáticos.
- El commit de producción `c914666fd424347313e42a4bffa4df28d11669b6` incorporó el workflow `.github/workflows/geospatial-backend-tests.yml`, que se activa en pull requests hacia `main` cuando cambian rutas geoespaciales relevantes o mediante ejecución manual.
- Ese workflow ejecuta únicamente `tests/test_raster_mask_handling.py`; no es una suite integral del producto.
- No se afirma que el workflow haya pasado hasta consultar el resultado de una ejecución asociada a esta revisión.
- La validación remota Sentinel-1/Sentinel-2, GPS físico y flujos de persistencia entre dispositivos continúa pendiente.

## Criterio de cierre

No fusionar ni publicar esta rama hasta revisar el diff completo, ejecutar las pruebas automatizadas disponibles, resolver los fallos y realizar una prueba de extremo a extremo con un GeoJSON real. No declarar un módulo como completamente validado solo por la existencia de una ruta, componente, endpoint o despliegue READY.

El repositorio puede pasar a privado sin afectar por sí mismo al sitio ya desplegado en Vercel, pero deben revisarse las integraciones Git de Vercel y los permisos del equipo después del cambio de visibilidad.
