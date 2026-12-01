"""Build a static glTF preview from the current file in Blender's background mode."""

import sys

import bpy


destination = sys.argv[sys.argv.index("--") + 1]
if not any(obj.type in {"MESH", "CURVE", "SURFACE", "META", "FONT", "CURVES", "POINTCLOUD"}
           for obj in bpy.context.scene.objects):
    raise RuntimeError("The active scene has no geometry")

result = bpy.ops.export_scene.gltf(
    filepath=destination,
    export_format="GLB",
    export_apply=True,
    export_animations=False,
    export_cameras=False,
    export_lights=False,
)
if "FINISHED" not in result:
    raise RuntimeError("The glTF export did not finish")
