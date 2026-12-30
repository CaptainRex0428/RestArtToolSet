"""Exact mesh normals and topology-owned references for a UV presentation.

The common GFN solve may use a small resident atlas. A texel from an unrelated
packed UV island is never a valid substitute for a triangle absent from it.
This adapter rasterizes triangle identity/barycentrics and a *surface* donor,
while retaining exact corner normals in a compact, resolution-independent table.
No light classification or toon material rule is implemented here.
"""
from __future__ import annotations

import heapq
import math
import numpy as np
from . import nose_toon_normal_baker_mesh as mesh_math

_SHADERS = {}

# Consumers declare samplers surface_geometry, surface_triangles,
# surface_reference_owners, plus IVEC2
# surface_size, INT surface_table_width, IVEC2 surface_reference_size.
GLSL_SOURCE = r'''
vec4 surface_record(int triangle, int offset) {
    int index=triangle*7+offset;
    return texelFetch(surface_triangles,ivec2(index%surface_table_width,index/surface_table_width),0);
}
mat3 surface_triangle_frame(int triangle) {
    return mat3(surface_record(triangle,0).xyz,surface_record(triangle,1).xyz,surface_record(triangle,2).xyz);
}
int surface_triangle_chart(int triangle) {
    return triangle<0?-1:int(surface_record(triangle,6).x);
}
// A geometry-continuity group is stored separately from the packed UV chart
// in row 6.w.  UV charts intentionally split at seams, but an authored
// smooth edge may still be the same physical surface.  Shadow transport can
// use this group to cross that seam without allowing unrelated packed islands
// to bleed into one another.
int surface_triangle_surface_group(int triangle) {
    return triangle<0?-1:int(surface_record(triangle,6).w);
}
bool surface_triangles_compatible(int first,int second) {
    if(first<0 || second<0)return false;
    if(surface_triangle_chart(first)==surface_triangle_chart(second))return true;
    int a=surface_triangle_surface_group(first),b=surface_triangle_surface_group(second);
    return a>=0 && a==b;
}
bool exact_surface(vec2 uv, out mat3 frame, out vec3 source, out ivec2 donor, out int triangle) {
    ivec2 p=clamp(ivec2(uv*vec2(surface_size)),ivec2(0),surface_size-1);
    vec4 data=texelFetch(surface_geometry,p,0);
    if(data.x<0.5){frame=mat3(1);source=vec3(0,0,1);donor=ivec2(-1);triangle=-1;return false;}
    triangle=int(data.x)-1;
    frame=surface_triangle_frame(triangle);
    // Hardware interpolation snaps raster vertices to a subpixel grid. On
    // thin facial triangles that perturbs corner normals visibly; evaluate
    // barycentrics at the requested UV using original float coordinates.
    vec2 a=vec2(surface_record(triangle,0).w,surface_record(triangle,1).w);
    vec2 b=vec2(surface_record(triangle,2).w,surface_record(triangle,3).w);
    vec2 c=vec2(surface_record(triangle,4).w,surface_record(triangle,5).w);
    vec2 e1=b-a,e2=c-a,d=uv-a;
    float determinant=e1.x*e2.y-e1.y*e2.x;
    vec3 weights=vec3(data.y,data.z,1.0-data.y-data.z);
    if(abs(determinant)>1.e-20){
        float w1=(d.x*e2.y-d.y*e2.x)/determinant;
        float w2=(e1.x*d.y-e1.y*d.x)/determinant;
        weights=vec3(1.0-w1-w2,w1,w2);
    }
    if(data.y<-.5){weights=max(weights,vec3(0));weights/=max(dot(weights,vec3(1)),1.e-12);}
    source=normalize(surface_record(triangle,3).xyz*weights.x
                    +surface_record(triangle,4).xyz*weights.y
                    +surface_record(triangle,5).xyz*weights.z);
    int index=int(data.w)-1;
    donor=index<0?ivec2(-1):ivec2(index%surface_reference_size.x,index/surface_reference_size.x);
    return true;
}
bool exact_surface(vec2 uv, out mat3 frame, out vec3 source, out ivec2 donor) {
    int triangle;return exact_surface(uv,frame,source,donor,triangle);
}
vec2 surface_owned_sample_uv(vec2 uv,int triangle) {
    // A gutter in a small presentation atlas can lie many canonical texels
    // outside the island. Sample the surface represented by that gutter,
    // never the empty canonical UV location (which would restore mesh normals).
    // Keep the original owner/TBN; looking up ownership again at the projected
    // boundary could select a different triangle in the presentation raster.
    if(triangle<0)return uv;
    ivec2 p=clamp(ivec2(uv*vec2(surface_size)),ivec2(0),surface_size-1);
    vec4 data=texelFetch(surface_geometry,p,0);
    if(data.y>=-.5)return uv;
    vec2 a=vec2(surface_record(triangle,0).w,surface_record(triangle,1).w);
    vec2 b=vec2(surface_record(triangle,2).w,surface_record(triangle,3).w);
    vec2 c=vec2(surface_record(triangle,4).w,surface_record(triangle,5).w);
    vec2 e1=b-a,e2=c-a,d=uv-a;
    float determinant=e1.x*e2.y-e1.y*e2.x;
    if(abs(determinant)<=1.e-20)return uv;
    float w1=(d.x*e2.y-d.y*e2.x)/determinant;
    float w2=(e1.x*d.y-e1.y*d.x)/determinant;
    vec3 weights=max(vec3(1.-w1-w2,w1,w2),vec3(0));
    weights/=max(dot(weights,vec3(1)),1.e-12);
    return a*weights.x+b*weights.y+c*weights.z;
}
mat3 surface_reference_frame(ivec2 donor) {
    if(any(lessThan(donor,ivec2(0))))return mat3(1);
    int triangle=int(texelFetch(surface_reference_owners,donor,0).r);
    return triangle>=0?surface_triangle_frame(triangle):mat3(1);
}
vec4 sample_reference_vector(sampler2D tex, vec2 uv) {
    mat3 frame;vec3 source;ivec2 donor;int triangle;
    if(!exact_surface(uv,frame,source,donor,triangle))return vec4(0);
    vec2 p=clamp(uv*vec2(surface_reference_size)-0.5,vec2(0),vec2(surface_reference_size-1));
    ivec2 a=ivec2(floor(p)),b=min(a+1,surface_reference_size-1);vec2 f=p-vec2(a);
    vec4 value=vec4(0);float total=0.0;
    for(int y=0;y<2;++y)for(int x=0;x<2;++x){
        ivec2 q=ivec2(x==0?a.x:b.x,y==0?a.y:b.y);
        int other=int(texelFetch(surface_reference_owners,q,0).r);
        if(!surface_triangles_compatible(other,triangle))continue;
        float weight=(x==0?1.0-f.x:f.x)*(y==0?1.0-f.y:f.y);
        vec4 entry=texelFetch(tex,q,0);
        value+=vec4(surface_triangle_frame(other)*entry.rgb,entry.a)*weight;total+=weight;
    }
    if(total>1.e-8)return value/total;
    if(any(lessThan(donor,ivec2(0))))return vec4(0);
    vec4 entry=texelFetch(tex,donor,0);
    return vec4(surface_reference_frame(donor)*entry.rgb,entry.a);
}
vec3 sample_reference_object(sampler2D tex, vec2 uv) {
    vec4 value=sample_reference_vector(tex,uv);
    if(length(value.xyz)>1.e-8)return normalize(value.xyz);
    mat3 frame;vec3 source;ivec2 donor;
    exact_surface(uv,frame,source,donor);
    return source;
}
'''

# Optional correction declarations: FLOAT_2D surface_corner_groups;
# INT surface_group_table_width, surface_correction_width. The caller declares
# its correction sampler(s), passes them to corrected_surface_normal, and calls
# CorrectionField.bind for each sampler. Existing exact-surface APIs are intact.
CORRECTION_GLSL_SOURCE = r'''
vec4 corner_correction(sampler2D correction, int group) {
    return texelFetch(correction,ivec2(group%surface_correction_width,group/surface_correction_width),0);
}
vec3 corrected_surface_normal(vec2 uv, sampler2D correction) {
    mat3 frame;vec3 source;ivec2 donor;int triangle;
    if(!exact_surface(uv,frame,source,donor,triangle))return source;
    ivec2 p=clamp(ivec2(uv*vec2(surface_size)),ivec2(0),surface_size-1);
    vec4 data=texelFetch(surface_geometry,p,0);
    vec2 a=vec2(surface_record(triangle,0).w,surface_record(triangle,1).w);
    vec2 b=vec2(surface_record(triangle,2).w,surface_record(triangle,3).w);
    vec2 c=vec2(surface_record(triangle,4).w,surface_record(triangle,5).w);
    vec2 e1=b-a,e2=c-a,d=uv-a;float determinant=e1.x*e2.y-e1.y*e2.x;
    vec3 weights=vec3(data.y,data.z,1.0-data.y-data.z);
    if(abs(determinant)>1.e-20){
        float w1=(d.x*e2.y-d.y*e2.x)/determinant;
        float w2=(e1.x*d.y-e1.y*d.x)/determinant;
        weights=vec3(1.0-w1-w2,w1,w2);
    }
    if(data.y<-.5){weights=max(weights,vec3(0));weights/=max(dot(weights,vec3(1)),1.e-12);}
    ivec3 groups=ivec3(texelFetch(surface_corner_groups,
        ivec2(triangle%surface_group_table_width,triangle/surface_group_table_width),0).xyz);
    vec4 q0=corner_correction(correction,groups.x),q1=corner_correction(correction,groups.y),q2=corner_correction(correction,groups.z);
    if(dot(q0,q1)<0.0)q1=-q1;if(dot(q0,q2)<0.0)q2=-q2;
    vec4 q=normalize(q0*weights.x+q1*weights.y+q2*weights.z);
    return normalize(source+2.0*cross(q.xyz,cross(q.xyz,source)+q.w*source));
}
'''

_CORRECTION_BUILD = r'''
vec4 entry(sampler2D tex,int index){return texelFetch(tex,ivec2(index%table_width,index/table_width),0);}
vec3 unit_vector(vec3 v){return length(v)>1.e-12?normalize(v):vec3(0,0,1);}
vec4 rotation_between(vec3 a,vec3 b){
    a=unit_vector(a);b=unit_vector(b);float cosine=clamp(dot(a,b),-1.0,1.0);
    if(cosine<-.999999){vec3 axis=abs(a.x)<.9?vec3(1,0,0):vec3(0,1,0);return vec4(unit_vector(cross(a,axis)),0);}
    return normalize(vec4(cross(a,b),1.0+cosine));
}
void main(){
    int group=int(gl_GlobalInvocationID.x);if(group>=group_count)return;
    ivec2 range=ivec2(entry(group_ranges,group).xy);vec4 total=vec4(0),anchor=vec4(0,0,0,1);
    for(int j=0;j<range.y;++j){
        vec2 sample_data=entry(group_samples,range.x+j).xy;int index=int(sample_data.x);
        ivec2 point=ivec2(index%reference_size.x,index/reference_size.x);
        int triangle=int(texelFetch(reference_owners,point,0).r);
        int record=triangle*7;
        mat3 frame=mat3(entry(triangle_table,record).xyz,entry(triangle_table,record+1).xyz,entry(triangle_table,record+2).xyz);
        vec4 q=rotation_between(frame*texelFetch(raw_reference,point,0).xyz,frame*texelFetch(changed_reference,point,0).xyz);
        if(j==0)anchor=q;else if(dot(q,anchor)<0.0)q=-q;
        total+=q*sample_data.y;
    }
    vec4 result=length(total)>1.e-12?normalize(total):vec4(0,0,0,1);
    imageStore(correction_output,ivec2(group%table_width,group/table_width),result);
}
'''

_VERTEX = r'''
void main(){
    gl_Position=vec4(uv*2.0-1.0,-1,1);
    weights=bary;identity=triangle_data;
}
'''
_FRAGMENT = r'''
void main(){
    int triangle=int(identity.x);
    vec2 uv=gl_FragCoord.xy/vec2(image_size);
    vec2 p=uv*vec2(reference_size)-0.5;
    ivec2 a=ivec2(floor(p));
    float best=1.0e30;int donor=int(identity.y);
    for(int y=0;y<2;++y)for(int x=0;x<2;++x){
        ivec2 q=clamp(a+ivec2(x,y),ivec2(0),reference_size-1);
        if(int(texelFetch(reference_owner,q,0).r)==triangle){
            float distance=dot(vec2(q)-p,vec2(q)-p);
            if(distance<best){best=distance;donor=q.y*reference_size.x+q.x;}
        }
    }
    geometry=vec4(float(triangle+1),weights,float(donor+1));
}
'''

_SEED_VERTEX = r'''
void main(){
    gl_Position=vec4(uv*2.0-1.0,0,1);
    seed_a=corner_a;seed_b=corner_b;seed_c=corner_c;seed_identity=triangle_data;
}
'''
_SEED_FRAGMENT = r'''
float segment_distance_squared(vec2 p,vec2 a,vec2 b){
    vec2 edge=b-a;
    vec2 nearest=a+edge*clamp(dot(p-a,edge)/max(dot(edge,edge),1.e-20),0.,1.);
    return dot(p-nearest,p-nearest);
}
void main(){
    vec2 p=gl_FragCoord.xy,a=seed_a*vec2(image_size);
    vec2 b=seed_b*vec2(image_size),c=seed_c*vec2(image_size);
    vec2 e1=b-a,e2=c-a,d=p-a;
    float det=e1.x*e2.y-e1.y*e2.x;
    float distance=min(segment_distance_squared(p,a,b),
        min(segment_distance_squared(p,b,c),segment_distance_squared(p,c,a)));
    if(abs(det)>1.e-20){
        float w1=(d.x*e2.y-d.y*e2.x)/det;
        float w2=(e1.x*d.y-e1.y*d.x)/det;
        if(w1>=0.&&w2>=0.&&w1+w2<=1.)distance=0.;
    }
    // Any non-empty triangle is within sqrt(.5) pixels of a texel centre.
    // Only a bounded footprint is seeded; nearest-surface depth resolves ties
    // between nearby islands rather than depending on triangle draw order.
    if(distance>.5625)discard;
    // Real interior samples have depth zero and are therefore immutable.
    gl_FragDepth=.00001+distance/.56252;
    geometry=vec4(seed_identity.x+1.,-2.,0.,seed_identity.y+1.);
}
'''

_GUTTER = r'''
void main(){
    ivec2 p=ivec2(gl_GlobalInvocationID.xy);
    if(any(greaterThanEqual(p,image_size)))return;
    vec4 value=texelFetch(original_geometry,p,0);
    if(value.x<.5){
        int best=5;
        for(int y=-2;y<=2;++y)for(int x=-2;x<=2;++x){
            int distance=x*x+y*y;if(distance==0 || distance>4 || distance>=best)continue;
            ivec2 q=p+ivec2(x,y);
            if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,image_size)))continue;
            vec4 candidate=texelFetch(original_geometry,q,0);
            if(candidate.x>.5){value=candidate;value.y=-2.0;best=distance;}
        }
    }
    imageStore(padded_geometry,p,value);
}
'''


def _normalize(values):
    values=np.asarray(values,dtype=np.float64)
    return values/np.maximum(np.linalg.norm(values,axis=-1,keepdims=True),1.e-12)


def _corner_reference_groups(vertices, positions, corners, uv, charts, owners, donors, size,
                             surface_groups=None):
    """Gather one correction reference per smooth geometric corner group.

    All UV copies of a smooth corner share this group; deliberate split normals
    retain independent groups. Corner-angle weights remove triangulation bias.
    """
    rw,rh=size;ids=np.empty(vertices.shape,dtype=np.int32);lookup={};gather=[]
    if surface_groups is None:
        surface_groups=np.full(len(charts),-1,dtype=np.int32)
    for tri,vs in enumerate(vertices):
        for corner,vertex in enumerate(vs):
            # Imported custom normals can differ by ~7e-5 from quantization
            # across an otherwise smooth edge. A 1e-4 vector tolerance merges
            # only this numerical noise (<0.006 degrees), not authored creases.
            candidates=lookup.setdefault(int(vertex),[]);group=None
            normal=corners[tri,corner]
            for previous,identity in candidates:
                if np.linalg.norm(normal-previous)<=1.e-4:group=identity;break
            if group is None:
                group=len(gather);candidates.append((normal.copy(),group));gather.append({})
            ids[tri,corner]=group
            e1=positions[vs[(corner+1)%3]]-positions[vertex]
            e2=positions[vs[(corner+2)%3]]-positions[vertex]
            angle=math.acos(float(np.clip(np.dot(e1,e2)/max(np.linalg.norm(e1)*np.linalg.norm(e2),1.e-20),-1,1)))
            angle=max(angle,1.e-8)
            p=np.clip(uv[tri,corner]*np.asarray(size)-.5,(0,0),(rw-1,rh-1));a=np.floor(p).astype(int);b=np.minimum(a+1,(rw-1,rh-1));fraction=p-a
            samples={}
            for y,x in ((0,0),(0,1),(1,0),(1,1)):
                q=(a[0] if x==0 else b[0],a[1] if y==0 else b[1]);index=q[1]*rw+q[0];other=owners[index]
                compatible=(other>=0 and
                    (charts[other]==charts[tri] or
                     (surface_groups[other]>=0 and
                      surface_groups[other]==surface_groups[tri])))
                if not compatible:continue
                weight=(1-fraction[0] if x==0 else fraction[0])*(1-fraction[1] if y==0 else fraction[1])
                samples[index]=samples.get(index,0.)+float(weight)
            total=sum(samples.values())
            if total<1.e-8:
                samples={} if donors[tri]<0 else {int(donors[tri]):1.};total=1.
            for index,weight in samples.items():
                gather[group][index]=gather[group].get(index,0.)+weight*angle/total
    ranges=np.zeros((len(gather),2),dtype=np.int32);samples=[]
    for group,entries in enumerate(gather):
        total=sum(entries.values());ranges[group]=(len(samples),len(entries))
        samples.extend((index,weight/max(total,1.e-20))for index,weight in sorted(entries.items()))
    return ids,ranges,np.asarray(samples,dtype=np.float32).reshape(-1,2)


def prepare(context,obj,cache):
    """CPU-only immutable geometry table; cached for this resident solve."""
    existing=cache.get('_exact_surface_metadata')
    # Keep hot-reloaded sessions from reusing a pre-surface-group table.  The
    # row-6.w geometry continuity field is required by shadow transport; an
    # older cached table would contain only UV charts (all zero in .w).
    if existing is not None and 'surface_groups' in existing:return existing
    surface=cache['surface_data'];rw=int(cache['width']);rh=int(cache['height'])
    if not hasattr(surface,'owners'):
        raise ValueError('Exact surface references require triangle-owned surface data.')
    depsgraph=context.evaluated_depsgraph_get();evaluated=obj.evaluated_get(depsgraph)
    mesh=evaluated.to_mesh(preserve_all_data_layers=True,depsgraph=depsgraph)
    try:
        mesh.calc_loop_triangles();triangles=list(mesh.loop_triangles)
        vertices=np.asarray([tuple(tri.vertices) for tri in triangles],dtype=np.int32)
        loops=np.asarray([tuple(tri.loops) for tri in triangles],dtype=np.int32)
        positions=np.asarray([tuple(v.co) for v in mesh.vertices],dtype=np.float64)
        corners=np.asarray([tuple(loop.normal) for loop in mesh.loops],dtype=np.float64)[loops]
        uv=np.asarray([tuple(entry.uv) for entry in mesh.uv_layers.active.data],dtype=np.float64)[loops]
        centers=positions[vertices].mean(axis=1);center_uv=uv.mean(axis=1)
        center_normals=_normalize(corners.mean(axis=1))
        # Reuse the exact triangle bases that built the structural source.
        frames=np.asarray([frame[0] for frame in surface.triangle_frames],dtype=np.float64)
        if len(frames)!=len(triangles):raise ValueError('Surface topology changed during preview construction.')
        owners=np.asarray(surface.owners,dtype=np.int32).reshape(-1)
        pixels=np.flatnonzero(owners>=0);order=np.argsort(owners[pixels],kind='stable');pixels=pixels[order]
        owned=owners[pixels];starts=np.searchsorted(owned,np.arange(len(triangles)+1))
        donors=np.full(len(triangles),-1,dtype=np.int32)
        for tri in range(len(triangles)):
            candidates=pixels[starts[tri]:starts[tri+1]]
            if len(candidates):
                coord=np.column_stack(((candidates%rw+.5)/rw,(candidates//rw+.5)/rh))
                donors[tri]=candidates[np.argmin(np.sum((coord-center_uv[tri])**2,axis=1))]
        direct=donors>=0
        # Edge adjacency follows the mesh, regardless of how UV islands pack.
        # Do not jump through a vertex contact or across an opposing inner lip.
        edges={};position_edges={};adjacency=[set() for _ in triangles];chart_neighbors=[set() for _ in triangles]
        for tri,vs in enumerate(vertices):
            for slot,(i,j) in enumerate(((0,1),(1,2),(2,0))):
                key=tuple(sorted((int(vs[i]),int(vs[j]))))
                for other in edges.setdefault(key,[]):
                    adjacency[tri].add(other);adjacency[other].add(tri)
                    # Match the UV coordinates of BOTH shared mesh vertices.
                    # Equal raster occupancy is never evidence of UV identity.
                    other_vertices=vertices[other]
                    other_i=int(np.flatnonzero(other_vertices==vs[i])[0])
                    other_j=int(np.flatnonzero(other_vertices==vs[j])[0])
                    if (np.max(np.abs(uv[tri,i]-uv[other,other_i]))<=1.e-6
                            and np.max(np.abs(uv[tri,j]-uv[other,other_j]))<=1.e-6):
                        chart_neighbors[tri].add(other);chart_neighbors[other].add(tri)
                edges[key].append(tri)
                # Imported FBX/OBJ meshes sometimes duplicate the two vertex
                # records at a UV seam.  Such triangles are physically
                # adjacent even though their integer vertex IDs differ.  A
                # quantized position edge list lets the geometry transport
                # group recover that continuity without merging near-but-not-
                # coincident facial features.
                qa=tuple(np.round(positions[int(vs[i])],decimals=7))
                qb=tuple(np.round(positions[int(vs[j])],decimals=7))
                position_edges.setdefault(tuple(sorted((qa,qb))),[]).append((tri,i,j))
        charts=np.full(len(triangles),-1,dtype=np.int32);chart_count=0
        for tri in range(len(triangles)):
            if charts[tri]>=0:continue
            charts[tri]=chart_count;todo=[tri]
            while todo:
                for other in chart_neighbors[todo.pop()]:
                    if charts[other]<0:charts[other]=chart_count;todo.append(other)
            chart_count+=1
        # Build a second connectivity field for geometry transport.  Unlike
        # ``charts`` this deliberately ignores UV identity, but only crosses
        # a shared mesh edge when the corresponding authored corner normals
        # are smooth.  This fixes shadows stopping at a UV seam while keeping
        # real creases and separate packed islands isolated.
        parent=np.arange(len(triangles),dtype=np.int32)
        def find(index):
            while parent[index]!=index:
                parent[index]=parent[parent[index]];index=int(parent[index])
            return index
        def union(first,second):
            first=find(int(first));second=find(int(second))
            if first!=second:parent[second]=first
        for candidates in position_edges.values():
            # Match the runtime surface-neighbour contract: a geometric edge
            # with more than two incident triangles is non-manifold and must
            # never become a transport bridge between UV islands.
            if len(candidates)!=2:continue
            for index,(tri,i,j) in enumerate(candidates):
                for other,other_i,other_j in candidates[index+1:]:
                    if tri==other:continue
                    # Edge winding can be opposite on the neighboring face;
                    # map the loop normals by endpoint position before the
                    # smoothness test rather than assuming matching order.
                    first_pos=positions[int(vertices[tri,i])]
                    other_pos=positions[int(vertices[other,other_i])]
                    if np.linalg.norm(first_pos-other_pos)<=1.e-6:
                        oi,oj=other_i,other_j
                    else:
                        oi,oj=other_j,other_i
                    smooth=(float(np.dot(corners[tri,i],corners[other,oi]))>=.94
                            and float(np.dot(corners[tri,j],corners[other,oj]))>=.94)
                    if smooth:union(tri,other)
        roots=np.asarray([find(i) for i in range(len(triangles))],dtype=np.int32)
        surface_groups=np.full(len(triangles),-1,dtype=np.int32);group_lookup={}
        for tri,root in enumerate(roots):
            if int(root) not in group_lookup:group_lookup[int(root)]=len(group_lookup)
            surface_groups[tri]=group_lookup[int(root)]
        distance=np.full(len(triangles),np.inf);seeds=np.full(len(triangles),-1,dtype=np.int32)
        pending=[]
        for tri in np.flatnonzero(direct):
            distance[tri]=0;seeds[tri]=tri;heapq.heappush(pending,(0.,int(tri),int(tri)))
        while pending:
            cost,tri,seed=heapq.heappop(pending)
            if cost!=distance[tri] or seed!=seeds[tri]:continue
            for other in adjacency[tri]:
                if direct[other]:continue
                alignment=float(np.dot(center_normals[seed],center_normals[other]))
                if alignment<.5:continue
                step=float(np.linalg.norm(centers[tri]-centers[other]))
                proposal=cost+max(step,1.e-12)*(2.-alignment)
                if proposal<distance[other]:
                    distance[other]=proposal;seeds[other]=seed;donors[other]=donors[seed]
                    heapq.heappush(pending,(proposal,int(other),seed))
        table=np.ones((len(triangles),7,4),dtype=np.float32)
        table[:,:3,:3]=frames;table[:,3:6,:3]=corners
        table[:,:6,3]=uv.reshape(-1,6)
        table[:,6,0]=charts;table[:,6,1]=np.where(np.isfinite(distance),distance,-1.)
        table[:,6,2]=seeds;table[:,6,3]=surface_groups
        corner_groups,group_ranges,group_samples=_corner_reference_groups(
            vertices,positions,corners,uv,charts,owners,donors,(rw,rh),surface_groups)
        result={'uv':uv.astype(np.float32),'table':table.reshape(-1,4),'owners':owners,
                'donors':donors,'reference_size':(rw,rh),'vertices':vertices,'positions':positions,
                'center_positions':centers,'center_normals':center_normals,'seeds':seeds,
                'charts':charts,'surface_groups':surface_groups,'donor_surface_distance':distance,
                'corner_groups':corner_groups,'group_ranges':group_ranges,
                'group_samples':group_samples,'group_count':len(group_ranges),
                'statistics':{'triangles':len(triangles),'direct_triangles':int(direct.sum()),
                    'adjacent_triangles':int(np.count_nonzero((~direct)&(donors>=0))),
                    'unrepresented_triangles':int(np.count_nonzero(donors<0)),
                    'uv_charts':int(chart_count),
                    'smooth_corner_groups':int(len(group_ranges)),
                    'maximum_donor_surface_distance':float(np.max(distance[np.isfinite(distance)]))}}
        cache['_exact_surface_metadata']=result
        return result
    finally:evaluated.to_mesh_clear()


def exact_surface_numpy(metadata, triangle_indices, barycentric, uv):
    """Chunked-export counterpart to exact_surface; -1 means uncovered.

    The caller's full-resolution surface raster supplies the actual triangle
    indices and barycentrics. No high-resolution Python frame-list is needed.
    Returns object frames (rows T/B/N), exact object normals, donor flat indices.
    """
    triangle_indices=np.asarray(triangle_indices,dtype=np.int32).reshape(-1)
    barycentric=np.asarray(barycentric,dtype=np.float64).reshape(-1,3)
    uv=np.asarray(uv,dtype=np.float64).reshape(-1,2)
    valid=triangle_indices>=0;safe=np.maximum(triangle_indices,0)
    table=metadata['table'].reshape(-1,7,4)
    frames=table[safe,:3,:3].astype(np.float64)
    normals=_normalize(np.sum(table[safe,3:6,:3]*barycentric[:,:,None],axis=1))
    frames[~valid]=np.eye(3);normals[~valid]=(0.,0.,1.)
    donors=metadata['donors'][safe].copy();donors[~valid]=-1
    rw,rh=metadata['reference_size'];owners=metadata['owners']
    p=uv*np.asarray((rw,rh))-.5;a=np.floor(p).astype(np.int32)
    best=np.full(len(uv),np.inf)
    for y,x in ((0,0),(0,1),(1,0),(1,1)):
        q=np.clip(a+(x,y),(0,0),(rw-1,rh-1));index=q[:,1]*rw+q[:,0]
        distance=np.sum((q-p)**2,axis=1)
        use=valid&(owners[index]==triangle_indices)&(distance<best)
        donors[use]=index[use];best[use]=distance[use]
    return frames,normals,donors


def sample_reference_vector_numpy(values, uv, triangle_indices, metadata):
    """CPU counterpart to GLSL sample_reference_vector, without normalization.

    `values` are decoded tangent XYZ plus scalar weight at the reference size.
    Work in bounded caller-supplied chunks; returned vectors are object-space.
    """
    uv=np.asarray(uv,dtype=np.float64).reshape(-1,2)
    triangle_indices=np.asarray(triangle_indices,dtype=np.int32).reshape(-1)
    rw,rh=metadata['reference_size'];owners=metadata['owners']
    fields=np.asarray(values,dtype=np.float64).reshape(rw*rh,-1)
    if fields.shape[1]==3:fields=np.column_stack((fields,np.ones(len(fields))))
    frames=metadata['table'].reshape(-1,7,4)[:,:3,:3].astype(np.float64)
    charts=metadata['charts']
    surface_groups=metadata.get('surface_groups',np.full(len(charts),-1,dtype=np.int32))
    p=np.clip(uv*np.asarray((rw,rh))-.5,(0,0),(rw-1,rh-1));a=np.floor(p).astype(np.int32);b=np.minimum(a+1,(rw-1,rh-1));f=p-a
    result=np.zeros((len(uv),4));total=np.zeros(len(uv))
    donors=metadata['donors'][np.maximum(triangle_indices,0)].copy();best=np.full(len(uv),np.inf)
    for y,x in ((0,0),(0,1),(1,0),(1,1)):
        q=np.column_stack((a[:,0] if x==0 else b[:,0],a[:,1] if y==0 else b[:,1]));index=q[:,1]*rw+q[:,0];other=owners[index]
        weight=(1-f[:,0] if x==0 else f[:,0])*(1-f[:,1] if y==0 else f[:,1])
        safe_tri=np.maximum(triangle_indices,0);safe_other=np.maximum(other,0)
        compatible=((charts[safe_other]==charts[safe_tri])
                    |((surface_groups[safe_other]>=0)
                      &(surface_groups[safe_other]==surface_groups[safe_tri])))
        valid=(triangle_indices>=0)&(other>=0)&compatible
        object_values=np.einsum('ni,nij->nj',fields[index[valid],:3],frames[other[valid]])
        result[valid,:3]+=object_values*weight[valid,None];result[valid,3]+=fields[index[valid],3]*weight[valid];total[valid]+=weight[valid]
        distance=np.sum((q-p)**2,axis=1);use=valid&(other==triangle_indices)&(distance<best)
        donors[use]=index[use];best[use]=distance[use]
    filtered=total>1.e-8
    result[filtered]/=total[filtered,None]
    fallback=(~filtered)&(triangle_indices>=0)&(donors>=0)
    donor_owner=owners[donors[fallback]]
    result[fallback,:3]=np.einsum('ni,nij->nj',fields[donors[fallback],:3],frames[donor_owner])
    result[fallback,3]=fields[donors[fallback],3]
    return result


def sample_reference_object_numpy(values, uv, triangle_indices, metadata, *, fallback_source):
    """CPU counterpart to GLSL sample_reference_object."""
    result=sample_reference_vector_numpy(values,uv,triangle_indices,metadata)[:,:3]
    unavailable=np.linalg.norm(result,axis=1)<=1.e-8
    result[unavailable]=np.asarray(fallback_source).reshape(-1,3)[unavailable]
    return _normalize(result)


def owned_sample_uv_numpy(metadata, uv, triangle_indices, gutter, barycentric=None):
    """Project only presentation gutters to their owning triangle's surface.

    CPU mirror of surface_owned_sample_uv; callers retain the original owner
    and tangent frame. A supplied clamped barycentric array can be reused by
    the export raster rather than computing that same projection a second time.
    """
    result=np.asarray(uv,dtype=np.float64).reshape(-1,2).copy()
    triangles=np.asarray(triangle_indices,dtype=np.int32).reshape(-1)
    selected=np.asarray(gutter,dtype=bool).reshape(-1)&(triangles>=0)
    ids=np.flatnonzero(selected)
    if not len(ids):return result
    corners=np.asarray(metadata['uv'],dtype=np.float64)[triangles[ids]]
    if barycentric is None:
        a=corners[:,0];e1=corners[:,1]-a;e2=corners[:,2]-a;d=result[ids]-a
        determinant=e1[:,0]*e2[:,1]-e1[:,1]*e2[:,0]
        valid=np.abs(determinant)>1.e-20
        ids=ids[valid];corners=corners[valid]
        if not len(ids):return result
        w1=(d[:,0]*e2[:,1]-d[:,1]*e2[:,0])[valid]/determinant[valid]
        w2=(e1[:,0]*d[:,1]-e1[:,1]*d[:,0])[valid]/determinant[valid]
        weights=np.column_stack((1.-w1-w2,w1,w2))
    else:
        weights=np.asarray(barycentric,dtype=np.float64).reshape(-1,3)[ids]
    weights=np.maximum(weights,0.)
    weights/=np.maximum(weights.sum(axis=1,keepdims=True),1.e-12)
    result[ids]=np.sum(corners*weights[:,:,None],axis=1)
    return result


def sample_canonical_detail_numpy(canonical, geometry, uv, triangle_indices,
                                  metadata, *, width, height):
    """Filter encoded canonical RGB only within the query triangle's TBN.

    Geometry is the padded owner raster at the canonical canvas resolution.
    A same-chart nearest tap is a deterministic fallback for triangles too thin
    to own one of the four taps. Unrelated islands are never sampled.
    Returns decoded RGB; depth/absolute interpretation remains with the caller.
    """
    values=np.asarray(canonical).reshape(height*width,-1)[:,:3]
    owner=np.asarray(geometry).reshape(height*width,-1)[:,0]
    uv=np.asarray(uv,dtype=np.float64).reshape(-1,2)
    tri=np.asarray(triangle_indices,dtype=np.int32).reshape(-1)
    charts=np.asarray(metadata['charts'])
    surface_groups=np.asarray(metadata.get('surface_groups',np.full(len(charts),-1,dtype=np.int32)))
    frames=np.asarray(metadata['table']).reshape(-1,7,4)[:,:3,:3].astype(np.float64)
    p=np.clip(uv*np.asarray((width,height))-.5,(0,0),(width-1,height-1))
    a=np.floor(p).astype(np.int32);b=np.minimum(a+1,(width-1,height-1));f=p-a
    result=np.zeros((len(uv),3),dtype=np.float64);total=np.zeros(len(uv))
    nearest=np.empty_like(result);nearest[:]=(.5,.5,1.)
    best=np.full(len(uv),np.inf)
    valid=tri>=0;safe=np.maximum(tri,0)
    for yy,xx in ((0,0),(0,1),(1,0),(1,1)):
        q=np.column_stack((a[:,0] if xx==0 else b[:,0],a[:,1] if yy==0 else b[:,1]))
        index=q[:,1]*width+q[:,0];other=owner[index].astype(np.int32)-1
        weight=(1-f[:,0] if xx==0 else f[:,0])*(1-f[:,1] if yy==0 else f[:,1])
        safe_other=np.maximum(other,0)
        compatible=((charts[safe_other]==charts[safe])
                    |((surface_groups[safe_other]>=0)
                      &(surface_groups[safe_other]==surface_groups[safe])))
        chart=valid&(other>=0)&compatible
        same=chart&(other==tri)
        result[same]+=values[index[same]]*weight[same,None];total[same]+=weight[same]
        distance=np.sum((q-p)**2,axis=1);take=chart&(distance<best)
        picked=values[index[take]]
        picked_tri=other[take]
        cross=picked_tri!=tri[take]
        if np.any(cross):
            object_value=np.einsum('ni,nij->nj',picked[cross]*2.-1.,frames[picked_tri[cross]])
            picked[cross]=np.einsum('ni,nij->nj',object_value,
                                     np.transpose(frames[tri[take][cross]],(0,2,1)))*.5+.5
        nearest[take]=picked;best[take]=distance[take]
    found=total>1.e-8
    result[found]/=total[found,None];result[~found]=nearest[~found]
    return result*2.-1.


def sample_object_normal_numpy(values, geometry, uv, triangle_indices, metadata,
                               *, width, height, fallback):
    """Bilinear object normals, rejecting taps from unrelated UV charts.

    Values have already been composed at each canonical texel in that texel's
    own tangent frame. Object space makes same-chart interpolation independent
    of the query triangle's TBN. No encoded RNM residual is interpolated here.
    """
    values=np.asarray(values).reshape(height*width,-1)[:,:3]
    owners=np.asarray(geometry).reshape(height*width,-1)[:,0]
    uv=np.asarray(uv,dtype=np.float64).reshape(-1,2)
    triangles=np.asarray(triangle_indices,dtype=np.int32).reshape(-1)
    charts=np.asarray(metadata['charts']);safe=np.maximum(triangles,0)
    surface_groups=np.asarray(metadata.get('surface_groups',np.full(len(charts),-1,dtype=np.int32)))
    p=np.clip(uv*np.asarray((width,height))-.5,(0,0),(width-1,height-1))
    a=np.floor(p).astype(np.int32);b=np.minimum(a+1,(width-1,height-1));f=p-a
    result=np.zeros((len(uv),3),dtype=np.float64);total=np.zeros(len(uv))
    for y,x in ((0,0),(0,1),(1,0),(1,1)):
        qx=a[:,0]if x==0 else b[:,0];qy=a[:,1]if y==0 else b[:,1]
        index=qy*width+qx;other=owners[index].astype(np.int32)-1
        weight=(1.-f[:,0]if x==0 else f[:,0])*(1.-f[:,1]if y==0 else f[:,1])
        safe_other=np.maximum(other,0)
        compatible=((charts[safe_other]==charts[safe])
                    |((surface_groups[safe_other]>=0)
                      &(surface_groups[safe_other]==surface_groups[safe])))
        use=(triangles>=0)&(other>=0)&compatible
        result[use]+=values[index[use]]*weight[use,None];total[use]+=weight[use]
    available=total>1.e-8
    result[available]/=total[available,None]
    missing=np.flatnonzero(~available)
    if len(missing):
        # A very narrow island may miss all four bilinear taps while still
        # owning a nearby canonical texel. Search only those unresolved
        # queries, never across a different connected UV chart.
        center=np.rint(p[missing]).astype(np.int32)
        nearest=np.asarray(fallback).reshape(-1,3)[missing].copy()
        best=np.full(len(missing),np.inf)
        for y in range(-2,3):
            for x in range(-2,3):
                q=center+(x,y)
                inside=np.all((q>=(0,0))&(q<(width,height)),axis=1)
                clamped=np.clip(q,(0,0),(width-1,height-1))
                index=clamped[:,1]*width+clamped[:,0];other=owners[index].astype(np.int32)-1
                safe_missing=safe[missing];safe_other=np.maximum(other,0)
                compatible=((charts[safe_other]==charts[safe_missing])
                            |((surface_groups[safe_other]>=0)
                              &(surface_groups[safe_other]==surface_groups[safe_missing])))
                same=inside&(triangles[missing]>=0)&(other>=0)&compatible
                distance=np.sum((q-p[missing])**2,axis=1)
                take=same&(distance<best)
                nearest[take]=values[index[take]];best[take]=distance[take]
        result[missing]=nearest
    return _normalize(result)


def correction_quaternions_numpy(metadata,raw,changed):
    """The same angle-weighted smooth-corner rotation field as the GPU pass."""
    raw=np.asarray(raw,dtype=np.float64).reshape(-1,3);changed=np.asarray(changed,dtype=np.float64).reshape(-1,3)
    samples=metadata['group_samples'];indices=samples[:,0].astype(np.int32)
    owner=metadata['owners'][indices];frames=metadata['table'].reshape(-1,7,4)[owner,:3,:3]
    a=_normalize(np.einsum('ni,nij->nj',raw[indices],frames));b=_normalize(np.einsum('ni,nij->nj',changed[indices],frames))
    cosine=np.clip(np.sum(a*b,axis=1),-1,1);q=np.column_stack((np.cross(a,b),1+cosine))
    opposite=cosine<-.999999
    axis=np.zeros_like(a[opposite]);axis[:,0]=(np.abs(a[opposite,0])<.9);axis[:,1]=1-axis[:,0]
    q[opposite,:3]=_normalize(np.cross(a[opposite],axis));q[opposite,3]=0
    q/=np.maximum(np.linalg.norm(q,axis=1,keepdims=True),1.e-12)
    output=np.zeros((metadata['group_count'],4),dtype=np.float64);output[:,3]=1
    for group,(start,count) in enumerate(metadata['group_ranges']):
        if not count:continue
        values=q[start:start+count].copy();values[np.sum(values*values[0],axis=1)<0]*=-1
        total=np.sum(values*samples[start:start+count,1,None],axis=0);length=np.linalg.norm(total)
        if length>1.e-12:output[group]=total/length
    return output.astype(np.float32)


def corrected_surface_normals_numpy(metadata,triangle_indices,barycentric,exact_normals,quaternions):
    """Barycentric normalized quaternion interpolation, preserving hard edges."""
    triangles=np.asarray(triangle_indices,dtype=np.int32).reshape(-1)
    weights=np.asarray(barycentric,dtype=np.float64).reshape(-1,3)
    source=np.asarray(exact_normals,dtype=np.float64).reshape(-1,3)
    groups=metadata['corner_groups'][np.maximum(triangles,0)]
    qs=np.asarray(quaternions,dtype=np.float64)[groups].copy()
    qs[:,1:]*=np.where(np.sum(qs[:,1:]*qs[:,:1],axis=2,keepdims=True)<0,-1.,1.)
    q=np.sum(qs*weights[:,:,None],axis=1);q/=np.maximum(np.linalg.norm(q,axis=1,keepdims=True),1.e-12)
    result=_normalize(source+2*np.cross(q[:,:3],np.cross(q[:,:3],source)+q[:,3,None]*source))
    result[triangles<0]=source[triangles<0]
    return result


def _packed_texture(gpu,values,width):
    values=np.asarray(values,dtype=np.float32).reshape(len(values),-1)
    height=max(1,math.ceil(len(values)/width));packed=np.zeros((height*width,4),dtype=np.float32)
    packed[:len(values),:values.shape[1]]=values
    return gpu.types.GPUTexture((width,height),format='RGBA32F',data=gpu.types.Buffer('FLOAT',packed.size,packed.reshape(-1)))


def _correction_shader(gpu):
    key=(id(gpu),'corner_correction')
    if key in _SHADERS:return _SHADERS[key]
    info=gpu.types.GPUShaderCreateInfo();info.local_group_size(64,1,1)
    for i,name in enumerate(('group_ranges','group_samples','triangle_table','reference_owners','raw_reference','changed_reference')):info.sampler(i,'FLOAT_2D',name)
    info.push_constant('INT','table_width');info.push_constant('INT','group_count');info.push_constant('IVEC2','reference_size')
    info.image(0,'RGBA32F','FLOAT_2D','correction_output',qualifiers={'WRITE'})
    info.compute_source(_CORRECTION_BUILD);shader=gpu.shader.create_from_info(info);_SHADERS[key]=shader;return shader


class CorrectionField:
    """Small resident correction field; zero dispatches for unchanged inputs."""
    def __init__(self,surface,raw_texture,changed_texture):
        self.surface=surface;self.closed=False;self._inputs=None;self.dispatch_count=0
        self.width=surface.table_width;self.height=max(1,math.ceil(surface.metadata['group_count']/self.width))
        self.texture=surface.gpu.types.GPUTexture((self.width,self.height),format='RGBA32F')
        self.update(raw_texture,changed_texture)

    def update(self,raw_texture,changed_texture):
        if self._inputs is not None and self._inputs[0] is raw_texture and self._inputs[1] is changed_texture:return False
        surface=self.surface;surface.ensure_correction_tables();gpu=surface.gpu
        shader=_correction_shader(gpu);shader.bind()
        for name,texture in (('group_ranges',surface.group_ranges_texture),('group_samples',surface.group_samples_texture),('triangle_table',surface.triangle_texture),('reference_owners',surface.owner_texture),('raw_reference',raw_texture),('changed_reference',changed_texture)):
            shader.uniform_sampler(name,texture)
        shader.uniform_int('table_width',self.width);shader.uniform_int('group_count',surface.metadata['group_count']);shader.uniform_int('reference_size',surface.reference_size)
        shader.image('correction_output',self.texture);gpu.compute.dispatch(shader,math.ceil(surface.metadata['group_count']/64),1,1)
        self._inputs=(raw_texture,changed_texture);self.dispatch_count+=1;return True

    def bind(self,shader,name='surface_curve_correction'):
        shader.uniform_sampler(name,self.texture)
        shader.uniform_sampler('surface_corner_groups',self.surface.corner_groups_texture)
        shader.uniform_int('surface_group_table_width',self.surface.table_width)
        shader.uniform_int('surface_correction_width',self.width)

    def close(self):
        self.closed=True;self.texture=None;self._inputs=None;self.surface=None


def _shader(gpu):
    key=id(gpu)
    if key in _SHADERS:return _SHADERS[key]
    interface=gpu.types.GPUStageInterfaceInfo('nnt_exact_surface_vary')
    interface.smooth('VEC2','weights');interface.flat('VEC2','identity')
    info=gpu.types.GPUShaderCreateInfo()
    info.vertex_in(0,'VEC2','uv');info.vertex_in(1,'VEC2','bary');info.vertex_in(2,'VEC2','triangle_data')
    info.vertex_out(interface);info.fragment_out(0,'VEC4','geometry')
    info.sampler(0,'FLOAT_2D','reference_owner');info.push_constant('IVEC2','reference_size');info.push_constant('IVEC2','image_size')
    info.vertex_source(_VERTEX);info.fragment_source(_FRAGMENT)
    shader=gpu.shader.create_from_info(info);_SHADERS[key]=shader;return shader


def _gutter_shader(gpu):
    key=(id(gpu),'gutter')
    if key in _SHADERS:return _SHADERS[key]
    info=gpu.types.GPUShaderCreateInfo();info.local_group_size(16,16,1)
    info.sampler(0,'FLOAT_2D','original_geometry');info.push_constant('IVEC2','image_size')
    info.image(0,'RGBA32F','FLOAT_2D','padded_geometry',qualifiers={'WRITE'})
    info.compute_source(_GUTTER);shader=gpu.shader.create_from_info(info);_SHADERS[key]=shader;return shader


def _seed_attributes(metadata,width,height):
    """Conservative footprints for every non-degenerate UV triangle.

    A triangle can have interior samples yet leave a long acute tip unowned.
    Whole-triangle height/area cutoffs cannot prove complete surface coverage.
    Existing interior samples are protected by depth; this pass only fills
    holes and bounded borders, using UV geometry without any GPU readback.
    """
    uv=np.asarray(metadata['uv'],dtype=np.float64)
    corners=uv*np.asarray((width,height))
    edges=np.roll(corners,-1,axis=1)-corners
    area2=np.abs(edges[:,0,0]*edges[:,1,1]-edges[:,0,1]*edges[:,1,0])
    indices=np.flatnonzero(area2>1.e-20)
    low=(corners[indices].min(axis=1)-.75)/np.asarray((width,height))
    high=(corners[indices].max(axis=1)+.75)/np.asarray((width,height))
    pattern=np.asarray(((0,0),(1,0),(1,1),(0,0),(1,1),(0,1)))
    rectangles=np.where(pattern[None,:,:]>0,high[:,None,:],low[:,None,:]).reshape(-1,2)
    return indices,dict(uv=rectangles.astype(np.float32),
        corner_a=np.repeat(uv[indices,0],6,axis=0).astype(np.float32),
        corner_b=np.repeat(uv[indices,1],6,axis=0).astype(np.float32),
        corner_c=np.repeat(uv[indices,2],6,axis=0).astype(np.float32),
        triangle_data=np.repeat(np.column_stack((indices,np.asarray(metadata['donors'])[indices])),6,axis=0).astype(np.float32))


def _seed_shader(gpu):
    key=(id(gpu),'conservative_seed')
    if key in _SHADERS:return _SHADERS[key]
    interface=gpu.types.GPUStageInterfaceInfo('nnt_surface_seed_vary')
    for name in ('seed_a','seed_b','seed_c','seed_identity'):interface.flat('VEC2',name)
    info=gpu.types.GPUShaderCreateInfo()
    for index,name in enumerate(('uv','corner_a','corner_b','corner_c','triangle_data')):info.vertex_in(index,'VEC2',name)
    info.vertex_out(interface);info.fragment_out(0,'VEC4','geometry')
    info.push_constant('IVEC2','image_size')
    info.depth_write('ANY');info.vertex_source(_SEED_VERTEX);info.fragment_source(_SEED_FRAGMENT)
    shader=gpu.shader.create_from_info(info);_SHADERS[key]=shader;return shader


class SurfaceReference:
    def __init__(self,context,obj,cache,gpu_module,width,height,*,metadata=None):
        from gpu_extras.batch import batch_for_shader
        self.gpu=gpu_module;self.width=int(width);self.height=int(height);self.closed=False
        self.group_ranges_texture=None;self.group_samples_texture=None;self.corner_groups_texture=None
        metadata=prepare(context,obj,cache) if metadata is None else metadata;self.metadata=metadata
        self.reference_size=metadata['reference_size'];self.statistics=dict(metadata['statistics'])
        values=metadata['table'];self.table_width=min(1024,len(values))
        height_table=max(1,math.ceil(len(values)/self.table_width))
        packed=np.zeros((height_table*self.table_width,4),dtype=np.float32);packed[:len(values)]=values
        gpu=self.gpu
        self.triangle_texture=gpu.types.GPUTexture((self.table_width,height_table),format='RGBA32F',
            data=gpu.types.Buffer('FLOAT',packed.size,packed.reshape(-1)))
        self.owner_texture=gpu.types.GPUTexture(self.reference_size,format='R32F',
            data=gpu.types.Buffer('FLOAT',metadata['owners'].size,metadata['owners'].astype(np.float32)))
        self.geometry_texture=gpu.types.GPUTexture((self.width,self.height),format='RGBA32F')
        shader=_shader(gpu);count=len(metadata['donors'])
        attributes={'uv':metadata['uv'].reshape(-1,2),
            'bary':np.tile(np.asarray(((1,0),(0,1),(0,0)),dtype=np.float32),(count,1)),
            'triangle_data':np.repeat(np.column_stack((np.arange(count),metadata['donors'])).astype(np.float32),3,axis=0)}
        batch=batch_for_shader(shader,'TRIS',attributes)
        # Interior fragments write zero depth. Conservative seeds use strictly
        # positive depth, so a later seed can never overwrite true ownership.
        seed_depth=gpu.types.GPUTexture((self.width,self.height),format='DEPTH_COMPONENT32F')
        framebuffer=gpu.types.GPUFrameBuffer(color_slots=(self.geometry_texture,),depth_slot=seed_depth)
        old_viewport=gpu.state.viewport_get();old_blend=gpu.state.blend_get();old_depth=gpu.state.depth_test_get();old_mask=gpu.state.depth_mask_get()
        try:
            with framebuffer.bind():
                gpu.state.viewport_set(0,0,self.width,self.height);gpu.state.blend_set('NONE');gpu.state.depth_test_set('LESS_EQUAL');gpu.state.depth_mask_set(True)
                framebuffer.clear(color=(0.,0.,0.,0.),depth=1.)
                shader.bind();shader.uniform_sampler('reference_owner',self.owner_texture);shader.uniform_int('reference_size',self.reference_size);shader.uniform_int('image_size',(self.width,self.height))
                batch.draw(shader)
                # Subpixel islands and acute tips can lack the samples needed
                # by the gutter. Seed their complete conservative footprints.
                indices,seed_attributes=_seed_attributes(metadata,self.width,self.height)
                self.statistics['conservative_seed_triangles']=int(len(indices))
                self.statistics['conservative_seed_vertices']=int(len(indices)*6)
                gpu.state.depth_test_set('LESS')
                if len(indices):
                    seed_shader=_seed_shader(gpu)
                    seed_batch=batch_for_shader(seed_shader,'TRIS',seed_attributes)
                    seed_shader.bind()
                    seed_shader.uniform_int('image_size',(self.width,self.height));seed_batch.draw(seed_shader)
        finally:
            gpu.state.viewport_set(*old_viewport);gpu.state.blend_set(old_blend);gpu.state.depth_test_set(old_depth);gpu.state.depth_mask_set(old_mask)
        # Filtering a normal atlas must not average its valid boundary against
        # neutral empty texels. Add only a two-pixel presentation gutter; leave
        # true raster ownership and all structural coverage unchanged.
        padded=gpu.types.GPUTexture((self.width,self.height),format='RGBA32F')
        shader=_gutter_shader(gpu);shader.bind();shader.uniform_sampler('original_geometry',self.geometry_texture)
        shader.uniform_int('image_size',(self.width,self.height));shader.image('padded_geometry',padded)
        gpu.compute.dispatch(shader,math.ceil(self.width/16),math.ceil(self.height/16),1)
        self.geometry_texture=padded
        self.statistics['gutter_radius']=2

    def resized(self,width,height):
        """Rasterize the same immutable geometry at another size without a mesh read."""
        return SurfaceReference(None,None,None,self.gpu,width,height,metadata=self.metadata)

    def bind(self,shader):
        shader.uniform_sampler('surface_geometry',self.geometry_texture)
        shader.uniform_sampler('surface_triangles',self.triangle_texture)
        shader.uniform_sampler('surface_reference_owners',self.owner_texture)
        shader.uniform_int('surface_size',(self.width,self.height))
        shader.uniform_int('surface_table_width',self.table_width)
        shader.uniform_int('surface_reference_size',self.reference_size)

    def ensure_correction_tables(self):
        if self.group_ranges_texture is not None:return
        self.group_ranges_texture=_packed_texture(self.gpu,self.metadata['group_ranges'],self.table_width)
        self.group_samples_texture=_packed_texture(self.gpu,self.metadata['group_samples'],self.table_width)
        self.corner_groups_texture=_packed_texture(self.gpu,self.metadata['corner_groups'],self.table_width)

    def close(self):
        self.closed=True;self.geometry_texture=None;self.triangle_texture=None;self.owner_texture=None
        self.group_ranges_texture=None;self.group_samples_texture=None;self.corner_groups_texture=None


def build(h,context,obj,gpu_module,cache,width,height):
    return SurfaceReference(context,obj,cache,gpu_module,width,height)
