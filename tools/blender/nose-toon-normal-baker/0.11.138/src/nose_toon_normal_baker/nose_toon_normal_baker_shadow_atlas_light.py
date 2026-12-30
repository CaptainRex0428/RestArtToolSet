"""One anatomical horizontal light for atlas compute, material and export.

The cache belongs to the authoritative paint target, never its copied preview.
It holds parsed immutable metadata and the last defined horizontal direction;
it does not write Blender objects or settings during light evaluation.
"""
import json
import math

ACTIVE_KEY='nose_normal_shadow_atlas_active'
SOURCE_KEY='nose_normal_shadow_atlas_source'
POLICY='FACE_HORIZONTAL_ONLY'
PREVIEW_SOURCE_KEY='nose_normal_detail_preview_source'
PAINT_SOURCE_KEY='nose_normal_paint_source_object'
_CACHE={}


def _get(obj,key,default=None):
    try:return obj.get(key,default) if obj is not None else default
    except (ReferenceError,AttributeError):return default


def _pointer(obj):
    try:return obj.as_pointer()
    except (ReferenceError,AttributeError):return id(obj)


def clear_cache(obj=None):
    if obj is None:_CACHE.clear()
    else:_CACHE.pop(_pointer(obj),None)


def _unit(value,fallback=None):
    value=tuple(float(x) for x in value)
    length=math.sqrt(sum(x*x for x in value))
    if not math.isfinite(length) or length<=1.e-10:return fallback
    return tuple(x/length for x in value)


def project_horizontal(light,up,forward,last=None):
    """Pure projection; exactly vertical input retains the last azimuth."""
    up=_unit(up)
    if up is None:raise ValueError('Horizontal atlas light requires a nonzero face up axis.')
    value=tuple(float(x) for x in light);height=sum(a*b for a,b in zip(value,up))
    horizontal=tuple(a-height*b for a,b in zip(value,up))
    # Blender's Euler/quaternion and object matrices use float precision. An
    # exactly vertical UI light can retain a 1e-7 horizontal round-off vector;
    # normalizing that residue would invent a different azimuth every update.
    result=_unit(horizontal) if sum(x*x for x in horizontal)>1.e-12 else None
    if result is not None:return result
    for candidate in (last,forward):
        if candidate is None:continue
        height=sum(float(a)*b for a,b in zip(candidate,up))
        result=_unit(tuple(float(a)-height*b for a,b in zip(candidate,up)))
        if result is not None:return result
    # A valid orthonormal metadata basis never reaches this defensive branch.
    axis=(1.,0.,0.) if abs(up[0])<.9 else (0.,0.,1.)
    height=sum(a*b for a,b in zip(axis,up))
    return _unit(tuple(a-height*b for a,b in zip(axis,up)))


def _owner(settings,preview_obj,objects):
    target=getattr(settings,'target_mesh',None)
    preview_name=_get(preview_obj,PREVIEW_SOURCE_KEY,'')
    if preview_name:
        # Preview copies retain custom properties from their creation time.
        # The named source is authoritative even after atlas undo/restore.
        if target is not None and getattr(target,'name',None)==preview_name:return target
        return objects.get(preview_name)
    if preview_obj is None:return target
    if preview_obj is target:return target
    if target is not None and (_get(target,PAINT_SOURCE_KEY,'')==getattr(preview_obj,'name',None)
                               or _get(preview_obj,PAINT_SOURCE_KEY,'')==getattr(target,'name',None)):
        return target
    return preview_obj


def _mat3(obj):
    matrix=getattr(obj,'matrix_world',None)
    return None if matrix is None else tuple(tuple(float(matrix[y][x]) for x in range(3)) for y in range(3))


def _mul(matrix,vector):return tuple(sum(row[j]*vector[j] for j in range(3)) for row in matrix)


def _inverse(matrix):
    a,b,c=matrix[0];d,e,f=matrix[1];g,h,i=matrix[2]
    determinant=a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g)
    if abs(determinant)<1.e-16:return None
    return tuple(tuple(v/determinant for v in row) for row in
        ((e*i-f*h,c*h-b*i,b*f-c*e),(f*g-d*i,a*i-c*g,c*d-a*f),(d*h-e*g,b*g-a*h,a*e-b*d)))


def _entry(owner):
    key=_pointer(owner)
    if not _get(owner,ACTIVE_KEY,False):
        _CACHE.pop(key,None);return None
    raw=_get(owner,SOURCE_KEY)
    if not isinstance(raw,str):
        _CACHE.pop(key,None);return None
    cached=_CACHE.get(key)
    if cached is not None and cached['raw']==raw:return cached if cached['enabled'] else None
    entry={'raw':raw,'enabled':False,'last':None}
    try:
        metadata=json.loads(raw)
        if metadata.get('light_policy')==POLICY:
            basis=metadata['alignment']['basis']
            up=_unit(tuple(row[1] for row in basis));forward=_unit(tuple(row[2] for row in basis))
            if up is not None and forward is not None:entry.update(enabled=True,up=up,forward=forward)
    except (ValueError,KeyError,TypeError,IndexError):pass
    if len(_CACHE)>64:_CACHE.clear()
    _CACHE[key]=entry
    return entry if entry['enabled'] else None


def project_light(settings,preview_obj,light,*,objects=None):
    """Project an already resolved OBJECT/MANUAL local light, only for 118 policy."""
    if objects is None:
        import bpy
        objects=bpy.data.objects
    owner=_owner(settings,preview_obj,objects)
    entry=_entry(owner)
    if entry is None:return light
    # Usually the target and preview have identical matrices. Managed paint
    # targets can bake a transform, so original-source callers require an
    # explicit direction conversion before projecting in the stored basis.
    space=preview_obj if preview_obj is not None else owner
    owner_matrix=_mat3(owner);space_matrix=_mat3(space)
    convert=owner_matrix is not None and space_matrix is not None and owner_matrix!=space_matrix
    if convert:
        owner_inverse=_inverse(owner_matrix);space_inverse=_inverse(space_matrix)
        if owner_inverse is None or space_inverse is None:return light
        local=_mul(owner_inverse,_mul(space_matrix,light))
    else:local=light
    horizontal=project_horizontal(local,entry['up'],entry['forward'],entry['last'])
    entry['last']=horizontal
    return _unit(_mul(space_inverse,_mul(owner_matrix,horizontal))) if convert else horizontal
