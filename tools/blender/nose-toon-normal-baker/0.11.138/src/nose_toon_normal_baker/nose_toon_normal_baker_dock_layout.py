"""Floating paint docks: pure layout transforms and captured header gestures."""

def _copy_geometry(layout):
    """Copy the mutable layout layers; geometry/text leaves are immutable.

    The rack and bottom-dock builders cache their layouts. Own every list and
    item dictionary before transforming them, without recursively copying the
    many immutable coordinates, labels and identifiers on each pointer event.
    This helper runs before child panels are attached by the shelf.
    """
    out = dict(layout)
    for key in ('tabs', 'subtabs', 'tips', 'buttons', 'items'):
        if key in out:
            out[key] = [dict(item) for item in out[key]]
    if out.get('toggle'):
        out['toggle'] = dict(out['toggle'])
    return out


def _shift(layout, dx, dy):
    return _shift_owned(_copy_geometry(layout), dx, dy)


def _shift_owned(out, dx, dy):
    """Transform an already private geometry copy in place."""
    for key in ('rect', 'header', 'hit_rect'):
        if key in out:
            x, y, *tail = out[key]; out[key] = (x + dx, y + dy, *tail)
    for key in ('status', 'shape_label'):
        if key in out:
            x, y = out[key]; out[key] = (x + dx, y + dy)
    for key in ('tabs', 'subtabs', 'tips', 'buttons', 'items'):
        for item in out.get(key, ()):
            x, y, w, h = item['rect']; item['rect'] = (x + dx, y + dy, w, h)
    if out.get('toggle'):
        x, y, w, h = out['toggle']['rect']; out['toggle']['rect'] = (x + dx, y + dy, w, h)
    return out


def decorate(layout, key, state, bounds):
    """Add edge toggles/title drag handles; clamp the whole interactive surface."""
    if layout is None:return None
    out = _copy_geometry(layout); s = out['scale']; x, y, w, h = out['rect']
    collapsed = bool(out.get('collapsed'))
    if key == 'left':
        # The existing header arrow remains; this generous edge tab is also
        # reachable without locating a tiny icon in the title.
        edge = (x + w - 2*s, y + h*.5 - 24*s, 19*s, 48*s)
        hx, hy, hw, hh = out['header']
        header = (hx, hy, max(1.,hw-29*s), hh) if not collapsed else (x+3*s,y+h-27*s,w-6*s,24*s)
    else:
        edge = (x + w*.5 - 34*s, y - 11*s, 68*s, 20*s)
        header = out['header']
    handle = dict(kind='dock_toggle',id='DOCK_TOGGLE_'+key,dock=key,collapsed=collapsed,
                  label='展开' if collapsed else '收起',rect=edge)
    drag = dict(kind='dock_drag_start',id='DOCK_DRAG_'+key,dock=key,
                label='拖动标题移动 · 双击复位',rect=header)
    # Earlier entries win over the existing collapsed rack's full-size toggle.
    out['items'] = [handle,drag] + list(out.get('items',()))
    ex,ey,ew,eh=edge
    out['hit_rect']=(min(x,ex),min(y,ey),max(x+w,ex+ew)-min(x,ex),max(y+h,ey+eh)-min(y,ey))
    out['dock']=key
    # Extreme UI scale or a resized editor can leave even a compact rack wider
    # than the canvas. Scale its geometry together with hit targets, never crop
    # the recovery handle offscreen.
    left,bottom,right,top=bounds
    fit=min(1.,(right-left)/out['hit_rect'][2],(top-bottom)/out['hit_rect'][3])
    if fit<1.:
        def rect_fit(rect):
            a,b,c,d=rect;return (x+(a-x)*fit,y+(b-y)*fit,c*fit,d*fit)
        for field in ('rect','header','hit_rect'):out[field]=rect_fit(out[field])
        for field in ('status','shape_label'):
            if field in out:
                a,b=out[field];out[field]=(x+(a-x)*fit,y+(b-y)*fit)
        for field in ('tabs','subtabs','tips','buttons','items'):
            for item in out.get(field,()):item['rect']=rect_fit(item['rect'])
        if out.get('toggle'):out['toggle']['rect']=rect_fit(out['toggle']['rect'])
        out['scale']*=fit
    desired=state.get('dock_positions',{}).get(key,(x,y))
    dx,dy=float(desired[0])-x,float(desired[1])-y
    bx,by,bw,bh=out['hit_rect'];left,bottom,right,top=bounds
    dx=max(left-bx,min(dx,right-bx-bw));dy=max(bottom-by,min(dy,top-by-bh))
    return _shift_owned(out,dx,dy)


def drag_event(state,event):
    """Return consumed; TIMER passes through so preview keeps updating."""
    drag=state.get('dock_drag')
    if not drag or event.type=='TIMER':return False
    positions=state.setdefault('dock_positions',{})
    if event.type in {'ESC','RIGHTMOUSE'} and event.value=='PRESS':
        if drag['original'] is None:positions.pop(drag['dock'],None)
        else:positions[drag['dock']]=drag['original']
        state['dock_drag']=None;state['capture']='LEFTMOUSE'
    elif event.type in {'MOUSEMOVE','INBETWEEN_MOUSEMOVE'}:
        positions[drag['dock']]=(drag['origin'][0]+event.mouse_x-drag['mouse'][0],
                                 drag['origin'][1]+event.mouse_y-drag['mouse'][1])
    elif event.type=='LEFTMOUSE' and event.value=='RELEASE':
        state['dock_drag']=None;state['capture']=None
    return True


def start_drag(state,item,surface,event):
    key=item['dock']
    if event.value=='DOUBLE_CLICK':
        state.setdefault('dock_positions',{}).pop(key,None)
        state['dock_drag']=None;state['capture']='LEFTMOUSE';return
    state['capture']=None
    state['dock_drag']={'dock':key,'mouse':(event.mouse_x,event.mouse_y),
        'origin':tuple(surface['rect'][:2]),'original':state.get('dock_positions',{}).get(key)}


def draw_handles(shelf,layout,state):
    if layout is None:return
    s=layout['scale']
    for item in layout.get('items',()):
        x,y,w,h=item['rect'];hover=state.get('hover')==item['id']
        if item['kind']=='dock_toggle':
            shelf._box(item['rect'],(.15,.22,.26,1.) if hover else (.085,.12,.15,1.),5*s)
            if item['dock']=='left':glyph='›' if item['collapsed'] else '‹'
            else:glyph='⌃' if item['collapsed'] else '⌄'
            shelf.blf.size(0,16*s);tw=shelf.blf.dimensions(0,glyph)[0]
            shelf._text(glyph,x+(w-tw)*.5,y+(h-16*s)*.5+2*s,16*s,(.7,.83,.88,1.))
        elif item['kind']=='dock_drag_start':
            # Small six-dot grip stays unobtrusive; title itself is draggable.
            gx=x+w-9*s;gy=y+h*.5-3*s
            for col in range(2):
                for row in range(3):shelf._box((gx+col*4*s,gy+row*4*s,1.7*s,1.7*s),(.65,.77,.83,1.) if hover else (.3,.4,.46,1.),.8*s)
