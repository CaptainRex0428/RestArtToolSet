"""v0.11.2 SDF pipeline, with explicit startup dependencies and canvas semantics."""
import bpy
import json
import numpy as np
from mathutils import Vector
HOST=None
SOURCE_IMAGE="NoseNormal_LegacySourceTangent"


def ensure_guides(context,settings,obj):
    h=HOST
    region=h.custom_region_points(settings)
    if region is None:
        region=h.default_rembrandt_curve_uv_region(settings)
        h.apply_custom_region_to_settings(settings,region)
    if h.custom_region_outline_object(context.scene) is None:
        local=h.local_points_from_uv_region(obj,region)
        h.create_or_update_custom_region_outline(context,obj,local,settings=settings,region=region)
    profile=h.cheek_profile_object(context.scene)
    if profile is None:
        points=h.horizontal_region_profile_uvs(region,point_count=5)
        samples=[h.mesh_local_surface_at_uv(obj.data,uv) for uv in points]
        height=max(obj.dimensions)*.015
        local=[p+n*height*w for (p,n),w in zip(samples,(0.,.55,1.,.55,0.))]
        profile=h.create_profile_curve_object(context,obj,local)
        h.ensure_cheek_profile_depth_anchors(profile,settings)
        h.update_cheek_profile_references(context,settings,profile=profile,samples=h.cheek_profile_samples(profile))


def install(host):
    global HOST
    HOST=host
    # The real authored material may currently be replaced by a saved preview.
    # Look through the saved material state, as the v0.11.22 migration does.
    host._multitarget_generic_preview_needed=lambda settings,target: False
    original_execute=host.NOSE_NORMAL_OT_preview_sdf_toon_shadow.execute
    def execute(self,context):
        settings=context.scene.nose_toon_normal_settings
        obj=host.normal_detail_head_target(context,settings)
        if obj is None:return {"CANCELLED"}
        try:
            # A blank head receives the existing bundled GFN template. Its
            # normal texture must be populated before baking the SDF source.
            if any(m is not None and m.get(host._gfn_adapt.MATERIAL_MARKER,False) for m in obj.data.materials):
                host.ensure_normal_detail_normal_image(settings,context=context)
            ensure_guides(context,settings,obj)
            context.scene[host._MULTITARGET_GENERIC_PREVIEW_KEY]=False
            return original_execute(self,context)
        except (RuntimeError,ValueError) as exc:
            self.report({"ERROR"},str(exc));return {"CANCELLED"}
    host.NOSE_NORMAL_OT_preview_sdf_toon_shadow_generic.execute=execute

    old_bake=host.gfn_toon_source_bake_image
    def source_bake(context,settings,obj,width,height,path):
        materials=list(obj.data.materials)
        saved=obj.get("nose_normal_preview_materials")
        if saved:
            materials.extend(bpy.data.materials.get(n) for n in json.loads(saved).get("materials",[]))
        if any(m is not None and m.get(host._gfn_adapt.MATERIAL_MARKER,False) for m in materials):
            # The bundled transfer material can have a renamed Toon group and
            # outputs world normals through NormalMap. Convert its clean
            # transferred tangent reference explicitly into the legacy object
            # space input, instead of treating world vectors as object vectors.
            reference_name="NoseNormal_LegacyTemplate_"+host._multitarget_asset_id(obj)+"_"+str(width)
            reference=bpy.data.images.get(reference_name)
            if reference is None:
                reference=host._gfn_adapt.bake_base_tangent_image(context,obj,int(width),reference_name)
                reference.use_fake_user=True
            rgba=np.asarray(reference.pixels[:],dtype=np.float64).reshape(-1,4)
            surface=host.bake_mesh_surface_data(context,obj,width,height)
            normals=host.tangent_vectors_to_object(rgba[:,:3]*2.-1.,surface[1])
            output=np.ones((width*height,4),dtype=np.float32);output[:,:3]=np.asarray(normals)*.5+.5
            name="NoseNormal_LegacyAdaptedObjectSource"
            image=bpy.data.images.get(name)
            if image is None:image=bpy.data.images.new(name,width=width,height=height,alpha=True,float_buffer=True)
            elif tuple(image.size)!=(width,height):image.scale(width,height)
            image.colorspace_settings.name="Non-Color";image.pixels.foreach_set(output.ravel());image.update()
            return image
        if host.object_gfn_toon_source_descriptions(obj):
            return old_bake(context,settings,obj,width,height,path)
        stored=obj.get("nose_normal_preview_materials")
        names=json.loads(stored).get("materials",[]) if stored else []
        originals=[bpy.data.materials.get(name) for name in names]
        if not any(m is not None and host.gfn_toon_source_description(m) for m in originals):
            return old_bake(context,settings,obj,width,height,path)
        current=list(obj.data.materials);indices=[p.material_index for p in obj.data.polygons]
        try:
            obj.data.materials.clear()
            for material in originals:obj.data.materials.append(material)
            for polygon,index in zip(obj.data.polygons,json.loads(stored).get("polygon_material_indices",indices)):
                polygon.material_index=index
            return old_bake(context,settings,obj,width,height,path)
        finally:
            obj.data.materials.clear()
            for material in current:obj.data.materials.append(material)
            for polygon,index in zip(obj.data.polygons,indices):polygon.material_index=index
    host.gfn_toon_source_bake_image=source_bake

    old_cache=host.ensure_sdf_source_cache
    def cache(context,settings,obj,resolution,force_rebake=False):
        # An actual GFN source is baked through the original implementation.
        if host._normal_detail_has_gfn_source(obj):
            return old_cache(context,settings,obj,resolution,force_rebake)
        # A non-GFN mesh still uses the same SDF graph/threshold/region logic;
        # only its input normals come from geometry rather than a GFN shader.
        existing=host._sdf_preview_cache.get(context.scene.name)
        if not force_rebake and existing and existing.get("object_name")==obj.name and existing["width"]==resolution:
            return existing
        surface=host.bake_mesh_surface_data(context,obj,resolution,resolution)
        normals=host.tangent_vectors_to_object(surface[0],surface[1])
        rgba=np.ones((resolution*resolution,4),dtype=np.float32);rgba[:,:3]=np.asarray(normals)*.5+.5
        result=host.sdf_cache_for_source(context,context.scene,obj,resolution,resolution,rgba.ravel())
        host._sdf_preview_cache[context.scene.name]=result
        return result
    host.ensure_sdf_source_cache=cache

    old_level=host._sdf_cache_level
    def level(context,scene,obj,width,height,source_data):
        surface=host.bake_mesh_surface_data(context,obj,width,height)
        rgba=np.asarray(source_data).reshape(-1,4)
        normals=rgba[:,:3]*2.-1.
        tangent=host.object_vectors_to_tangent(normals,surface[1])
        host._legacy_source_tangent[(obj.as_pointer(),width,height)]=tangent
        return old_level(context,scene,obj,width,height,source_data)
    host._legacy_source_tangent={}
    host._sdf_cache_level=level

    # New canvases on a true GFN model are a neutral detail layer just as in
    # v0.11.2. Existing absolute GFN canvases are preserved and decoded below.
    old_ensure=host.ensure_normal_detail_normal_image
    def ensure(settings,**kwargs):
        target=settings.target_mesh
        image=bpy.data.images.get(host.NORMAL_DETAIL_NORMAL_IMAGE_NAME)
        legacy=bpy.data.images.get(host.NORMAL_DETAIL_IMAGE_NAME)
        adapted=target is not None and any(m is not None and m.get(host._gfn_adapt.MATERIAL_MARKER,False) for m in target.data.materials)
        if image is None and legacy is None and target is not None and host._normal_detail_has_gfn_source(target) and not adapted:
            resolution=int(settings.resolution)
            image=host._new_normal_detail_normal_image(resolution,resolution)
            host._normal_detail_reference_amplitude(image,settings,assume_current=False)
            image[host.NORMAL_DETAIL_SURFACE_TRANSFORM_KEY]="LEGACY_DETAIL"
            host._set_normal_detail_image_rgba_values(image,host._gpu_paint.neutral_normal_rgba(resolution*resolution))
            return host._configure_normal_detail_normal_image(image)
        return old_ensure(settings,**kwargs)
    host.ensure_normal_detail_normal_image=ensure

    old_field=host._normal_detail_tangent_field
    def field(settings,obj,surface_data,width,height):
        normals,heights,covered=old_field(settings,obj,surface_data,width,height)
        image=bpy.data.images.get(host.NORMAL_DETAIL_NORMAL_IMAGE_NAME)
        if image is None or normals is None or str(image.get(host.NORMAL_DETAIL_SURFACE_TRANSFORM_KEY,""))!="GFN_SOURCE_TANGENT":
            return normals,heights,covered
        base=host._legacy_source_tangent.get((obj.as_pointer(),width,height))
        if base is None:return normals,heights,covered
        # Invert RNM so the full v0.11.22 canvas becomes a relative detail.
        # Its authored base will be added exactly once by the old SDF path.
        b=np.asarray(base,dtype=np.float64);b/=np.maximum(np.linalg.norm(b,axis=1,keepdims=True),1.e-8)
        n=np.asarray(normals,dtype=np.float64)
        t=b.copy();t[:,2]+=1.
        u=t*np.sum(t*n,axis=1,keepdims=True)/np.maximum(t[:,2:3],1.e-8)-n
        d=u*np.asarray((-1.,-1.,1.))
        d/=np.maximum(np.linalg.norm(d,axis=1,keepdims=True),1.e-8)
        return [tuple(x) for x in d],heights,covered
    host._normal_detail_tangent_field=field
    host._legacy_toon_logic="V0112_SDF_CURVE"

    old_apply=host.apply_normal_detail_to_tangent_normals
    def apply(settings,obj,base_tangent,surface_data,width,height):
        key=(obj.as_pointer(),width,height)
        if key not in host._legacy_source_tangent:
            # Fallback is used only when a direct caller bypasses source cache
            # construction. A normal transition is still a valid RNM frame.
            host._legacy_source_tangent[key]=list(base_tangent)
        return old_apply(settings,obj,base_tangent,surface_data,width,height)
    host.apply_normal_detail_to_tangent_normals=apply
