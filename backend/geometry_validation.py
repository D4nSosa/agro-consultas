"""Shared validation for user-supplied GeoJSON areas of interest.

All accepted geometries are interpreted as WGS84 longitude/latitude. Invalid
polygons are rejected rather than repaired, so every endpoint analyses the same AOI.
"""
from __future__ import annotations

from typing import Any

from shapely.geometry import shape
from shapely.validation import explain_validity

MAX_AOI_AREA_HA = 1_000_000.0
SUPPORTED_GEOMETRIES = ("Point", "Polygon", "MultiPolygon")


def geodesic_area_ha(geometry) -> float:
    """Return polygon area in hectares using the WGS84 ellipsoid."""
    from pyproj import Geod

    area_m2, _ = Geod(ellps="WGS84").geometry_area_perimeter(geometry)
    return abs(float(area_m2)) / 10_000.0


def validate_aoi(
    value: dict[str, Any],
    *,
    allowed_types: tuple[str, ...] = SUPPORTED_GEOMETRIES,
    max_area_ha: float | None = MAX_AOI_AREA_HA,
):
    """Parse and validate GeoJSON without changing coordinates or topology."""
    if not isinstance(value, dict):
        raise ValueError("El AOI debe ser una geometría GeoJSON.")
    if value.get("type") == "Feature":
        value = value.get("geometry")
    if not isinstance(value, dict):
        raise ValueError("El AOI debe contener una geometría GeoJSON válida.")

    try:
        geometry = shape(value)
    except Exception as exc:
        raise ValueError(f"GeoJSON inválido: {str(exc)[:160]}") from exc

    if geometry.geom_type not in allowed_types:
        accepted = ", ".join(allowed_types)
        raise ValueError(f"La geometría debe ser {accepted}.")
    if geometry.is_empty:
        raise ValueError("La geometría está vacía.")
    if not geometry.is_valid:
        raise ValueError(
            "Geometría inválida; no se modificó automáticamente: "
            + explain_validity(geometry)
        )

    west, south, east, north = geometry.bounds
    if (
        not all(-180 <= coordinate <= 180 for coordinate in (west, east))
        or not all(-90 <= coordinate <= 90 for coordinate in (south, north))
    ):
        raise ValueError("Las coordenadas deben estar en WGS84 (EPSG:4326).")

    if geometry.geom_type != "Point":
        if geometry.area <= 0:
            raise ValueError("El polígono no tiene superficie.")
        if max_area_ha is not None:
            try:
                area_ha = geodesic_area_ha(geometry)
            except Exception as exc:
                raise ValueError(
                    f"No se pudo calcular el área geodésica del AOI: {type(exc).__name__}"
                ) from exc
            if not area_ha or area_ha > max_area_ha:
                raise ValueError(
                    f"Superficie fuera del límite de análisis ({area_ha:,.2f} ha; "
                    f"máximo {max_area_ha:,.0f} ha)."
                )

    return geometry
