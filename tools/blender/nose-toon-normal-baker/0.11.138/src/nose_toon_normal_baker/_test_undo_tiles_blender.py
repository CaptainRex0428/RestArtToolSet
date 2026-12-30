"""Run with Blender GUI --factory-startup --python this_file.py."""
import bpy, gpu, importlib.util, json, pathlib, sys, time, traceback, types
import numpy as np
ROOT = pathlib.Path(__file__).resolve().parent
package = types.ModuleType('undo_tile_test_package')
package.__path__ = [str(ROOT)]
sys.modules[package.__name__] = package
from undo_tile_test_package import nose_toon_normal_baker_gpu_paint as paint
from undo_tile_test_package import nose_toon_normal_baker_undo_tiles as tiles


def session(width, height):
    result = object.__new__(paint.GPUNormalPaintSession)
    result.gpu_module = gpu
    result.width, result.height = width, height
    result.closed = False
    result.dispatch_count = 0
    result.last_dispatch_groups = {}
    constants = (("IVEC2", "source_origin"), ("IVEC2", "target_origin"), ("IVEC2", "extent"))
    result.shaders = {name: paint._create_compute_shader(gpu,
        samplers=((0, 'FLOAT_2D', 'source_texture'),),
        images=((0, fmt, 'FLOAT_2D', 'target_image'),), constants=constants, source=paint._COPY_SOURCE)
        for name, fmt in [('rgba_copy', 'RGBA32F'), ('r_copy', 'R32F')]}
    for name, fmt, _shader in tiles._CHANNELS:
        texture = paint._texture(gpu, width, height, fmt)
        texture.clear(format='FLOAT', value=(0.,0.,0.,0.) if fmt == 'RGBA32F' else (0.,))
        setattr(result, name, texture)
    return result


def patch(result, position, values):
    for (name, fmt, shader), data in zip(tiles._CHANNELS, values):
        source = paint._texture(gpu, 1, 1, fmt, np.asarray(data, dtype=np.float32))
        result._copy(source, getattr(result, name), (0,0,1,1), target_origin=position, shader_name=shader)


def pixel(result, position):
    output = []
    for name, fmt, shader in tiles._CHANNELS:
        target = paint._texture(gpu, 1, 1, fmt)
        x,y = position
        result._copy(getattr(result,name),target,(x,y,x+1,y+1),shader_name=shader)
        output.append(np.asarray(target.read(), dtype=np.float32).reshape(-1).copy())
    return output


def exact(actual, expected):
    for a,e in zip(actual, expected):
        assert np.array_equal(a.view(np.uint32), np.asarray(e,dtype=np.float32).reshape(-1).view(np.uint32)), (a,e)


def run():
    output = {'passed': False}
    start=time.perf_counter()
    try:
        result=session(65,67)
        before=tiles.capture(result)
        assert tiles.compact(result,before) is None
        data=([0.2,-0.3,0.4,0.123456789],[0.7,0.2,-0.1,0.34567891],[0.81234567])
        patch(result,(64,66),data)
        item=tiles.compact(result,before)
        assert item['layout']=='tiles' and item['tile_ids']==(8,), item
        opposite=tiles.capture_like(result,item)
        tiles.restore(result,item)
        exact(pixel(result,(64,66)),([0.,0.,0.,0.],[0.,0.,0.,0.],[0.]))
        tiles.restore(result,opposite)
        exact(pixel(result,(64,66)),data)
        assert item['bytes'] == 36868
        # Independent channels must contribute to the tile union.
        before=tiles.capture(result)
        independent = [((0,0),([.125,0.,0.,0.],[0.]*4,[0.])),
                       ((32,0),([0.]*4,[.25,0.,0.,0.],[0.])),
                       ((0,32),([0.]*4,[0.]*4,[.5]))]
        for position,values in independent:patch(result,position,values)
        separate=tiles.compact(result,before)
        assert separate['layout']=='tiles' and separate['tile_ids']==(0,1,3), separate
        independent_redo=tiles.capture_like(result,separate)
        tiles.restore(result,separate)
        for position,values in independent:exact(pixel(result,position),([0.]*4,[0.]*4,[0.]))
        exact(pixel(result,(64,66)),data)
        tiles.restore(result,independent_redo)
        for position,values in independent:exact(pixel(result,position),values)
        tiles.restore(result,separate)
        output['independent_normal_base_freeze_tile_union']='passed'
        # Verify bitwise comparison detects signed zero, including freeze.
        before=tiles.capture(result)
        patch(result,(0,0),([-0.,0.,0.,0.],[0.,-0.,0.,0.],[-0.]))
        signed=tiles.compact(result,before)
        assert signed is not None
        opposite=tiles.capture_like(result,signed)
        tiles.restore(result,signed)
        exact(pixel(result,(0,0)),([0.,0.,0.,0.],[0.,0.,0.,0.],[0.]))
        tiles.restore(result,opposite)
        exact(pixel(result,(0,0)),([-0.,0.,0.,0.],[0.,-0.,0.,0.],[-0.]))
        before=tiles.capture(result)
        for name,fmt,_ in tiles._CHANNELS:
            getattr(result,name).clear(format='FLOAT',value=(1.,1.,1.,1.) if fmt=='RGBA32F' else (1.,))
        full=tiles.compact(result,before)
        assert full['layout']=='full'
        opposite=tiles.capture_like(result,full)
        tiles.restore(result,full)
        exact(pixel(result,(64,66)),data)
        tiles.restore(result,opposite)
        exact(pixel(result,(64,66)),([1.,1.,1.,1.],[1.,1.,1.,1.],[1.]))
        output['edge_noop_signed_zero_full_restore']='passed'
        del result,before,item,opposite,full,signed
        result=session(4096,4096)
        history=[]
        for index in range(128):
            before=tiles.capture(result)
            data=([index+1.,.25,.5,.75],[index+2.,.3,.6,.9],[index/128.])
            patch(result,(index*7%1024,index*13%1024),data)
            history.append(tiles.compact(result,before))
        assert all(item['layout']=='tiles' for item in history)
        output['4096_128_steps_bytes']=sum(item['bytes'] for item in history)
        opposites=[]
        for index in reversed(range(128)):
            item=history[index]
            opposites.append(tiles.capture_like(result,item))
            tiles.restore(result,item)
        for index in range(128):
            exact(pixel(result,(index*7%1024,index*13%1024)),([0.]*4,[0.]*4,[0.]))
        for item in reversed(opposites):tiles.restore(result,item)
        for index in range(128):
            exact(pixel(result,(index*7%1024,index*13%1024)),([index+1.,.25,.5,.75],[index+2.,.3,.6,.9],[index/128.]))
        output['4096_128_undo_redo']='passed'
        del result,before,history,opposites,item
        result=session(4096,4096)
        before=tiles.capture(result)
        data=([.1,.2,.3,.4],[.5,.6,.7,.8],[.9])
        patch(result,(4095,4095),data)
        item=tiles.compact(result,before)
        assert item['layout']=='tiles'
        output['4096_sparse_bytes']=item['bytes']
        opposite=tiles.capture_like(result,item)
        tiles.restore(result,item)
        exact(pixel(result,(4095,4095)),([0.]*4,[0.]*4,[0.]))
        tiles.restore(result,opposite)
        exact(pixel(result,(4095,4095)),data)
        output['4096_roundtrip']='passed'
        output['passed']=True
    except Exception:
        output['error']=traceback.format_exc()
    output['elapsed_seconds']=time.perf_counter()-start
    (ROOT/'undo_tiles_gpu_test_results.json').write_text(json.dumps(output,indent=2),encoding='utf8')
    print(json.dumps(output),flush=True)
    bpy.ops.wm.quit_blender()
    return None

bpy.app.timers.register(run,first_interval=1.)
