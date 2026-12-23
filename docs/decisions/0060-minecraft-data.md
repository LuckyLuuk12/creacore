# 0060: Minecraft data files and datapacks

**Context.** Resource packs had their editor; worlds, saved structures and
datapacks did not.

**Decision.** Two modules, both off until such a file or folder is opened.

- **`nbt`** reads and writes the binary format of Java and Bedrock, packed or
  not, and writes a file back in the form it had. It opens as a tree. Files of
  structures (vanilla, Bedrock, Sponge, Litematica, old schematics) also show
  in 3D, with a slider for layers and a list of the blocks needed.
- **`datapacks`** suggests commands, names of the game and those of the pack
  while typing functions, and shows recipes and loot tables as they are in the
  game. Those editors change the JSON of the text document (ADR 0059), and
  leave parts they do not know as they are.
- **Nothing of the game is shipped but names** (`datapacks/ids.json`, from
  26.3). Pictures come from the version or resource pack that the person sets
  in `nbt.textures`; without it blocks and items are plain colours.
- **Versions.** The pack's format says which names of folders and fields it
  takes. New packs can be made for any version in `DATA_VERSIONS`.

**Consequences.** The grammar of commands is written by hand and only
suggests: it never marks a command as wrong. New versions of the game need new
names and a line in `DATA_VERSIONS`.
