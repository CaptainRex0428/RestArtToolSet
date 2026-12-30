"""Remember independent normal and shadow sculpt brush configurations.

The active RNA properties remain the single source used by every renderer,
slider and stroke backend. Banks only exchange values at a mode boundary;
changing a slider or selecting a profile never re-applies defaults.
"""
import json

KEY = 'nose_normal_brush_banks_v77'
_WRITING = set()
_PROPS = (
    'normal_detail_brush_strength', 'normal_detail_brush_hardness',
    'normal_detail_brush_profile', 'normal_detail_texture_brush',
    'normal_detail_brush_shape', 'normal_detail_brush_falloff',
    'normal_detail_use_pressure', 'normal_detail_use_pressure_size',
    'normal_detail_pixel_snap',
)


def _capture(settings):
    return {key: getattr(settings, key) for key in _PROPS}


def sync(settings):
    """Switch banks; return True only for a recursive RNA update to suppress.

    Also called when configuring a newly entered session, so a saved v76 file
    already in shadow mode receives the new defaults on its first v77 use.
    """
    pointer = settings.as_pointer()
    if pointer in _WRITING:
        return True
    scene = settings.id_data
    grooming = bool(scene.get('nose_normal_groom_active', False))
    group = ('SHADOW' if not grooming and str(settings.normal_detail_brush_mode).startswith('SHADOW_')
             else 'NORMAL')
    try:
        banks = json.loads(settings.get(KEY, '{}'))
    except (TypeError, ValueError):
        banks = {}
    if not isinstance(banks, dict) or banks.get('active') not in {'NORMAL', 'SHADOW'}:
        normal = _capture(settings)
        shadow = dict(normal)
        shadow.update(normal_detail_brush_strength=1., normal_detail_brush_hardness=1.,
                      normal_detail_brush_profile='HARD', normal_detail_texture_brush='',
                      normal_detail_brush_shape='CIRCLE', normal_detail_brush_falloff=1.,
                      normal_detail_use_pressure=False, normal_detail_use_pressure_size=False,
                      normal_detail_pixel_snap=False)
        banks = {'active': 'NORMAL', 'NORMAL': normal, 'SHADOW': shadow}
        settings[KEY] = json.dumps(banks)
    previous = banks['active']
    if previous == group:
        return False
    banks[previous] = _capture(settings)
    banks['active'] = group
    settings[KEY] = json.dumps(banks)
    _WRITING.add(pointer)
    try:
        for key, value in banks[group].items():
            if key in _PROPS and getattr(settings, key) != value:
                setattr(settings, key, value)
    finally:
        _WRITING.discard(pointer)
    return False
