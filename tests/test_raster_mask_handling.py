import numpy as np

from backend.main import _masked_array_to_float32
from backend.sentinel1_calibration import _calibrate_array, parse_calibration_lut


def test_masked_uint16_is_converted_without_nan_fill_cast_error():
    source = np.ma.array(
        np.array([[1200, 2400], [3600, 4800]], dtype=np.uint16),
        mask=np.array([[False, True], [False, False]]),
    )

    result = _masked_array_to_float32(source)

    assert result.dtype == np.float32
    assert result[0, 0] == 1200.0
    assert np.isnan(result[0, 1])
    assert result[1, 0] == 3600.0


def test_unmasked_uint16_is_preserved_as_float32():
    source = np.array([[100, 200]], dtype=np.uint16)

    result = _masked_array_to_float32(source)

    assert result.dtype == np.float32
    np.testing.assert_array_equal(result, np.array([[100.0, 200.0]], dtype=np.float32))



def test_sentinel1_calibration_lut_produces_sigma0_and_rejects_zero_dn():
    xml = b"""<calibration>
      <calibrationVector><line>0</line><pixel>0 100</pixel><sigmaNought>2 2</sigmaNought></calibrationVector>
      <calibrationVector><line>100</line><pixel>0 100</pixel><sigmaNought>2 2</sigmaNought></calibrationVector>
    </calibration>"""
    lut = parse_calibration_lut(xml)
    sigma0, valid = _calibrate_array(
        np.array([10.0, 0.0, 20.0]),
        np.array([50.0, 50.0, 50.0]),
        np.array([50.0, 50.0, 50.0]),
        lut,
        None,
    )

    assert valid.tolist() == [True, False, True]
    np.testing.assert_allclose(sigma0[[0, 2]], np.array([25.0, 100.0]))
    assert np.isnan(sigma0[1])
