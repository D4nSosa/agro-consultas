# Auditoría y diseño de seguimiento histórico territorial — 6 de diciembre de 2026

## Objetivo

Fortalecer los módulos existentes y permitir que Agro-Consultas conserve y compare la evolución de los resultados de un lote. No se agregan módulos ni fuentes de datos.

## Auditoría de la arquitectura actual

- `services/lotContext.js` comparte proyecto y lote activo entre páginas, pero su persistencia es `localStorage` / `sessionStorage` del navegador.
- `services/reportAnalysisStore.js` guarda el último resultado de cada sección bajo una huella determinista de geometría. Una nueva ejecución reemplaza la versión anterior de esa sección.
- Agro, Forestal e Incendios ya escriben resultados en el almacén de informes. Esto permite incorporar historial en un punto común, sin reescribir los motores de análisis.
- `reporte.html` recupera la última instantánea y es una vista de lectura; no había una línea temporal de ejecuciones.
- Tracking GPS generaba la geometría cerrada y conservaba métricas GNSS agregadas, pero no persistía una bitácora temporal de muestras de posición.
- No se identificó una base de datos persistente configurada en el repositorio para alojar historial compartido. El backend FastAPI/Vercel actual procesa consultas, pero no ofrece una capa de almacenamiento de usuarios/lotes/resultados históricos.

## Cambios de esta iteración

1. Se incorpora `services/reportAnalysisHistory.js` como almacén append-only en IndexedDB.
2. `saveReportSection` conserva el snapshot actual para compatibilidad y agrega un evento histórico independiente. Las importaciones de informes también dejan un evento marcado como importado.
3. Los eventos registran huella geométrica, `workspaceLotId` cuando puede resolverse con seguridad, nombre del lote, sección, módulo, fuente, fecha, origen y payload.
4. Se retienen hasta 250 eventos por lote (o por geometría cuando no hay identidad de lote). No se sobrescriben los eventos anteriores dentro de ese límite.
5. Informes incorpora una línea temporal de los últimos 50 registros. La comparación solo presenta cambios numéricos con la misma ruta de campo, sección y fuente. No atribuye unidades ni califica el cambio como favorable/desfavorable.
6. Tracking registra muestras GNSS con fecha/hora, latitud, longitud, precisión declarada y origen del punto. El informe conserva además un resumen compacto para la ficha del lote.
7. Se agregan pruebas para la comparación de campos y la integración de la línea temporal, además de la validación frontend existente.

## Límites explícitos

- IndexedDB es almacenamiento local al navegador/perfil. No sincroniza automáticamente entre teléfonos, navegadores ni usuarios.
- Los resultados históricos anteriores a esta implementación no se pueden reconstruir: el almacén anterior solo conservaba la última versión de cada sección.
- La exportación/importación actual de informes continúa transfiriendo la instantánea vigente; no se transforma todavía en una copia completa de la línea histórica.
- La comparación numérica es descriptiva. Para comparaciones científicas se requieren comparadores específicos por producto, unidades, escala, máscara, resolución, sensor, ventana temporal y versión de procesamiento.
- Los 250 eventos retenidos por lote son un límite de retención local, no un respaldo. El usuario debe exportar/copiar datos importantes.
- Las muestras GNSS registran la posición y precisión informada por el dispositivo; no constituyen una mensura ni una trayectoria topográfica certificada.
- No se incorpora base de datos remota, autenticación ni sincronización porque el repositorio no tiene un proveedor de persistencia configurado. Antes de habilitar historial compartido se debe elegir y configurar una base de datos durable, controles de acceso por usuario/proyecto/lote, migraciones, copias de seguridad y política de retención.

## Próxima etapa técnica recomendada

Diseñar la persistencia remota antes de afirmar que existe seguimiento multi-dispositivo. El contrato de eventos debe mantener `lotId`, huella/versionado de geometría, `section`, `source`, fecha de adquisición/consulta, fecha de procesamiento, estado de cobertura, payload versionado y versión del motor. La migración desde IndexedDB debe ser explícita, idempotente y verificable; no se debe descartar el historial local hasta confirmar la recepción remota.

## Validación pendiente

La integración debe pasar CI de frontend, pruebas backend y smoke tests de fuentes públicas. Luego requiere una prueba manual con un lote real: ejecutar una sección, volver a ejecutarla con nuevos datos, comprobar dos eventos distintos, abrir Informes y verificar que el historial y las diferencias descriptivas se muestren correctamente. El despliegue de producción no demuestra por sí solo que IndexedDB, GPS y los proveedores externos funcionen en todos los dispositivos.
