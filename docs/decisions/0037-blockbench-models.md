# 0037: Blockbench models in an opt-in 3D model editor

**Context.** Users who make Minecraft content want to look at and change
Blockbench models (`.bbmodel`), Java block and item models and Bedrock
geometry (`.geo.json`) without leaving CreaCore, and to make a picture of
a model with a transparent background.

**Decision.**
- A new module, Blockbench Models, turned off by default (Plugins). It
  owns `.bbmodel` files; for JSON files it is an "Open With" choice, an
  "Open as Blockbench Model" entry in the explorer and tab menus, and a
  bar above the code editor when the JSON looks like a Java or Bedrock
  model. Text editors gain a small bar registry (`registerTextFileBar`)
  for this; the markdown bar can move onto it later.
- One model shape (`ModelData`) with readers and writers for bbmodel,
  Java and Bedrock. Fields the editor does not understand are kept and
  written back. Java parents are resolved from the project's `assets`
  folders, with the common vanilla parents built in; textures are found
  the same way. Saving a Java model writes only its own textures and,
  until cubes are changed, leaves inherited cubes to the parent.
  Features a format cannot hold (meshes in Java, rotation on more than
  one axis, inflate) are written as best they can and reported.
- OptiFine entity models (`.jem`) and part models (`.jpm`) open in the
  editor directly. They use Blockbench's OptiFine conventions (a part's
  pivot is minus its translate, top-level boxes are absolute, submodel
  boxes are relative to their submodel) and are written with
  `invertAxis: "xy"`. Parts that point to a `.jpm` with "model" are read
  from it and saved back to it; animations, attach, scale and other keys
  are kept as written. Textures are found in the resource pack's `assets`
  folder or next to the model. Cube rotation is not possible in these
  files and is reported when saving.
- three.js draws the model with Blockbench's own conventions (ZYX
  rotation, pivots, face corner order, box UV layout), so models look
  the same as in Blockbench.
- Editing: outliner (groups, drag and drop, rename, hide), move, resize,
  rotate and pivot gizmos with snapping, a properties panel per cube,
  group, mesh or marker, a UV editor, texture management, undo and
  redo. Animations from bbmodel and Bedrock play back, including Molang
  expressions; they are kept as written, not edited.
- Export as image renders the current view off screen with a
  transparent background at any size, optionally cropped to the model.
  The model can also be saved in the other formats and as glTF (`.glb`).

**Not done.** Texture painting, keyframe editing, mesh vertex editing,
display (item transform) settings, and Blockbench plugins.

**Consequences.** `three` is a new dependency, loaded only with the
editor. Models round-trip through the three formats in tests.
