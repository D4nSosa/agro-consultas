import pytest
import math
from fastapi.testclient import TestClient
from backend.main import app, calculate_shapely_area, validate_geometry_shape
from shapely.geometry import Polygon, shape

client = TestClient(app)

SAMPLE_POLYGON_GEOMETRY = {
    "type": "Polygon",
    "coordinates": [[
        [-54.68, -26.85],
        [-54.62, -26.85],
        [-54.62, -26.90],
        [-54.68, -26.90],
        [-54.68, -26.85]
    ]]
}

def test_area_calculation():
    poly = shape(SAMPLE_POLYGON_GEOMETRY)
    area_sq_m = calculate_shapely_area(poly)
    area_ha = area_sq_m / 10000.0
    assert area_ha > 0
    assert 2000 < area_ha < 4000

def test_api_root():
    response = client.get("/")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "online"
    assert "stacCatalog" in data

def test_api_sample_lots():
    response = client.get("/api/forest/lots")
    assert response.status_code == 200
    lots = response.json()
    assert isinstance(lots, list)
    assert len(lots) == 0

def test_api_stac_search():
    payload = {
        "geometry": SAMPLE_POLYGON_GEOMETRY,
        "startDate": "2024-01-01",
        "endDate": "2024-06-01",
        "maxCloudCover": 30.0
    }
    response = client.post("/api/forest/stac", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert "success" in data

def test_api_ndvi_calculation():
    payload = {
        "geometry": SAMPLE_POLYGON_GEOMETRY,
        "date": "2024-05-15"
    }
    response = client.post("/api/forest/ndvi", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert "NDVI" in data["indicator"]
    assert "areaHectares" in data
    assert data["areaHectares"] > 0

def test_api_change_detection():
    payload = {
        "geometry": SAMPLE_POLYGON_GEOMETRY,
        "dateA": "2024-01-01",
        "dateB": "2024-06-01"
    }
    response = client.post("/api/forest/changes", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert "deltaNDVI" in data
    assert "classification" in data
    assert "breakdown" in data

def test_api_full_analysis():
    payload = {
        "geometry": SAMPLE_POLYGON_GEOMETRY,
        "dateA": "2024-01-01",
        "dateB": "2024-06-01"
    }
    response = client.post("/api/forest/analyze", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert "stac" in data
    assert "changes" in data

def test_api_sar_radar_calculation():
    payload = {
        "geometry": SAMPLE_POLYGON_GEOMETRY,
        "startDate": "2024-01-01",
        "endDate": "2024-06-01"
    }
    response = client.post("/api/forest/sar", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert "Radar SAR" in data["indicator"]
    assert "areaHectares" in data
    assert data["status"] in ["REAL", "UNAVAILABLE"]
    if data["status"] == "REAL":
        assert "stats" in data
        assert "vv_mean_db" in data["stats"]
        assert "vh_mean_db" in data["stats"]
        assert data["stats"]["unit"] == "sigma0 linear / dB"
        assert data["calibrationStatus"] == "SIGMA0_ELLIPSOID_CALIBRATED"
        assert data["interpretation"]["status"] == "NOT_INFERRED"


def test_api_sar_tries_next_scene_when_first_raster_fails(monkeypatch):
    import json
    import backend.main as forest_backend

    features = [
        {
            "id": "scene-first-fails",
            "properties": {"datetime": "2024-05-20T10:00:00Z", "sat:orbit_state": "ascending"},
            "assets": {
                "vv": {"href": "https://example.test/first-vv.tif"},
                "vh": {"href": "https://example.test/first-vh.tif"},
                "schema-calibration-vv": {"href": "https://example.test/first-cal-vv.xml"},
                "schema-calibration-vh": {"href": "https://example.test/first-cal-vh.xml"}
            }
        },
        {
            "id": "scene-second-works",
            "properties": {"datetime": "2024-05-18T10:00:00Z", "sat:orbit_state": "descending"},
            "assets": {
                "vv": {"href": "https://example.test/second-vv.tif"},
                "vh": {"href": "https://example.test/second-vh.tif"},
                "schema-calibration-vv": {"href": "https://example.test/second-cal-vv.xml"},
                "schema-calibration-vh": {"href": "https://example.test/second-cal-vh.xml"}
            }
        }
    ]

    class FakeResponse:
        status = 200
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False
        def read(self):
            return json.dumps({"features": features}).encode("utf-8")

    monkeypatch.setattr(forest_backend.urllib.request, "urlopen", lambda *args, **kwargs: FakeResponse())
    calls = []
    def fake_process(vv_url, vh_url, vv_cal, vh_cal, vv_noise, vh_noise, geom, region="eu-central-1"):
        calls.append(vv_url)
        if "first" in vv_url:
            raise ValueError("No hay píxeles válidos")
        return {
            "vv_mean_sigma0": 0.001,
            "vh_mean_sigma0": 0.0003,
            "vv_mean_db": -30.0,
            "vh_mean_db": -35.0,
            "vvSampleCount": 10,
            "vhSampleCount": 10,
            "sampleCount": 10,
            "unit": "sigma0 linear / dB",
            "calibrationStatus": "SIGMA0_ELLIPSOID_CALIBRATED",
            "noiseRemovalApplied": False,
            "noiseWarnings": []
        }
    monkeypatch.setattr(forest_backend, "process_sentinel1_grd", fake_process)

    response = client.post("/api/forest/sar", json={
        "geometry": SAMPLE_POLYGON_GEOMETRY,
        "startDate": "2024-01-01",
        "endDate": "2024-06-01"
    })
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "REAL"
    assert data["productId"] == "scene-second-works"
    assert calls == [
        "https://example.test/first-vv.tif",
        "https://example.test/second-vv.tif"
    ]


def test_api_sar_rejects_invalid_date_range():
    response = client.post("/api/forest/sar", json={
        "geometry": SAMPLE_POLYGON_GEOMETRY,
        "startDate": "2024-06-01",
        "endDate": "2024-01-01"
    })
    assert response.status_code == 400


def test_api_root_survives_missing_rasterio_native_dependency(monkeypatch):
    import builtins

    real_import = builtins.__import__

    def reject_rasterio(name, *args, **kwargs):
        if name == "rasterio" or name.startswith("rasterio."):
            raise ImportError("simulated missing libexpat.so.1")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", reject_rasterio)
    response = client.get("/")
    assert response.status_code == 200
    assert response.json()["status"] == "online"


def test_sar_processor_reports_rasterio_import_error(monkeypatch):
    import builtins
    import backend.main as forest_backend
    from shapely.geometry import shape

    real_import = builtins.__import__

    def reject_rasterio(name, *args, **kwargs):
        if name == "rasterio" or name.startswith("rasterio."):
            raise ImportError("simulated missing libexpat.so.1")
        return real_import(name, *args, **kwargs)

    import backend.sentinel1_calibration as sar_calibration

    monkeypatch.setattr(sar_calibration, "_fetch_annotation", lambda href, region: b"<calibration><calibrationVectorList><calibrationVector><line>0</line><pixel>0 10</pixel><sigmaNought>2 2</sigmaNought></calibrationVector><calibrationVector><line>10</line><pixel>0 10</pixel><sigmaNought>2 2</sigmaNought></calibrationVector></calibrationVectorList></calibration>")
    monkeypatch.setattr(builtins, "__import__", reject_rasterio)
    with pytest.raises(ImportError, match="simulated missing libexpat.so.1"):
        sar_calibration.process_sentinel1_grd(
            "https://example.test/vv.tif",
            "https://example.test/vh.tif",
            "https://example.test/cal-vv.xml",
            "https://example.test/cal-vh.xml",
            None,
            None,
            shape(SAMPLE_POLYGON_GEOMETRY),
        )


def test_api_sar_stac_search_sends_intersects_without_bbox(monkeypatch):
    import json
    import backend.main as forest_backend

    captured = {}

    class FakeResponse:
        status = 200
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False
        def read(self):
            return json.dumps({"features": []}).encode("utf-8")

    def fake_urlopen(request, timeout=0):
        captured["body"] = json.loads(request.data.decode("utf-8"))
        return FakeResponse()

    monkeypatch.setattr(forest_backend.urllib.request, "urlopen", fake_urlopen)
    response = client.post("/api/forest/sar", json={
        "geometry": SAMPLE_POLYGON_GEOMETRY,
        "startDate": "2024-01-01",
        "endDate": "2024-06-01"
    })

    assert response.status_code == 200
    assert response.json()["status"] == "UNAVAILABLE"
    assert "intersects" in captured["body"]
    assert "bbox" not in captured["body"]



def test_scaled_ndvi_uses_reflectance_scale_and_offset():
    from backend.main import calculate_scaled_ndvi

    # Sentinel-2 example: DN 3000/7000 with scale 0.0001 and offset -0.1.
    value = calculate_scaled_ndvi(3000, 7000, 0.0001, -0.1, 0.0001, -0.1)
    assert value == pytest.approx(0.5)
    # Landsat C2 L2 example: scale 0.0000275 and offset -0.2.
    landsat = calculate_scaled_ndvi(10000, 20000, 0.0000275, -0.2, 0.0000275, -0.2)
    assert landsat == pytest.approx(0.6470588235)
    # Calibrated negative reflectance is not a physically valid NDVI input.
    assert calculate_scaled_ndvi(1000, 10000, 0.0000275, -0.2, 0.0000275, -0.2) is None
    assert calculate_scaled_ndvi(10000, 1000, 0.0000275, -0.2, 0.0000275, -0.2) is None


def test_sentinel2_scl_rejects_cloud_shadow_snow_and_nodata():
    from backend.main import is_sentinel2_scl_clear

    for excluded in (0, 1, 3, 8, 9, 10, 11):
        assert is_sentinel2_scl_clear(excluded) is False
    for accepted in (2, 4, 5, 6, 7):
        assert is_sentinel2_scl_clear(accepted) is True


def test_stac_search_uses_exact_geometry_and_preserves_band_radiometry(monkeypatch):
    import json
    import backend.main as forest_backend

    captured = {}
    feature = {
        "id": "sentinel2-calibrated-scene",
        "geometry": SAMPLE_POLYGON_GEOMETRY,
        "properties": {
            "datetime": "2025-12-31T14:12:51Z",
            "platform": "sentinel-2c",
            "eo:cloud_cover": 0.01
        },
        "assets": {
            "red": {"href": "https://sentinel-cogs.s3.us-west-2.amazonaws.com/test/red.tif", "raster:bands": [{"scale": 0.0001, "offset": -0.1, "spatial_resolution": 10}]},
            "nir": {"href": "https://sentinel-cogs.s3.us-west-2.amazonaws.com/test/nir.tif", "raster:bands": [{"scale": 0.0001, "offset": -0.1, "spatial_resolution": 10}]},
            "scl": {"href": "https://sentinel-cogs.s3.us-west-2.amazonaws.com/test/scl.tif"}
        }
    }

    class FakeResponse:
        status = 200
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False
        def read(self):
            return json.dumps({"features": [feature]}).encode("utf-8")

    def fake_urlopen(request, timeout=0):
        captured["body"] = json.loads(request.data.decode("utf-8"))
        return FakeResponse()

    monkeypatch.setattr(forest_backend.urllib.request, "urlopen", fake_urlopen)
    result = forest_backend.search_stac_catalog(
        forest_backend.STACSearchRequest(
            geometry=SAMPLE_POLYGON_GEOMETRY,
            startDate="2025-12-01",
            endDate="2025-12-31",
            maxCloudCover=30
        )
    )

    assert "intersects" in captured["body"]
    assert "bbox" not in captured["body"]
    assert result["success"] is True
    assert result["bestProduct"]["assets"]["redScale"] == 0.0001
    assert result["bestProduct"]["assets"]["redOffset"] == -0.1
    assert result["bestProduct"]["assets"]["nirScale"] == 0.0001
    assert result["bestProduct"]["assets"]["nirOffset"] == -0.1
    assert result["bestProduct"]["resolution"] == 10



def test_landsat_qa_pixel_clear_mask_excludes_fill_cloud_shadow_and_snow():
    from backend.main import is_landsat_qa_pixel_clear

    assert is_landsat_qa_pixel_clear(0) is True
    assert is_landsat_qa_pixel_clear(1 << 7) is True  # Water flag is retained, not a cloud flag.
    for bit in range(6):
        assert is_landsat_qa_pixel_clear(1 << bit) is False


def test_landsat_stac_search_filters_to_landsat_8_9_and_preserves_calibration(monkeypatch):
    import json
    import backend.main as forest_backend

    captured = {}

    def feature(platform, item_id):
        return {
            "id": item_id,
            "geometry": SAMPLE_POLYGON_GEOMETRY,
            "properties": {
                "datetime": "2025-12-27T14:21:57Z",
                "platform": platform,
                "eo:cloud_cover": 0.0,
                "landsat:collection_category": "T1"
            },
            "assets": {
                "red": {"href": f"https://example.test/{item_id}-red.tif", "raster:bands": [{"scale": 2.75e-5, "offset": -0.2, "spatial_resolution": 30}]},
                "nir08": {"href": f"https://example.test/{item_id}-nir.tif", "raster:bands": [{"scale": 2.75e-5, "offset": -0.2, "spatial_resolution": 30}]},
                "qa_pixel": {"href": f"https://example.test/{item_id}-qa.tif", "raster:bands": [{"nodata": 1, "data_type": "uint16", "spatial_resolution": 30}]}
            }
        }

    class FakeResponse:
        status = 200
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False
        def read(self):
            return json.dumps({
                "features": [
                    feature("landsat-8", "LC08_L2SP_test"),
                    feature("landsat-5", "LT05_L2SP_test")
                ]
            }).encode("utf-8")

    def fake_urlopen(request, timeout=0):
        captured["body"] = json.loads(request.data.decode("utf-8"))
        return FakeResponse()

    monkeypatch.setattr(forest_backend.urllib.request, "urlopen", fake_urlopen)
    result = forest_backend.search_stac_catalog(
        forest_backend.STACSearchRequest(
            geometry=SAMPLE_POLYGON_GEOMETRY,
            startDate="2025-12-01",
            endDate="2025-12-31",
            maxCloudCover=100,
            collection="landsat-c2-l2"
        )
    )

    assert captured["body"]["collections"] == ["landsat-c2-l2"]
    assert "intersects" in captured["body"]
    assert result["success"] is True
    assert result["productsCount"] == 1
    assert result["platformRejectedCount"] == 1
    product = result["bestProduct"]
    assert product["sensor"] == "landsat-8"
    assert product["resolution"] == 30
    assert product["assets"]["redScale"] == 2.75e-5
    assert product["assets"]["redOffset"] == -0.2
    assert product["assets"]["nirScale"] == 2.75e-5
    assert product["assets"]["nirOffset"] == -0.2
    assert product["assets"]["qaPixel"].endswith("-qa.tif")
    assert product["assets"]["qualityMaskAsset"] == "qa_pixel"


def test_api_ndvi_landsat_8_point_uses_qa_pixel_mask(monkeypatch):
    import backend.main as forest_backend

    product = {
        "id": "LC08_L2SP_test",
        "date": "2025-12-27",
        "collection": "landsat-c2-l2",
        "sensor": "landsat-8",
        "product": "Landsat Collection 2 Level-2 Surface Reflectance",
        "source": "USGS Landsat 8/9 / Microsoft Planetary Computer STAC",
        "sourceUrl": "https://planetarycomputer.microsoft.com/api/stac/v1/collections/landsat-c2-l2",
        "license": "Public domain (USGS Landsat); attribution recommended.",
        "acquiredAt": "2025-12-27T14:21:57Z",
        "publishedAt": "2025-12-28T00:00:00Z",
        "retrievedAt": "2026-11-21T00:00:00Z",
        "geometry": SAMPLE_POLYGON_GEOMETRY,
        "coverage": [-69.0, -35.0, -68.0, -34.0],
        "crs": "EPSG:32619",
        "quality": {"eo:cloud_cover": 0, "qualityMaskAsset": "qa_pixel"},
        "resolution": 30,
        "bands": ["SR_B4 (Red)", "SR_B5 (NIR)"],
        "cloudCover": 0,
        "assets": {
            "red": "https://example.test/SR_B4.TIF",
            "nir": "https://example.test/SR_B5.TIF",
            "scl": None,
            "qaPixel": "https://example.test/QA_PIXEL.TIF",
            "redScale": 2.75e-5,
            "redOffset": -0.2,
            "nirScale": 2.75e-5,
            "nirOffset": -0.2
        }
    }
    stats = {
        "mean": 0.62,
        "min": 0.60,
        "max": 0.64,
        "median": 0.62,
        "stdDev": 0.01,
        "validPixelsPercent": 100.0,
        "sampleCount": 1,
        "isPoint": True,
        "qualityMaskApplied": True,
        "qualityMaskType": "Landsat QA_PIXEL",
        "qaPixelFilterApplied": True,
        "qaPixelWarning": None,
        "sclFilterApplied": False,
        "sclWarning": "No aplica a Landsat",
        "reflectanceScalingApplied": True
    }

    monkeypatch.setattr(
        forest_backend,
        "search_stac_catalog",
        lambda _request: {"success": True, "products": [product], "productsCount": 1}
    )
    monkeypatch.setattr(forest_backend, "_sign_planetary_computer_asset", lambda href: href)
    monkeypatch.setattr(
        forest_backend,
        "process_cog_raster_ndvi_cropped",
        lambda *_args, **_kwargs: (stats, None)
    )

    result = forest_backend.calculate_ndvi(forest_backend.NDVIAnalysisRequest(
        geometry={"type": "Point", "coordinates": [-68.5831, -34.6297]},
        date="2025-12-31",
        collection="landsat-c2-l2"
    ))

    assert result["status"] == "REAL"
    assert result["collection"] == "landsat-c2-l2"
    assert result["sensor"] == "landsat-8"
    assert result["qualityMaskType"] == "Landsat QA_PIXEL"
    assert result["spatialResolution"] == 30
    assert result["reflectanceScalingApplied"] is True
    assert result["stats"]["qaPixelFilterApplied"] is True


def test_planetary_computer_landsat_assets_are_signed_with_cached_public_sas_token(monkeypatch):
    import json
    import backend.main as forest_backend

    forest_backend.PLANETARY_COMPUTER_SAS_CACHE.update({"token": None, "expires_at": None})
    calls = []

    class FakeResponse:
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False
        def read(self, _limit=0):
            return json.dumps({
                "token": "se=2030-01-01T00%3A00%3A00Z&sp=rl&sig=test",
                "msft:expiry": "2030-01-01T00:00:00Z"
            }).encode("utf-8")

    def fake_urlopen(request, timeout=0):
        calls.append(request.full_url)
        return FakeResponse()

    monkeypatch.setattr(forest_backend.urllib.request, "urlopen", fake_urlopen)
    first = forest_backend._sign_planetary_computer_asset(
        "https://landsateuwest.blob.core.windows.net/landsat-c2/level-2/test/SR_B4.TIF"
    )
    second = forest_backend._sign_planetary_computer_asset(
        "https://landsateuwest.blob.core.windows.net/landsat-c2/level-2/test/SR_B5.TIF"
    )
    with pytest.raises(ValueError, match="fuera del contenedor público autorizado"):
        forest_backend._sign_planetary_computer_asset("https://example.test/other.tif")

    assert first.endswith("?se=2030-01-01T00%3A00%3A00Z&sp=rl&sig=test")
    assert second.endswith("?se=2030-01-01T00%3A00%3A00Z&sp=rl&sig=test")
    assert len(calls) == 1
    assert "api/sas/v1/token/landsateuwest/landsat-c2" in calls[0]



def test_temporal_ndvi_comparison_falls_back_to_landsat_without_mixing_sensors(monkeypatch):
    import backend.main as forest_backend

    calls = []

    def fake_calculate_ndvi(req):
        calls.append((req.date, req.collection))
        if req.collection == "sentinel-2-l2a":
            return {"status": "UNAVAILABLE", "message": "No SCL-valid pixels"}
        value = 0.5 if req.date == "2025-01-01" else 0.7
        return {
            "status": "REAL",
            "date": req.date,
            "productId": f"LC09_{req.date}",
            "collection": "landsat-c2-l2",
            "sensor": "landsat-9",
            "spatialResolution": 30,
            "qualityMaskType": "Landsat QA_PIXEL",
            "source": "USGS Landsat / Microsoft Planetary Computer",
            "sourceUrl": "https://planetarycomputer.microsoft.com/api/stac/v1/collections/landsat-c2-l2",
            "license": "Public domain (USGS Landsat)",
            "acquiredAt": f"{req.date}T14:00:00Z",
            "limitations": ["NDVI no mide biomasa directamente."],
            "stats": {"mean": value}
        }

    monkeypatch.setattr(forest_backend, "calculate_ndvi", fake_calculate_ndvi)
    result = forest_backend.calculate_change_detection(
        forest_backend.ChangeDetectionRequest(
            geometry=SAMPLE_POLYGON_GEOMETRY,
            dateA="2025-01-01",
            dateB="2025-12-31"
        )
    )

    assert calls == [
        ("2025-01-01", "sentinel-2-l2a"),
        ("2025-12-31", "sentinel-2-l2a"),
        ("2025-01-01", "landsat-c2-l2"),
        ("2025-12-31", "landsat-c2-l2")
    ]
    assert result["status"] == "REAL"
    assert result["collection"] == "landsat-c2-l2"
    assert result["sensor"] == "landsat-9"
    assert result["spatialResolution"] == 30
    assert result["source"] == "USGS Landsat / Microsoft Planetary Computer"
    assert result["deltaNDVI"] == 0.2
    assert result["spatialComparisonAvailable"] is False
    assert "NDVI no mide biomasa directamente." in result["limitations"]

def test_stac_post_route_is_registered_exactly_once():
    matching = [
        route for route in app.routes
        if getattr(route, "path", None) == "/api/forest/stac"
        and "POST" in (getattr(route, "methods", None) or set())
    ]
    assert len(matching) == 1

def test_change_detection_does_not_claim_pixel_alignment_when_grid_metadata_is_missing(monkeypatch):
    import backend.main as forest_backend

    dates = iter(["2025-01-01", "2025-12-31"])

    def fake_calculate_ndvi(req):
        return {
            "status": "REAL",
            "date": req.date,
            "collection": "sentinel-2-l2a",
            "sensor": "sentinel-2",
            "stats": {
                "mean": 0.6 if req.date == "2025-01-01" else 0.7,
                "ndviMatrix": [[0.5, 0.6], [0.7, 0.8]],
                "crs": None,
                "transform": None
            }
        }

    monkeypatch.setattr(forest_backend, "calculate_ndvi", fake_calculate_ndvi)
    result = forest_backend.calculate_change_detection(
        forest_backend.ChangeDetectionRequest(
            geometry=SAMPLE_POLYGON_GEOMETRY,
            dateA="2025-01-01",
            dateB="2025-12-31"
        )
    )

    assert result["status"] == "REAL"
    assert result["spatialComparisonAvailable"] is False
    assert result["breakdown"]["decrease"]["percent"] == "N/D"



def test_forest_geometry_validation_rejects_self_intersection_without_repair():
    from fastapi import HTTPException

    bowtie = {
        "type": "Polygon",
        "coordinates": [[
            [-54.68, -26.85], [-54.62, -26.90],
            [-54.68, -26.90], [-54.62, -26.85],
            [-54.68, -26.85],
        ]],
    }
    with pytest.raises(HTTPException) as exc:
        validate_geometry_shape(bowtie)
    assert exc.value.status_code == 422
    assert "no se modificó automáticamente" in exc.value.detail


def test_forest_geometry_validation_rejects_unsupported_geometry_type():
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc:
        validate_geometry_shape({"type": "LineString", "coordinates": [[0, 0], [1, 1]]})
    assert exc.value.status_code == 422



def test_change_detection_limits_hectares_to_valid_paired_pixel_coverage(monkeypatch):
    import backend.main as forest_backend

    matrices = {
        "2025-01-01": [[0.1, 0.2], [0.3, None]],
        "2025-12-31": [[0.3, 0.2], [0.1, None]],
    }

    def fake_calculate_ndvi(req):
        return {
            "status": "REAL",
            "date": req.date,
            "collection": "sentinel-2-l2a",
            "sensor": "sentinel-2",
            "stats": {
                "mean": 0.5,
                "ndviMatrix": matrices[req.date],
                "crs": "EPSG:32621",
                "transform": [10, 0, 500000, 0, -10, 7000000],
                "roiPixelCount": 4,
                "aoiCoveragePercent": 100.0,
                "sampleCount": 3,
            },
        }

    monkeypatch.setattr(forest_backend, "calculate_ndvi", fake_calculate_ndvi)
    result = forest_backend.calculate_change_detection(
        forest_backend.ChangeDetectionRequest(
            geometry=SAMPLE_POLYGON_GEOMETRY,
            dateA="2025-01-01",
            dateB="2025-12-31",
            collection="sentinel-2-l2a",
        )
    )

    assert result["spatialComparisonAvailable"] is True
    assert result["validPairPixels"] == 3
    assert result["roiPixelCount"] == 4
    assert result["validPairCoveragePercent"] == 75.0
    assert result["sceneCoveragePercent"] == 100.0
    assert result["pixelChangeThreshold"] == 0.15
    assert result["pixelChangeThresholdStatus"] == "UMBRAL_OPERATIVO_NO_VALIDADO"
    assert "SIGNIFICATIVA" not in result["classification"]
    assert result["observedAreaHa"] < result["totalAreaHa"]
    assert result["unobservedAreaHa"] > 0
    class_area = sum(
        result["breakdown"][key]["hectares"]
        for key in ("decrease", "stable", "increase")
    )
    assert class_area == result["observedAreaHa"]



def test_stac_endpoint_rejects_invalid_dates_and_cloud_cover():
    invalid_payloads = [
        {"startDate": "2025-13-01", "endDate": "2025-12-31"},
        {"startDate": "2025-12-31", "endDate": "2025-01-01"},
        {"startDate": "2025-01-01", "endDate": "2025-12-31", "maxCloudCover": 101},
        {"startDate": "2025-01-01", "endDate": "2025-12-31", "maxCloudCover": -1},
    ]
    for extra in invalid_payloads:
        response = client.post(
            "/api/forest/stac",
            json={"geometry": SAMPLE_POLYGON_GEOMETRY, **extra},
        )
        assert response.status_code == 422



def test_area_calculation_does_not_silently_fallback_to_approximation(monkeypatch):
    import pyproj

    def unavailable_geod(*_args, **_kwargs):
        raise RuntimeError("simulated geodesic failure")

    monkeypatch.setattr(pyproj, "Geod", unavailable_geod)
    with pytest.raises(ValueError, match="área geodésica WGS84"):
        calculate_shapely_area(shape(SAMPLE_POLYGON_GEOMETRY))



def test_scene_footprint_coverage_is_calculated_against_requested_aoi():
    from backend.main import _scene_aoi_coverage_percent

    same = _scene_aoi_coverage_percent(
        shape(SAMPLE_POLYGON_GEOMETRY), SAMPLE_POLYGON_GEOMETRY
    )
    half_scene = {
        "type": "Polygon",
        "coordinates": [[
            [-54.68, -26.85], [-54.65, -26.85], [-54.65, -26.90],
            [-54.68, -26.90], [-54.68, -26.85],
        ]],
    }
    partial = _scene_aoi_coverage_percent(
        shape(SAMPLE_POLYGON_GEOMETRY), half_scene
    )
    assert same == 100.0
    assert 49.0 <= partial <= 51.0



def test_ndvi_exact_product_id_uses_only_its_requested_acquisition_date(monkeypatch):
    import backend.main as forest_backend

    captured = {}
    product = {
        "id": "sentinel2-exact-date",
        "date": "2025-12-31",
        "collection": "sentinel-2-l2a",
        "geometry": SAMPLE_POLYGON_GEOMETRY,
        "assets": {
            "red": "https://sentinel-cogs.s3.us-west-2.amazonaws.com/test/red.tif",
            "nir": "https://sentinel-cogs.s3.us-west-2.amazonaws.com/test/nir.tif",
            "scl": "https://sentinel-cogs.s3.us-west-2.amazonaws.com/test/scl.tif",
            "redScale": 0.0001,
            "redOffset": 0.0,
            "nirScale": 0.0001,
            "nirOffset": 0.0,
        },
    }

    def fake_search(request):
        captured["start"] = request.startDate
        captured["end"] = request.endDate
        return {"success": True, "products": [product], "productsCount": 1}

    monkeypatch.setattr(forest_backend, "search_stac_catalog", fake_search)
    monkeypatch.setattr(
        forest_backend,
        "process_cog_raster_ndvi_cropped",
        lambda *_args, **_kwargs: ({
            "mean": 0.5,
            "qualityMaskApplied": True,
            "qualityMaskType": "Sentinel-2 SCL",
            "sampleCount": 1,
            "isPoint": False,
        }, None),
    )

    result = forest_backend.calculate_ndvi(
        forest_backend.NDVIAnalysisRequest(
            geometry=SAMPLE_POLYGON_GEOMETRY,
            date="2025-12-31",
            collection="sentinel-2-l2a",
            productId="sentinel2-exact-date",
        )
    )

    assert result["status"] == "REAL"
    assert result["classification"] == "NDVI_MEDIO_OBSERVADO"
    assert "no se asigna una clase de vigor" in result["description"]
    assert result["stats"]["aoiAreaHa"] > 0
    assert result["stats"]["aoiAreaMethod"] == "Geod WGS84"
    assert result["stats"]["aoiCoveragePercent"] == 100.0
    assert captured == {"start": "2025-12-31", "end": "2025-12-31"}



def test_change_detection_rejects_same_acquisition_date(monkeypatch):
    import backend.main as forest_backend

    def fake_calculate_ndvi(req):
        return {
            "status": "REAL",
            "date": "2025-01-10",
            "collection": req.collection,
            "sensor": "sentinel-2" if req.collection == "sentinel-2-l2a" else "landsat-9",
            "stats": {"mean": 0.5},
        }

    monkeypatch.setattr(forest_backend, "calculate_ndvi", fake_calculate_ndvi)
    result = forest_backend.calculate_change_detection(
        forest_backend.ChangeDetectionRequest(
            geometry=SAMPLE_POLYGON_GEOMETRY,
            dateA="2025-01-15",
            dateB="2025-01-30",
        )
    )
    assert result["status"] == "UNAVAILABLE"
    assert any(item["status"] == "NON_TEMPORAL_PAIR" for item in result["attempts"])


def test_change_detection_rejects_reversed_or_equal_requested_dates():
    from fastapi import HTTPException
    import backend.main as forest_backend

    for date_a, date_b in (("2025-02-01", "2025-01-01"), ("2025-01-01", "2025-01-01")):
        with pytest.raises(HTTPException) as exc:
            forest_backend.calculate_change_detection(
                forest_backend.ChangeDetectionRequest(
                    geometry=SAMPLE_POLYGON_GEOMETRY,
                    dateA=date_a,
                    dateB=date_b,
                )
            )
        assert exc.value.status_code == 422



def test_landsat_asset_signing_rejects_non_allowlisted_hosts_and_schemes():
    import backend.main as forest_backend

    for href in (
        "http://landsateuwest.blob.core.windows.net/landsat-c2/test.tif",
        "https://example.test/landsat-c2/test.tif",
        "https://landsateuwest.blob.core.windows.net/other/test.tif",
        "file:///tmp/test.tif",
    ):
        with pytest.raises(ValueError, match="asset Landsat está fuera"):
            forest_backend._sign_planetary_computer_asset(href)



@pytest.mark.parametrize("href", [
    "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/19/T/BG/2024/1/scene/B04.tif",
    "https://e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com/sentinel-2-c1-l2a/19/T/BG/2024/1/scene/B04.tif",
])
def test_sentinel2_asset_allowlist_accepts_official_cog_buckets(href):
    import backend.main as forest_backend

    assert forest_backend._validate_earth_search_sentinel2_asset(href) == href


@pytest.mark.parametrize("href", [
    "http://sentinel-cogs.s3.us-west-2.amazonaws.com/scene/B04.tif",
    "https://example.com/scene/B04.tif",
    "https://sentinel-cogs.s3.us-west-2.amazonaws.com.evil.test/scene/B04.tif",
    "https://user@sentinel-cogs.s3.us-west-2.amazonaws.com/scene/B04.tif",
    "https://sentinel-cogs.s3.us-west-2.amazonaws.com:8443/scene/B04.tif",
    "https://sentinel-cogs.s3.us-west-2.amazonaws.com/scene/B04.jp2",
    "s3://sentinel-cogs/scene/B04.tif",
])
def test_sentinel2_asset_allowlist_rejects_untrusted_or_non_cog_urls(href):
    import backend.main as forest_backend

    with pytest.raises(ValueError):
        forest_backend._validate_earth_search_sentinel2_asset(href)

def test_spectral_raster_window_limit_rejects_oversized_reads(monkeypatch):
    import pytest
    from rasterio import features
    from rasterio.windows import Window
    from backend.main import _validate_spectral_window

    monkeypatch.setattr(
        features, "geometry_window",
        lambda _dataset, _shapes: Window(0, 0, 2001, 1000),
    )
    with pytest.raises(ValueError, match="2,001,000"):
        _validate_spectral_window(object(), {}, "RED")



def test_spectral_validity_mask_rejects_non_positive_calibrated_reflectance():
    import numpy as np
    from backend.main import _common_valid_reflectance_mask

    base_mask = np.array([[False, False, False, False]])
    quality_clear = np.array([[True, True, True, False]])
    arrays = {
        "red": np.array([[0.2, -0.01, 0.0, 0.3]], dtype=np.float32),
        "nir": np.array([[0.5, 0.4, 0.6, 0.7]], dtype=np.float32),
    }
    valid = _common_valid_reflectance_mask(base_mask, quality_clear, arrays)
    assert valid.tolist() == [[True, False, False, False]]

