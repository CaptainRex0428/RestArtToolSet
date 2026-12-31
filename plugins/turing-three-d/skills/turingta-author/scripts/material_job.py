"""One reviewed manifest per job. Use a dedicated Unreal Python commandlet."""
import hashlib
import json
import math
from pathlib import Path
import re
import unreal as u

lib = u.MaterialEditingLibrary
editor = u.get_editor_subsystem(u.EditorAssetSubsystem)
registry = u.AssetRegistryHelpers.get_asset_registry()
types = {
    "M": (u.Material, u.MaterialFactoryNew),
    "MF": (u.MaterialFunction, u.MaterialFunctionFactoryNew),
    "MPC": (u.MaterialParameterCollection, u.MaterialParameterCollectionFactoryNew),
    "MI": (u.MaterialInstanceConstant, u.MaterialInstanceConstantFactoryNew),
}
nodes = {"scalar": u.MaterialExpressionScalarParameter, "vector": u.MaterialExpressionVectorParameter}
props = {"BaseColor": u.MaterialProperty.MP_BASE_COLOR, "Roughness": u.MaterialProperty.MP_ROUGHNESS,
         "Metallic": u.MaterialProperty.MP_METALLIC, "Specular": u.MaterialProperty.MP_SPECULAR,
         "EmissiveColor": u.MaterialProperty.MP_EMISSIVE_COLOR}
def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def full(path):
    return Path(u.Paths.convert_relative_path_to_full(path)).resolve()


def package(path):
    require(isinstance(path, str) and re.fullmatch(r"/Game/(?:[a-zA-Z0-9_]+/)*[a-zA-Z0-9_]+", path), "Invalid /Game package")
    root = full(u.Paths.project_content_dir())
    dest = root / (path[6:] + ".uasset")
    require(dest.resolve() == dest and dest.resolve().is_relative_to(root), "Target outside project")
    require(not dest.exists() or dest.stat().st_nlink == 1, "Linked target")
    return dest


def objpath(path):
    return path + "." + path.rsplit("/", 1)[1]


def validate(job):
    require(type(job) is dict and set(job) <= {"kind", "package", "action", "parent", "params"}, "Unknown manifest property")
    kind = job["kind"]
    require(kind in types and job["action"] in {"create", "edit"}, "Unsupported operation")
    package(job["package"])
    if kind == 'MI':
        package(job["parent"])
        require(job["parent"] != job["package"], "Self parent")
    else:
        require("parent" not in job, "Parent applies only to MI")
    require(type(job["params"]) is list and 1 <= len(job["params"]) <= 128, "Expected parameters")
    seen, targets = set(), set()
    for p in job["params"]:
        require(type(p) is dict and set(p) <= {"name","type","value","pin"}, "Unknown parameter field")
        n, t, v = p["name"], p["type"], p["value"]
        require(isinstance(n,str) and re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]{0,95}", n) and n.lower() not in seen | {"none"}, "Invalid/duplicate name")
        seen.add(n.lower())
        if t == "texture" and kind == "MI":
            package(v)
        elif t == "static_switch" and kind == "MI":
            require(type(v) is bool, "Expected bool")
        else:
            require(t in nodes, "Unsupported parameter type")
            values = [v] if t == "scalar" else v
            require(type(values) is list and len(values) == (1 if t == "scalar" else 4) and
                    all(type(x) in (int,float) and math.isfinite(x) and abs(x)<3.4e38 for x in values), "Bad parameter value")
        if kind in ("M", "MF"):
            pin = p.get("pin")
            require(isinstance(pin,str) and pin.lower() not in targets, "Duplicate or missing pin")
            if kind == "M":
                require(pin in props and (t=="vector")== (pin in ("BaseColor","EmissiveColor")), "Pin type mismatch")
            else:
                require(re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]{0,95}",pin), "Invalid function output")
            targets.add(pin.lower())
        else:
            require("pin" not in p, "Unexpected pin")


def encode(t,value):
    if t == "vector":
        return [value.r,value.g,value.b,value.a]
    if t == "texture":
        return value.get_path_name() if value else None
    return value


def close(a,b):
    if type(b) is list:
        return len(a)==len(b) and all(close(x,y) for x,y in zip(a,b))
    if type(b) in (float,int):
        return math.isclose(a,b,rel_tol=1e-6,abs_tol=1e-6)
    return a==b


def pin_value(p):
    t,v = p['type'],p['value']
    if t == 'vector':
        return u.LinearColor(*v)
    if t == 'texture':
        x=editor.load_asset(v)
        require(isinstance(x,u.Texture) and x.get_path_name()==objpath(v),"Texture load failed")
        return x
    return v


def matching(items, name, key="parameter_name"):
    found=[x for x in items if str(x.get_editor_property(key)).lower()==name.lower()]
    require(len(found)==1 and str(found[0].get_editor_property(key))==name,"Missing or ambiguous parameter "+name)
    return found[0]


def graph(asset,job,create,write):
    is_fn=job["kind"]=="MF"
    make=lib.create_material_expression_in_function if is_fn else lib.create_material_expression
    expr=list((lib.get_material_function_expressions if is_fn else lib.get_material_expressions)(asset))
    out={}
    for i,p in enumerate(job["params"]):
        n,t,pin=p["name"],p["type"],p["pin"]
        if create:
            node=make(asset,nodes[t],-520,240*i)
            require(node,"Expression creation failed")
            node.set_editor_property("parameter_name",n)
            if is_fn:
                output=make(asset,u.MaterialExpressionFunctionOutput,-100,240*i)
                output.set_editor_property("output_name",pin)
                require(lib.connect_material_expressions(node,"",output,""),"Function connection failed")
            else:
                require(lib.connect_material_property(node,"",props[pin]),"Property connection failed")
        else:
            node=matching([x for x in expr if isinstance(x,nodes[t])],n)
            if is_fn:
                output=matching([x for x in expr if isinstance(x,u.MaterialExpressionFunctionOutput)],pin,"output_name")
                require(node in lib.get_inputs_for_material_function_expression(asset,output),"Function connection changed")
            else:
                require(lib.get_material_property_input_node(asset,props[pin])==node,"Property connection changed")
        if write:
            node.set_editor_property('default_value',pin_value(p))
        out[n]=encode(t,node.get_editor_property('default_value'))
    return out


def values(asset,job,create=False,write=False):
    kind=job["kind"]
    if kind in ("M","MF"):
        return graph(asset,job,create,write)
    result={}
    if kind=="MI":
        parent=editor.load_asset(job['parent'])
        require(isinstance(parent,u.MaterialInterface) and parent.get_path_name()==objpath(job["parent"]),"Invalid parent")
        if create:
            lib.set_material_instance_parent(asset,parent)
        require(asset.get_editor_property("parent")==parent,"Parent mismatch")
        for p in job["params"]:
            t,n=p["type"],p["name"]
            require(n in [str(x) for x in getattr(lib,"get_"+t+"_parameter_names")(parent)],"Unknown parent parameter "+n)
            if write:
                # Some 5.8 setters mutate the override even when they return false.
                getattr(lib,"set_material_instance_"+t+"_parameter_value")(asset,n,pin_value(p))
            v=getattr(lib,"get_material_instance_"+t+"_parameter_value")(asset,n)
            result[n]=encode(t,v)
    else:
        for t,cls in (("scalar",u.CollectionScalarParameter),("vector",u.CollectionVectorParameter)):
            field=t+"_parameters"
            current=list(asset.get_editor_property(field))
            selected=[p for p in job['params'] if p['type']==t]
            for p in selected:
                n=p["name"]
                if create:
                    item=cls()
                    item.set_editor_property("parameter_name",n)
                    current.append(item)
                else:
                    item=matching(current,n)
                if write:
                    item.set_editor_property("default_value",pin_value(p))
                result[n]=encode(t,item.get_editor_property("default_value"))
            if write and selected:
                asset.set_editor_property(field,current)
    return result


def check_values(job,actual):
    for p in job["params"]:
        n=p['name']
        want=objpath(p['value']) if p['type']=='texture' else p['value']
        require(close(actual[n],want),f"{n}: got {actual[n]}, expected {want}")


def resolve_target(job):
    path=job["package"]
    dest=package(path)
    data=registry.get_asset_by_object_path(objpath(path))
    present=dest.is_file()
    require(not dest.with_suffix('.umap').exists(), "Level name collision")
    require(data.is_valid()==present and editor.does_asset_exist(path)==present,"Inconsistent registry or disk state")
    if not present:
        return None
    require(str(data.asset_class_path.asset_name)==types[job["kind"]][0].__name__,"Asset class mismatch")
    asset=editor.load_asset(path)
    require(isinstance(asset,types[job["kind"]][0]) and asset.get_path_name()==objpath(path),"Loaded different object")
    return asset


def run(job,mode='preview',approval=None):
    validate(job)
    require(mode in ('preview','apply','verify','inspect'),"Invalid mode")
    require(u.SystemLibrary.is_unattended() if hasattr(u.SystemLibrary,'is_unattended') else True, "Dedicated job required")
    registry.wait_for_completion()
    path,kind=job['package'],job['kind']
    asset=resolve_target(job)
    dest=package(path)
    dirty=lambda: {x.get_path_name() for x in u.EditorLoadingAndSavingUtils.get_dirty_content_packages()}
    initial=dirty()
    state={"object":objpath(path),"kind":kind,"engine":u.SystemLibrary.get_engine_version(),
           "project":str(full(u.Paths.project_dir())),"before":digest(dest.read_bytes()) if asset else None}
    if asset:
        state["values"]=values(asset,job)
    if mode in ('verify','inspect'):
        require(asset, "Asset missing")
        if mode=="verify":
            check_values(job,state["values"])
        require(initial==dirty(),"Unexpected dirty packages")
        return dict(state,status=mode,registry=True,saved=False)
    create=job['action']=='create'
    require(create==(asset is None),"Create conflict or missing edit target")
    require(path not in initial,"Refusing dirty target")
    dependencies=([job['parent']] if kind=='MI' else [])+[p['value'] for p in job['params'] if p['type']=='texture']
    state["references"]={k:digest(package(k).read_bytes()) for k in dependencies}
    token=digest(json.dumps([state,job],sort_keys=True,separators=(',',':'),allow_nan=False).encode())
    require(initial==dirty(),"Unexpected preview change")
    if mode=='preview':
        return dict(state,status="preview",approval=token,saved=False)
    require(approval==token,"Preview changed or missing")
    if create:
        folder,name=path.rsplit('/',1)
        cls,factory=types[kind]
        asset=u.AssetToolsHelpers.get_asset_tools().create_asset(name,folder,cls,factory())
        require(isinstance(asset,cls) and asset.get_path_name()==objpath(path),"Factory failed")
    check_values(job,values(asset,job,create,True))
    if kind=='M':
        errors=lib.recompile_material(asset)
        require(errors is not None and not list(errors),"Material compiler: "+str(errors))
    elif kind=='MF':
        lib.update_material_function(asset)
    elif kind=='MI':
        lib.update_material_instance(asset)
    check_values(job,values(asset,job))
    require(not dirty().difference(initial | {path}),"Unrelated dirty package")
    require(editor.save_loaded_asset(asset,False),"Target save failed")
    require(dest.is_file() and resolve_target(job)==asset and path not in dirty(),"Saved asset not clean and registered")
    return dict(state,status='saved_pending_reopen',registry=True,after=digest(dest.read_bytes()),
                saved=True,readback=values(asset,job))
