import json

from fastapi.testclient import TestClient

from backend.main import app
from backend import territorial_analysis as territorial

client = TestClient(app)

POLYGON = {
    "type": "Polygon",
    "coordinates": [[
        [-60.0, -30.0], [-59.9, -30.0], [-59.9, -29.9],
        [-60.0, -29.9], [-60.0, -30.0]
    ]]
}


def test_gaez_catalog_returns_live_catalog_options_without_credentials(monkeypatch):
    records = [
        {"MAPSET_CODE": "RES05-SIX", "PERIOD": "HP0120", "CLIMATE_DATA_SOURCE": "AgERA5",
         "SSP": "HIST", "CROP": "MAI", "INPUT": "LRLM", "FILE_NAME": "maize"},
        {"MAPSET_CODE": "RES05-SIX", "PERIOD": "HP0120", "CLIMATE_DATA_SOURCE": "AgERA5",
         "SSP": "HIST", "CROP": "WHE", "INPUT": "LRLM", "FILE_NAME": "wheat"},
        {"MAPSET_CODE": "RES05-SIX", "PERIOD": "HP0120", "CLIMATE_DATA_SOURCE": "AgERA5",
         "SSP": "HIST", "CROP": "MAI", "INPUT": "HRLM", "FILE_NAME": "maize-high"},
    ]
    monkeypatch.setattr(territorial, "_gaez_catalog", lambda: records)
    response = client.get("/api/territorial/gaez/catalog?crop=MAI")
    assert response.status_code == 200
    payload = response.json()
    assert payload["success"] is True
    assert payload["matching_combinations"] == 2
    assert payload["options"]["crops"] == ["MAI"]
    assert payload["options"]["input_levels"] == ["HRLM", "LRLM"]


def test_gaez_rejects_point_geometry():
    response = client.post("/api/territorial/gaez/analyze", json={
        "geometry": {"type": "Point", "coordinates": [-60, -30]},
        "mapset_code": "RES05-SIX", "crop": "MAI", "period": "HP0120",
        "climate_data_source": "AgERA5", "ssp": "HIST", "input_level": "LRLM",
    })
    assert response.status_code == 422


def test_gfw_reports_missing_server_key_without_calling_provider(monkeypatch):
    monkeypatch.delenv("GFW_API_KEY", raising=False)
    response = client.post("/api/territorial/gfw/analyze", json={"geometry": POLYGON})
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "GFW_API_KEY_REQUIRED"


def test_gfw_analysis_uses_server_key_and_polygon_geometry(monkeypatch):
    import backend.territorial_analysis as module

    monkeypatch.setenv("GFW_API_KEY", "server-side-test-key")
    monkeypatch.setenv("GFW_API_ORIGIN", "https://agro-consultas.vercel.app")
    module.GFW_CACHE.clear()
    captured = {}

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def read(self, _limit):
            return json.dumps({"data": [{"year": 2022, "area__ha": 1.25}]}).encode()

    def fake_urlopen(request, timeout=0):
        captured["url"] = request.full_url
        captured["key"] = request.get_header("X-api-key")
        captured["origin"] = request.get_header("Origin")
        captured["body"] = json.loads(request.data.decode())
        return FakeResponse()

    monkeypatch.setattr(module.urllib.request, "urlopen", fake_urlopen)
    response = client.post("/api/territorial/gfw/analyze", json={"geometry": POLYGON})
    assert response.status_code == 200
    payload = response.json()
    assert payload["success"] is True
    assert payload["dataset_indicator"] == "umd_tree_cover_loss__year"
    assert captured["url"].endswith("/analysis/zonal")
    assert captured["key"] == "server-side-test-key"
    assert captured["origin"] == "https://agro-consultas.vercel.app"
    assert captured["body"]["sum"] == ["area__ha"]
    assert captured["body"]["group_by"] == ["umd_tree_cover_loss__year"]



def test_gaez_analysis_returns_a_map_overlay_for_the_selected_lot(monkeypatch):
    import numpy as np
    import rasterio
    import rasterio.mask
    from rasterio import features
    from rasterio.windows import Window
    from affine import Affine
    from rasterio.crs import CRS

    monkeypatch.setattr(features, "geometry_window", lambda *_args, **_kwargs: Window(0, 0, 2, 2))
    record = {
        "MAPSET_CODE": "RES05-SIX", "PERIOD": "HP0120",
        "CLIMATE_DATA_SOURCE": "AGERA5", "SSP": "HIST",
        "CROP": "MZE", "INPUT": "LRLM", "FILE_NAME": "maize"
    }
    monkeypatch.setattr(territorial, "_gaez_catalog", lambda: [record])

    class FakeDataset:
        crs = CRS.from_epsg(4326)
        res = (0.01, 0.01)
        nodata = 255

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

    monkeypatch.setattr(rasterio, "open", lambda *_args, **_kwargs: FakeDataset())
    # GeoTIFF source is UInt8 with masked pixels. Filling NaN before casting
    # raises: "Cannot convert fill_value nan to dtype uint8".
    raster = np.ma.array(
        [[1, 255], [3, 4]],
        mask=[[False, False], [False, True]],
        dtype=np.uint8,
    )
    # The dataset also declares a finite NoData sentinel; preview masking must
    # honor it even if the source mask does not mark that cell.
    transform = Affine(0.01, 0, -60.0, 0, -0.01, -29.9)
    mask_options = {}
    def fake_mask(*_args, **kwargs):
        mask_options.update(kwargs)
        return np.ma.array([raster]), transform
    monkeypatch.setattr(rasterio.mask, "mask", fake_mask)

    response = client.post("/api/territorial/gaez/analyze", json={
        "geometry": POLYGON,
        "mapset_code": "RES05-SIX",
        "crop": "MZE",
        "period": "HP0120",
        "climate_data_source": "AGERA5",
        "ssp": "HIST",
        "input_level": "LRLM",
    })

    assert response.status_code == 200
    payload = response.json()
    assert payload["success"] is True
    assert payload["map_overlay"]["image_data_url"].startswith("data:image/png;base64,")
    assert len(payload["map_overlay"]["bounds"]) == 2
    assert payload["map_overlay"]["width"] <= 512
    assert payload["map_overlay"]["height"] <= 512
    assert payload["license"].startswith("CC-BY-4.0")
    assert mask_options["all_touched"] is True
    assert "5 minutos de arco" in payload["spatial_resolution"]
    import base64
    from io import BytesIO
    from PIL import Image
    preview_bytes = base64.b64decode(payload["map_overlay"]["image_data_url"].split(",", 1)[1])
    preview = Image.open(BytesIO(preview_bytes)).convert("RGBA")
    assert preview.getpixel((1, 0))[3] == 0


def test_gaez_nodata_is_not_reported_as_zero_suitability(monkeypatch):
    import numpy as np
    import rasterio
    import rasterio.mask
    from rasterio import features
    from rasterio.windows import Window
    from affine import Affine
    from rasterio.crs import CRS

    monkeypatch.setattr(features, "geometry_window", lambda *_args, **_kwargs: Window(0, 0, 1, 1))
    record = {
        "MAPSET_CODE": "RES05-SIX", "PERIOD": "FP2140",
        "CLIMATE_DATA_SOURCE": "ENSEMBLE", "SSP": "SSP126",
        "CROP": "ALF", "INPUT": "HILM", "FILE_NAME": "alfalfa-future"
    }
    alternative = {
        **record, "PERIOD": "HP0120", "CLIMATE_DATA_SOURCE": "AgERA5",
        "SSP": "HIST", "INPUT": "HRLM", "FILE_NAME": "alfalfa-historical"
    }
    monkeypatch.setattr(territorial, "_gaez_catalog", lambda: [record, alternative])

    class FakeDataset:
        crs = CRS.from_epsg(4326)
        res = (0.0833333, 0.0833333)
        nodata = 0

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

    monkeypatch.setattr(rasterio, "open", lambda *_args, **_kwargs: FakeDataset())
    masked = np.ma.array([[0.0]], mask=[[True]])
    monkeypatch.setattr(
        rasterio.mask, "mask",
        lambda *_args, **_kwargs: (np.ma.array([masked]), Affine(0.0833333, 0, -60, 0, -0.0833333, -29.9))
    )

    response = client.post("/api/territorial/gaez/analyze", json={
        "geometry": POLYGON,
        "mapset_code": "RES05-SIX",
        "crop": "ALF",
        "period": "FP2140",
        "climate_data_source": "ENSEMBLE",
        "ssp": "SSP126",
        "input_level": "HILM",
    })

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "GAEZ_NO_VALID_PIXELS"
    assert "no significa aptitud cero" in detail["message"]
    assert detail["alternatives"][0]["period"] == "HP0120"

def test_gaez_rejects_self_intersecting_geometry_without_silent_repair():
    invalid_bowtie = {
        "type": "Polygon",
        "coordinates": [[
            [-60.0, -30.0], [-59.98, -29.98], [-60.0, -29.98],
            [-59.98, -30.0], [-60.0, -30.0]
        ]]
    }
    response = client.post("/api/territorial/gaez/analyze", json={
        "geometry": invalid_bowtie,
        "mapset_code": "RES05-SIX",
        "crop": "MZE",
        "period": "HP0120",
        "climate_data_source": "AgERA5",
        "ssp": "HIST",
        "input_level": "LRLM",
    })
    assert response.status_code == 422
    assert "no se modificó automáticamente" in response.json()["detail"]

def test_gaez_raster_urls_only_use_validated_catalog_path_segments():
    import pytest
    from fastapi import HTTPException

    valid = territorial._gaez_raster_url({
        "MAPSET_CODE": "RES05-SIX",
        "FILE_NAME": "maize",
    })
    assert valid == territorial.GAEZ_BASE_URL + "/RES05-SIX/maize.tif"

    for record in (
        {"MAPSET_CODE": "../private", "FILE_NAME": "maize"},
        {"MAPSET_CODE": "RES05-SIX", "FILE_NAME": "../../private.tif"},
        {"MAPSET_CODE": "RES05/SIX", "FILE_NAME": "maize"},
        {"MAPSET_CODE": "RES05-SIX", "FILE_NAME": "folder/maize"},
    ):
        with pytest.raises(HTTPException) as exc:
            territorial._gaez_raster_url(record)
        assert exc.value.status_code == 502

