# Blender pre-step for the skull asset (run headless; Blender 4.2+):
#
#   blender -b assets-src/skull/yorick/Cycles.blend --python scripts/prepare-skull-blender.py -- assets-src/skull/export
#
# Source: "Yorick", the decomposable virtual skull in 54 anatomically correct
# elements by Mariano Coretti (CC BY 3.0, see assets-src/skull/SOURCE.txt).
# The .blend holds every bone and tooth as its own mesh (~1M triangles, no UVs,
# a procedurally mapped bone photo texture). This script:
#   1. drops the lamp planes and the camera rig,
#   2. joins the meshes into four parts: cranium (all skull bones but the
#      mandible), mandible, teethUpper (FDI quadrants 1, 2), teethLower (3, 4),
#   3. smart-UV-projects all parts (full resolution) into one shared atlas,
#   4. collapse-decimates each part to a triangle budget (50k in total),
#   5. bakes the material's diffuse colour and ambient occlusion into two
#      2048^2 images (skull_albedo.png, skull_ao.png),
#   6. applies the object transforms and exports skull.gltf/.bin (+Y up,
#      the face toward +Z; Blender's -Y forward becomes glTF +Z).
# scripts/build-skull-asset.mjs turns that export into public/models/skull.*.
import bpy
import math
import os
import sys

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else 'assets-src/skull/export')
os.makedirs(OUT, exist_ok=True)
BAKE = 2048
# ~50k triangles: keeps public/models/skull.bin under ~1.5 MB (Float32 positions + normals).
BUDGET = {'cranium': 33500, 'mandible': 8500, 'teethUpper': 4000, 'teethLower': 4000}


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


def part_of(name):
    q = name.split('.')[0]
    if q in ('1', '2') and name[1:2] == '.':
        return 'teethUpper'
    if q in ('3', '4') and name[1:2] == '.':
        return 'teethLower'
    if name == 'Mandibola':
        return 'mandible'
    return 'cranium'


def select_only(objs, active):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active


# 1. Drop everything that is not a bone.
for o in list(bpy.data.objects):
    if o.type != 'MESH' or 'lamp' in o.name.lower():
        bpy.data.objects.remove(o, do_unlink=True)

# 2. Join into parts.
groups = {}
for o in bpy.data.objects:
    groups.setdefault(part_of(o.name), []).append(o)
parts = {}
for name, objs in groups.items():
    select_only(objs, objs[0])
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    o.data.name = name
    parts[name] = o
    print('part', name, 'from', len(objs), 'meshes,', tris(o), 'tris')

# 3. One shared UV atlas, projected on the full-resolution meshes (smooth
# normals give large islands; the collapse decimation keeps the UV seams).
objs = list(parts.values())
for o in objs:
    while o.data.uv_layers:
        o.data.uv_layers.remove(o.data.uv_layers[0])
    o.data.uv_layers.new(name='UVMap')
select_only(objs, objs[0])
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=0.004, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
bpy.ops.object.mode_set(mode='OBJECT')
print('uv projected')

# 4. Decimate.
for name, o in parts.items():
    before = tris(o)
    m = o.modifiers.new('decimate', 'DECIMATE')
    m.decimate_type = 'COLLAPSE'
    m.ratio = min(1.0, BUDGET[name] / before)
    m.use_collapse_triangulate = True
    select_only([o], o)
    bpy.ops.object.modifier_apply(modifier=m.name)
    o.data.shade_smooth()
    print('decimated', name, before, '->', tris(o))

# 5. Bake (object-space mapping of the material is unchanged: transforms are applied only afterwards).
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.render.bake.margin = 16
scene.render.bake.use_clear = True
if scene.world is None:
    scene.world = bpy.data.worlds.new('World')
scene.world.light_settings.distance = 0.08  # model units (~3 cm): sockets and sutures, not the whole skull

albedo = bpy.data.images.new('skull_albedo', BAKE, BAKE, alpha=False)
ao = bpy.data.images.new('skull_ao', BAKE, BAKE, alpha=False)
targets = []
for mat in {s.material for o in objs for s in o.material_slots if s.material}:
    n = mat.node_tree.nodes.new('ShaderNodeTexImage')
    mat.node_tree.nodes.active = n
    targets.append(n)
    print('bake target in material', mat.name)


def bake(kind, img, samples, **kw):
    for n in targets:
        n.image = img
    scene.cycles.samples = samples
    select_only(objs, objs[0])
    bpy.ops.object.bake(type=kind, **kw)
    img.filepath_raw = os.path.join(OUT, img.name + '.png')
    img.file_format = 'PNG'
    img.save()
    print('baked', kind, '->', img.filepath_raw)


bake('DIFFUSE', albedo, 4, pass_filter={'COLOR'})
bake('AO', ao, 64)

# 6. Apply transforms and export.
select_only(objs, objs[0])
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.ops.export_scene.gltf(
    filepath=os.path.join(OUT, 'skull.gltf'),
    export_format='GLTF_SEPARATE',
    use_selection=True,
    export_yup=True,
    export_apply=True,
    export_texcoords=True,
    export_normals=True,
    export_materials='NONE',
    export_animations=False,
    export_cameras=False,
    export_lights=False,
)
print('exported', os.path.join(OUT, 'skull.gltf'))
