"""Anatomical 3D cheek guides mapped conservatively onto one paint-UV chart."""
import json
import math
import uuid
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from . import nose_toon_normal_baker_face_landmarks as landmarks_module

KIND_KEY = 'nose_normal_target_kind'
LANDMARKS_KEY = 'nose_normal_face_landmarks_v75'
GUIDE_KEY = 'nose_normal_face_guides_v75'
BACKUP_KEY = 'nose_normal_face_guides_backups_v75'
EYE_DEFAULT_KEY = 'nose_normal_eye_safe_default_v83'
# Exact unedited footprint shipped with the original GFN reference scene.
# This is a migration identity, never a geometric rule for another model.
_LEGACY_GFN_DEFAULT = ((.538465,.434748),(.584896,.445512),(.644494,.430608),
                       (.672214,.408252),(.65281,.385068),(.607072,.370992),
                       (.558562,.3801),(.535,.403284))


class FaceRecognitionError(ValueError):
    """No reliable anatomy; distinct from UV/surface placement failures."""


def eye_clearance(obj, frame, detection=None):
    """Measured lower eyelid limits in the calibrated face frame.

    Only actual recognized boundary vertices count as evidence. Manual
    landmarks alone do not justify inventing an eye size or constraining edits.
    """
    detection = detection or landmarks_module.detect_face(obj)
    if not detection.get('success'):
        return None
    ids = detection.get('evidence', {}).get('eye_rims', ())
    features = detection.get('boundary_features', ())
    if len(ids) != 2:
        return None
    basis = np.column_stack((frame['right'], frame['up'], frame['forward']))
    origin = np.asarray(frame['origin']);scale = float(frame['eye_distance'])
    eyes = []
    for index in ids:
        points = np.asarray([obj.data.vertices[i].co[:] for i in features[index]['vertices']])
        coordinates = (points-origin) @ basis / scale
        eyes.append(dict(points=coordinates.tolist(), lower=float(coordinates[:,1].min()),
                         x_min=float(coordinates[:,0].min()), x_max=float(coordinates[:,0].max())))
    # A small scale-relative gap keeps the default outline visibly below the
    # lower lid. This applies only at generation/migration, not during dragging.
    return dict(eyes=eyes, margin=.035,
                ceiling=min(eye['lower'] for eye in eyes)-.035,
                method=detection.get('method'), confidence=detection.get('confidence'))


def _native_default_unchanged(h, context, settings, obj, region):
    """Recognize only untouched default outlines AND untouched profiles."""
    from types import SimpleNamespace
    defaults=SimpleNamespace(**{name:settings.bl_rna.properties[name].default for name in
        ('center_u','center_v','scale_u','scale_v','rotation_degrees')})
    candidates=(_LEGACY_GFN_DEFAULT,h.default_rembrandt_curve_uv_region(defaults))
    if not any(len(region)==len(candidate) and np.allclose(region,candidate,atol=1.e-6,rtol=0.)
               for candidate in candidates):return False
    outline=h.custom_region_outline_object(context.scene)
    profile=h.cheek_profile_object(context.scene)
    tolerance=max(1.e-8,max(obj.dimensions)*1.e-5)
    # The modifier snapshot can regenerate a contour from saved UV settings.
    # Check the original curve too: a recent source-space edit must not become
    # indistinguishable from a default merely because it has not synced yet.
    source=h._paint_target.source_object(obj)
    if source is not obj:
        for guide in source.children:
            if (guide.type!='CURVE' or not guide.get('nose_normal_region_curve') or
                    '__face_backup_' in guide.name or '__eye_default_backup_' in guide.name):continue
            if not guide.data.splines:return False
            spline=guide.data.splines[0]
            if spline.type!='POLY' or len(spline.points) not in (len(region),len(region)+1):return False
            expected=list(h.local_points_from_uv_region(source,region))
            if len(spline.points)>len(expected):expected.append(expected[0])
            actual=[guide.matrix_local@Vector(p.co[:3])for p in spline.points]
            if max((a-b).length for a,b in zip(actual,expected))>tolerance:return False
    if outline is not None:
        if outline.parent is not obj or not outline.data.splines:return False
        spline=outline.data.splines[0]
        if spline.type!='POLY' or len(spline.points) not in (len(region),len(region)+1):return False
        expected=list(h.local_points_from_uv_region(obj,region))
        if len(spline.points)>len(expected):expected.append(expected[0])
        actual=[outline.matrix_local@Vector(p.co[:3])for p in spline.points]
        if max((a-b).length for a,b in zip(actual,expected))>tolerance:return False
    if profile is not None:
        if profile.parent is not obj or not profile.data.splines:return False
        spline=profile.data.splines[0]
        if (spline.type!='BEZIER' or len(spline.bezier_points)!=5 or
                any(p.handle_left_type!='AUTO' or p.handle_right_type!='AUTO' for p in spline.bezier_points)):
            return False
        samples=[h.mesh_local_surface_at_uv(obj.data,uv)for uv in h.horizontal_region_profile_uvs(region,point_count=5)]
        initial=[p+n*(max(obj.dimensions)*.015)*w for (p,n),w in zip(samples,(0.,.55,1.,.55,0.))]
        depths=[];previous=None
        for point in initial:
            uv=h.mesh_uv_at_local_point(obj.data,point,preferred_uv=previous)
            surface,normal=h.mesh_local_surface_at_uv(obj.data,uv)
            depths.append((point-surface).dot(normal));previous=uv
        depths[0]=depths[-1]=0.
        expected=[surface+normal*depth for (surface,normal),depth in zip(samples,depths)]
        actual=[profile.matrix_local@p.co for p in spline.bezier_points]
        if max((a-b).length for a,b in zip(actual,expected))>tolerance:return False
    return True


def ensure_native_eye_safe_default(h, context, settings, obj):
    """Move a recognized native default below both measured eye rims once.

    GFN keeps its own UV region, horizontal profile generator and shader path.
    Existing manual contour/profile edits are never changed or constrained.
    """
    if obj.get(EYE_DEFAULT_KEY):return False
    region=h.custom_region_points(settings)
    if region is None:region=h.default_rembrandt_curve_uv_region(settings)
    if not _native_default_unchanged(h,context,settings,obj,region):return False
    detection=landmarks_module.detect_face(obj)
    if not detection.get('success'):return False
    from . import nose_toon_normal_baker_face_bilateral as bilateral
    frame=bilateral.canonical_frame(detection['frame'])
    measured=eye_clearance(obj,frame,detection)
    if measured is None:return False
    surface=_Surface(obj,frame)
    points=[h.mesh_local_surface_at_uv(obj.data,uv)[0]for uv in region]
    xy=np.asarray([bilateral._coordinates(surface,p)for p in points])
    shift=max(0.,float(xy[:,1].max())-measured['ceiling'])
    if shift<=1.e-6:
        obj[EYE_DEFAULT_KEY]=json.dumps(dict(measured,shift=0.),separators=(',',':'));return False
    # Validate every UV segment as mapped back to the real surface, including
    # the mirrored cheek. Curved UV parameterization must not lift an edge
    # back into an eyelid after the 3D-to-UV projection.
    selected=None
    for extra in (0.,.015,.03,.06):
        proposed=xy.copy();proposed[:,1]-=shift+extra
        try:
            hits=[surface.hit(point)for point in proposed]
            mapped=[hit['uv']for hit in hits];chart=hits[0]['chart']
            if any(hit['chart']!=chart for hit in hits) or not surface.covered(mapped,chart):continue
            highest=-float('inf')
            for side in (1.,-1.):
                uv_region=mapped if side>0 else [(2.*settings.mirror_u_center-u,v)for u,v in mapped]
                for a,b in zip(uv_region,uv_region[1:]+uv_region[:1]):
                    for t in np.linspace(0.,1.,17):
                        uv=(1.-t)*np.asarray(a)+t*np.asarray(b)
                        point,_normal=h.mesh_local_surface_at_uv(obj.data,uv)
                        highest=max(highest,float(bilateral._coordinates(surface,point)[1]))
            if highest>measured['ceiling']+1.e-5:continue
            selected=mapped;shift+=extra;break
        except ValueError:continue
    if selected is None:return False
    from . import nose_toon_normal_baker_common_guides as common
    backup=[]
    for guide in common._guide_objects(h,context.scene):
        if guide.parent is obj:
            old=guide.name;guide.name=old+'__eye_default_backup_'+uuid.uuid4().hex[:8]
            backup.append(dict(name=guide.name,original=old));guide.hide_viewport=True
    for key in common.SCENE_KEYS:context.scene.pop(key,None)
    obj['nose_normal_eye_default_backup_v83']=json.dumps(dict(region=region,objects=backup),separators=(',',':'))
    h.apply_custom_region_to_settings(settings,selected)
    obj[EYE_DEFAULT_KEY]=json.dumps(dict(measured,shift=shift,region=selected),separators=(',',':'))
    return True


def _existing(obj):
    return [child for child in obj.children if child.type == 'CURVE' and child.get(GUIDE_KEY) and '__face_backup_' not in child.name]


def _inside(point, polygon):
    x, y = point
    inside = False
    for a, b in zip(polygon, polygon[1:] + polygon[:1]):
        if (a[1] > y) != (b[1] > y) and x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]:
            inside = not inside
    return inside


class _Surface:
    def __init__(self, obj, frame):
        mesh = obj.data
        mesh.calc_loop_triangles()
        layer = mesh.uv_layers.active
        if layer is None:
            raise ValueError('脸部定位需要有效的绘制 UV，请先准备绘制目标。')
        self.coords = np.asarray([v.co[:] for v in mesh.vertices], dtype=np.float64)
        self.triangles = np.asarray([tuple(t.vertices) for t in mesh.loop_triangles], dtype=np.int32)
        self.uvs = np.asarray([[tuple(layer.data[i].uv) for i in t.loops] for t in mesh.loop_triangles])
        self.normals = np.asarray([[tuple(mesh.corner_normals[i].vector) for i in t.loops] for t in mesh.loop_triangles])
        self.bvh = BVHTree.FromPolygons(self.coords.tolist(), self.triangles.tolist(), all_triangles=True)
        self.origin = np.asarray(frame['origin'])
        self.right = np.asarray(frame['right'])
        self.up = np.asarray(frame['up'])
        self.forward = np.asarray(frame['forward'])
        self.scale = float(frame['eye_distance'])
        depths = (self.coords-self.origin) @ self.forward
        self.front = float(depths.max()) + self.scale
        self.ray_length = float(np.ptp(depths)) + self.scale*2
        parents = list(range(len(self.triangles)))
        def root(i):
            while parents[i] != i:
                parents[i] = parents[parents[i]]
                i = parents[i]
            return i
        edges = {}
        for i, (tri, uvs) in enumerate(zip(self.triangles, self.uvs)):
            keys = [(int(v), round(float(uv[0]), 7), round(float(uv[1]), 7)) for v, uv in zip(tri, uvs)]
            for j in range(3):
                edge = tuple(sorted((keys[j], keys[(j+1)%3])))
                if edge in edges:
                    parents[root(i)] = root(edges[edge])
                else:
                    edges[edge] = i
        self.charts = np.asarray([root(i) for i in range(len(parents))])

    def hit(self, xy):
        origin = self.origin + self.scale*(self.right*xy[0] + self.up*xy[1]) + self.forward*self.front
        location, _normal, index, _distance = self.bvh.ray_cast(Vector(origin), Vector(-self.forward), self.ray_length)
        if location is None:
            raise ValueError('脸颊区域未命中模型表面，请重新校准眼睛、鼻尖和嘴部。')
        a, b, c = self.coords[self.triangles[index]]
        first, second, delta = b-a, c-a, np.asarray(location)-a
        gram = np.array(((first@first, first@second), (first@second, second@second)))
        try:
            wb, wc = np.linalg.solve(gram, (delta@first, delta@second))
        except np.linalg.LinAlgError:
            raise ValueError('脸颊区域包含退化三角面，无法定位。')
        weights = np.array((1-wb-wc, wb, wc))
        normal = weights @ self.normals[index]
        normal /= max(float(np.linalg.norm(normal)), 1.e-12)
        if normal @ self.forward < .12:
            raise ValueError('脸颊定位命中背面或侧向表面，请重新校准。')
        return dict(uv=(weights @ self.uvs[index]).tolist(), surface=list(location),
                    normal=normal.tolist(), triangle=int(index), chart=int(self.charts[index]))

    def covered(self, polygon, chart):
        # The polygon is used directly by the existing mask pipeline. Reject
        # atlas gaps, chart jumps and unrelated surface enclosed by UV edges.
        def cross(a,b,c):return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
        for i,(a,b) in enumerate(zip(polygon,polygon[1:]+polygon[:1])):
            for j in range(i+2,len(polygon)):
                if i==0 and j==len(polygon)-1:continue
                c,d=polygon[j],polygon[(j+1)%len(polygon)]
                if cross(a,b,c)*cross(a,b,d)<-1.e-18 and cross(c,d,a)*cross(c,d,b)<-1.e-18:
                    return False
        triangles = self.uvs[self.charts == chart]
        if not len(triangles):
            return False
        # Exact area coverage catches narrow UV holes that a sampling grid can
        # miss. Tessellate the possibly concave outline, then clip its triangles
        # against only nearby triangles of the selected chart.
        from mathutils.geometry import tessellate_polygon
        from . import nose_toon_normal_baker_common_guides as common
        pieces=tessellate_polygon([[Vector((float(p[0]),float(p[1]),0.))for p in polygon]])
        if not pieces:
            return False
        lower,upper=triangles.min(axis=1),triangles.max(axis=1)
        for piece in pieces:
            subject=[tuple(polygon[v]) if isinstance(v,int) else (float(v.x),float(v.y))for v in piece]
            area=common._area(subject)
            if area<=1.e-14:
                continue
            lo,hi=np.min(subject,axis=0),np.max(subject,axis=0)
            nearby=np.all(upper>=lo,axis=1)&np.all(lower<=hi,axis=1)
            covered=sum(common._area(common._clip_to_triangle(subject,[tuple(p)for p in tri]))
                        for tri in triangles[nearby])
            if abs(covered-area)>max(1.e-12,area*1.e-6):
                return False
        return True



def prepare(obj, landmarks=None, redetect=False):
    """Compute a validated plan without changing objects, curves or settings."""
    if obj is None or obj.type != 'MESH':
        raise ValueError('请选择脸部网格。')
    from . import nose_toon_normal_baker_face_bilateral as bilateral
    if not redetect and landmarks is None and len(_existing(obj)) >= 2 and bilateral.payload(obj):
        return {'preserve': True}
    if landmarks is None and not redetect:
        try:
            landmarks = json.loads(obj.get(LANDMARKS_KEY, 'null'))
            if landmarks is None:
                source = bpy.data.objects.get(obj.get('nose_normal_paint_source_object', ''))
                if source is not None:
                    landmarks = json.loads(source.get(LANDMARKS_KEY, 'null'))
                    if landmarks:
                        matrix = obj.matrix_world.inverted_safe() @ source.matrix_world
                        data = landmarks.get('landmarks', landmarks)
                        landmarks = {key:list(matrix @ Vector(data[key])) for key in ('eye_a','eye_b','nose_tip','mouth')}
                        landmarks['mode'] = data.get('mode','MANUAL')
        except (ValueError, TypeError):
            landmarks = None
    if landmarks is not None:
        data = landmarks.get('landmarks', landmarks)
        try:
            detection = landmarks_module.frame_from_landmarks(*(data[key] for key in ('eye_a', 'eye_b', 'nose_tip', 'mouth')))
        except (KeyError, TypeError):
            raise ValueError('脸部四点校准数据不完整，请重新选择。')
        mode = landmarks.get('mode', 'MANUAL')
    else:
        detection = landmarks_module.detect_face(obj)
        mode = 'AUTO'
    if not detection.get('success'):
        raise FaceRecognitionError('未能可靠确定眼睛、鼻尖和嘴部的位置。')
    frame = bilateral.canonical_frame(detection['frame'])
    pair=None
    if not redetect and obj.get(GUIDE_KEY):
        try:pair=bilateral.migrate_existing(obj,frame)
        except ValueError:pass
    if pair is None:
        pair=bilateral.prepare_pair(obj,frame,detection['landmarks'])
        if obj.get(GUIDE_KEY):pair['migration']='BACKED_UP_RELOCATED'
    primary=pair['primary']
    return dict(preserve=False,legacy_replacement=not bool(bilateral.payload(obj)),
                region=primary['region'],outline=primary['outline'],profile=primary['profile'],
                landmarks=dict(detection['landmarks'],mode=mode),frame=frame,
                confidence=float(detection['confidence']),chart=primary['chart'],
                footprint_scale=pair['footprint_scale'],side=1.,method=detection.get('method',''),
                bilateral=pair)



def rollback(h, context, settings, obj, token):
    """Restore a transaction, including original artist curve objects."""
    from . import nose_toon_normal_baker_common_guides as common
    for guide in list(common._guide_objects(h, context.scene)):
        if guide.parent is obj and guide not in [entry[0] for entry in token['objects']]:
            data = guide.data
            bpy.data.objects.remove(guide, do_unlink=True)
            if data.users == 0:
                bpy.data.curves.remove(data)
    for guide, _name, _hidden in token['objects']:
        guide.name = 'NNT_Rollback_' + uuid.uuid4().hex
    for guide, name, hidden in token['objects']:
        guide.name = name
        guide.hide_viewport = hidden
    h._custom_region_settings_sync_depth += 1
    try:
        for key,value in token['settings'].items():
            setattr(settings,key,value)
    finally:
        h._custom_region_settings_sync_depth -= 1
    for key,value in token['scene'].items():
        if value is None:context.scene.pop(key,None)
        else:context.scene[key]=value
    for owner, state in token.get('owner_states', ()):
        if state is None:owner.pop(common.STATE_KEY,None)
        else:owner[common.STATE_KEY]=state
    source = token.get('source_object')
    if source is not None:
        for key,value in token.get('source_properties',{}).items():
            if value is None:source.pop(key,None)
            else:source[key]=value
    for key,value in token['properties'].items():
        if value is None:obj.pop(key,None)
        else:obj[key]=value
    context.view_layer.update()


def apply(h, context, settings, obj, plan, replace=False):
    """Apply after validation, retaining renamed originals for explicit recovery."""
    from . import nose_toon_normal_baker_common_guides as common
    from . import nose_toon_normal_baker_face_bilateral as bilateral
    if plan.get('preserve'):
        return None
    source = h._paint_target.source_object(obj)
    active = list(common._guide_objects(h,context.scene))
    tracked = list(active)
    for name in common._state(obj).get('roles',{}).values():
        guide=bpy.data.objects.get(name)
        if guide is not None and guide not in tracked:tracked.append(guide)
    owners={guide.parent for guide in tracked if guide.parent is not None}
    owners.add(obj)
    def capture(guides):
        return dict(source_object=source,source_properties={key:source.get(key)for key in (LANDMARKS_KEY,KIND_KEY)},
            objects=[(guide,guide.name,bool(guide.hide_viewport))for guide in guides],
            owner_states=[(owner,owner.get(common.STATE_KEY))for owner in owners],
            settings={key:getattr(settings,key)for key in common.SETTING_NAMES},
            scene={key:context.scene.get(key)for key in (*common.SCENE_KEYS,common.OWNER_KEY,'nose_normal_region_curve_signature','nose_normal_cheek_profile_signature')},
            properties={key:obj.get(key)for key in (LANDMARKS_KEY,GUIDE_KEY,KIND_KEY,common.STATE_KEY,BACKUP_KEY,bilateral.KEY,'nose_normal_common_guide_placement')})
    # Capture BEFORE switching: _activate renames/hides outgoing guides and
    # changes their owner state as well as the scene references and settings.
    token=capture(tracked)
    suffix=uuid.uuid4().hex[:10]
    try:
        common._activate(h,context,settings,obj)
        existing=[guide for guide in common._guide_objects(h,context.scene)if guide.parent is obj]
        if existing and not replace and not plan.get('legacy_replacement'):
            return None
        backup=capture(existing)
        for guide,name,_hidden in backup['objects']:
            guide.name=name+'__face_backup_'+suffix
            guide.hide_viewport=True
        for key in common.SCENE_KEYS:context.scene.pop(key,None)
        h.apply_custom_region_to_settings(settings,plan['region'])
        settings.mirror_u=False
        obj[bilateral.KEY]=json.dumps(plan['bilateral'],separators=(',',':'))
        region=h.custom_region_points(settings)
        outline=h.create_or_update_custom_region_outline(context,obj,
            [Vector(hit['surface'])for hit in plan['outline']],settings=settings,region=region)
        height=float(plan['frame']['eye_distance'])*.035
        depths=plan['bilateral'].get('depths',[height*w for w in (0.,.55,1.,.55,0.)])
        points=[Vector(hit['surface'])+Vector(hit['normal'])*depth for hit,depth in zip(plan['profile'],depths)]
        profile=h.create_profile_curve_object(context,obj,points)
        context.view_layer.update()
        profile[h.CHEEK_PROFILE_DEPTH_ANCHORS_KEY]=json.dumps(dict(
            region=[[round(u,6),round(v,6)]for u,v in region],
            anchors=[[*hit['uv'],*hit['surface'],*hit['normal']]for hit in plan['profile']]),separators=(',',':'))
        for guide in (outline,profile):guide[GUIDE_KEY]=1
        pair=json.loads(obj[bilateral.KEY]);pair['outline_signature']=repr(h.curve_outline_signature(outline))
        obj[bilateral.KEY]=json.dumps(pair,separators=(',',':'))
        h.update_cheek_profile_references(context,settings,profile=profile,samples=h.cheek_profile_samples(profile))
        bilateral.draw_references(h,context,settings,obj)
        obj[LANDMARKS_KEY]=json.dumps(dict(plan['landmarks'],frame=plan['frame']),separators=(',',':'))
        obj[GUIDE_KEY]=json.dumps({key:plan[key]for key in ('confidence','chart','footprint_scale','side','method')},separators=(',',':'))
        obj[KIND_KEY]='FACE'
        if source is not obj:
            matrix=source.matrix_world.inverted_safe() @ obj.matrix_world
            source_points={key:list(matrix @ Vector(plan['landmarks'][key])) for key in ('eye_a','eye_b','nose_tip','mouth')}
            source_frame=landmarks_module.frame_from_landmarks(*(source_points[key]for key in ('eye_a','eye_b','nose_tip','mouth')))
            source[LANDMARKS_KEY]=json.dumps(dict(source_points,mode=plan['landmarks']['mode'],frame=source_frame.get('frame')),separators=(',',':'))
            source[KIND_KEY]='FACE'
        obj['nose_normal_common_guide_placement']='FACE_LANDMARKS_3D'
        context.scene[common.OWNER_KEY]=h._multitarget_asset_id(obj)
        common._remember(h,context,settings,obj)
        if backup['objects']:
            backups=json.loads(obj.get(BACKUP_KEY,'[]'))
            backups.append(dict(objects=[dict(backup=guide.name,original=name,hidden=hidden)for guide,name,hidden in backup['objects']],settings=backup['settings'],properties={key:value for key,value in backup['properties'].items() if key!=BACKUP_KEY},scene=backup['scene'],source=source.name,source_properties=backup['source_properties']))
            obj[BACKUP_KEY]=json.dumps(backups,separators=(',',':'))
        return token
    except Exception:
        rollback(h,context,settings,obj,token)
        raise


def restore_backup(h, context, settings, obj, index=-1):
    """Explicit recovery of a previous region, including original hand edits."""
    backups=json.loads(obj.get(BACKUP_KEY,'[]'))
    if not backups:
        raise ValueError('此模型没有可恢复的脸部区域备份。')
    saved=backups[index]
    objects=[]
    for item in saved['objects']:
        guide=bpy.data.objects.get(item['backup'])
        if guide is None:
            raise ValueError('备份曲线已被删除，无法完整恢复。')
        objects.append((guide,item['original'],item['hidden']))
    token=dict(objects=objects,settings=saved['settings'],scene=saved['scene'],
               properties=saved['properties'],source_object=bpy.data.objects.get(saved['source']),
               source_properties=saved.get('source_properties',{}))
    rollback(h,context,settings,obj,token)
    return True
