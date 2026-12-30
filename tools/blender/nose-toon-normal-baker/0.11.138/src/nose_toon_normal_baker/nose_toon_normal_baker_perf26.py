"""Bulk ROI cache updates preserving the legacy sampling and shadow result."""
import sys
import numpy as np

REFERENCES = {}


def write_cached_normal_roi(sample, target_width, target_x, target_y, width, height, rgba, normals, alpha):
    if width <= 0 or height <= 0:
        return
    targets = (sample['rgba'], sample['normals'], sample['alpha'])
    if all(isinstance(value, np.ndarray) and value.flags.c_contiguous for value in targets):
        # Views write straight into the existing cache; no full-image conversion.
        targets[0].reshape(-1, target_width, 4)[target_y:target_y + height, target_x:target_x + width] = np.asarray(rgba).reshape(height, width, 4)
        targets[1].reshape(-1, target_width, 3)[target_y:target_y + height, target_x:target_x + width] = np.asarray(normals).reshape(height, width, 3)
        targets[2].reshape(-1, target_width)[target_y:target_y + height, target_x:target_x + width] = np.asarray(alpha).reshape(height, width)
        return
    # List and strided-array fallback still reduces Python work to one call per row.
    for row in range(height):
        source_start = row * width
        target_start = (target_y + row) * target_width + target_x
        targets[0][target_start * 4:(target_start + width) * 4] = rgba[source_start * 4:(source_start + width) * 4]
        targets[1][target_start:target_start + width] = normals[source_start:source_start + width]
        targets[2][target_start:target_start + width] = alpha[source_start:source_start + width]


def write_cached_alpha_roi(sample, target_width, target_x, target_y, width, height, alpha):
    if width <= 0 or height <= 0:
        return
    if isinstance(sample, np.ndarray) and sample.flags.c_contiguous:
        sample.reshape(-1, target_width)[target_y:target_y + height, target_x:target_x + width] = np.asarray(alpha).reshape(height, width)
        return
    for row in range(height):
        source_start = row * width
        target_start = (target_y + row) * target_width + target_x
        sample[target_start:target_start + width] = alpha[source_start:source_start + width]


def _sample_axis(source_size, target_size, start, length):
    coordinate = np.clip((np.arange(start, start + length, dtype=np.float64) + .5) * source_size / target_size - .5, 0., source_size - 1.)
    low = np.floor(coordinate).astype(np.intp)
    return low, np.minimum(low + 1, source_size - 1), coordinate - low


def resample_cached_alpha_roi(entry, target_width, target_height, target_x, target_y, width, height):
    if width <= 0 or height <= 0:
        return []
    source_width, source_height = entry['size']
    source = np.asarray(entry['rgba']).reshape(source_height, source_width, 4)
    x0, x1, tx = _sample_axis(source_width, target_width, target_x, width)
    y0, y1, ty = _sample_axis(source_height, target_height, target_y, height)
    # Gather only the contributing alpha values, retaining Python float precision.
    terms = (
        source[y0[:, None], x0, 3].astype(np.float64) * ((1. - tx[None, :]) * (1. - ty[:, None])),
        source[y0[:, None], x1, 3].astype(np.float64) * (tx[None, :] * (1. - ty[:, None])),
        source[y1[:, None], x0, 3].astype(np.float64) * ((1. - tx[None, :]) * ty[:, None]),
        source[y1[:, None], x1, 3].astype(np.float64) * (tx[None, :] * ty[:, None]),
    )
    result = terms[0].copy()
    if sys.version_info >= (3, 12):
        # Python 3.12+ sum uses a compensated sum. Match its rounding too.
        correction = np.zeros_like(result)
        for term in terms[1:]:
            combined = result + term
            correction += np.where(np.abs(result) >= np.abs(term), (result - combined) + term, (term - combined) + result)
            result = combined
        result = np.where((correction != 0.) & np.isfinite(correction), result + correction, result)
    else:
        for term in terms[1:]:
            result += term
    return result.reshape(-1).tolist()


def install(host):
    for name, replacement in (
        ('_normal_detail_write_cached_normal_roi', write_cached_normal_roi),
        ('_normal_detail_write_cached_alpha_roi', write_cached_alpha_roi),
        ('_normal_detail_resample_cached_alpha_roi', resample_cached_alpha_roi),
    ):
        original = getattr(host, name)
        if original is replacement:
            continue
        REFERENCES[name] = original
        setattr(host, name, replacement)

