"""Anonymous, public raster sources for lot-level forest context.

Sources:
- Hansen/UMD Global Forest Change 2025 v1.13 (30 m, annual gross tree-cover loss).
- WRI/Google DeepMind dominant drivers of tree-cover loss v1.3 (about 1 km).
- JRC Global Forest Cover 2020 v4 (10 m forest/non-forest baseline).

All calculations are zonal summaries over a user-supplied polygon. Remote COG reads
use GDAL range requests; no account or API key is required.
"""
from __future__ import annotations

import datetime as dt
import math
import re
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from shapely.geometry import box, mapping

from backend.territorial_analysis import _polygon

router = APIRouter(prefix="/api/territorial/forest", tags=["Open forest datasets"])

HANSEN_BASE = "https://storage.googleapis.com/earthenginepartners-hansen/GFC-2025-v1.13"
HANSEN_VERSION = "GFC-2025-v1.13"
GFW_DRIVERS_COG = "https://data.source.coop/epoch/global-forest-loss-drivers/v1_3/drivers_forest_loss_1km_2001_2025_v1_3.tif"
JRC_COG = "https://data.source.coop/epoch/jrc-global-forest-cover-2020/v4/JRC_GFC2020_V4_COG.tif"
MAX_RASTER_WINDOW_PIXELS = 2_000_000


def _validate_raster_window_size(window, total_pixels: int | None = None) -> int:
    """Bound raster reads and per-request CPU work before loading pixel arrays."""
    pixels = int(window.width) * int(window.height)
    if pixels <= 0:
        raise ValueError("La ventana raster no contiene píxeles.")
    if pixels > MAX_RASTER_WINDOW_PIXELS:
        raise HTTPException(
            status_code=413,
            detail=f"El AOI requiere {pixels:,} píxeles; el límite por ventana es {MAX_RASTER_WINDOW_PIXELS:,}. Reducí o dividí el área.",
        )
    if total_pixels is not None and total_pixels + pixels > MAX_RASTER_WINDOW_PIXELS:
        raise HTTPException(
            status_code=413,
            detail=f"El análisis supera el límite acumulado de {MAX_RASTER_WINDOW_PIXELS:,} píxeles por consulta. Reducí o dividí el área.",
        )
    return pixels

DRIVER_CLASSES = {
    1: "Agricultura permanente",
    2: "Materias primas (commodities)",
    3: "Agricultura itinerante",
    4: "Tala / aprovechamiento forestal",
    5: "Incendios",
    6: "Asentamientos e infraestructura",
    7: "Otras perturbaciones naturales",
}


class ForestLotRequest(BaseModel):
    geometry: dict[str, Any]


def _remote_raster(url: str):
    import rasterio
    env = rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
        CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
        GDAL_HTTP_MULTIRANGE="YES",
        CPL_VSIL_CURL_USE_HEAD="NO",
        GDAL_HTTP_TIMEOUT="35",
    )
    env.__enter__()
    try:
        dataset = rasterio.open("/vsicurl/" + url)
    except Exception:
        env.__exit__(None, None, None)
        raise
    return env, dataset


def _valid_data_mask(band, nodata=None):
    """Mask nodata sentinels and non-finite values even if GDAL omitted the mask."""
    import numpy as np

    valid = ~np.ma.getmaskarray(band)
    values = np.asarray(band.data)
    if np.issubdtype(values.dtype, np.number):
        valid &= np.isfinite(values)
    if nodata is not None:
        if isinstance(nodata, float) and math.isnan(nodata):
            valid &= ~np.isnan(values)
        else:
            valid &= values != nodata
    return valid


def _hansen_valid_mask(values, geometry_mask, datamask_values, layer: str):
    """Keep mapped land cells and preserve lossyear=0 as a valid no-loss value."""
    import numpy as np

    raw = np.asarray(values)
    valid = (~np.asarray(geometry_mask, dtype=bool)) & (np.asarray(datamask_values) == 1)
    valid &= np.isfinite(raw)
    if layer == "treecover2000":
        valid &= (raw >= 0) & (raw <= 100)
    elif layer == "lossyear":
        # 0 means no loss; 1..25 encode 2001..2025. 255/other codes are invalid.
        valid &= (raw >= 0) & (raw <= 25)
    else:
        raise ValueError(f"Capa Hansen no admitida: {layer}")
    return valid


def _class_area_stats(values, mask, transform, classes, geometry=None, crs="EPSG:4326"):
    """Zonal class areas weighted by the fraction of each pixel inside the AOI.

    Counting every touched pixel as a full pixel overstates small/irregular lots and
    can report more hectares than the parcel itself. Fractions are computed in the
    raster CRS; geographic pixel areas are then measured geodesically.
    """
    import numpy as np
    from pyproj import CRS, Geod, Transformer
    from shapely.geometry import box
    from shapely.ops import transform as transform_geometry

    raster_crs = CRS.from_user_input(crs)
    aoi = geometry
    if aoi is not None and not raster_crs.equals(CRS.from_epsg(4326)):
        transformer = Transformer.from_crs("EPSG:4326", raster_crs, always_xy=True)
        aoi = transform_geometry(transformer.transform, aoi)

    geod = Geod(ellps="WGS84") if raster_crs.is_geographic else None
    unit_factor = (raster_crs.axis_info[0].unit_conversion_factor
                   if raster_crs.axis_info else 1.0)
    result = {int(code): {"pixels": 0, "area_ha": 0.0} for code in classes}
    valid_total = 0
    for row in range(values.shape[0]):
        for col in range(values.shape[1]):
            if mask[row, col]:
                continue
            code = int(values[row, col])
            if code not in result:
                continue
            x0, y0 = transform * (col, row)
            x1, y1 = transform * (col + 1, row + 1)
            pixel = box(min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))
            fraction = 1.0
            if aoi is not None:
                overlap = pixel.intersection(aoi)
                if overlap.is_empty or pixel.area <= 0:
                    continue
                fraction = min(1.0, max(0.0, overlap.area / pixel.area))
                if fraction <= 0:
                    continue
            if geod:
                pixel_area_m2, _ = geod.geometry_area_perimeter(pixel)
                pixel_area_ha = abs(pixel_area_m2) / 10000.0
            else:
                pixel_area_ha = pixel.area * (unit_factor ** 2) / 10000.0
            result[code]["pixels"] += 1
            result[code]["area_ha"] += pixel_area_ha * fraction
            valid_total += 1
    for item in result.values():
        item["area_ha"] = round(item["area_ha"], 4)
    return result, valid_total


def _hansen_tile_code(value: float, axis: str, hemisphere: str | None = None) -> str:
    if axis == "lat":
        if hemisphere == "S" or (hemisphere is None and value < 0):
            origin = int(math.floor(abs(value) / 10) * 10)
            return f"{origin:02d}S"
        origin = int(math.floor(value / 10) * 10)
        return f"{origin:02d}N"
    if value >= 0:
        origin = int(math.floor(value / 10) * 10)
        return f"{origin:03d}E"
    origin = int(math.floor(abs(value) / 10) * 10)
    return f"{origin:03d}W"


def _hansen_tile_origins(bounds):
    minx, miny, maxx, maxy = bounds
    xs = range(math.floor(minx / 10) * 10, math.floor(maxx / 10) * 10 + 1, 10)
    ys: set[tuple[int, str]] = set()

    if miny < 0 < maxy:
        # El ecuador separa dos tiles distintos: 00S y 00N.
        south_low = -int(math.floor(abs(miny) / 10) * 10)
        north_high = int(math.floor(maxy / 10) * 10)
        south_origins = list(range(south_low, 1, 10))
        if not south_origins:
            # A small AOI just south of the equator belongs to the 00S granule.
            south_origins = [0]
        ys.update((y, "S") for y in south_origins)
        ys.update((y, "N") for y in range(0, north_high + 1, 10))
    else:
        hemisphere = "S" if miny < 0 else "N"
        if hemisphere == "S":
            first = -int(math.floor(abs(miny) / 10) * 10)
            last = -int(math.floor(abs(maxy) / 10) * 10)
        else:
            first = int(math.floor(miny / 10) * 10)
            last = int(math.floor(maxy / 10) * 10)
        low, high = sorted((first, last))
        ys.update((y, hemisphere) for y in range(low, high + 1, 10))

    return [(x, y, hemisphere) for x in xs for y, hemisphere in sorted(ys)]


def _hansen_tile_bbox(x: int, y: int, hemisphere: str):
    # Hansen 30S cubre 30–40°S; 10N cubre 10–20°N.
    if hemisphere == "S":
        return box(x, y - 10, x + 10, y)
    return box(x, y, x + 10, y + 10)


def _read_hansen_layer(geometry, layer: str):
    import numpy as np
    from pyproj import Geod
    from rasterio.mask import raster_geometry_mask

    geod = Geod(ellps="WGS84")
    loss_by_year: dict[int, dict[str, float]] = {}
    canopy_values = []
    valid_pixels = 0
    loss_pixels = 0
    successful_tiles = 0
    tiles_read = 0
    tiles_without_land = 0
    skipped_tiles = 0
    expected_tiles = 0
    total_window_pixels = 0
    valid_area_ha = 0.0
    origins = _hansen_tile_origins(geometry.bounds)
    if len(origins) > 25:
        raise HTTPException(status_code=413, detail="El polígono cruza demasiadas teselas Hansen. Dividí el área para analizarla.")
    for x, y, hemisphere in origins:
        tile = _hansen_tile_bbox(x, y, hemisphere)
        part = geometry.intersection(tile)
        if part.is_empty or part.area <= 0:
            # Evita procesar tiles que solo tocan el borde del polígono sin área real.
            continue
        expected_tiles += 1
        lat_code = _hansen_tile_code(y, "lat", hemisphere)
        lon_code = _hansen_tile_code(x, "lon")
        filename = f"Hansen_{HANSEN_VERSION}_{layer}_{lat_code}_{lon_code}.tif"
        url = f"{HANSEN_BASE}/{filename}"
        env = dataset = mask_env = mask_dataset = None
        try:
            env, dataset = _remote_raster(url)
            if dataset.crs is None or dataset.crs.to_epsg() != 4326:
                raise ValueError("Las teselas Hansen deben declarar EPSG:4326 para el cálculo geodésico.")
            projected = mapping(part)
            from shapely.geometry import shape as make_shape, box as make_box
            aoi_raster = make_shape(projected)

            # Hansen's datamask distinguishes no-data (0), mapped land (1), and
            # persistent water (2). It also lets us retain lossyear=0 as "no loss".
            mask_filename = f"Hansen_{HANSEN_VERSION}_datamask_{lat_code}_{lon_code}.tif"
            mask_url = f"{HANSEN_BASE}/{mask_filename}"
            mask_env, mask_dataset = _remote_raster(mask_url)
            if (
                mask_dataset.crs != dataset.crs
                or mask_dataset.width != dataset.width
                or mask_dataset.height != dataset.height
                or mask_dataset.transform != dataset.transform
            ):
                raise ValueError("La tesela datamask no está alineada con la capa Hansen.")

            geometry_mask, transform, window = raster_geometry_mask(
                dataset, [projected], crop=True, all_touched=True
            )
            total_window_pixels += _validate_raster_window_size(window, total_window_pixels)
            raw_values = dataset.read(1, window=window)
            datamask_values = mask_dataset.read(1, window=window)
            tiles_read += 1
            valid_mask = _hansen_valid_mask(
                raw_values, geometry_mask, datamask_values, layer
            )
            if not np.any(valid_mask):
                # Agua o píxeles no mapeados no son un fallo de lectura.
                tiles_without_land += 1
                continue
            successful_tiles += 1
            if layer == "treecover2000":
                for row, col in zip(*np.where(valid_mask)):
                    value = float(raw_values[row, col])
                    x0, y0 = transform * (int(col), int(row))
                    x1, y1 = transform * (int(col) + 1, int(row) + 1)
                    pixel = make_box(min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))
                    overlap = pixel.intersection(aoi_raster)
                    if overlap.is_empty:
                        continue
                    overlap_area_m2, _ = geod.geometry_area_perimeter(overlap)
                    overlap_area_ha = abs(overlap_area_m2) / 10000.0
                    if overlap_area_ha <= 0:
                        continue
                    canopy_values.append((value, overlap_area_ha))
                    valid_pixels += 1
                    valid_area_ha += overlap_area_ha
            elif layer == "lossyear":
                for row, col in zip(*np.where(valid_mask)):
                    code = int(raw_values[row, col])
                    x0, y0 = transform * (int(col), int(row))
                    x1, y1 = transform * (int(col) + 1, int(row) + 1)
                    pixel = make_box(min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))
                    overlap = pixel.intersection(aoi_raster)
                    if overlap.is_empty:
                        continue
                    overlap_area_m2, _ = geod.geometry_area_perimeter(overlap)
                    overlap_area_ha = abs(overlap_area_m2) / 10000.0
                    if overlap_area_ha <= 0:
                        continue
                    valid_pixels += 1
                    valid_area_ha += overlap_area_ha
                    if not 1 <= code <= 25:
                        continue
                    loss_pixels += 1
                    year = 2000 + code
                    item = loss_by_year.setdefault(year, {"pixels": 0, "area_ha": 0.0})
                    item["pixels"] += 1
                    item["area_ha"] += overlap_area_ha
        except HTTPException:
            raise
        except Exception:
            # La cobertura parcial queda expuesta en el diagnóstico de teselas.
            skipped_tiles += 1
            continue
        finally:
            if dataset is not None:
                dataset.close()
            if mask_dataset is not None:
                mask_dataset.close()
            if mask_env is not None:
                mask_env.__exit__(None, None, None)
            if env is not None:
                env.__exit__(None, None, None)
    if tiles_read == 0:
        raise HTTPException(status_code=502, detail="No se pudieron leer teselas públicas Hansen para la geometría.")
    for item in loss_by_year.values():
        item["area_ha"] = round(item["area_ha"], 4)
    def weighted_percentile(samples, percentile):
        ordered = sorted(samples, key=lambda item: item[0])
        total_weight = sum(weight for _, weight in ordered)
        if not total_weight:
            return None
        threshold = total_weight * percentile / 100.0
        cumulative = 0.0
        for value, weight in ordered:
            cumulative += weight
            if cumulative >= threshold:
                return float(value)
        return float(ordered[-1][0])

    canopy = {
        "pixel_count": len(canopy_values),
        "mean_percent": round(float(np.average([v for v, _ in canopy_values], weights=[w for _, w in canopy_values])), 2) if canopy_values else None,
        "median_percent": round(weighted_percentile(canopy_values, 50), 2) if canopy_values else None,
        "p90_percent": round(weighted_percentile(canopy_values, 90), 2) if canopy_values else None,
    }
    return {
        "loss_by_year": dict(sorted(loss_by_year.items())),
        "tree_cover_2000": canopy,
        "valid_pixels": valid_pixels,
        "valid_area_ha": round(valid_area_ha, 4),
        "loss_pixels": loss_pixels,
        "tiles_read": tiles_read,
        "tiles_with_land": successful_tiles,
        "tiles_expected": expected_tiles,
        "tiles_skipped": skipped_tiles,
        "tiles_without_land": tiles_without_land,
        "partial_coverage": skipped_tiles > 0,
    }


def _read_single_cog(geometry, url: str, band_index: int = 1):
    from rasterio.mask import mask as raster_mask
    env, dataset = _remote_raster(url)
    try:
        if dataset.crs is None:
            raise ValueError("El COG no declara CRS.")
        projected = mapping(geometry)
        if dataset.crs.to_string() != "EPSG:4326":
            from rasterio.warp import transform_geom
            projected = transform_geom("EPSG:4326", dataset.crs, projected)
        from rasterio.features import geometry_window
        window = geometry_window(dataset, [projected])
        _validate_raster_window_size(window)
        data, transform = raster_mask(dataset, [projected], crop=True, filled=False, indexes=band_index, all_touched=True)
        band = data if data.ndim == 2 else data[0]
        values = band.data
        mask = ~_valid_data_mask(band, dataset.nodata)
        return values, mask, transform, dataset.crs.to_string(), dataset.res
    finally:
        dataset.close()
        env.__exit__(None, None, None)


@router.post("/hansen/analyze")
def hansen_analyze(req: ForestLotRequest):
    """Hansen GFC 2025: tree cover baseline and annual gross tree-cover loss."""
    geometry = _polygon(req.geometry)
    canopy = _read_hansen_layer(geometry, "treecover2000")
    loss = _read_hansen_layer(geometry, "lossyear")
    from backend.geometry_validation import geodesic_area_ha
    area_ha = geodesic_area_ha(geometry)
    valid_area_ha = min(canopy["valid_area_ha"], loss["valid_area_ha"])
    valid_area_percent = round(min(100.0, valid_area_ha * 100.0 / area_ha), 2) if area_ha else None
    loss_area_ha_total = round(sum(item["area_ha"] for item in loss["loss_by_year"].values()), 4)
    return {
        "success": True,
        "status": "REAL" if valid_area_ha > 0 else "NO_VALID_LAND_PIXELS",
        "source": "Hansen/UMD/Google/USGS/NASA Global Forest Change 2025 v1.13",
        "source_url": "https://storage.googleapis.com/earthenginepartners-hansen/GFC-2025-v1.13/download.html",
        "license": "CC-BY-4.0",
        "resolution": "1 arc-second (approximately 30 m at the equator)",
        "tree_cover_2000": canopy["tree_cover_2000"],
        "loss_by_year": loss["loss_by_year"],
        "area_ha": round(area_ha, 4),
        "valid_area_ha": round(valid_area_ha, 4),
        "valid_area_percent": valid_area_percent,
        "valid_pixels": min(canopy["valid_pixels"], loss["valid_pixels"]),
        "loss_pixels": loss["loss_pixels"],
        "loss_area_ha_total": loss_area_ha_total,
        "tiles_read": min(canopy["tiles_read"], loss["tiles_read"]),
        "tiles_with_land": min(canopy["tiles_with_land"], loss["tiles_with_land"]),
        "tiles_expected": max(canopy["tiles_expected"], loss["tiles_expected"]),
        "tiles_skipped": max(canopy["tiles_skipped"], loss["tiles_skipped"]),
        "tiles_without_land": max(canopy["tiles_without_land"], loss["tiles_without_land"]),
        "partial_coverage": canopy["partial_coverage"] or loss["partial_coverage"],
        "method": "Estadísticas zonales con área geodésica de la intersección de cada píxel con el polígono.",
        "limitations": [
            "La pérdida es una perturbación de cobertura arbórea, no una clasificación automática de deforestación.",
            "Puede incluir cosecha de plantaciones, incendios y perturbaciones naturales.",
            "La serie 2011–2025 fue reprocesada con cambios metodológicos; comparar períodos con cautela.",
            "treecover2000 es cobertura de copa de vegetación de más de 5 m en el año 2000, no cobertura forestal actual.",
            "valid_area_percent informa la fracción del AOI cubierta por píxeles de tierra mapeados; agua y zonas sin datos no equivalen a cobertura forestal cero.",
        ],
        "retrieved_at": dt.datetime.now(dt.timezone.utc).isoformat(),
    }


@router.post("/gfw-drivers/analyze")
def gfw_drivers_analyze(req: ForestLotRequest):
    """WRI/Google DeepMind dominant drivers COG mirrored publicly on Source Cooperative."""
    geometry = _polygon(req.geometry)
    try:
        values, mask, transform, crs, resolution = _read_single_cog(geometry, GFW_DRIVERS_COG, 1)
        stats, valid = _class_area_stats(values, mask, transform, DRIVER_CLASSES, geometry, crs)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"No se pudo leer el COG público de drivers GFW/WRI: {exc}")
    total_ha = sum(item["area_ha"] for item in stats.values())
    from backend.geometry_validation import geodesic_area_ha
    aoi_area_ha = geodesic_area_ha(geometry)
    coverage_percent = round(min(100.0, total_ha * 100.0 / aoi_area_ha), 2) if aoi_area_ha else None
    drivers = [
        {"code": code, "driver": DRIVER_CLASSES[code], "pixels": item["pixels"],
         "area_ha": item["area_ha"],
         "share_percent": round(item["area_ha"] * 100 / total_ha, 2) if total_ha else None}
        for code, item in stats.items() if item["pixels"]
    ]
    drivers.sort(key=lambda item: item["area_ha"], reverse=True)
    return {
        "success": True,
        "source": "WRI/Google DeepMind Global Drivers of Forest Loss v1.3 (public COG mirror)",
        "source_url": "https://datasets.wri.org/datasets/dominant-drivers-of-tree-cover-loss-at-1km",
        "mirror_url": GFW_DRIVERS_COG,
        "license": "CC-BY-4.0",
        "period": "2001–2025",
        "resolution": "0.01° (approximately 1 km)",
        "valid_pixels": valid,
        "area_ha_aoi": round(aoi_area_ha, 4),
        "valid_area_ha": round(total_ha, 4),
        "valid_area_percent": coverage_percent,
        "area_ha_total": round(total_ha, 4),
        "area_method": "Área ponderada por fracción de intersección píxel-polígono; no suma píxeles completos.",
        "drivers": drivers,
        "limitations": [
            "Un solo driver dominante por celda para todo el período; no representa secuencia ni causas simultáneas.",
            "No distingue pérdida de bosque natural de cosecha o eliminación de plantaciones.",
            "Hereda las limitaciones de detección del producto Hansen.",
        ],
        "retrieved_at": dt.datetime.now(dt.timezone.utc).isoformat(),
    }


@router.post("/jrc/analyze")
def jrc_analyze(req: ForestLotRequest):
    """JRC Global Forest Cover 2020 v4 baseline, read from public 10 m COG."""
    geometry = _polygon(req.geometry)
    try:
        values, mask, transform, crs, resolution = _read_single_cog(geometry, JRC_COG, 1)
        import numpy as np
        forest_stats, valid = _class_area_stats(values, mask, transform, {0, 1}, geometry, crs)
        forest_ha = forest_stats[1]["area_ha"]
        nonforest_ha = forest_stats[0]["area_ha"]
        total_ha = forest_ha + nonforest_ha
        from backend.geometry_validation import geodesic_area_ha
        aoi_area_ha = geodesic_area_ha(geometry)
        coverage_percent = round(min(100.0, total_ha * 100.0 / aoi_area_ha), 2) if aoi_area_ha else None
        forest_pixels = forest_stats[1]["pixels"]
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"No se pudo leer el COG público JRC GFC2020 v4: {exc}")
    return {
        "success": True,
        "source": "European Commission Joint Research Centre Global Forest Cover 2020 v4",
        "source_url": "https://forobs.jrc.ec.europa.eu/GFC/v4",
        "mirror_url": JRC_COG,
        "license": "Uso gratuito; atribución solicitada (JRC).",
        "reference_year": 2020,
        "resolution": "10 m (aproximada en el ecuador; grilla armonizada)",
        "valid_pixels": valid,
        "area_ha_aoi": round(aoi_area_ha, 4),
        "valid_area_ha": round(total_ha, 4),
        "valid_area_percent": coverage_percent,
        "forest_pixels": forest_pixels,
        "forest_area_ha": forest_ha,
        "nonforest_area_ha": nonforest_ha,
        "forest_share_percent": round(forest_ha * 100 / total_ha, 2) if total_ha else None,
        "limitations": [
            "Es una referencia de cobertura forestal para 2020, no una observación actual.",
            "La definición de bosque sigue el marco FAO usado por JRC; no identifica por sí sola bosque nativo ni plantaciones.",
            "No es un mapa catastral ni una determinación legal de cumplimiento EUDR.",
        ],
        "retrieved_at": dt.datetime.now(dt.timezone.utc).isoformat(),
    }
