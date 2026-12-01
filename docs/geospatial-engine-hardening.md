# Endurecimiento del motor geoespacial

## Alcance

Este cambio corrige el tratamiento de NoData en el procesamiento espectral, limita la carga ráster remota y evita que la API SAR pruebe un número ilimitado de escenas. No agrega fuentes ni módulos de producto.

## Sentinel-2 y Landsat

Los arrays enmascarados se convierten primero a float32 y luego reciben NaN en las posiciones enmascaradas. Esto evita intentar rellenar un array entero uint16 con NaN, que produce `Cannot convert fill_value nan to dtype uint16`. La máscara de píxeles sigue participando en la exclusión de píxeles inválidos.

## Sentinel-1

- La búsqueda SAR limita la respuesta STAC a 12 elementos y procesa como máximo tres candidatos.
- El endpoint informa duración, intentos y muestras VV/VH válidas.
- Las lecturas de anotaciones tienen timeout y límite de tamaño.
- GDAL recibe timeout HTTP, sin reintentos automáticos, y una caché acotada.
- El recorte por polarización rechaza ventanas superiores a 1.500.000 píxeles.

El cliente web cancela su espera a los 55 segundos y muestra un estado TIMEOUT. Esto no equivale a cancelar una operación nativa GDAL que ya esté ejecutándose en el servidor.

## Estadística zonal GAEZ

La respuesta informa píxeles dentro del AOI, píxeles válidos, inválidos y porcentaje de cobertura válida. El nivel de soporte espacial es descriptivo y no representa precisión estadística ni aptitud agronómica.

## Arquitectura y límite operativo

El motor continúa siendo síncrono y sin cola persistente. Se acotan las búsquedas STAC y el trabajo ráster para reducir solicitudes largas. Una cola real con estados durables requiere un worker persistente y almacenamiento compartido; implementarla como una cola en memoria dentro de una función serverless sería incorrecto porque las instancias pueden reiniciarse o escalarse independientemente. Este cambio no crea esa infraestructura ni dispara despliegues.

## Validación

La prueba unitaria cubre la regresión uint16/NaN. Antes de considerar validada la ejecución remota deben ejecutarse las pruebas del backend y probarse una escena Sentinel-1 y una Sentinel-2 reales con un AOI pequeño. No se debe etiquetar una ejecución como REAL si el procesador no devolvió píxeles válidos.

## Motor agronómico

- Las desviaciones de pH, temperatura y precipitación ya no se etiquetan como severas mediante cortes fijos no calibrados (1,2 unidades de pH, 5 °C o 300 mm).
- Una variable fuera del rango de la ficha se reporta como limitante; su severidad cuantitativa queda sin clasificar hasta contar con umbrales específicos y validados para cultivo y región.
- La salida conserva `calidadEvidencia` del motor de compatibilidad.
- Los valores estáticos `rendimientoEstimado` del catálogo se acompañan de `rendimientoReferencia`, identificados como referencias de catálogo no aplicables al lote. No son predicciones, ni escenarios conservador/base/favorable, ni sustituyen registros de cosecha.


## Interpretación Sentinel-1 (actualización 01-12-2026)

La salida exitosa aplica calibración radiométrica sigma0 elipsoidal mediante LUT ESA específicas para VV y VH. Los valores lineales se convierten a dB. Esto no equivale a RTC gamma0-terrain: la corrección topográfica no está aplicada. La corrección de ruido térmico se aplica únicamente cuando las anotaciones de ruido están disponibles y pueden interpretarse; su estado se devuelve en `calibration.thermalNoiseRemovalApplied` y `calibration.thermalNoiseWarnings`. La calibración no permite inferir por sí sola humedad del suelo, biomasa, especie, sanidad o estructura forestal. La respuesta conserva `interpretation.status = NOT_INFERRED` para explicitar ese límite.
