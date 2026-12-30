# Architecture decision records

Each record states the context, the decision and its consequences. Records
are append-only. To change a decision, add a new record that supersedes the
old one.

| # | Decision | Status |
|---|---|---|
| [0001](0001-stack-versions.md) | Stack versions: Tauri 2, SvelteKit 3, Svelte 5, TypeScript 6 | Accepted |
| [0002](0002-docking-dockview.md) | Docking via dockview-core with an in-repo Svelte 5 adapter and nested docks | Accepted |
| [0003](0003-ui-kit-bits-ui-tokens.md) | Bits UI + CSS design tokens; shadcn-svelte/Tailwind deferred | Accepted |
| [0004](0004-in-app-menubar.md) | In-app menubar instead of native OS menus | Accepted |
| [0005](0005-state-persistence.md) | Versioned JSON state documents with atomic writes and hot exit | Accepted |
| [0006](0006-modules-not-plugins.md) | Internal module system now, public plugin API later | Accepted |
| [0007](0007-spec-deviations.md) | Deviations from and clarifications of app_design.md | Accepted |
| [0008](0008-tauri-plugins.md) | Tauri plugins: window state, single instance, updater, dialogs and files | Accepted |
| [0009](0009-ui-customization-and-theming.md) | User customization of bars, collapsible groups, theme library and editor | Accepted |
| [0010](0010-live-toggleable-modules.md) | Features are modules that can be turned on and off live | Accepted |
| [0011](0011-integrated-terminal.md) | Integrated terminal on real pseudo terminals, following the active file | Accepted |
| [0012](0012-title-bar-and-toolbar-position.md) | Menu bar merged into a custom title bar; vertical toolbar by default | Accepted |
| [0013](0013-project-folder-and-file-operations.md) | Project folders, file operations, side panels keep their size, "Layout" name | Accepted |
| [0014](0014-explorer.md) | Explorer with compact paths and grouped files | Accepted |
| [0015](0015-source-control.md) | Source control through the git command line | Accepted |
| [0016](0016-file-converter.md) | File converter with a graph of formats, also on rename | Accepted, partly superseded by 0038 |
| [0017](0017-editor-resolver-and-image-editor.md) | Files open in the editor for their type; images in the graphics module's image editor | Accepted |
| [0018](0018-code-editor-and-file-icons.md) | Code editor on CodeMirror 6 with navigation; Material file icons | Accepted |
| [0019](0019-accounts-through-git-credential-manager.md) | Accounts and publishing through git's credential manager | Accepted |
| [0020](0020-layouts-follow-editors-and-windows.md) | Layouts follow the active editor; secondary windows with their own session | Accepted |
| [0021](0021-archives-as-folders.md) | Zip-based archives browse as read-only folders | Accepted |
| [0022](0022-document-viewer.md) | PDF viewer (PDF.js); Office files through LibreOffice | Accepted |
| [0023](0023-image-editor-and-undo-history.md) | Paint-style image editor; undo history that outlives tabs and restarts | Accepted |
| [0024](0024-image-comparison.md) | Pixel comparison of two images | Accepted |
| [0025](0025-discord-rich-presence.md) | Discord Rich Presence through the local Discord app, with privacy settings | Accepted |
| [0026](0026-release-workflow.md) | Releases from main or master with versions computed from tags | Accepted |
| [0028](0028-dropped-and-pasted-files.md) | Files dropped or pasted from the file manager open, copy into folders or compare images | Accepted |
| [0029](0029-video-editor.md) | Video editor with a live preview, exported through FFmpeg | Accepted |
| [0030](0030-markdown-and-html-preview.md) | Markdown notes like Obsidian, with Meta Bind, and live HTML previews | Accepted |
| [0031](0031-windows-file-types.md) | Opening files from Explorer, and registering for file types on Windows | Accepted |
| [0032](0032-explorer-thumbnails.md) | Thumbnails and hover previews in the explorer | Accepted |
| [0033](0033-vscode-extensions.md) | VS Code extensions from Open VSX, run in a Node.js or web extension host, with language features in the editor | Accepted |
| [0034](0034-spotify-playlists.md) | Spotify playlists: shuffle, sort and group by moving songs only, with history and crash recovery | Accepted |
| [0035](0035-image-layers.md) | Image layers, kept in PNG files as a private chunk beside the merged image | Accepted |
| [0036](0036-pdf-editing.md) | PDF editing: objects drawn on save and kept in the file so they stay editable | Accepted |
| [0037](0037-blockbench-models.md) | Blockbench models: an opt-in 3D editor for bbmodel, Java and Bedrock models, with image export | Accepted |
| [0038](0038-p2r3-convert.md) | Converting with p2r3/convert in a hidden frame, installed programs as the fallback | Accepted |
| [0039](0039-remove-background.md) | Remove Background: RMBG-1.4 in a worker, then plain and magic erase and restore brushes, exported or applied | Accepted |
| [0040](0040-video-placement-text.md) | Video editor: volume to 50000%, speed to 100×, cropping, moving, scaling and turning pictures, text and effects | Accepted |
| [0041](0041-file-explorer-and-phone-layout.md) | File explorer mode with places and folder windows; Android support and a one-view-at-a-time phone layout | Accepted |
| [0042](0042-android-updates.md) | In-app updates on Android: the desktop manifest, an updater-key signed APK, and certificate checks before Android's installer | Accepted |
| [0043](0043-device-sync.md) | Device sync: Noise-encrypted pairing by QR code or copied code, and a small permission-checked file API instead of exposing Tauri commands | Accepted |
| [0044](0044-web-version.md) | A web version that runs entirely in the browser: browser storage and picked folders, static hosting on Cloudflare | Accepted |
| [0045](0045-find-in-files.md) | Find in Files: a native linear-time search, a worker on the web, and replacing with a preview and undo | Accepted |
| [0046](0046-local-history.md) | Local History: earlier versions of files saved in CreaCore, kept for a month | Accepted |
| [0047](0047-boards.md) | Boards in the open JSON Canvas format, on top of the text document | Accepted |
| [0048](0048-captions-and-movement.md) | Video: captions from speech on this device, keyframes, transitions, finding moved media and preview copies | Accepted |
| [0049](0049-smaller-modules.md) | Smaller modules that store their work in open file formats | Accepted |
| [0050](0050-button-styles-and-tooltips.md) | Own tooltips, button styles, palette-based themes and two-step shortcuts | Accepted |
| [0051](0051-opened-files-start-nothing.md) | Opening or looking at files starts no program they name: git settings, playlists, script names | Accepted |
| [0052](0052-plugins.md) | Plugins made by others run closed off, with only the permissions the person agreed to | Accepted |
| [0053](0053-sound-editor.md) | Sound has its own editor layout: views of notes, loudness and frequencies, and tuning by dragging | Accepted |
| [0054](0054-recorder-studio.md) | The recorder is a studio with scenes, sources and an audio mixer, drawn on one canvas | Accepted |
| [0055](0055-less-clutter.md) | Less clutter: special modules off until needed, toolbar buttons only where they have use, and spaces | Accepted |
| [0056](0056-sqlite.md) | SQLite files as tables, in memory and off the main thread | Accepted |
| [0057](0057-tasks.md) | Tasks keep everything in their note: description, links, number and column; own dropdown and date picker | Accepted |
| [0058](0058-notebooks.md) | Notebooks run on the Python of the computer, with a small program of ours, and never by themselves | Accepted |
| [0059](0059-more-files.md) | Viewers and editors for more kinds of files: the text stays the source, large files in parts, pages closed off | Accepted |
| [0060](0060-minecraft-data.md) | Minecraft data files as a tree and in 3D, and datapacks with suggestions and visual editors | Accepted |
| [0061](0061-fast-start.md) | Only what the window needs loads at the start: opt-in modules, code editor and icons later, in two files | Accepted |
| [0062](0062-editing-in-place.md) | draw.io, Excalidraw and structure files are changed in place; what we do not know in them stays | Accepted |
| [0063](0063-file-icon-collections.md) | Icon collections, icons per file type (also in Windows Explorer), and a settings page with folded categories | Accepted |
| [0064](0064-project-templates.md) | Project templates: a form, own files, repositories, versions from their makers, and no command without a yes | Accepted |
| [0065](0065-opened-files-stay-harmless.md) | Opened files stay harmless: the backend key for the main page only, questions before network computers and untrusted folders, stricter converters | Accepted |
| [0066](0066-grammars-of-extensions.md) | Highlighting from extensions with VS Code's own engine; folding, colors and selection steps; open PDFs follow the file | Accepted |
| [0067](0067-effects-selection-media.md) | One color matrix for preview, exports and pictures; Magic Select without a model; media of a whole disk in batches; unsaved means different from disk | Accepted |
| [0068](0068-looking-through-whole-disks.md) | Work over all files of a folder never overlaps, rests and stops on close; failed and slow native calls show in Output | Accepted |
| [0069](0069-converter-tools-on-demand.md) | Large and rarely used converter tools are downloaded when needed, after a question, and checked against the app's own list | Accepted |
| [0070](0070-tutorial-by-feature.md) | A tutorial by feature, with previews to play with; "Show in Tutorial" on buttons; a test that no plugin is left out | Accepted |
| [0071](0071-languages.md) | Other languages: texts stay English in the source and are looked up by a plugin of the build; a file for each language; English where one is missing | Accepted |
| [0072](0072-first-start.md) | The first start asks for language, theme and uses, and turns on the plugins for them; file kinds are counted only when asked. A second launch opens a closed main window again | Accepted |
| [0073](0073-live-share.md) | Live Share: direct encrypted sessions through a short-lived link, a code of six digits and a yes from the host; no accounts and no relay; text edited together with own undo | Accepted |
| [0074](0074-ai-assistant.md) | AI Assistant, off by default: a chat with a service, a local model or an AI program of the user; tools that stay in the open folder, each change accepted by the user; an MCP server for programs outside, off by default | Accepted |
| [0075](0075-developer-mode.md) | Developer Mode, off by default: F12 opens the developer tools in release builds too, for people who make plugins | Accepted |
