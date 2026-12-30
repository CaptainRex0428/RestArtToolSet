"""One GFN material presentation for procedural and imported mesh geometry.

Triangle corner attributes decode the common composed normal to world/object/
MikkTSpace display. The native authored signed-distance field is authoritative
for toon shading; input geometry never switches the material light algorithm.
"""
import time
import bpy
import numpy as np
from . import nose_toon_normal_baker_mesh as mesh_math

PREFIX='NNT_Fragment_'
FRAME_NAMES=('NNT_FrameT','NNT_FrameB','NNT_FrameN')
BASE='NNT_BaseNormal'
GROOM='NNT_GroomWeighted'
WEIGHT='NNT_GroomWeight'
MIKK_T='NNT_MikkTangent'
MIKK_SIGN='NNT_MikkSign'
TRIANGLE='NNT_SurfaceTriangle'
LIGHTING_FIELD_SCALE=.025


def native_shadow_softness(settings,reference_width):
    """The material's actual field half-width, shared with diagnostics."""
    return max(max(0.,float(settings.sdf_edge_softness)),1.25*float(reference_width)/1024.)


def native_lighting_softness(settings,reference_width):
    """Direct N dot L half-width implied by the material's field conversion."""
    return LIGHTING_FIELD_SCALE*native_shadow_softness(settings,reference_width)


def _attribute(mesh,name,kind,domain,values):
    attr=mesh.attributes.get(name)
    if attr is None:attr=mesh.attributes.new(name,kind,domain)
    attr.data.foreach_set('vector' if kind=='FLOAT_VECTOR' else 'value',np.asarray(values,dtype=np.float32).reshape(-1))


def prepare_geometry(h,preview,source):
    if preview.get('nnt_fragment_geometry',False):return
    old=preview.data;old.calc_loop_triangles();triangles=list(old.loop_triangles)
    original_loops=np.asarray([tuple(t.loops) for t in triangles],dtype=np.int32).reshape(-1)
    vertices=np.empty((len(old.vertices),3),dtype=np.float32);old.vertices.foreach_get('co',vertices.reshape(-1))
    corner_normals=np.asarray([tuple(old.loops[i].normal) for i in original_loops],dtype=np.float32)
    active_name=old.uv_layers.active.name
    mikk_tangents=mikk_signs=None
    if all(len(p.vertices)<=4 for p in old.polygons):
        old.calc_tangents(uvmap=active_name)
        mikk_tangents=np.asarray([tuple(old.loops[i].tangent) for i in original_loops],dtype=np.float32)
        mikk_signs=np.asarray([old.loops[i].bitangent_sign for i in original_loops],dtype=np.float32)
    # Each triangle must have its own three corners: an arbitrary UV quad can
    # use distinct tangent frames across its internal tessellation diagonal.
    faces=[tuple(t.vertices) for t in triangles]
    layers={layer.name:np.asarray([tuple(layer.data[i].uv) for i in original_loops],dtype=np.float32) for layer in old.uv_layers}
    render_name=next((x.name for x in old.uv_layers if x.active_render),active_name)
    smooth=[old.polygons[t.polygon_index].use_smooth for t in triangles]
    data=bpy.data.meshes.new(old.name+'_Fragment')
    data.from_pydata(vertices.tolist(),[],faces);data.update()
    for name,values in layers.items():
        layer=data.uv_layers.new(name=name);layer.data.foreach_set('uv',values.reshape(-1))
    data.uv_layers.active=data.uv_layers[active_name]
    data.uv_layers[render_name].active_render=True
    for polygon,value in zip(data.polygons,smooth):polygon.use_smooth=value
    data.normals_split_custom_set(corner_normals.tolist())
    if mikk_tangents is None:
        # Blender's tangent API accepts triangles/quads, not arbitrary n-gons.
        # Use the exact loop-triangle snapshot without changing source topology.
        data.calc_tangents(uvmap=active_name)
        mikk_tangents=np.asarray([tuple(loop.tangent) for loop in data.loops],dtype=np.float32)
        mikk_signs=np.asarray([loop.bitangent_sign for loop in data.loops],dtype=np.float32)
    for material in old.materials:data.materials.append(material)
    uv=layers[active_name].reshape(-1,3,2)
    frames=np.asarray([tuple(tuple(v) for v in mesh_math._triangle_tangent_frame(
        [old.vertices[i].co.copy() for i in face],us)) for face,us in zip(faces,uv)],dtype=np.float32)
    for axis,name in enumerate(FRAME_NAMES):
        _attribute(data,name,'FLOAT_VECTOR','CORNER',np.repeat(frames[:,axis,:],3,axis=0))
    _attribute(data,BASE,'FLOAT_VECTOR','CORNER',corner_normals)
    _attribute(data,MIKK_T,'FLOAT_VECTOR','CORNER',mikk_tangents)
    _attribute(data,MIKK_SIGN,'FLOAT','CORNER',mikk_signs)
    # A constant corner value survives smooth raster interpolation. It indexes
    # the exact same loop-triangle order used by the canonical surface table.
    _attribute(data,TRIANGLE,'FLOAT','CORNER',np.repeat(np.arange(len(triangles),dtype=np.float32)+1,3))
    _attribute(data,GROOM,'FLOAT_VECTOR','POINT',np.zeros_like(vertices))
    _attribute(data,WEIGHT,'FLOAT','POINT',np.zeros(len(vertices)))
    preview.data=data;preview['nnt_fragment_geometry']=True
    if old.users==0:bpy.data.meshes.remove(old)
    preview['nnt_fragment_groom_signature']=''
    update_groom(h,preview,source)


def update_groom(h,preview,source):
    signature=str(h._groom.signature(source))
    if preview.get('nnt_fragment_groom_signature')==signature:return
    depsgraph=bpy.context.evaluated_depsgraph_get();evaluated=source.evaluated_get(depsgraph)
    mesh=evaluated.to_mesh(preserve_all_data_layers=True,depsgraph=depsgraph)
    try:
        count=len(preview.data.vertices)
        if len(mesh.vertices)!=count:raise ValueError('绘制期间模型拓扑发生变化，请结束后重新进入细修。')
        directions=np.zeros((count,3),dtype=np.float32);weights=np.zeros(count,dtype=np.float32)
        da=mesh.attributes.get(h._groom.DIRECTION);wa=mesh.attributes.get(h._groom.WEIGHT)
        if da is not None and wa is not None:
            da.data.foreach_get('vector',directions.reshape(-1));wa.data.foreach_get('value',weights)
        _attribute(preview.data,GROOM,'FLOAT_VECTOR','POINT',directions*weights[:,None])
        _attribute(preview.data,WEIGHT,'FLOAT','POINT',weights)
        preview['nnt_fragment_groom_signature']=signature
    finally:evaluated.to_mesh_clear()


class Graph:
    def __init__(self,material):self.nodes=material.node_tree.nodes;self.links=material.node_tree.links
    def node(self,kind,name=None):
        node=self.nodes.new(kind)
        if name:node.name=PREFIX+name
        return node
    def put(self,socket,value):
        if isinstance(value,bpy.types.NodeSocket):self.links.new(value,socket)
        else:socket.default_value=value
    def vector(self,op,a,b=None):
        n=self.node('ShaderNodeVectorMath');n.operation=op;self.put(n.inputs[0],a)
        if b is not None:self.put(n.inputs[3] if op=='SCALE' else n.inputs[1],b)
        return n.outputs['Value'] if op in {'DOT_PRODUCT','LENGTH','DISTANCE'} else n.outputs['Vector']
    def scalar(self,op,a,b=None):
        n=self.node('ShaderNodeMath');n.operation=op;self.put(n.inputs[0],a)
        if b is not None:self.put(n.inputs[1],b)
        return n.outputs[0]
    def xyz(self,a,b,c,name=None):
        n=self.node('ShaderNodeCombineXYZ',name)
        for socket,value in zip(n.inputs,(a,b,c)):self.put(socket,value)
        return n.outputs[0]
    def split(self,value):
        n=self.node('ShaderNodeSeparateXYZ');self.put(n.inputs[0],value);return tuple(n.outputs)
    def value(self,name,value):
        n=self.node('ShaderNodeValue',name);n.outputs[0].default_value=value;return n.outputs[0]
    def attribute(self,name,kind='Vector'):
        n=self.node('ShaderNodeAttribute');n.attribute_name=name;return n.outputs[kind]



def _surface_fragment_session(h, material, source):
    """Only expose rendered resources owned by this active universal session."""
    if source is None or material is None or not material.node_tree:return None
    op=h._single_view._paint_operator(bpy.context.scene)
    if op is None or getattr(op,'_runtime_backend',None)!='GPU_COMPUTE':return None
    if source is not bpy.context.scene.nose_toon_normal_settings.target_mesh:return None
    if getattr(op,'_session_target',source) is not source:return None
    canonical=getattr(op,'_gpu_session',None)
    if canonical is None or getattr(canonical,'closed',False):return None
    atlas=material.node_tree.nodes.get('NoseNormal_SingleView_Shadow')
    if atlas is None or atlas.image is None:return None
    field=bpy.data.images.get(atlas.image.get('nnt_fragment_field',''))
    if field is None:return None
    for session in getattr(op,'_live_shadow_sessions',{}).values():
        if (getattr(session,'closed',True) or not (getattr(session,'geometry_source',False)
                or source.get('nose_normal_shadow_atlas_active',False))
                or getattr(session,'normal_session',None) is not canonical
                or getattr(session,'field_image',None) is not field
                or int(getattr(session,'render_count',0))<1):continue
        names=('composed_source_image','composed_curve_image','fragment_gate_image')
        if all(getattr(session,name,None) is not None for name in names):return session
    return None


def _surface_owner_image(session):
    """A small integer lookup; normals and owner IDs must never share mip taps."""
    image=getattr(session,'fragment_owner_image',None)
    if image is not None:return image
    metadata=session.canonical_surface.metadata
    charts=np.asarray(metadata['charts'],dtype=np.int32)
    groups=np.asarray(metadata['surface_groups'],dtype=np.int32)
    width=min(1024,max(1,len(charts)+1));height=max(1,(len(charts)+width)//width)
    pixels=np.zeros((width*height,4),np.float32)
    pixels[1:len(charts)+1,0]=charts+1
    pixels[1:len(charts)+1,1]=groups+1
    pixels[1:len(charts)+1,2:]=1.
    image=bpy.data.images.new(session.image.name+'_FragmentOwners',width=width,height=height,alpha=True,float_buffer=True)
    image.colorspace_settings.name='Non-Color';image.alpha_mode='CHANNEL_PACKED';image.use_half_precision=False
    image.pixels.foreach_set(pixels.reshape(-1));image.update()
    session.fragment_owner_image=image
    return image


def _surface_object_samples(h,material,source,session):
    """Manually interpolate only compatible level-zero complete object normals.

    Hardware Linear filtering also enables mipmaps and blends the integer
    triangle alpha before the shader sees it. Closest is used ONLY to fetch
    each of four texel centres. The final object vectors remain bilinear and
    are normalized after incompatible-chart weights have been removed.
    """
    g=Graph(material);nodes=g.nodes;owner_image=_surface_owner_image(session)
    sw,sh=int(session.source_width),int(session.source_height)
    tw,th=map(int,owner_image.size)
    signature=(119,sw,sh,tw,th)
    if tuple(material.get('nnt_fragment_sampler_dimensions',()))!=signature:
        for node in tuple(nodes):
            if node.name.startswith(PREFIX+'Surface117'):nodes.remove(node)
        material['nnt_fragment_sampler_dimensions']=signature
    preview=h.normal_detail_preview_object_for_source(bpy.context.scene,source,role='HEAD')
    if preview is not None and preview.data.attributes.get(TRIANGLE) is None:
        # Older in-memory preview geometry can outlive a module reload.
        count=len(session.canonical_surface.metadata['charts'])
        if len(preview.data.loops)!=count*3:
            raise ValueError('Preview triangle order does not match the canonical normal surface.')
        _attribute(preview.data,TRIANGLE,'FLOAT','CORNER',np.repeat(np.arange(count,dtype=np.float32)+1,3))

    if nodes.get(PREFIX+'Surface117SourceResult') is None:
        uv=g.node('ShaderNodeUVMap','Surface117UV');uv.uv_map=h.active_uv_map_name(source)
        u,v,_=g.split(uv.outputs['UV'])
        def clamp(value,maximum):return g.scalar('MINIMUM',g.scalar('MAXIMUM',value,0.),float(maximum))
        px=clamp(g.scalar('SUBTRACT',g.scalar('MULTIPLY',u,float(sw)),.5),sw-1)
        py=clamp(g.scalar('SUBTRACT',g.scalar('MULTIPLY',v,float(sh)),.5),sh-1)
        ax=g.scalar('FLOOR',px);ay=g.scalar('FLOOR',py)
        fx=g.scalar('SUBTRACT',px,ax);fy=g.scalar('SUBTRACT',py,ay)
        bx=g.scalar('MINIMUM',g.scalar('ADD',ax,1.),float(sw-1))
        by=g.scalar('MINIMUM',g.scalar('ADD',ay,1.),float(sh-1))
        def metadata(owner,name):
            # Entry zero is explicitly invalid. Encoded triangle+1 can be
            # larger than one; the data image is CHANNEL_PACKED, not opacity.
            index=g.scalar('FLOOR',g.scalar('ADD',owner,.5))
            x=g.scalar('DIVIDE',g.scalar('ADD',g.scalar('MODULO',index,float(tw)),.5),float(tw))
            y=g.scalar('DIVIDE',g.scalar('ADD',g.scalar('FLOOR',g.scalar('DIVIDE',index,float(tw))),.5),float(th))
            texture=g.node('ShaderNodeTexImage','Surface117Owner'+name)
            texture.interpolation='Closest';texture.extension='EXTEND';texture.image=owner_image
            g.put(texture.inputs['Vector'],g.xyz(x,y,0.))
            return g.split(texture.outputs['Color'])
        chart,group,valid=metadata(g.attribute(TRIANGLE,'Fac'),'Fragment')
        totals=0.;sums=[(0.,0.,0.),(0.,0.,0.),(0.,0.,0.)]
        for k,(x,y,wx,wy) in enumerate(((ax,ay,g.scalar('SUBTRACT',1.,fx),g.scalar('SUBTRACT',1.,fy)),
                                      (bx,ay,fx,g.scalar('SUBTRACT',1.,fy)),
                                      (ax,by,g.scalar('SUBTRACT',1.,fx),fy),(bx,by,fx,fy))):
            coord=g.xyz(g.scalar('DIVIDE',g.scalar('ADD',x,.5),float(sw)),
                        g.scalar('DIVIDE',g.scalar('ADD',y,.5),float(sh)),0.)
            taps=[]
            for suffix,attribute in (('Source','composed_source_image'),('Curve','composed_curve_image'),('Baseline',None)):
                texture=g.node('ShaderNodeTexImage','Surface117'+suffix+'Tap'+str(k))
                from . import nose_toon_normal_baker_shadow_atlas_material_gpu as atlas_material
                texture.interpolation='Closest';texture.extension='EXTEND';texture.image=getattr(session,attribute) if attribute else atlas_material.baseline_image(session)
                g.put(texture.inputs['Vector'],coord);taps.append(texture)
            other_chart,other_group,other_valid=metadata(taps[0].outputs['Alpha'],'Tap'+str(k))
            same_chart=g.scalar('LESS_THAN',g.scalar('ABSOLUTE',g.scalar('SUBTRACT',chart,other_chart)),.5)
            same_group=g.scalar('MULTIPLY',g.scalar('GREATER_THAN',group,0.),
                g.scalar('LESS_THAN',g.scalar('ABSOLUTE',g.scalar('SUBTRACT',group,other_group)),.5))
            compatible=g.scalar('MULTIPLY',g.scalar('MULTIPLY',valid,other_valid),g.scalar('MAXIMUM',same_chart,same_group))
            weight=g.scalar('MULTIPLY',g.scalar('MULTIPLY',wx,wy),compatible)
            totals=g.scalar('ADD',totals,weight)
            for axis,tap in enumerate(taps):sums[axis]=g.vector('ADD',sums[axis],g.vector('SCALE',tap.outputs['Color'],weight))
        available=g.scalar('GREATER_THAN',totals,1.e-8)
        valid_node=g.node('ShaderNodeMath','Surface117Valid');valid_node.operation='ADD';g.put(valid_node.inputs[0],available)
        denominator=g.scalar('MAXIMUM',totals,1.e-8)
        fallback=g.vector('SCALE',g.vector('NORMALIZE',g.attribute(BASE)),g.scalar('SUBTRACT',1.,available))
        for suffix,value in zip(('Source','Curve','Baseline'),sums):
            result=g.node('ShaderNodeVectorMath','Surface117'+suffix+'Result');result.operation='NORMALIZE'
            g.put(result.inputs[0],g.vector('ADD',g.vector('SCALE',value,g.scalar('DIVIDE',1.,denominator)),fallback))
    uv=nodes[PREFIX+'Surface117UV'];name=h.active_uv_map_name(source)
    if uv.uv_map!=name:uv.uv_map=name
    # A resolution/session replacement keeps the node graph and rebinds only
    # its data images, without using a stale owner table or stale GPU texture.
    for node in nodes:
        if node.name.startswith(PREFIX+'Surface117Owner') and node.bl_idname=='ShaderNodeTexImage':
            if node.image is not owner_image:node.image=owner_image
    for suffix,attribute in (('Source','composed_source_image'),('Curve','composed_curve_image'),('Baseline',None)):
        from . import nose_toon_normal_baker_shadow_atlas_material_gpu as atlas_material
        image=getattr(session,attribute) if attribute else atlas_material.baseline_image(session)
        for k in range(4):
            texture=nodes[PREFIX+'Surface117'+suffix+'Tap'+str(k)]
            if texture.image is not image:texture.image=image
    return (nodes[PREFIX+'Surface117SourceResult'].outputs['Vector'],
            nodes[PREFIX+'Surface117CurveResult'].outputs['Vector'],nodes[PREFIX+'Surface117Valid'].outputs[0])


def _surface_fragment_textures(h, material, source, session):
    """Stable image bindings; do not relink or tag the material on every stroke."""
    g=Graph(material);nodes=g.nodes;uv_name=h.active_uv_map_name(source)
    result=[]
    for suffix,attribute in (('Source','composed_source_image'),
                             ('Curve','composed_curve_image'),('Gate','fragment_gate_image')):
        name='Surface90'+suffix
        texture=nodes.get(PREFIX+name)
        if texture is None:
            texture=g.node('ShaderNodeTexImage',name)
            texture.interpolation='Linear';texture.extension='EXTEND'
        image=getattr(session,attribute)
        if texture.image is not image:texture.image=image
        uv_node=nodes.get(PREFIX+name+'UV')
        if uv_node is None or uv_node.uv_map!=uv_name or not texture.inputs['Vector'].is_linked:
            h.bind_texture_to_uv_map(material,texture,uv_name,PREFIX+name+'UV')
        result.append(texture)
    return tuple(result)


def _surface_fragment_field(h, material, source, session, fallback):
    """Evaluate the existing main/curve/bridge union at screen fragments.

    Composed RGB is signed object space, already including canvas and grooming.
    Its alpha stores triangle identity: it must never divide or decode RGB.
    Only the gate atlas packs coverage; subtract uncovered sentinel values
    before dividing R/G by B.
    """
    g=Graph(material);nodes=g.nodes
    _,_,gate_tex=_surface_fragment_textures(h,material,source,session)
    source_normal,curve_normal,sampled=_surface_object_samples(h,material,source,session)
    output=nodes.get(PREFIX+'Surface117Field')
    if output is None:
        light=g.node('ShaderNodeCombineXYZ','Surface117Light')
        threshold=g.value('Surface117Threshold',0.)
        source_dot=g.vector('DOT_PRODUCT',source_normal,light.outputs[0])
        curve_dot=g.vector('DOT_PRODUCT',curve_normal,light.outputs[0])
        patch,bridge,coverage=g.split(gate_tex.outputs['Color'])
        denominator=g.scalar('MAXIMUM',coverage,1.e-8)
        limit=g.value('Surface117GateLimit',float(session.fragment_gate_limit))
        uncovered=g.scalar('MULTIPLY',limit,g.scalar('SUBTRACT',1.,coverage))
        patch=g.scalar('DIVIDE',g.scalar('SUBTRACT',patch,uncovered),denominator)
        bridge=g.scalar('DIVIDE',g.scalar('SUBTRACT',bridge,uncovered),denominator)
        use_curve=g.scalar('MULTIPLY',g.scalar('SUBTRACT',1.,g.scalar('GREATER_THAN',patch,0.)),
                           g.scalar('GREATER_THAN',curve_dot,source_dot))
        selected=g.scalar('ADD',source_dot,g.scalar('MULTIPLY',use_curve,g.scalar('SUBTRACT',curve_dot,source_dot)))
        field=g.scalar('DIVIDE',g.scalar('SUBTRACT',threshold,selected),LIGHTING_FIELD_SCALE)
        use_bridge=g.scalar('LESS_THAN',bridge,0.)
        united=g.scalar('ADD',field,g.scalar('MULTIPLY',use_bridge,
                           g.scalar('SUBTRACT',g.scalar('MINIMUM',field,bridge),field)))
        # Keep unloaded/background coverage on the established field path.
        # A sub-texel island with no compatible bilinear tap retains the
        # established surface-owned field, which also searches a bounded
        # canonical neighbourhood. It must not become an unrelated normal.
        valid=g.scalar('MULTIPLY',g.scalar('GREATER_THAN',coverage,1.e-8),sampled)
        output=g.node('ShaderNodeMath','Surface117Field');output.operation='ADD'
        g.put(output.inputs[0],g.scalar('MULTIPLY',valid,united))
        g.put(output.inputs[1],g.scalar('MULTIPLY',g.scalar('SUBTRACT',1.,valid),fallback))
    for socket,value in zip(nodes[PREFIX+'Surface117Light'].inputs,session.light):
        if abs(socket.default_value-float(value))>1.e-7:socket.default_value=float(value)
    socket=nodes[PREFIX+'Surface117Threshold'].outputs[0]
    if abs(socket.default_value-float(session.threshold))>1.e-7:socket.default_value=float(session.threshold)
    socket=nodes[PREFIX+'Surface117GateLimit'].outputs[0]
    if abs(socket.default_value-float(session.fragment_gate_limit))>max(1.e-6,abs(float(session.fragment_gate_limit))*1.e-7):
        socket.default_value=float(session.fragment_gate_limit)
    return output.outputs[0]


def decorate(h,material,source):
    """Compatibility entry point: every model uses the authored GFN preview."""
    return decorate_native_color(h, material, source)


def decorate_native_color(h, material, source):
    """Decode native geometric-tangent composition; keep its Toon atlas intact."""
    if material is None or not material.node_tree or source is None:return
    nodes=material.node_tree.nodes
    effective=nodes.get('NoseNormal_SingleView_EffectiveNormal')
    opacity=nodes.get('NoseNormal_NormalOpacity')
    if effective is None or opacity is None:return
    g=Graph(material)
    # Dedicated v80 graph keeps object-space display pixels in object space
    # through texture filtering. Older tangent images retain their legacy path.
    if nodes.get(PREFIX+'V80Encoded') is None:
        tangent,bitangent,normal=(g.attribute(name) for name in FRAME_NAMES)
        sampled=g.node('ShaderNodeVectorMath','V80Sampled');sampled.operation='SCALE'
        g.put(sampled.inputs[0],effective.outputs['Color'])
        coverage=g.node('ShaderNodeMath','V80Coverage');coverage.operation='DIVIDE'
        coverage.inputs[0].default_value=1.
        g.put(coverage.inputs[1],g.scalar('MAXIMUM',effective.outputs['Alpha'],1.e-6))
        decoded=g.node('ShaderNodeVectorMath','V80Decoded');decoded.operation='NORMALIZE'
        g.put(decoded.inputs[0],g.vector('ADD',g.vector('SCALE',sampled.outputs['Vector'],2.),(-1.,-1.,-1.)))
        x,y,z=g.split(decoded.outputs['Vector'])
        legacy=g.node('ShaderNodeVectorMath','V80LegacyLocal');legacy.operation='NORMALIZE'
        g.put(legacy.inputs[0],g.vector('ADD',g.vector('ADD',g.vector('SCALE',tangent,x),g.vector('SCALE',bitangent,y)),g.vector('SCALE',normal,z)))
        obj=g.node('ShaderNodeVectorMath','V80Object');obj.operation='NORMALIZE'
        local=obj.outputs['Vector']
        transform=g.node('ShaderNodeVectorTransform','V80Transform');transform.vector_type='NORMAL';transform.convert_from='OBJECT';transform.convert_to='WORLD';g.put(transform.inputs[0],local)
        world=g.node('ShaderNodeVectorMath','V80World');world.operation='NORMALIZE';g.put(world.inputs[0],transform.outputs[0])
        smooth=g.vector('NORMALIZE',g.attribute(BASE));mt=g.attribute(MIKK_T)
        mt=g.vector('NORMALIZE',g.vector('SUBTRACT',mt,g.vector('SCALE',smooth,g.vector('DOT_PRODUCT',mt,smooth))))
        sign=g.scalar('SUBTRACT',1.,g.scalar('MULTIPLY',2.,g.scalar('LESS_THAN',g.attribute(MIKK_SIGN,'Fac'),0.)))
        mb=g.vector('SCALE',g.vector('CROSS_PRODUCT',smooth,mt),sign)
        relative=g.node('ShaderNodeVectorMath','V80Tangent');relative.operation='NORMALIZE'
        g.put(relative.inputs[0],g.xyz(*(g.vector('DOT_PRODUCT',local,axis) for axis in (mt,mb,smooth))))
        direction=g.node('ShaderNodeVectorMath','V80Direction');direction.operation='NORMALIZE'
        encoded=g.node('ShaderNodeVectorMath','V80Encoded');encoded.operation='ADD';g.put(encoded.inputs[0],g.vector('SCALE',direction.outputs['Vector'],.5));encoded.inputs[1].default_value=(.5,.5,.5)
    object_space=effective.image is not None and effective.image.get('nnt_normal_space')=='OBJECT'
    # GPU mipmaps average coverage together with object RGB. Divide before
    # decoding so empty UV background cannot bend the border's normal.
    socket=nodes[PREFIX+'V80Sampled'].inputs[3]
    if object_space:
        output=nodes[PREFIX+'V80Coverage'].outputs[0]
        if not socket.is_linked or socket.links[0].from_socket!=output:g.links.new(output,socket)
    else:
        for link in tuple(socket.links):g.links.remove(link)
        if socket.default_value!=1.:socket.default_value=1.
    decoded=nodes[PREFIX+('V80Decoded' if object_space else 'V80LegacyLocal')].outputs['Vector']
    session=_surface_fragment_session(h,material,source)
    if session is not None:
        source_normal,curve_normal,_=_surface_object_samples(h,material,source,session)
        decoded=source_normal if source.get('nose_normal_shadow_atlas_active',False) else curve_normal
        object_space=True
    # When the session closes/fails this reconnects the established image path.
    socket=nodes[PREFIX+'V80Object'].inputs[0]
    if not socket.is_linked or socket.links[0].from_socket!=decoded:g.links.new(decoded,socket)
    mode=getattr(bpy.context.scene.nose_toon_normal_settings,'normal_direction_display','WORLD')
    output=nodes[PREFIX+{'WORLD':'V80World','OBJECT':'V80Object','TANGENT':'V80Tangent'}[mode]].outputs['Vector']
    socket=nodes[PREFIX+'V80Direction'].inputs[0]
    if not socket.is_linked or socket.links[0].from_socket != output:g.links.new(output,socket)
    output=nodes[PREFIX+'V80Encoded'].outputs['Vector']
    if not opacity.inputs[2].is_linked or opacity.inputs[2].links[0].from_socket != output:g.links.new(output,opacity.inputs[2])
    material['nnt_object_normal_display']=bool(object_space)
    if material.get('nnt_native_direction_color') != True:
        material['nnt_native_direction_color']=True
    decorate_native_shadow(h,material,source)


def decorate_native_shadow(h,material,source):
    """Threshold the authored GFN distance field at each screen fragment.

    The original GPU region selection, nose patch and exact distance transform
    remain authoritative. Interpolating their continuous field before the toon
    threshold avoids magnifying a low-resolution, already binary shadow image.
    """
    if source is None or material is None or not material.node_tree:return
    nodes=material.node_tree.nodes
    atlas=nodes.get('NoseNormal_SingleView_Shadow')
    opacity=nodes.get('NoseNormal_ShadowOpacity')
    if atlas is None or opacity is None or atlas.image is None:return
    image=bpy.data.images.get(atlas.image.get('nnt_fragment_field',''))
    op=h._single_view._paint_operator(bpy.context.scene)
    sessions=getattr(op,'_live_shadow_sessions',{}) if op is not None else {}
    valid=image is not None and any(not getattr(session,'closed',True)
        and getattr(session,'field_image',None) is image for session in sessions.values())
    if not valid:
        # A CPU refresh, loaded file or newly created session must never reuse
        # an image from a previous GPU session whose contents are now stale.
        if opacity.inputs[2].is_linked and opacity.inputs[2].links[0].from_node.name in {
                PREFIX+'NativeShade',PREFIX+'NativeBacklightShade'}:
            material.node_tree.links.new(atlas.outputs['Color'],opacity.inputs[2])
        return
    g=Graph(material)
    if nodes.get(PREFIX+'NativeField') is None:
        texture=g.node('ShaderNodeTexImage','NativeField')
        texture.interpolation='Cubic';texture.extension='EXTEND'
        h.bind_texture_to_uv_map(material,texture,h.active_uv_map_name(source),PREFIX+'NativeFieldUV')
        field=texture.outputs['Color']
        softness=g.value('NativeSoftness',0.)
        hard=g.scalar('LESS_THAN',field,0.)
        mapping=g.node('ShaderNodeMapRange');mapping.data_type='FLOAT';mapping.interpolation_type='SMOOTHSTEP';mapping.clamp=True
        g.put(mapping.inputs['Value'],field)
        g.put(mapping.inputs['From Min'],g.scalar('MULTIPLY',softness,-1.))
        g.put(mapping.inputs['From Max'],g.scalar('MAXIMUM',softness,1.e-6))
        mapping.inputs['To Min'].default_value=1.;mapping.inputs['To Max'].default_value=0.
        shade=g.node('ShaderNodeMixRGB','NativeShade');shade.blend_type='MIX'
        g.put(shade.inputs[0],g.scalar('GREATER_THAN',softness,1.e-6))
        g.put(shade.inputs[1],hard);g.put(shade.inputs[2],mapping.outputs['Result'])
    texture=nodes[PREFIX+'NativeField']
    if texture.image is not image:texture.image=image
    channels=nodes.get(PREFIX+'NativeCoverage80')
    if channels is None:
        channels=g.node('ShaderNodeSeparateXYZ','NativeCoverage80')
        g.put(channels.inputs[0],texture.outputs['Color'])
    normalized=nodes.get(PREFIX+'NativeCoverageNorm')
    if normalized is None:
        # A material can survive a module reload from the first v80 graph,
        # where this divide node had no explicit name.
        for link in tuple(channels.outputs['Y'].links):
            candidate=link.to_node
            if candidate.bl_idname=='ShaderNodeMath' and candidate.operation=='DIVIDE':
                normalized=candidate;normalized.name=PREFIX+'NativeCoverageNorm';break
    if normalized is None:
        normalized=g.node('ShaderNodeMath','NativeCoverageNorm');normalized.operation='DIVIDE'
        g.put(normalized.inputs[0],channels.outputs['Y'])
        g.put(normalized.inputs[1],g.scalar('MAXIMUM',channels.outputs['Z'],1.e-8))
    route=nodes.get(PREFIX+'NativeCoverageRoute80')
    if route is None:
        route=g.node('ShaderNodeMath','NativeCoverageRoute80');route.operation='ADD'
        route.inputs[1].default_value=0.
        # Consumers remain attached to one stable scalar output. Switching
        # back to legacy and then packed never loses the consumer list.
        destinations=[link.to_socket for link in tuple(texture.outputs['Color'].links)
                      if link.to_node != channels]
        destinations.extend(link.to_socket for link in tuple(normalized.outputs[0].links))
        for destination in destinations:g.put(destination,route.outputs[0])
    output=normalized.outputs[0] if image.get('nnt_coverage_field_v80') else channels.outputs['X']
    session=_surface_fragment_session(h,material,source)
    if session is not None:
        output=_surface_fragment_field(h,material,source,session,output)
        from . import nose_toon_normal_baker_shadow_atlas_material_gpu as atlas_material
        output=atlas_material.fragment_field(h,material,source,session,output)
    if not route.inputs[0].is_linked or route.inputs[0].links[0].from_socket!=output:
        g.put(route.inputs[0],output)
    # The new atlas keeps distances in fixed structural texels. Its display
    # size must not suddenly change softness at 1024 or reinterpret one fixed
    # reference texel as one output texel. A narrow common UV transition band
    # preserves the same toon boundary for every selected display resolution.
    reference_width=float(atlas.image.get('nnt_fragment_field_reference_width',max(image.size)))
    value=native_shadow_softness(bpy.context.scene.nose_toon_normal_settings,reference_width)
    # Linear interpolation cannot introduce sign overshoot between same-side
    # samples; cubic filtering can create a thin extra shadow/light island.
    if atlas.image.get('nnt_fragment_field_reference_width') and texture.interpolation != 'Linear':
        texture.interpolation='Linear'
    socket=nodes[PREFIX+'NativeSoftness'].outputs[0]
    if abs(socket.default_value-value)>1.e-9:socket.default_value=value
    # Keep distance/normal-edit scaling intact. Hard display selects only the
    # final decoder, including on node graphs restored from older versions.
    controls=getattr(bpy.context.scene,'nose_shadow_atlas',None)
    hard_preview=bool(source.get('nose_normal_shadow_atlas_active',False)
        and getattr(controls,'shadow_atlas_hard_preview',True)
        and getattr(controls,'shadow_atlas_preview_mode','SDF_SHAPE')=='SDF_SHAPE')
    selector=nodes[PREFIX+'NativeShade'].inputs[0]
    for link in tuple(selector.links):g.links.remove(link)
    use_smooth=float(not hard_preview and value>1.e-6)
    if selector.default_value!=use_smooth:selector.default_value=use_smooth
    output=nodes[PREFIX+'NativeShade'].outputs[0]
    # Back lighting already moves the signed field toward its dark endpoint,
    # including fallback/frozen fragments. Never multiply the decoded RGB by
    # the light angle: surviving lit regions must retain their full brightness.
    if not opacity.inputs[2].is_linked or opacity.inputs[2].links[0].from_socket!=output:
        g.links.new(output,opacity.inputs[2])
    if material.get('nnt_native_fragment_shadow') != True:
        material['nnt_native_fragment_shadow']=True


def decorate_universal_shadow(h,material,source,session=None):
    """Compatibility entry point; mesh input no longer selects a light model."""
    return decorate_native_shadow(h,material,source)


def update_material(h,material,source):
    # Composition already includes curve shaping, canvas paint and grooming.
    # Reconstruct only the display basis here; never classify light separately.
    decorate_native_color(h,material,source)
    return False


def update(h,context):
    source=context.scene.nose_toon_normal_settings.target_mesh
    if source is None:return
    preview=h.normal_detail_preview_object_for_source(context.scene,source,role='HEAD')
    if preview is not None and preview.get('nnt_fragment_geometry',False):
        decorate_native_color(h,preview.active_material,source)



def _live_material(h, context, op):
    """Find the live fragment material bound to this canonical paint owner."""
    if (getattr(op, '_runtime_backend', None) != 'GPU_COMPUTE'
            or getattr(op, '_gpu_session', None) is None):
        return None
    source = context.scene.nose_toon_normal_settings.target_mesh
    if source is None or source is not getattr(op, '_session_target', None):
        return None
    preview = h.normal_detail_preview_object_for_source(context.scene, source, role='HEAD')
    if preview is None or not preview.get('nnt_fragment_geometry', False):
        return None
    material = preview.active_material
    if material is None or not material.get('nnt_native_direction_color', False) or not material.node_tree:
        return None
    node = material.node_tree.nodes.get('NoseNormal_SingleView_EffectiveNormal')
    compose = getattr(op, '_live_compose_session', None)
    image = getattr(op, '_normal_image', None)
    if (node is None or image is None or compose is None
            or getattr(compose, 'closed', True) or node.image is not compose.display_image
            or op._gpu_session.image is not image):
        return None
    return material


def _present(h, context, op, material, *, forced=False):
    """Invalidate Eevee's cached shading without uploading stale CPU pixels."""
    started = time.perf_counter()
    # ImageStore writes update the GPU texture directly. Re-tagging a
    # high-poly material on every timer tick forces Blender's dependency graph
    # to reconsider the whole preview object and causes vertex-count-scaled
    # hitches. Only retag when parameters changed or at an explicit boundary.
    material_changed = update_material(
        h, material, context.scene.nose_toon_normal_settings.target_mesh
    )
    if forced or material_changed:
        material.update_tag()
    h.tag_normal_detail_workspace_redraw(getattr(context, 'window', None))
    op._fragment_present_last_time = time.monotonic()
    op._fragment_present_count = int(getattr(op, '_fragment_present_count', 0)) + 1
    op._fragment_present_force_count = int(getattr(op, '_fragment_present_force_count', 0)) + int(forced)
    op._fragment_present_revision = int(context.scene.get('nose_normal_detail_revision', 0))
    held = bool(getattr(op, '_stroke_active', False)) and not forced
    if held and not getattr(op, '_fragment_present_is_held', False):
        # Publish status once per held phase, not an RNA write on every frame.
        context.scene['nose_normal_live_compose_status'] = 'GPU 实时绘制 · 预览上限 60 Hz'
        context.scene['nose_normal_live_shadow_status'] = '黑白阴影：GPU 实时联动 · 预览上限 60 Hz'
        context.scene['nose_normal_detail_perf_status'] = 'GPU Compute：局部笔刷 / 实时法线与阴影'
    op._fragment_present_is_held = held
    op._fragment_present_last_ms = (time.perf_counter() - started) * 1000.0


def install(h):
    old_preview=h.ensure_normal_detail_preview_object
    def preview(scene,source,image,*,role='HEAD'):
        obj=old_preview(scene,source,image,role=role)
        if obj is not None and str(role).upper()=='HEAD':
            prepare_geometry(h,obj,source)
            decorate_native_color(h,obj.active_material,source)
        return obj
    h.ensure_normal_detail_preview_object=preview
    def bind(image):
        # Keep the decoded-direction link stable during GPU updates. The old
        # binding replaced it with the raw texture and reconnected it every
        # timer, tagging the material/depsgraph despite unchanged geometry.
        for material in bpy.data.materials:
            if not material.node_tree or not material.get(h._single_view.TAG):
                continue
            node=material.node_tree.nodes.get('NoseNormal_SingleView_EffectiveNormal')
            if node is not None and 'Head' in material.name and node.image is not image:
                node.image=image
        update(h,bpy.context)
    h._single_view._bind_effective=bind
    old_live=h._single_view._live_update
    def live(context,op,bounds=None):
        result=old_live(context,op,bounds)
        update(h,context)
        return result
    h._single_view._live_update=live


    cls = h.NOSE_NORMAL_OT_detail_paint_session
    old_service = cls._service_gpu_sdf_preview
    def service(self, context, *, force=False):
        if (context.scene.get('nose_normal_sdf_preview_resolution_switching',False)
                and not context.scene.get('nose_normal_sdf_preview_resolution_dirty',False)
                and not getattr(self,'_preview_resolution_rebuilding',False)):
            # A saved file/earlier inactive-preview callback may leave a stale
            # switching flag without a pending transaction. It must not freeze
            # every subsequent stroke and undo behind an obsolete atlas.
            context.scene['nose_normal_sdf_preview_resolution_switching'] = False
        if (context.scene.get('nose_normal_sdf_preview_resolution_switching',False)
                or getattr(self,'_preview_resolution_rebuilding',False)
                or getattr(self,'_preview_resolution_blocked','')):
            return False
        material = _live_material(h, context, self)
        groom = h._groom._ACTIVE
        groom_held = bool(groom is not None and getattr(groom, '_stroke', False))
        if (material is not None and not force
                and context.scene.nose_toon_normal_settings.single_view_shadow_update != 'IDLE'
                and (getattr(self, '_stroke_active', False) or groom_held)):
            if not getattr(self, '_gpu_sdf_preview_pending', False):
                return False
            now = time.monotonic()
            if now - float(getattr(self, '_fragment_present_last_time', 0.0)) < 1.0 / 60.0:
                # Keep pending set: a stationary held brush must still display
                # the final event when the next presentation deadline arrives.
                return False
            try:
                # The live normal texture and shadow evaluator share the same
                # source + curve + paint + groom composition on every model.
                # Do not show canonical-only normals while shading a composed face.
                bounds = getattr(self, '_single_view_compose_bounds', None)
                if not h._single_view._live_update(context, self, bounds):
                    return old_service(self, context, force=force)
                self._single_view_compose_bounds = None
                self._single_view_last_compose_time = now
                # Preview quality applies to the visible face as well as the UV
                # tile. Render the resident selected-resolution field on the GPU;
                # keep CPU readback/normal persistence outside this held path.
                if not h._live_shadow.update(h,context,self,interactive=True):
                    return False
                _present(h, context, self, material)
            except Exception as exc:
                # Retain the request and durable save bounds. A transient
                # shader/session error must not end the modal paint session.
                self._gpu_sdf_preview_pending = True
                context.scene['nose_normal_live_shadow_status'] = 'GPU 阴影错误：' + str(exc)
                context.scene['nose_normal_sdf_profile_error'] = str(exc)
                return False
            if context.scene.get('nose_normal_sdf_profile_error', ''):
                context.scene['nose_normal_sdf_profile_error'] = ''
            self._fragment_atlas_update_count = int(getattr(self, '_fragment_atlas_update_count', 0)) + 1
            self._gpu_sdf_preview_pending = False
            # Durable CPU-sync bounds survive until release. Compositing and
            # the shadow field already include all consumed GPU stamps.
            return True
        result = old_service(self, context, force=force)
        if material is not None and (force or result):
            # Release can carry a final stamp even if the last presentation was
            # less than one frame ago; all models keep that final stamp.
            _present(h, context, self, material, forced=force)
        return result
    cls._service_gpu_sdf_preview = service


    old_release = cls._release_gpu_session
    def release(self, *, sync):
        error = None
        if (sync and getattr(self, '_single_view_compose_bounds', None) is not None
                and getattr(self, '_gpu_session', None) is not None):
            # Finish/cancel can bypass the LEFTMOUSE release event. Synchronize
            # deferred atlases before old_release preserves their CPU images.
            try:
                with bpy.context.temp_override(scene=self._scene):
                    if _live_material(h, bpy.context, self) is not None:
                        self._service_gpu_sdf_preview(bpy.context, force=True)
            except Exception as exc:
                error = exc
        result = old_release(self, sync=sync)
        if error is not None:
            raise error
        return result
    cls._release_gpu_session = release
