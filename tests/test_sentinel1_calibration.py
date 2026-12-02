import numpy as np

from backend.sentinel1_calibration import (
    _calibrate_array,
    parse_calibration_lut,
    parse_noise_lut,
)


CALIBRATION_XML = b"""<calibration>
<calibrationVectorList>
  <calibrationVector><line>0</line><pixel>0 10</pixel><sigmaNought>2 2</sigmaNought></calibrationVector>
  <calibrationVector><line>10</line><pixel>0 10</pixel><sigmaNought>2 2</sigmaNought></calibrationVector>
</calibrationVectorList>
</calibration>"""

NOISE_XML = b"""<noise>
<noiseVectorList>
  <noiseVector><line>0</line><pixel>0 10</pixel><noiseLut>1 1</noiseLut></noiseVector>
  <noiseVector><line>10</line><pixel>0 10</pixel><noiseLut>1 1</noiseLut></noiseVector>
</noiseVectorList>
</noise>"""


def test_parse_esa_calibration_lut_and_interpolate():
    lut = parse_calibration_lut(CALIBRATION_XML)
    assert lut["values"].shape == (2, 2)
    assert np.allclose(lut["values"], 2.0)


def test_parse_legacy_noise_lut_schema():
    noise = parse_noise_lut(NOISE_XML)
    assert noise["values"].shape == (2, 2)
    assert noise["azimuth_blocks"] == []


def test_sigma0_formula_subtracts_noise_power_before_lut_calibration():
    calibration = parse_calibration_lut(CALIBRATION_XML)
    noise = parse_noise_lut(NOISE_XML)
    dn = np.asarray([3.0])
    sigma0, valid = _calibrate_array(
        dn, np.asarray([5.0]), np.asarray([5.0]), calibration, noise
    )
    # (DN^2 - noise) / A_sigma^2 = (9 - 1) / 4 = 2
    assert valid.tolist() == [True]
    assert np.allclose(sigma0, [2.0])


def test_parse_modern_noise_lut_with_azimuth_scaling():
    xml = b"""<noise>
    <noiseRangeVectorList>
      <noiseRangeVector><line>0</line><pixel>0 10</pixel><noiseRangeLut>2 2</noiseRangeLut></noiseRangeVector>
      <noiseRangeVector><line>10</line><pixel>0 10</pixel><noiseRangeLut>2 2</noiseRangeLut></noiseRangeVector>
    </noiseRangeVectorList>
    <noiseAzimuthVectorList>
      <noiseAzimuthVector>
        <firstAzimuthLine>0</firstAzimuthLine><lastAzimuthLine>10</lastAzimuthLine>
        <firstRangeSample>0</firstRangeSample><lastRangeSample>10</lastRangeSample>
        <line>0 10</line><noiseAzimuthLut>3 3</noiseAzimuthLut>
      </noiseAzimuthVector>
    </noiseAzimuthVectorList>
    </noise>"""
    noise = parse_noise_lut(xml)
    result = _calibrate_array(
        np.asarray([4.0]), np.asarray([5.0]), np.asarray([5.0]),
        parse_calibration_lut(CALIBRATION_XML), noise
    )[0]
    # (16 - (2 * 3)) / 2^2 = 2.5
    assert np.allclose(result, [2.5])

def test_sample_source_coordinates_uses_supported_rasterio_gcp_api():
    import pytest
    rasterio = pytest.importorskip("rasterio")
    from rasterio.control import GroundControlPoint
    from backend.sentinel1_calibration import _sample_source_coordinates

    gcps = [
        GroundControlPoint(row=0, col=0, x=10, y=20),
        GroundControlPoint(row=0, col=10, x=20, y=20),
        GroundControlPoint(row=10, col=0, x=10, y=10),
        GroundControlPoint(row=10, col=10, x=20, y=10),
    ]

    rows, cols = _sample_source_coordinates(
        gcps, np.asarray([15.0]), np.asarray([15.0]), "EPSG:4326"
    )

    assert rows.shape == (1,)
    assert cols.shape == (1,)
    assert np.allclose(rows, [5.0], atol=1e-5)
    assert np.allclose(cols, [5.0], atol=1e-5)

def test_sentinel1_does_not_claim_paired_samples_from_independent_polarisation_counts(monkeypatch):
    import backend.sentinel1_calibration as module

    def fake_process(_measurement, _calibration, _noise, _geometry, _region):
        return {
            "sigma0_mean_sigma0": 0.1,
            "sigma0_mean_db": -10.0,
            "sigma0SampleCount": 100 if _measurement == "vv" else 60,
            "noiseRemovalApplied": False,
            "noiseWarning": None,
        }

    monkeypatch.setattr(module, "_process_polarisation", fake_process)
    result = module.process_sentinel1_grd(
        "vv", "vh", "cal-vv", "cal-vh", None, None, object()
    )

    assert result["vvSampleCount"] == 100
    assert result["vhSampleCount"] == 60
    assert result["pairedSampleCount"] is None
    assert "sampleCount" not in result



def test_sample_source_coordinates_reprojects_to_gcp_crs():
    import pytest
    pytest.importorskip("rasterio")
    from pyproj import Transformer
    from rasterio.control import GroundControlPoint
    from backend.sentinel1_calibration import _sample_source_coordinates

    to_mercator = Transformer.from_crs("EPSG:4326", "EPSG:3857", always_xy=True)
    gcp_coords = [
        (0, 0, 10, 20),
        (0, 10, 20, 20),
        (10, 0, 10, 10),
        (10, 10, 20, 10),
    ]
    gcps = []
    for row, col, lon, lat in gcp_coords:
        x, y = to_mercator.transform(lon, lat)
        gcps.append(GroundControlPoint(row=row, col=col, x=x, y=y))

    rows, cols = _sample_source_coordinates(
        gcps, np.asarray([15.0]), np.asarray([15.0]), "EPSG:3857"
    )
    # Geographic-to-Mercator curvature makes the projected midpoint slightly
    # asymmetric in row space; the expected source coordinate is about 5.06.
    assert 5.05 < rows[0] < 5.07
    assert np.allclose(cols, [5.0], atol=0.01)


def test_sample_source_coordinates_requires_gcp_crs():
    import pytest
    pytest.importorskip("rasterio")
    from rasterio.control import GroundControlPoint
    from backend.sentinel1_calibration import _sample_source_coordinates

    gcps = [GroundControlPoint(row=0, col=0, x=0, y=0)]
    with pytest.raises(ValueError, match="no declara CRS"):
        _sample_source_coordinates(gcps, np.asarray([0.0]), np.asarray([0.0]), None)



def test_calibration_lut_rejects_non_monotonic_pixel_grid():
    xml = b"""<calibration>
    <calibrationVectorList>
      <calibrationVector><line>0</line><pixel>0 0</pixel><sigmaNought>2 2</sigmaNought></calibrationVector>
      <calibrationVector><line>10</line><pixel>0 0</pixel><sigmaNought>2 2</sigmaNought></calibrationVector>
    </calibrationVectorList></calibration>"""
    import pytest
    with pytest.raises(ValueError, match="monótona"):
        parse_calibration_lut(xml)


def test_noise_lut_rejects_non_finite_or_non_monotonic_grid():
    xml = b"""<noise>
    <noiseVectorList>
      <noiseVector><line>0</line><pixel>0 0</pixel><noiseLut>1 1</noiseLut></noiseVector>
      <noiseVector><line>10</line><pixel>0 0</pixel><noiseLut>1 1</noiseLut></noiseVector>
    </noiseVectorList></noise>"""
    import pytest
    with pytest.raises(ValueError, match="monótona"):
        parse_noise_lut(xml)



def test_sentinel1_assets_reject_http_and_local_file_schemes():
    import pytest
    from backend.sentinel1_calibration import _raster_path, _fetch_annotation

    with pytest.raises(ValueError, match="HTTPS o S3"):
        _raster_path("file:///etc/passwd")
    with pytest.raises(ValueError, match="HTTPS o S3"):
        _raster_path("http://example.test/measurement.tif")
    with pytest.raises(ValueError, match="HTTPS o S3"):
        _fetch_annotation("http://example.test/calibration.xml")



def test_sentinel1_assets_are_restricted_to_the_authorized_public_bucket():
    import pytest
    from backend.sentinel1_calibration import _raster_path, _fetch_annotation

    allowed = "https://sentinel-s1-l1c.s3.eu-central-1.amazonaws.com/path/measurement.tif"
    assert _raster_path(allowed) == allowed
    with pytest.raises(ValueError, match="HTTPS o S3"):
        _raster_path("https://example.test/measurement.tif")
    with pytest.raises(ValueError, match="bucket Sentinel-1 autorizado"):
        _fetch_annotation("s3://unrelated-bucket/annotation.xml")

    rejected = [
        "https://user@sentinel-s1-l1c.s3.eu-central-1.amazonaws.com/path/measurement.tif",
        "https://user:secret@sentinel-s1-l1c.s3.eu-central-1.amazonaws.com/path/measurement.tif",
        "https://sentinel-s1-l1c.s3.eu-central-1.amazonaws.com:8443/path/measurement.tif",
    ]
    for href in rejected:
        with pytest.raises(ValueError, match="HTTPS o S3"):
            _raster_path(href)
        with pytest.raises(ValueError, match="HTTPS o S3"):
            _fetch_annotation(href)
