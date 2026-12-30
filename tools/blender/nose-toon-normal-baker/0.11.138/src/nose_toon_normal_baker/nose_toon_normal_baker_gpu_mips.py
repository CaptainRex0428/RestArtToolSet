"""Refresh material-visible image mip levels after GPU-only image writes.

Blender's image mip levels are generated from the CPU image at allocation.
Compute updates to level zero do not update them. EEVEE can therefore read
stale pixels when a large painted atlas is minified in the viewport.
"""
import math
import gpu
from gpu_extras.batch import batch_for_shader

_DOWN = None
_COPY = None
_BATCH = None


def _shaders():
    global _DOWN, _COPY, _BATCH
    if _DOWN is None:
        info = gpu.types.GPUShaderCreateInfo()
        info.local_group_size(16, 16, 1)
        info.sampler(0, 'FLOAT_2D', 'source_texture')
        info.image(0, 'RGBA32F', 'FLOAT_2D', 'target_image', qualifiers={'WRITE'})
        info.compute_source('''
void main(){
 ivec2 p=ivec2(gl_GlobalInvocationID.xy), dst=imageSize(target_image);
 if(any(greaterThanEqual(p,dst)))return;
 ivec2 hi=textureSize(source_texture,0)-1, q=p*2;
 vec4 c=texelFetch(source_texture,min(q,hi),0)
       +texelFetch(source_texture,min(q+ivec2(1,0),hi),0)
       +texelFetch(source_texture,min(q+ivec2(0,1),hi),0)
       +texelFetch(source_texture,min(q+ivec2(1,1),hi),0);
 imageStore(target_image,p,c*.25);
}''')
        _DOWN = gpu.shader.create_from_info(info)
        info = gpu.types.GPUShaderCreateInfo()
        info.vertex_in(0, 'VEC2', 'pos')
        info.sampler(0, 'FLOAT_2D', 'source_texture')
        info.fragment_out(0, 'VEC4', 'fragColor')
        info.vertex_source('void main(){gl_Position=vec4(pos,0.,1.);}')
        info.fragment_source('void main(){fragColor=texelFetch(source_texture,ivec2(gl_FragCoord.xy),0);}')
        _COPY = gpu.shader.create_from_info(info)
        _BATCH = batch_for_shader(_COPY, 'TRIS', {'pos': ((-1,-1),(3,-1),(-1,3))})


class ImageMipChain:
    def __init__(self, texture):
        _shaders()
        self.texture = texture
        self.levels = []
        width, height = texture.width, texture.height
        level = 0
        while width > 1 or height > 1:
            width, height = max(1, width//2), max(1, height//2)
            level += 1
            scratch = gpu.types.GPUTexture((width,height), format='RGBA32F')
            self.levels.append((width,height,scratch,level))

    def update(self):
        source = self.texture
        blend, depth = gpu.state.blend_get(), gpu.state.depth_test_get()
        viewport = gpu.state.viewport_get()
        try:
            gpu.state.blend_set('NONE')
            gpu.state.depth_test_set('NONE')
            for width,height,scratch,level in self.levels:
                _DOWN.bind()
                _DOWN.uniform_sampler('source_texture',source)
                _DOWN.image('target_image',scratch)
                gpu.compute.dispatch(_DOWN,math.ceil(width/16),math.ceil(height/16),1)
                # Textures are shared between Blender's timer/modal/draw
                # contexts; OpenGL framebuffers are not. Keep only textures
                # resident and create the framebuffer in the calling context.
                # Reusing a framebuffer from another context silently fails
                # to bind and leaks Blender's framebuffer context stack.
                target = gpu.types.GPUFrameBuffer(color_slots=({'texture': self.texture, 'mip': level},))
                try:
                    with target.bind():
                        gpu.state.viewport_set(0,0,width,height)
                        _COPY.bind()
                        _COPY.uniform_sampler('source_texture',scratch)
                        _BATCH.draw(_COPY)
                finally:
                    del target
                source = scratch
        finally:
            gpu.state.viewport_set(*viewport)
            gpu.state.blend_set(blend)
            gpu.state.depth_test_set(depth)

    def close(self):
        self.levels.clear()
        self.texture = None


def update(owner, name, texture):
    chain = getattr(owner, name, None)
    if chain is None or chain.texture is not texture:
        if chain is not None: chain.close()
        chain = ImageMipChain(texture)
        setattr(owner, name, chain)
    chain.update()


def close(owner, name):
    chain = getattr(owner, name, None)
    if chain is not None:
        chain.close()
        setattr(owner, name, None)
