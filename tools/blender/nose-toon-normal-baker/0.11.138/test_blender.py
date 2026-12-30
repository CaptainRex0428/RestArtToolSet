"""Background smoke test. Does not install an add-on or write a .blend."""
from pathlib import Path
import io,zipfile,sys,importlib,tempfile,json
sys.dont_write_bytecode=True
import bpy
import numpy as np
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here))
from build import pack,check
def run():
 with tempfile.TemporaryDirectory(prefix='nose_toon_test_') as td:
  with zipfile.ZipFile(io.BytesIO(pack())) as z:z.extractall(td)
  sys.path.insert(0,td)
  pkg='nose_toon_normal_baker'
  check(pkg not in sys.modules,'Run in a clean background process')
  b=importlib.import_module(pkg)
  check(Path(b.__file__).resolve().is_relative_to(Path(td).resolve()),'Module origin')
  def use(s):return importlib.import_module(pkg+'.'+pkg+'_'+s)
  for _ in range(2):
   b.register()
   check(hasattr(bpy.types.Scene,'nose_toon_normal_settings'),'scene props')
   check(bpy.ops.nose_normal.shadow_atlas_config.get_rna_type().identifier=='NOSE_NORMAL_OT_shadow_atlas_config','operator')
   check(not bpy.ops.nose_normal.shadow_atlas_config.poll(),'must reject inactive session')
   print('REGISTER',bpy.app.version_string,len(b.classes),b.NOSE_NORMAL_PT_panel.draw.__module__,b._multitarget_export_painted_normal_png.__module__,flush=True)
   b.unregister()
   check(not hasattr(bpy.types.Scene,'nose_toon_normal_settings'),'scene prop leak')
  sdf=use('sdf');atm=use('shadow_atlas_material');math=use('shadow_atlas_math')
  np.testing.assert_allclose(sdf.signed_distance_field([0,1,1,1,0],5,1),[1,-1,-2,-1,1])
  np.testing.assert_allclose(sdf.signed_distance_field([False]*12,4,3),[5]*12)
  np.testing.assert_allclose(sdf.signed_distance_field([True]*12,4,3),[-5]*12)
  g=np.linspace(0.,1.,1025,dtype='f')
  err=float(np.max(abs(atm.decode_field(atm.inverse_smoothstep(g))-g)))
  check(err<1e-5,'gray round trip')
  np.testing.assert_allclose([atm.backlight_gate(x) for x in (0,90,135,180)],[0,0,.5,1])
  np.testing.assert_allclose(atm.decode_field(atm.blend_final_fields(np.array([-1.]),np.array([1.]),.25,terminal_fade=True)),[.25],atol=1e-6)
  angles=[0,45,90,135,180]
  a=np.zeros((5,32,32),dtype='f')
  for i,cut in enumerate([32,26,16,6,0]):a[i,:,:cut]=1.
  saved=a.copy()
  prep=atm.prepare_atlas(a,angles,artifact_cleanup=False)
  uv=np.array([[.125,.5],[.875,.5]],dtype='f');mirror=np.array([[.875,.5],[.125,.5]],dtype='f')
  result={}
  for deg in (0,45,90,135,180,-90,-180):
   y=atm.sample(prep,deg,uv,mirror)
   check(np.isfinite(y).all() and np.all((0<=y)&(y<=1)),'brightness')
   result[str(deg)]=y.tolist()
  print('SAMPLE',result,'gray max err',err,flush=True)
  np.testing.assert_allclose(result['90'],[1,0]);np.testing.assert_allclose(result['-90'],[0,1])
  np.testing.assert_allclose(result['180'],result['-180']);np.testing.assert_allclose(result['180'],[0,0])
  for wrong in ([1,45,90,135,180],[0,45,45,135,180]):
   try:atm.prepare_atlas(a,wrong)
   except ValueError:pass
   else:raise ValueError('invalid key sequence accepted')
  np.testing.assert_array_equal(saved,a)
  face=np.array([[0.,0.,1.],[1.,0.,0.]],dtype='f')
  np.testing.assert_allclose(math.shade_normals(face,[0,90,180],threshold=.1),[[1,0,0],[0,0,0]])
  print('PASS: Blender registration, SDF signs, atlas sampling, angle rejection, normal shading',flush=True)
  fit=math.fit_normals(a,angles,uv,face,mirror=False)
  print('FIT',fit['valid_count'],fit['mean_error'],fit['normals'].tolist(),flush=True)
  check(fit['valid_count']==2 and np.isfinite(fit['mean_error']),'fit result')
  np.testing.assert_allclose(np.linalg.norm(fit['normals'],axis=1),1,atol=1e-5)
  check(fit['mean_error']<1e-5,'single crossing normal fit')
  face2=np.array([[0.,0.,1.],[0.,0.,1.]],dtype='f')
  conflict=np.array([[1,0,1,0,0],[1,0,1,0,0]],dtype='f')
  mismatch=math.fit_normals(a,angles,uv,face2,mirror=False,observed=conflict)
  print('Conflict error',mismatch['mean_error'])
  check(mismatch['mean_error']>0,'disjoint light intervals cannot fit a single normal here')
  normal=use('normal_export')
  bpy.ops.mesh.primitive_plane_add(size=1)
  obj=bpy.context.object
  plane=np.tile([0.,0.,1.],(8*8,1))
  tangent=normal.to_mesh_tangents(bpy.context,obj,plane,8,8)
  np.testing.assert_allclose(tangent,plane,atol=1e-5)
  for flip in (True,False):
   name=Path(td)/'probe.png'
   normal.write_metadata(name,obj,flip_green=flip)
   meta=json.loads(name.with_suffix('.json').read_text(encoding='utf8'))
   check(meta['normal_space']=='TANGENT' and meta['green_channel']==('DirectX' if flip else 'OpenGL'),'green convention')
  print('PASS: constrained fit, conflict case, Mikk neutral plane and metadata')


if __name__=='__main__':
 check(bpy.app.background and bpy.app.version>=(4,5,0),'Blender 4.5+ background required')
 run()

