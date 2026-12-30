"""Reference-model skin correspondence for a multi-image shadow atlas.

Images are sampled through the reference mesh's *loop* UVs.  The geometry,
registration, projection chart and masks contain no Blender datablocks, so a
temporary FBX import is completely disposable.  UVs use a top-left origin.
"""
import hashlib
import os
import re
import numpy as np
from . import nose_toon_normal_baker_face_initialize as face

NAMES = ('left_eye', 'right_eye', 'nose', 'mouth')
_SOURCE_CACHE = {}


def cache_key(options=None):
    options = options or {}
    path = str(options.get('source_path', '')).strip()
    if not path:
        raise ValueError('模型图集模式需要提供与 SDF 图片对应的源脸部 FBX。')
    try:
        import bpy
        path = bpy.path.abspath(path)
    except ImportError:
        path = os.path.expanduser(path)
    path = os.path.abspath(path)
    if not os.path.isfile(path) or os.path.splitext(path)[1].lower() != '.fbx':
        raise ValueError('源模型必须是存在的 FBX 文件：' + path)
    stat = os.stat(path)
    digest = hashlib.sha256()
    with open(path, 'rb') as stream:
        for chunk in iter(lambda: stream.read(1048576), b''):
            digest.update(chunk)
    return ('SOURCE_MODEL_SKIN_UV_V117', os.path.normcase(path), stat.st_size,
            stat.st_mtime_ns, str(options.get('source_uv', '')).strip(),
            str(options.get('source_object', '')).strip(), digest.hexdigest(),
            int(np.clip(options.get('source_chart_resolution', 1024), 256, 2048)))


def _frame(resolved):
    f = resolved['frame']
    basis = np.column_stack((face._unit(np.cross(f['up'], f['forward'])),
                             face._unit(f['up']), face._unit(f['forward'])))
    scale = float(f['eye_distance'])
    if scale <= 1.e-10 or not np.isfinite(basis).all():
        raise ValueError('脸部校准尺寸或方向无效。')
    return basis, np.asarray(f['origin'], float), scale


def _coords(values, resolved):
    basis, origin, scale = _frame(resolved)
    return (np.asarray(values, np.float64)-origin) @ basis/scale


def _geometry(obj, resolved, uv_name=None):
    mesh = obj.data
    mesh.calc_loop_triangles()
    vertices = np.empty((len(mesh.vertices), 3), np.float64)
    mesh.vertices.foreach_get('co', vertices.ravel())
    triangles = np.asarray([t.vertices[:] for t in mesh.loop_triangles], np.int32)
    if not len(triangles) or not np.isfinite(vertices).all():
        raise ValueError('源或目标模型没有有效三角形表面。')
    raw = resolved.get('landmarks') or {}
    if any(k not in raw for k in ('eye_a', 'eye_b', 'nose_tip', 'mouth')):
        raise ValueError('脸部缺少可靠的双眼、鼻尖和嘴部几何校准。')
    lm = {k: _coords([raw[k]], resolved)[0] for k in ('eye_a', 'eye_b', 'nose_tip', 'mouth')}
    lm['left_eye'], lm['right_eye'] = sorted((lm.pop('eye_a'), lm.pop('eye_b')), key=lambda p: p[0])
    lm['nose'] = lm.pop('nose_tip')
    result = dict(coords=_coords(vertices, resolved), triangles=triangles,
                  landmarks=lm, vertex_weight=np.asarray(resolved['front_surface']['vertex_weight'], float).copy(),
                  top=float(resolved['front_surface']['top']),
                  confidence=float(resolved.get('confidence', 0)), object_name=obj.name,
                  material_indices=np.asarray([t.material_index for t in mesh.loop_triangles], np.int32),
                  registration=dict(method=resolved.get('method', ''), confidence=float(resolved.get('confidence', 0)),
                                    frame={k: np.asarray(v).tolist() for k, v in resolved['frame'].items()},
                                    landmarks={k: np.asarray(v).tolist() for k, v in raw.items()}))
    if uv_name is not None:
        layer = mesh.uv_layers.get(uv_name)
        if layer is None:
            raise ValueError('源模型不存在指定 UV：' + str(uv_name))
        uv = np.empty((len(mesh.loops), 2), np.float64)
        layer.data.foreach_get('uv', uv.ravel())
        loops = np.asarray([t.loops[:] for t in mesh.loop_triangles], np.int32)
        uv = uv[loops].copy()
        uv[:, :, 1] = 1.-uv[:, :, 1]
        if not np.isfinite(uv).all():
            raise ValueError('源 UV 包含无效数值。')
        result.update(uv=uv, uv_name=uv_name)
    return result


def _nose_component(geometry, material=False):
    """Geometric seam welding is eligibility only; loop UVs stay separate."""
    coords, triangles = geometry['coords'], geometry['triangles']
    _, labels = np.unique(np.rint(coords*1.e6).astype(np.int64), axis=0, return_inverse=True)
    parent = np.arange(int(labels.max())+1)
    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for a, b, c in labels[triangles]:
        a, b, c = root(a), root(b), root(c)
        parent[b], parent[c] = a, a
    near = int(np.argmin(np.sum((coords-geometry['landmarks']['nose'])**2, axis=1)))
    owner = root(labels[near])
    roots = np.asarray([root(i) for i in labels])
    result = np.all(roots[triangles] == owner, axis=1)
    if material:
        materials = geometry['material_indices']
        at_nose = np.any(triangles == near, axis=1)
        if not np.any(at_nose):
            raise ValueError('鼻尖没有可用皮肤三角形。')
        skin_material = int(np.bincount(materials[at_nose]).argmax())
        # Connected lash/brow cards can touch skin yet use an unrelated island.
        result &= materials == skin_material
        geometry['skin_material'] = skin_material
    return result


def _profile(geometry, component):
    p, lm = geometry['coords'], geometry['landmarks']
    eligible = np.zeros(len(p), bool)
    eligible[geometry['triangles'][component].ravel()] = True
    bottom_limit = max(-1.8, float(lm['mouth'][1])-.65)
    top_limit = float(min(geometry['top'], p[eligible, 1].max()))
    valid = eligible & (geometry['vertex_weight'] > .5) & (p[:, 1] > bottom_limit) & (p[:, 1] < top_limit)
    if np.count_nonzero(valid) < 12:
        raise ValueError('脸部皮肤轮廓不足，无法建立源模型与目标模型的对应。')
    bottom = max(bottom_limit, float(p[valid, 1].min()))
    top = min(top_limit, float(p[valid, 1].max()))
    rows = np.linspace(bottom, top, 128)
    width = np.full(len(rows), np.nan)
    for i, y in enumerate(rows):
        select = valid & (abs(p[:, 1]-y) < .075)
        if np.count_nonzero(select) >= 3:
            # The connected Head mesh can contain ears, hair cards and jaw
            # undersides.  They are valid mesh connectivity but are detached
            # from the authored face shadow silhouette.  A robust inner
            # quantile keeps the cheek contour while rejecting those outliers.
            width[i] = np.quantile(abs(p[select, 0]), .92)
    good = np.isfinite(width)
    if np.count_nonzero(good) < 4:
        raise ValueError('脸部轮廓没有足够的连续截面。')
    width = np.interp(rows, rows[good], width[good])
    width = np.convolve(np.pad(width, (2, 2), mode='edge'), np.ones(5)/5, mode='valid')
    return dict(rows=rows, width=np.maximum(width, .15), bottom=bottom, top=top, landmarks=lm)


def _surface(source, resolution=1024):
    component = _nose_component(source, material=True)
    profile = _profile(source, component)
    p = source['coords'][source['triangles']]
    uv = source['uv']
    area = np.cross(p[:, 1]-p[:, 0], p[:, 2]-p[:, 0])[:, 2]
    delta1, delta2 = uv[:, 1]-uv[:, 0], uv[:, 2]-uv[:, 0]
    uv_area = delta1[:, 0]*delta2[:, 1]-delta1[:, 1]*delta2[:, 0]
    valid = component & (source['vertex_weight'][source['triangles']].mean(axis=1) > .4)
    valid &= (abs(area) > 1.e-10) & (abs(uv_area) > 1.e-12)
    valid &= (p[:, :, 1].max(axis=1) >= profile['bottom']) & (p[:, :, 1].min(axis=1) <= profile['top'])
    nose = source['landmarks']['nose']
    distance = np.sum((p.mean(axis=1)-nose)**2, axis=1)
    near = np.flatnonzero(component)[np.argsort(distance[component])[:24]]
    winding = 1. if np.sum(area[near]) >= 0 else -1.
    # The connected skin material may include an inward-facing mouth cavity.
    # Determine winding near the nose rather than assuming object handedness.
    valid &= area*winding > 1.e-10
    # An atlas is a single image tile. Never wrap a brow/eye island from U > 1
    # back over skin, and never stretch the UV bounds to fit the image.
    in_tile = np.all((uv >= -1.e-6) & (uv <= 1.+1.e-6), axis=(1, 2))
    if np.count_nonzero(valid & in_tile) < 8:
        raise ValueError('源 UV 在 0 到 1 图像范围内没有完整的前脸皮肤；请选择 SDF 对应 UV。')
    total = float(np.sum(abs(area[valid])))
    coverage = float(np.sum(abs(area[valid & in_tile])))/max(total, 1.e-20)
    if coverage < .8:
        raise ValueError('源脸部皮肤大部分位于图像范围外；当前图集不支持该 UV 的 UDIM 或平铺布局。')
    valid &= in_tile
    # Apply the same continuous anatomical band used for the profile to the
    # source triangles.  Without this second gate, disconnected ear/side UV
    # islands enter the SDF map and reappear as small shadow fragments.
    tri_y=p[:,:,1].mean(axis=1)
    tri_width=np.interp(tri_y,profile['rows'],profile['width'])
    valid &= np.max(np.abs(p[:,:,0]),axis=1) <= tri_width*1.12
    ids = np.flatnonzero(valid)
    raster = _rasterize(p[valid], resolution)
    sampling = dict(raster=raster, source_uv_triangles=uv[valid])
    visible = np.zeros(len(ids), bool)
    # Only visible skin supplies an atlas region. Same-material teeth, inner
    # mouth and rear folds can be connected to the nose but belong to other UV
    # islands. Seven interior probes retain partly visible silhouette faces.
    probes = ((1/3, 1/3, 1/3), (.8, .1, .1), (.1, .8, .1), (.1, .1, .8),
              (.45, .45, .1), (.45, .1, .45), (.1, .45, .45))
    for bary in probes:
        xy = np.einsum('j,ijk->ik', bary, p[valid, :, :2])
        expected = np.einsum('j,ijk->ik', bary, uv[valid])
        actual = _sample_source(xy, sampling)
        visible |= np.linalg.norm(actual-expected, axis=1) < 1.e-4
    valid[ids[~visible]] = False
    if np.count_nonzero(valid) < 8:
        raise ValueError('源模型没有可见的前脸皮肤 UV。')
    source['raster'] = _rasterize(p[valid], resolution)
    return profile, valid


def _rasterize(points, resolution=1024):
    lo = points.min(axis=(0, 1))[:2]-.003
    hi = points.max(axis=(0, 1))[:2]+.003
    step = (hi-lo)/(resolution-1)
    owner = np.full((resolution, resolution), -1, np.int32)
    depth = np.full(owner.shape, -np.inf, np.float32)
    cell_pixels, cell_triangles = [], []
    for index, p in enumerate(points):
        pixel = (p[:, :2]-lo)/step
        lower = np.maximum(np.floor(pixel.min(axis=0)-.75).astype(int), 0)
        upper = np.minimum(np.ceil(pixel.max(axis=0)+.75).astype(int), resolution-1)
        if np.any(lower > upper):
            continue
        xx, yy = np.meshgrid(np.arange(lower[0], upper[0]+1), np.arange(lower[1], upper[1]+1))
        a, b, c = pixel
        det = (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
        if abs(det) < 1.e-10:
            continue
        w1 = ((xx-a[0])*(c[1]-a[1])-(yy-a[1])*(c[0]-a[0]))/det
        w2 = ((b[0]-a[0])*(yy-a[1])-(b[1]-a[1])*(xx-a[0]))/det
        bary = np.stack((1-w1-w2, w1, w2), axis=-1)
        lengths = np.array((np.linalg.norm(c-b), np.linalg.norm(c-a), np.linalg.norm(b-a)))
        inside = np.all(bary >= -.75*lengths/max(abs(det), 1.e-10), axis=-1)
        # CSR candidates cover the entire pixel cell, not only its corners.
        # A tiny foreground triangle can lie inside a cell without winning
        # any raster corner. Keeping every intersecting candidate avoids that
        # rare but severe UV jump on eyelids and overlapping lip triangles.
        cw1 = ((xx+.5-a[0])*(c[1]-a[1])-(yy+.5-a[1])*(c[0]-a[0]))/det
        cw2 = ((b[0]-a[0])*(yy+.5-a[1])-(b[1]-a[1])*(xx+.5-a[0]))/det
        cbary = np.stack((1-cw1-cw2, cw1, cw2), axis=-1)
        intersects = np.all(cbary >= -.708*lengths/max(abs(det), 1.e-10), axis=-1)
        cells = (yy[intersects]*resolution+xx[intersects]).astype(np.int32)
        cell_pixels.append(cells)
        cell_triangles.append(np.full(len(cells), index, np.int32))
        z = bary @ p[:, 2]-np.where(np.min(bary, axis=-1) >= -1.e-8, 0., 10.)
        take = inside & (z > depth[yy, xx])
        depth[yy[take], xx[take]] = z[take]
        owner[yy[take], xx[take]] = index
    _, welded = np.unique(np.rint(points.reshape(-1, 3)*1.e6).astype(np.int64), axis=0, return_inverse=True)
    welded = welded.reshape(-1, 3)
    neighbors = np.full((len(points), 3), -1, np.int32)
    edges = {}
    for index, row in enumerate(welded):
        for edge, (a, b) in enumerate(((1, 2), (2, 0), (0, 1))):
            key = tuple(sorted((int(row[a]), int(row[b]))))
            if key in edges:
                other, side = edges[key]
                neighbors[index, edge], neighbors[other, side] = other, index
            else:
                edges[key] = index, edge
    pixels = np.concatenate(cell_pixels)
    indices = np.concatenate(cell_triangles)
    order = np.argsort(pixels, kind='stable')
    counts = np.bincount(pixels, minlength=resolution*resolution)
    offsets = np.empty(resolution*resolution+1, np.int32)
    offsets[0] = 0
    np.cumsum(counts, out=offsets[1:])
    return dict(owner=owner, lo=lo, hi=hi, step=step, triangles=points.copy(), neighbors=neighbors,
                cell_offsets=offsets, cell_triangles=indices[order])


def _sample_source(xy, mapping, with_surface=False):
    raster = mapping['raster']
    owner, points, uv = raster['owner'], raster['triangles'], mapping['source_uv_triangles']
    result = np.full((len(xy), 2), -1., np.float32)
    surface_depth = np.full(len(xy), -np.inf, np.float64)
    surface_owner = np.full(len(xy), -1, np.int32)
    pixel = (xy-raster['lo'])/raster['step']
    inside = np.isfinite(pixel).all(axis=1) & np.all(pixel >= 0, axis=1) & np.all(pixel <= np.array(owner.shape[::-1])-1, axis=1)
    rows = np.flatnonzero(inside)
    if not len(rows):
        return (result, surface_depth, surface_owner) if with_surface else result
    q = xy[rows]
    f = np.floor(pixel[rows]).astype(np.int32)
    best = np.full(len(rows), -np.inf)
    chosen = np.full((len(rows), 2), -1., np.float64)
    chosen_depth = np.full(len(rows), -np.inf, np.float64)
    chosen_owner = np.full(len(rows), -1, np.int32)
    interior = np.zeros(len(rows), bool)
    def evaluate(ids, indices):
        found = ids >= 0
        if not np.any(found):
            return
        at, ids = indices[found], ids[found]
        p = points[ids]
        a, b, c = p[:, 0, :2], p[:, 1, :2], p[:, 2, :2]
        ab, ac, delta = b-a, c-a, q[at]-a
        det = ab[:, 0]*ac[:, 1]-ab[:, 1]*ac[:, 0]
        w1 = (delta[:, 0]*ac[:, 1]-delta[:, 1]*ac[:, 0])/det
        w2 = (ab[:, 0]*delta[:, 1]-ab[:, 1]*delta[:, 0])/det
        bary = np.column_stack((1-w1-w2, w1, w2))
        clipped = np.maximum(bary, 0)
        clipped /= np.maximum(clipped.sum(axis=1, keepdims=True), 1.e-20)
        distance = np.linalg.norm(np.einsum('ij,ijk->ik', clipped, p[:, :, :2])-q[at], axis=1)
        exact = np.min(bary, axis=1) >= -1.e-7
        score = np.einsum('ij,ij->i', clipped, p[:, :, 2])-np.where(exact, 0., 10.+distance)
        keep = (distance <= np.linalg.norm(raster['step'])*.8) & (score > best[at])
        take = at[keep]
        # Interpolate UV within ONE loop triangle only. Raster owners or UV
        # values from adjacent triangles are never linearly blended at a seam.
        chosen[take] = np.einsum('ij,ijk->ik', clipped[keep], uv[ids[keep]])
        chosen_depth[take] = np.einsum('ij,ij->i', clipped[keep], p[keep, :, 2])
        chosen_owner[take] = ids[keep]
        best[take], interior[take] = score[keep], exact[keep]
    indices = np.arange(len(rows))
    candidates = []
    if 'cell_offsets' in raster:
        cells = f[:, 1]*owner.shape[1]+f[:, 0]
        offsets = raster['cell_offsets']
        starts = offsets[cells]
        counts = offsets[cells+1]-starts
        for level in range(int(counts.max(initial=0))):
            subset = np.flatnonzero(counts > level)
            evaluate(raster['cell_triangles'][starts[subset]+level], subset)
    else:
        for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1)):
            ix = np.clip(f[:, 0]+dx, 0, owner.shape[1]-1)
            iy = np.clip(f[:, 1]+dy, 0, owner.shape[0]-1)
            ids = owner[iy, ix]
            candidates.append(ids)
            evaluate(ids, indices)
    unresolved = np.flatnonzero(~interior)
    if len(unresolved):
        for ids in candidates:
            base = ids[unresolved]
            valid = base >= 0
            subset = unresolved[valid]
            for side in range(3):
                evaluate(raster['neighbors'][base[valid], side], subset)
    ok = np.isfinite(best) & np.all((chosen >= 0) & (chosen <= 1), axis=1)
    result[rows[ok]] = chosen[ok]
    surface_depth[rows[ok]] = chosen_depth[ok]
    surface_owner[rows[ok]] = chosen_owner[ok]
    return (result, surface_depth, surface_owner) if with_surface else result


def _target_surface(target, profile, resolution=1024):
    """Eligible outward skin and its actual front projection, independent of UV.

    A connected head may also contain the inside of eyelids, lips, ears and
    mouth. Connectivity and the broad head-section weight alone do not make
    those layers observations of the front face. Keep partially visible
    triangles, then test every fitted point against this geometric depth.
    Material boundaries are deliberately retained: lips and skin may use
    different materials while belonging to the same anatomical shell.
    """
    component = _nose_component(target)
    p = target['coords'][target['triangles']]
    area = np.cross(p[:, 1]-p[:, 0], p[:, 2]-p[:, 0])[:, 2]
    # Other components are occluders too (for example a separate eyeball).
    # They never become donors, but must not let skin behind them receive
    # that foreground position's SDF evidence.
    possible = target['vertex_weight'][target['triangles']].mean(axis=1) > .001
    possible &= (abs(area) > 1.e-10)
    possible &= (p[:, :, 1].max(axis=1) >= profile['bottom']) & (p[:, :, 1].min(axis=1) <= profile['top'])
    if np.count_nonzero(possible) < 8:
        raise ValueError('目标模型没有足够的前脸表面，无法验证图集采样深度。')
    distance = np.sum((p.mean(axis=1)-target['landmarks']['nose'])**2, axis=1)
    near = np.flatnonzero(component)[np.argsort(distance[component])[:24]]
    winding = 1. if np.sum(area[near]) >= 0 else -1.
    outward = possible & component & (area*winding > 1.e-10)
    ids = np.flatnonzero(possible)
    raster = _rasterize(p[possible], resolution)
    # The existing exact triangle sampler also returns depth/owner. These
    # harmless constant coordinates avoid inventing a target UV dependency.
    sampling = dict(raster=raster, source_uv_triangles=np.full((len(ids), 3, 2), .5))
    visible = np.zeros(len(p), bool)
    probes = ((1/3, 1/3, 1/3), (.8, .1, .1), (.1, .8, .1), (.1, .1, .8),
              (.45, .45, .1), (.45, .1, .45), (.1, .45, .45))
    selected = np.flatnonzero(outward)
    for bary in probes:
        q = np.einsum('j,ijk->ik', bary, p[selected])
        _, depth, owner = _sample_source(q[:, :2], sampling, with_surface=True)
        visible[selected] |= (owner >= 0) & (abs(depth-q[:, 2]) <= 1.e-4)
    # No whole-triangle removal on the basis of a sparse visibility probe:
    # even a tiny visible tip of a large triangle is valid. The point-level
    # depth test is authoritative; probes are retained as auditable evidence.
    tri_y=p[:,:,1].mean(axis=1)
    tri_width=np.interp(tri_y,profile['rows'],profile['width'])
    outward &= np.max(np.abs(p[:,:,0]),axis=1) <= tri_width*1.12
    return outward, sampling, dict(component_triangles=int(component.sum()),
        outward_triangles=int(outward.sum()), probed_visible_triangles=int(visible.sum()),
        method='NOSE_CONNECTED_OUTWARD_SURFACE_WITH_PER_POINT_FRONT_DEPTH',
        depth_tolerance=.002)


def target_surface_valid(coords, mapping):
    """Reject deeper overlapping target layers without cropping image regions."""
    values = np.asarray(coords, np.float64)
    if 'target_sampling' not in mapping:
        return np.isfinite(values).all(axis=1)
    _, depth, owner = _sample_source(values[:, :2], mapping['target_sampling'], with_surface=True)
    return ((owner >= 0) & np.isfinite(values).all(axis=1)
            & (abs(values[:, 2]-depth) <= mapping['target_surface_evidence']['depth_tolerance']))


def _anchor_uv(point, mapping):
    uv = _sample_source(np.asarray([point[:2]]), mapping)[0]
    if np.all(uv >= 0):
        return uv.astype(float)
    # Eye/mouth centres can be genuine holes. A local affine fit of the
    # surrounding skin chart labels that centre for the overlay; it never
    # fills the hole in the sampling mask or supplies shadow constraints.
    p = mapping['raster']['triangles'][:, :, :2]
    centers = p.mean(axis=1)
    distance = np.linalg.norm(centers-point[:2], axis=1)
    ids = np.argsort(distance)[:24]
    if not len(ids) or distance[ids[0]] > .4:
        raise ValueError('源模型的眼鼻嘴附近没有对应皮肤 UV，请检查源模型和 UV。')
    uvcenters = mapping['source_uv_triangles'][ids].mean(axis=1)
    nearuv = uvcenters[0]
    ids = ids[np.linalg.norm(uvcenters-nearuv, axis=1) < .18]
    positions = np.column_stack((p[ids].reshape(-1, 2), np.ones(len(ids)*3)))
    values = mapping['source_uv_triangles'][ids].reshape(-1, 2)
    coeff = np.linalg.lstsq(positions, values, rcond=None)[0]
    uv = np.r_[point[:2], 1.] @ coeff
    if not np.isfinite(uv).all() or np.any(uv < 0) or np.any(uv > 1):
        raise ValueError('源模型对应点落在图像范围外，请检查源 UV。')
    return uv


def _uv_mask(uv_triangles, shape):
    h, w = map(int, shape)
    mask = np.zeros((h, w), bool)
    scale = np.array((w-1, h-1), float)
    for uv in uv_triangles:
        a, b, c = uv*scale
        lower = np.maximum(np.floor(np.min((a, b, c), axis=0)).astype(int), 0)
        upper = np.minimum(np.ceil(np.max((a, b, c), axis=0)).astype(int), (w-1, h-1))
        if np.any(lower > upper):
            continue
        det = (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
        if abs(det) < 1.e-10:
            continue
        xx, yy = np.meshgrid(np.arange(lower[0], upper[0]+1), np.arange(lower[1], upper[1]+1))
        one = ((xx-a[0])*(c[1]-a[1])-(yy-a[1])*(c[0]-a[0]))/det
        two = ((b[0]-a[0])*(yy-a[1])-(b[1]-a[1])*(xx-a[0]))/det
        inside = (one >= -1.e-7) & (two >= -1.e-7) & (one+two <= 1.+1.e-7)
        mask[yy[inside], xx[inside]] = True
    if not np.any(mask):
        raise ValueError('源脸部 UV 在 SDF 图像中没有有效皮肤区域。')
    return mask


def _keep_main_uv_components(mask, seeds=(), *, factor=4, keep_ratio=.35):
    """Keep authored face UV charts, dropping ear/card islands."""
    value=np.asarray(mask,bool);h,w=value.shape;step=max(1,int(factor))
    hh,ww=h//step,w//step
    # Majority pooling breaks one-pixel UV bridges that otherwise connect an
    # ear/card island to the main face chart.
    coarse=value[:hh*step,:ww*step].reshape(hh,step,ww,step).mean(axis=(1,3))>.5
    # Label an opened copy so a one-pixel raster bridge cannot join an ear
    # island to the main face. The final mask is dilated back to its boundary.
    opened=coarse.copy();opened[1:-1,1:-1] &= (
        coarse[:-2,:-2]&coarse[:-2,1:-1]&coarse[:-2,2:]&
        coarse[1:-1,:-2]&coarse[1:-1,2:]&
        coarse[2:,:-2]&coarse[2:,1:-1]&coarse[2:,2:])
    seen=np.zeros_like(opened,bool);components=[]
    for y,x in zip(*np.where(opened)):
        if seen[y,x]:continue
        stack=[(int(y),int(x))];seen[y,x]=True;component=[]
        while stack:
            yy,xx=stack.pop();component.append((yy,xx))
            for dy,dx in ((1,0),(-1,0),(0,1),(0,-1)):
                ny,nx=yy+dy,xx+dx
                if 0<=ny<hh and 0<=nx<ww and opened[ny,nx] and not seen[ny,nx]:
                    seen[ny,nx]=True;stack.append((ny,nx))
        components.append(component)
    if len(components)<=1 and step>1:
        # A rasterized UV triangle can make a thin bridge at coarse scale;
        # retry at native pixels before accepting a multi-island mask.
        return _keep_main_uv_components(value,factor=1,keep_ratio=keep_ratio)
    if len(components)<=1:return value
    seed_components=set()
    for uv in seeds:
        q=np.asarray(uv,float)
        if q.shape!=(2,) or not np.isfinite(q).all():continue
        sx=int(np.clip(round(q[0]*(ww-1)),0,ww-1));sy=int(np.clip(round(q[1]*(hh-1)),0,hh-1))
        if opened[sy,sx]:
            # Find the component id by walking the already labelled coarse
            # mask.  A tiny local search handles an antialiased seed boundary.
            for idx,c in enumerate(components):
                if (sy,sx) in set(c):seed_components.add(idx);break
    if seed_components:
        retained=[components[i] for i in sorted(seed_components)]
    else:
        largest=max(len(c) for c in components);cutoff=max(128,int(largest*float(keep_ratio)))
        retained=[c for c in components if len(c)>=cutoff]
    keep=np.zeros_like(coarse,bool)
    for c in retained:
        if c:
            yy,xx=np.asarray(c,np.int32).T;keep[yy,xx]=True
    expanded_keep=keep.copy()
    expanded_keep[1:,:] |= keep[:-1,:];expanded_keep[:-1,:] |= keep[1:,:]
    expanded_keep[:,1:] |= keep[:,:-1];expanded_keep[:,:-1] |= keep[:,1:]
    expanded=np.repeat(np.repeat(expanded_keep,step,axis=0),step,axis=1)[:h,:w]
    return value&expanded


def _import_source(options):
    import bpy
    key = cache_key(options)
    if key in _SOURCE_CACHE:
        return _SOURCE_CACHE[key]
    path = key[1]
    names = ('objects', 'meshes', 'materials', 'images', 'armatures', 'actions', 'collections',
             'scenes', 'cameras', 'lights', 'curves', 'textures', 'node_groups', 'shape_keys')
    before = {name: {item.as_pointer() for item in getattr(bpy.data, name)} for name in names}
    window = bpy.context.window
    scene = bpy.context.scene
    view_layer = bpy.context.view_layer
    active = view_layer.objects.active
    selected = list(bpy.context.selected_objects)
    mode = active.mode if active is not None else 'OBJECT'
    paint = scene.tool_settings.image_paint
    canvas, paint_mode = paint.canvas, paint.mode
    source = None
    temporary_scene = None
    try:
        if active is not None and mode != 'OBJECT':
            with bpy.context.temp_override(object=active, active_object=active,
                                           selected_objects=selected, selected_editable_objects=selected):
                bpy.ops.object.mode_set(mode='OBJECT')
        temporary_scene = bpy.data.scenes.new('__GFN_SDF_REFERENCE_READ_ONLY__')
        if window is not None:
            window.scene = temporary_scene
        overrides = dict(scene=temporary_scene, view_layer=temporary_scene.view_layers[0],
                         collection=temporary_scene.collection,
                         layer_collection=temporary_scene.view_layers[0].layer_collection,
                         object=None, active_object=None, selected_objects=[], selected_editable_objects=[])
        with bpy.context.temp_override(**overrides):
            bpy.ops.import_scene.fbx(filepath=path, use_anim=False, use_image_search=False)
            meshes = [o for o in bpy.data.objects if o.as_pointer() not in before['objects'] and o.type == 'MESH']
            requested = str(options.get('source_object', '')).strip()
            if requested:
                candidates = [o for o in meshes if o.name == requested or re.fullmatch(re.escape(requested)+r'\.\d{3,}', o.name)]
                if len(candidates) != 1:
                    raise ValueError('源 FBX 中未找到唯一的指定脸部网格：' + requested)
                meshes = candidates
            candidates, failures = [], []
            for obj in meshes:
                try:
                    resolved = face.resolve_face(obj)
                    requested_uv = str(options.get('source_uv', '')).strip()
                    if requested_uv:
                        layer = obj.data.uv_layers.get(requested_uv)
                    else:
                        layer = next((u for u in obj.data.uv_layers if u.active_render), obj.data.uv_layers.active)
                    if layer is None:
                        raise ValueError('源模型不存在指定 UV：' + requested_uv if requested_uv else '源模型没有可用 UV。')
                    geometry = _geometry(obj, resolved, layer.name)
                    profile, valid = _surface(geometry, int(np.clip(options.get('source_chart_resolution', 1024), 256, 2048)))
                    geometry.update(profile=profile, surface_mask=valid)
                    candidates.append(geometry)
                except (ValueError, RuntimeError) as exc:
                    failures.append(obj.name+'：'+str(exc))
            if len(candidates) != 1:
                if len(candidates) > 1:
                    raise ValueError('源 FBX 中有多个可识别脸部，请提供只包含一个脸部网格的源 FBX：'+', '.join(c['object_name'] for c in candidates))
                raise ValueError('源 FBX 没有可用的脸部皮肤/UV。'+'；'.join(failures[:4]))
            source = candidates[0]
            source['metadata'] = dict(path=os.path.abspath(path), mesh=source['object_name'], uv=source['uv_name'],
                file_size=int(key[2]), mtime_ns=int(key[3]), sha256=key[6],
                skin_material=int(source['skin_material']), registration=source['registration'],
                uv_origin='TOP_LEFT', repeat_uv=False)
    finally:
        # Remove every imported ID, including unused images/material node trees;
        # never run orphan purge, which would alter the user's existing data.
        for obj in list(bpy.data.objects):
            if obj.as_pointer() not in before['objects']:
                bpy.data.objects.remove(obj, do_unlink=True)
        if window is not None:
            window.scene = scene
            window.view_layer = view_layer
        for name in names[1:]:
            pool = getattr(bpy.data, name)
            for item in list(pool):
                if item.as_pointer() not in before[name]:
                    pool.remove(item, do_unlink=True)
        for obj in view_layer.objects:
            if obj.select_get(view_layer=view_layer):
                obj.select_set(False, view_layer=view_layer)
        for obj in selected:
            if obj.name in view_layer.objects:
                obj.select_set(True, view_layer=view_layer)
        view_layer.objects.active = active
        paint.mode, paint.canvas = paint_mode, canvas
        if active is not None and active.mode != mode:
            with bpy.context.temp_override(scene=scene, view_layer=view_layer, object=active,
                                           active_object=active, selected_objects=selected,
                                           selected_editable_objects=selected):
                bpy.ops.object.mode_set(mode=mode)
        paint.mode, paint.canvas = paint_mode, canvas
    if source is None:
        raise ValueError('读取源脸部模型失败。')
    if len(_SOURCE_CACHE) >= 4:
        _SOURCE_CACHE.pop(next(iter(_SOURCE_CACHE)))
    _SOURCE_CACHE[key] = source
    return source


def analyze(images, options=None):
    options = options or {}
    a = np.asarray(images, np.float32)
    if a.ndim != 3 or len(a) < 3 or min(a.shape[1:]) < 8 or not np.isfinite(a).all():
        raise ValueError('需要至少三张同布局的有效灰度阴影图。')
    source = _import_source(options)
    valid = source['surface_mask']
    points = source['coords'][source['triangles'][valid]]
    uv_triangles = source['uv'][valid].copy()
    raster = source['raster']
    sampling = dict(raster=raster, source_uv_triangles=uv_triangles)
    landmarks = {k: _anchor_uv(v, sampling).tolist() for k, v in source['landmarks'].items()}
    mask = _uv_mask(uv_triangles, a.shape[1:])
    # Opening/dilation is intentionally repeated: a UV island can be joined
    # by more than one raster bridge at different scales.
    for _ in range(3):
        filtered=_keep_main_uv_components(mask, seeds=landmarks.values())
        if np.array_equal(filtered,mask):break
        mask=filtered
    yy, xx = np.nonzero(mask)
    h, w = mask.shape
    bounds = (float(xx.min())/(w-1), float(yy.min())/(h-1), float(xx.max())/(w-1), float(yy.max())/(h-1))
    rows = np.flatnonzero(mask.any(axis=1))
    left = np.asarray([np.flatnonzero(mask[y])[0] for y in rows], float)/(w-1)
    right = np.asarray([np.flatnonzero(mask[y])[-1] for y in rows], float)/(w-1)
    temporal = np.ptp(a, axis=0)
    changing_fraction = float(np.mean(temporal[mask] > .1))
    if changing_fraction < .005:
        raise ValueError('所选源 UV 的皮肤区域几乎没有多角度阴影变化；请检查 SDF 图集与源模型/UV 是否对应。')
    warnings = ['眼鼻嘴来自源模型的实际几何校准，图像采样使用 '+source['uv_name']+' 的皮肤三角形 UV；请检查对齐预览。',
                '常黑和常白区域保留几何对应，但不强制反算法线方向；其他 UV 岛和背景不参与拟合。']
    return dict(_source_model=True, method='SOURCE_MODEL_SKIN_UV', origin='TOP_LEFT',
                source=source, source_metadata=source['metadata'], raster=raster, source_uv_triangles=uv_triangles,
                valid_mask=mask, mask=mask, bounds=bounds, landmarks=landmarks,
                landmark_confidence={k: source['confidence'] for k in NAMES}, confidence=source['confidence'], warnings=warnings,
                contour=dict(rows=rows/(h-1), left=left, right=right,
                             axis=float((landmarks['left_eye'][0]+landmarks['right_eye'][0])*.5)),
                evidence=dict(skin_triangle_count=int(valid.sum()), temporal_changing_fraction=changing_fraction,
                              constant_dark_pixels=int(np.count_nonzero(mask & (a.max(axis=0) < .1))),
                              constant_light_pixels=int(np.count_nonzero(mask & (a.min(axis=0) > .9)))))


def prepare(obj, resolved, analysis, options=None):
    options = options or {}
    source = analysis['source']
    target = _geometry(obj, resolved)
    component = _nose_component(target)
    tp, sp = _profile(target, component), source['profile']
    target_mask, target_sampling, target_evidence = _target_surface(target, tp,
        int(np.clip(options.get('source_chart_resolution', 1024), 256, 2048)))
    sl, tl = source['landmarks'], target['landmarks']
    sy = np.array((sp['bottom'], sl['mouth'][1], sl['nose'][1], (sl['left_eye'][1]+sl['right_eye'][1])*.5, sp['top']))
    ty = np.array((tp['bottom'], tl['mouth'][1], tl['nose'][1], (tl['left_eye'][1]+tl['right_eye'][1])*.5, tp['top']))
    if np.any(np.diff(sy) < .005) or np.any(np.diff(ty) < .005):
        raise ValueError('源或目标脸部的眼、鼻、嘴和轮廓顺序不可靠，请检查四点校准。')
    scale = np.asarray(options.get('scale', (1., 1.)), float)
    offset = np.asarray(options.get('offset', (0., 0.)), float)
    adjustments = np.asarray(options.get('landmark_offsets', np.zeros((4, 2))), float)
    if scale.shape != (2,) or np.any(scale <= 0) or not np.isfinite(scale).all() or offset.shape != (2,) or not np.isfinite(offset).all():
        raise ValueError('对齐缩放必须为正数，位置和缩放必须是有效数值。')
    if adjustments.shape != (4, 2) or not np.isfinite(adjustments).all():
        raise ValueError('图片对应点微调必须是四组有效二维坐标。')
    anchors = {k: np.asarray(analysis['landmarks'][k], float).copy() for k in NAMES}
    if options.get('manual_reference'):
        supplied = options.get('reference_landmarks', {})
        if any(k not in supplied for k in NAMES):
            raise ValueError('手动图像对应点缺少双眼、鼻尖或嘴部。')
        for k in NAMES:
            supplied_value = np.asarray(supplied[k], float)
            if supplied_value.shape != (2,) or not np.isfinite(supplied_value).all():
                raise ValueError('手动图像对应点必须是有效二维坐标。')
            adjustments[NAMES.index(k)] += supplied_value-anchors[k]
    desired = {k: anchors[k]+adjustments[i] for i, k in enumerate(NAMES)}
    if any(np.any(v < 0) or np.any(v > 1) for v in desired.values()):
        raise ValueError('调整后的图像对应点必须在 0 到 1 图像范围内。')
    result = dict(_source_model=True, method='SOURCE_MODEL_SKIN_UV_ANATOMICAL_CORRESPONDENCE',
                  source_uv_name=source['uv_name'], source_object=source['object_name'], source_metadata=source['metadata'],
                  source_profile=sp, target_profile=tp, source_y=sy, target_y=ty,
                  source_anchors=sl, target_anchors=tl, source_uv_triangles=analysis['source_uv_triangles'], raster=analysis['raster'],
                  target_triangle_mask=target_mask, target_sampling=target_sampling,
                  target_shell_mask=component.copy(),
                  target_surface_evidence=target_evidence,
                  analysis=analysis, confidence=min(source['confidence'], target['confidence']),
                  warnings=list(analysis['warnings']), offset=offset, scale=scale,
                  correction_controls=np.asarray([tl[k][:2] for k in NAMES]), correction_residuals=adjustments)
    from . import nose_toon_normal_baker_shadow_atlas_chin as chin
    result['chin_registration']=chin.prepare(source,target,result)
    mid = np.array(((analysis['bounds'][0]+analysis['bounds'][2])*.5, (analysis['bounds'][1]+analysis['bounds'][3])*.5))
    result['image_anchors'] = {k: (mid+(v-mid)/scale+offset).tolist() for k, v in desired.items()}
    result['landmarks'] = dict(result['image_anchors'])
    return result


def map_points(coords, mapping):
    values = np.asarray(coords, np.float64)
    if values.ndim != 2 or values.shape[1] != 3:
        raise ValueError('脸部取样坐标必须是 N × 3。')
    result = np.full((len(values), 2), -1., np.float32)
    tp, sp = mapping['target_profile'], mapping['source_profile']
    tl, sl = mapping['target_anchors'], mapping['source_anchors']
    analysis = mapping['analysis']
    bounds = analysis['bounds']
    mid = np.array(((bounds[0]+bounds[2])*.5, (bounds[1]+bounds[3])*.5))
    for start in range(0, len(values), 65536):
        c = values[start:start+65536]
        ty = c[:, 1]
        sy = np.interp(ty, mapping['target_y'], mapping['source_y'])
        tw = np.interp(ty, tp['rows'], tp['width'])
        sw = np.interp(sy, sp['rows'], sp['width'])
        # Eye distance is already normalised. Preserve the central face's eye
        # spacing; fit the measured source silhouette outside the eye centres.
        blend = np.clip((abs(c[:, 0])-.5)/np.maximum(tw-.5, .2), 0., 1.)
        blend = blend*blend*(3-2*blend)
        sx = c[:, 0]*(1+blend*(sw/np.maximum(tw, .1)-1))
        displacement = np.array((0., sl['mouth'][0]-tl['mouth'][0], sl['nose'][0]-tl['nose'][0], 0., 0.))
        sx += (1-blend)*np.interp(ty, mapping['target_y'], displacement)
        uv = _sample_source(np.column_stack((sx, sy)), mapping)
        valid = np.all(uv >= 0, axis=1) & np.isfinite(c).all(axis=1) & (ty >= tp['bottom']) & (ty <= tp['top']) & (abs(c[:, 0]) <= tw*1.05)
        valid &= target_surface_valid(c, mapping)
        residuals = mapping['correction_residuals']
        if np.max(abs(residuals)) > 1.e-12:
            d2 = np.sum((c[:, None, :2]-mapping['correction_controls'][None, :, :])**2, axis=2)
            weights = 1./np.maximum(d2, 1.e-14)
            # Explicit artist adjustments move sampled image positions. The
            # source projection still chooses a single triangle at UV seams.
            uv += (weights @ residuals)/weights.sum(axis=1)[:, None]
        uv = mid+(uv-mid)/mapping['scale']+mapping['offset']
        valid &= np.isfinite(uv).all(axis=1) & np.all((uv >= 0) & (uv <= 1), axis=1)
        h, w = analysis['valid_mask'].shape
        safe_uv = np.nan_to_num(uv, nan=-1., posinf=-1., neginf=-1.)
        ix = np.clip(np.rint(safe_uv[:, 0]*(w-1)).astype(np.int64), 0, w-1)
        iy = np.clip(np.rint(safe_uv[:, 1]*(h-1)).astype(np.int64), 0, h-1)
        valid &= analysis['valid_mask'][iy, ix]
        uv[~valid] = -1.
        result[start:start+len(c)] = uv
    return result


def map_chart_points(coords, mapping, chart, *, physical_coords=None):
    """Map target skin to the continuous source geometric-XY chart.

    The anatomical registration is identical to ``map_points``. Source UV
    availability is deliberately not a presentation gate: the chart has
    already extended reliable face observations over the missing forehead.
    Artist image adjustments are baked by ``chart.prepare(mapping=...)``.
    """
    values=np.asarray(coords,np.float64)
    if values.ndim!=2 or values.shape[1]!=3:raise ValueError('脸部取样坐标必须是 N × 3。')
    physical=values if physical_coords is None else np.asarray(physical_coords,np.float64)
    if physical.shape!=values.shape:raise ValueError('下颌配准的实际表面坐标尺寸不一致。')
    result=np.full((len(values),2),-1.,np.float32)
    tp,sp=mapping['target_profile'],mapping['source_profile']
    tl,sl=mapping['target_anchors'],mapping['source_anchors']
    lo,hi=(np.asarray(value,np.float64) for value in chart['bounds_xy'])
    for start in range(0,len(values),65536):
        c=values[start:start+65536];ty=c[:,1]
        sy=np.interp(ty,mapping['target_y'],mapping['source_y'])
        tw=np.interp(ty,tp['rows'],tp['width']);sw=np.interp(sy,sp['rows'],sp['width'])
        blend=np.clip((abs(c[:,0])-.5)/np.maximum(tw-.5,.2),0.,1.);blend=blend*blend*(3.-2.*blend)
        sx=c[:,0]*(1.+blend*(sw/np.maximum(tw,.1)-1.))
        displacement=np.array((0.,sl['mouth'][0]-tl['mouth'][0],sl['nose'][0]-tl['nose'][0],0.,0.))
        sx+=(1.-blend)*np.interp(ty,mapping['target_y'],displacement)
        if mapping.get('chin_registration'):
            from . import nose_toon_normal_baker_shadow_atlas_chin as chin
            sy=chin.warp_source_y(physical[start:start+len(c)],np.column_stack((sx,sy)),mapping['chin_registration'])
        uv=np.column_stack(((sx-lo[0])/(hi[0]-lo[0]),(hi[1]-sy)/(hi[1]-lo[1])))
        valid=np.isfinite(c).all(axis=1)&np.all((uv>=0.)&(uv<=1.),axis=1)
        valid &= (ty>=tp['bottom'])&(ty<=tp['top'])&(abs(c[:,0])<=tw*1.05)
        valid &= target_surface_valid(c,mapping)
        uv[~valid]=-1.;result[start:start+len(c)]=uv
    return result


def shell_unfold_weights(coords, field, *, return_depth_gap=False):
    """CPU equivalent of the native fragment's analytic shell continuation."""
    values=np.asarray(coords,np.float64)
    if values.ndim!=2 or values.shape[1]!=3:raise ValueError('下颌展开坐标必须是 N × 3。')
    weights=np.zeros(len(values),np.float32);gap=np.zeros(len(values),np.float32)
    params=field['parameters'];mouth=float(field['mouth_y'])
    shallow_start=params.get('shallow_rear_depth_start',params['rear_depth_start'])
    candidates=np.flatnonzero(np.isfinite(values).all(axis=1)&(values[:,2]<params['mouth_z']-min(params['rear_depth_start'],shallow_start)))
    def smooth_unit(t):
        t=np.clip(t,0.,1.);return t*t*(3.-2.*t)
    for start in range(0,len(candidates),65536):
        ids=candidates[start:start+65536];points=values[ids]
        rear=params['mouth_z']-points[:,2]
        def support(depth_start,depth_full):
            folded_height=mouth-points[:,1]+params['shell_height_slope']*np.maximum(rear-depth_start,0.)
            return smooth_unit((rear-depth_start)/(depth_full-depth_start))*smooth_unit((folded_height-params['mouth_margin'])/params['height_transition'])
        deep=support(params['rear_depth_start'],params['rear_depth_full'])
        if 'shallow_rear_depth_start' in params:
            shallow=support(shallow_start,params['shallow_rear_depth_full'])
            lower=smooth_unit((mouth-params['shallow_mouth_offset']-points[:,1])/params['shallow_height_transition'])
            deep=deep+(1.-deep)*shallow*lower
        weights[ids]=deep.astype(np.float32)
        gap[ids]=(params['mouth_z']-points[:,2]).astype(np.float32)
    return (weights,gap) if return_depth_gap else weights


def build_shell_unfold(coords, triangles, mouth_y, *, mouth_margin=0.,height_transition=.02,
                       rear_depth_start=.35,rear_depth_full=.65,mouth_z=0.,shell_height_slope=.25,
                       shallow_rear_depth_start=.07,shallow_rear_depth_full=.20,
                       shallow_mouth_offset=.25,shallow_height_transition=.05,chart=None):
    """Describe the analytic field; no raster, visibility mask or GPU state.

    The material evaluates this at interpolated normalized XYZ. Computing
    prewarped corner UVs would approximate this nonlinear field incorrectly
    over coarse neck triangles and leave detached white strips.
    """
    values=np.asarray(coords,np.float64);indices=np.asarray(triangles,np.int32)
    if values.ndim!=2 or values.shape[1]!=3 or indices.ndim!=2 or indices.shape[1]!=3:
        raise ValueError('下颌展开需要有效顶点与三角形。')
    if not np.isfinite(values).all() or not np.isfinite(mouth_y):raise ValueError('下颌展开几何包含无效数值。')
    if rear_depth_full<=rear_depth_start or height_transition<=0 or shallow_rear_depth_full<=shallow_rear_depth_start or shallow_height_transition<=0:
        raise ValueError('下颌展开过渡参数无效。')
    field=dict(schema='LOWER_SHELL_ANALYTIC_FRAGMENT_UNFOLD_V2',mouth_y=float(mouth_y),
        parameters=dict(mouth_margin=float(mouth_margin),height_transition=float(height_transition),
                        rear_depth_start=float(rear_depth_start),rear_depth_full=float(rear_depth_full),mouth_z=float(mouth_z),
                        shell_height_slope=float(shell_height_slope),
                        shallow_rear_depth_start=float(shallow_rear_depth_start),shallow_rear_depth_full=float(shallow_rear_depth_full),
                        shallow_mouth_offset=float(shallow_mouth_offset),shallow_height_transition=float(shallow_height_transition)))
    if chart is not None:
        field['chart']=dict(bounds_xy=chart['bounds_xy'])
    weight,gap=shell_unfold_weights(values,field,return_depth_gap=True)
    field['vertex_weights']=weight
    field['metrics']=dict(schema=field['schema'],mouth_y=float(mouth_y),parameters=field['parameters'].copy(),
        changed_vertices=int(np.count_nonzero(weight>1.e-7)),
        full_extension_vertices=int(np.count_nonzero(weight>1.-1.e-7)),
        maximum_rear_depth=float(gap.max(initial=0.)),
        mouth_and_upper_vertices_changed=int(np.count_nonzero((values[:,1]>=mouth_y)&(weight>0.))),
        mouth_and_upper_frontal_vertices_changed=int(np.count_nonzero((values[:,1]>=mouth_y)&(values[:,2]>=mouth_z-rear_depth_start)&(weight>0.))),
        frontal_face_vertices_changed=int(np.count_nonzero((values[:,2]>=mouth_z-rear_depth_start)&(weight>0.))),
        policy='CONTINUOUS_CHART_JAW_ENDPOINT_EXTENSION_NO_SHADING_MASK_OR_NORMAL_FALLBACK')
    return field


def continue_shell_field(value,endpoint,coords,field,*,return_weights=False):
    """CPU match of the native same-atlas signed-field continuation.

    The original chart coordinate stays intact. Moving a UV through the
    authored chin rim and white padding can cross multiple contours; blending
    signed fields avoids those unrelated chart events and keeps the front
    face bit-identical wherever the geometric support is zero.
    """
    value=np.asarray(value,np.float32)
    if value.shape!=(len(coords),):raise ValueError('下颌连续场与表面采样不一致。')
    weights=shell_unfold_weights(coords,field)
    result=value+weights*(np.asarray(endpoint,np.float32)-value)
    return (result,weights) if return_weights else result
