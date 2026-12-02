import pytest

from backend.geometry_validation import geodesic_area_ha, validate_aoi


SAMPLE_POLYGON = {
    "type": "Polygon",
    "coordinates": [[
        [-54.68, -26.85], [-54.62, -26.85], [-54.62, -26.90],
        [-54.68, -26.90], [-54.68, -26.85],
    ]],
}


def test_validate_aoi_accepts_wgs84_polygon_and_uses_geodesic_area():
    geometry = validate_aoi(SAMPLE_POLYGON, allowed_types=("Polygon", "MultiPolygon"))
    area_ha = geodesic_area_ha(geometry)
    assert geometry.geom_type == "Polygon"
    assert 2_000 < area_ha < 5_000


def test_validate_aoi_accepts_feature_wrapper():
    feature = {"type": "Feature", "geometry": SAMPLE_POLYGON, "properties": {}}
    geometry = validate_aoi(feature, allowed_types=("Polygon", "MultiPolygon"))
    assert geometry.geom_type == "Polygon"


def test_validate_aoi_rejects_self_intersection_without_repair():
    bowtie = {
        "type": "Polygon",
        "coordinates": [[
            [-54.68, -26.85], [-54.62, -26.90], [-54.68, -26.90],
            [-54.62, -26.85], [-54.68, -26.85],
        ]],
    }
    with pytest.raises(ValueError, match="no se modificó automáticamente"):
        validate_aoi(bowtie)


def test_validate_aoi_rejects_coordinates_outside_wgs84():
    outside = {
        "type": "Polygon",
        "coordinates": [[[181, 0], [181, 1], [180, 1], [181, 0]]],
    }
    with pytest.raises(ValueError, match="WGS84"):
        validate_aoi(outside)


def test_validate_aoi_rejects_polygon_above_shared_area_limit():
    large = {
        "type": "Polygon",
        "coordinates": [[
            [-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10],
        ]],
    }
    with pytest.raises(ValueError, match="máximo 1,000,000 ha"):
        validate_aoi(large)


def test_validate_aoi_rejects_point_when_polygon_only_is_required():
    with pytest.raises(ValueError, match="Polygon, MultiPolygon"):
        validate_aoi(
            {"type": "Point", "coordinates": [-54.65, -26.87]},
            allowed_types=("Polygon", "MultiPolygon"),
        )
