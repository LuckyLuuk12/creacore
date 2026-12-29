/**
 * The topics of the tutorial: one for each thing CreaCore can do. Each has a
 * small preview to play with (`previews/`). A test checks that every plugin
 * and every button that can be hidden has one.
 */
import { isMobile, isTauri } from '#lib/core/platform/platform.ts';

export interface Topic {
	/** Also the address: `/site/tutorial#git`. */
	id: string;
	title: string;
	text: string;
	tips: string[];
	/** What to try in the preview. */
	hint: string;
	/** The plugins it is about. The first one has to be on for the action. */
	modules: string[];
	action?: { label: string; command: string };
}

export const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
const mod = MOD;

export const TOPIC_GROUPS: { title: string; topics: Topic[] }[] = [
	{
		title: 'First steps',
		topics: [
			{
				id: 'palette',
				title: 'Find anything with the command palette',
				text: 'Every action in CreaCore has a name. The command palette lists them all: type a few letters and press Enter. You never have to remember where a menu item lives.',
				tips: [`Open it with ${mod}+Shift+P or F1.`, `${mod}+P jumps straight to a file, an open editor or a layout.`, 'Next to each command you see its keyboard shortcut, if it has one.'],
				hint: 'Type "theme" or "split", then click a command.',
				modules: ['workbench', 'welcome'],
				action: { label: 'Open the command palette', command: 'workbench.showCommands' }
			},
			{
				id: 'explorer',
				title: 'Open a folder to work in',
				text: isTauri()
					? 'CreaCore works on the files on your device. Open a folder and its files appear in the Explorer, ready to open in the editor that fits them.'
					: "In the browser, CreaCore keeps files in this browser's own storage, or works on a real folder on your computer (in Chrome and Edge). Nothing is uploaded.",
				tips: ['Right-click a file for New File, Rename, Move, Compress and more.', 'Open With picks another editor for a file, and can make it the default for that kind.', 'Drop or paste files into the window to open them, or onto a folder to copy them there.'],
				hint: 'Click files and folders: each file opens in its own kind of editor.',
				modules: ['explorer', 'externalFiles', 'file-types'],
				action: { label: 'Open a folder', command: 'workspace.openFolder' }
			},
			{
				id: 'layout',
				title: 'Arrange your workspace',
				text: 'Editors open as tabs. Drag a tab to the side of another to see them next to each other, or drag panels to the left, right or bottom. CreaCore remembers the layout for each kind of editor.',
				tips: [`Split the current editor with ${mod}+\\, and hide or show the bottom panel with ${mod}+J.`, 'A tab can move to a window of its own.', 'Lost a panel? View, Appearance, Reset Layout puts everything back.'],
				hint: 'Split the editor and move the panel around.',
				modules: ['workbench', 'open-editors', 'output', 'notifications', 'scratch'],
				action: { label: 'Split the editor', command: 'editor.splitRight' }
			},
			{
				id: 'buttons',
				title: 'Choose your buttons',
				text: 'Right-click a button to hide it, move it, or show it as an icon, as text or both. This works for the toolbar, the menu bar, the status bar and the tools inside most editors.',
				tips: ['You can also drag a toolbar button to another place.', 'Show in Toolbar, in the same menu, brings hidden buttons back.', 'Show in Tutorial opens the part of this tutorial about that button.'],
				hint: 'Right-click a button (or hold it down on a phone).',
				modules: ['workbench']
			},
			{
				id: 'theme',
				title: 'Make it yours',
				text: 'Switch between light and dark, or open the theme editor and change any colour, font or size. Every change shows immediately.',
				tips: ['The theme button in the toolbar flips between light and dark.', 'Themes can be saved to a file and opened on another device.', 'File icons can be changed too, in the settings.'],
				hint: 'Pick a colour and flip between light and dark.',
				modules: ['theme-editor'],
				action: { label: 'Open the theme editor', command: 'preferences.openThemeEditor' }
			},
			{
				id: 'plugins',
				title: 'Turn features on and off',
				text: 'Each feature of CreaCore is a plugin. Turn off what you never use to keep things calm, and turn on extras when you want them. No restart needed.',
				tips: [`Open Plugins with ${mod}+Shift+X.`, 'A plugin that is off adds nothing: no buttons, no menus, no background work.', 'Plugins made by others run closed off, with only the permissions you agree to.'],
				hint: 'Flip a switch and watch the toolbar.',
				modules: ['workbench', 'plugin-host'],
				action: { label: 'Open Plugins', command: 'preferences.openPlugins' }
			},
			{
				id: 'shortcuts',
				title: 'Settings and shortcuts',
				text: 'The settings are grouped by feature and can be searched. The keyboard shortcuts list shows every shortcut and lets you change it: click one, press the new keys, done.',
				tips: [`Open the settings with ${mod}+,.`, 'Search shortcuts by name or by the keys themselves.', 'A shortcut can be two combinations after each other.', 'Under General you choose the language of CreaCore.'],
				hint: 'Press a shortcut, such as Ctrl+P or F1, or click one.',
				modules: ['workbench'],
				action: { label: 'Show keyboard shortcuts', command: 'preferences.openKeybindings' }
			}
		]
	},
	{
		title: 'Files',
		topics: [
			{
				id: 'files',
				title: 'Browse the whole device',
				text: 'The File Explorer panel works like a file manager: your standard folders and drives, with files as a list with details or as icons.',
				tips: ['Open any folder from here to work in it.', 'Pictures and videos show a small preview.'],
				hint: 'Switch between details and icons, and open a folder.',
				modules: ['files'],
				action: { label: 'Open File Explorer', command: 'files.show' }
			},
			{
				id: 'search',
				title: 'Find and replace in all files',
				text: 'Search the text of every file in the folder. Replacing shows each change first, and can be undone.',
				tips: [`${mod}+Shift+F finds, ${mod}+Shift+H replaces.`, 'F4 goes to the next result.'],
				hint: 'Change the words to find and to replace.',
				modules: ['search'],
				action: { label: 'Find in Files', command: 'search.findInFiles' }
			},
			{
				id: 'history',
				title: 'Go back to an earlier version',
				text: 'Local History keeps the earlier versions of the files you save in CreaCore for a month. Compare them, and put one back. It needs no git.',
				tips: ['Right-click a file or its tab to see its history.', 'Images also keep their undo steps after you close them.'],
				hint: 'Drag the slider through the versions.',
				modules: ['local-history'],
				action: { label: 'Show Local History', command: 'localHistory.show' }
			},
			{
				id: 'file-tools',
				title: 'Rename many files at once',
				text: 'File Tools rename a whole group of files with a preview, find files with the same contents, and show what takes the space in a folder.',
				tips: ['Nothing is renamed until you have seen the new names.', 'Duplicates are compared by content, so the names do not matter.'],
				hint: 'Change the new name and switch between the three tools.',
				modules: ['file-tools'],
				action: { label: 'Rename files', command: 'fileTools.rename' }
			},
			{
				id: 'media',
				title: 'See all pictures and videos together',
				text: 'The Media Library shows every picture, video and sound of a folder at once. Give them stars and tags, and find them by colour.',
				tips: ['Its button appears in folders that have media in them.', 'Good for picking the best shots out of hundreds.'],
				hint: 'Filter by colour or by stars. Click the stars to change them.',
				modules: ['media-library'],
				action: { label: 'Open the Media Library', command: 'mediaLibrary.show' }
			},
			{
				id: 'converter',
				title: 'Convert files',
				text: 'Turn images, audio, video, documents and data files into another format. Right-click a file and pick Convert To, or just rename its extension.',
				tips: ['The original file stays.', 'Large, rarely used converters are downloaded only when you need them, after a question.'],
				hint: 'Pick a file and a format.',
				modules: ['converter'],
				action: { label: 'Show the converter tools', command: 'converter.showTools' }
			},
			{
				id: 'automations',
				title: 'Save steps and use them again',
				text: 'An automation is a list of steps, such as resize, convert, rename and move. Run it on as many files as you like. You see every result before it is made.',
				tips: ['Automations are files, so you can share them or keep them with a project.'],
				hint: 'Turn steps on and off and see what comes out.',
				modules: ['automations'],
				action: { label: 'Make an automation', command: 'automations.new' }
			}
		]
	},
	{
		title: 'Pictures, video and 3D',
		topics: [
			{
				id: 'image',
				title: 'Edit images',
				text: 'Paint with brushes, add layers, text and shapes, select and move parts, change colours, and remove a background with one click.',
				tips: ['Pick a tool, and its options appear above the canvas.', 'Photoshop files open with their layers.', 'Undo and redo keep working after you close and reopen the image.'],
				hint: 'Paint on the picture, hide layers, change the colours or remove the background.',
				modules: ['graphics'],
				action: { label: 'Create a new image', command: 'graphics.newImage' }
			},
			{
				id: 'compare',
				title: 'Compare two images',
				text: 'Put two versions of a picture on top of each other and slide between them, or let CreaCore mark what is different.',
				tips: ['Select two images in the Explorer and compare them from the right-click menu.', 'You can also drop an image onto the open one to compare.'],
				hint: 'Drag the line, or mark the differences.',
				modules: ['graphics'],
				action: { label: 'Compare images', command: 'graphics.compareImages' }
			},
			{
				id: 'vector',
				title: 'Draw with shapes and curves',
				text: 'Vector drawings (SVG) stay sharp at any size. Draw shapes and paths, move their points, and see the source next to it.',
				tips: ['Good for logos and icons.', 'Changing the source changes the drawing, and the other way round.'],
				hint: 'Drag the round points.',
				modules: ['vector'],
				action: { label: 'New drawing', command: 'vector.new' }
			},
			{
				id: 'icons',
				title: 'Make app icons and view fonts',
				text: 'Make the icons for Windows, websites, Android and macOS from one picture, all sizes at once. Font files open with a preview, and can be compared.',
				tips: ['Start from a square picture of at least 512 pixels.'],
				hint: 'Change the letter, the colour and the shape.',
				modules: ['icons-fonts'],
				action: { label: 'Make icons', command: 'icons.make' }
			},
			{
				id: 'video',
				title: 'Edit videos',
				text: 'Cut, trim and move clips on several tracks. Change speed and volume, add movement, transitions and captions, and export the result.',
				tips: ['Your original videos are never changed: an edit only remembers what to do with them.', 'Captions can be made from speech.'],
				hint: 'Press play, move the line, then cut or delete a clip.',
				modules: ['video'],
				action: { label: 'New video edit', command: 'video.newEdit' }
			},
			{
				id: 'sound',
				title: 'Edit and tune sound',
				text: 'Cut and mix sound, and look at it as a wave, as notes, as a spectrum or by loudness. The notes view shows the pitch as a line through the notes A to G; drag it to tune the sound.',
				tips: ['Snap to a key to keep the notes in tune.', 'Beside the curve you can have notes or hertz, and Cloud shows everything that sounds.'],
				hint: 'Switch views. In Notes, drag the line up or down.',
				modules: ['video'],
				action: { label: 'New sound edit', command: 'video.newSoundEdit' }
			},
			{
				id: 'recorder',
				title: 'Record your screen',
				text: 'A studio with a live preview. Add a screen or window, a camera, microphones, images and texts, and switch between scenes while recording. The result opens as a video edit.',
				tips: ['The mixer shows how loud each sound is.', 'It also takes screenshots for the image editor.', 'Nothing is uploaded.'],
				hint: 'Switch scenes, turn sources off, and press Record.',
				modules: ['recorder'],
				action: { label: 'Open the recorder', command: 'recorder.show' }
			},
			{
				id: 'model',
				title: 'Look at and build 3D models',
				text: 'The 3D viewer opens glTF, OBJ, STL, FBX and more, with textures and animations. The Blockbench plugin edits block models: cubes, groups, textures and animations.',
				tips: ['Save a picture of a model from the angle you like.', 'Block models can be exported to glTF.'],
				hint: 'Drag to turn the model. Switch parts on and off.',
				modules: ['blockbench', 'viewer3d'],
				action: { label: 'New block model', command: 'blockbench.newModel' }
			}
		]
	},
	{
		title: 'Notes and documents',
		topics: [
			{
				id: 'notes',
				title: 'Write notes',
				text: 'Notes are Markdown files: plain text with a few signs for headings, lists and links. They show formatted, in the style of Obsidian, with callouts, math and diagrams.',
				tips: ['Switch between writing, reading and both next to each other.', 'HTML pages get a live preview in the same way.'],
				hint: 'Change the text on the left.',
				modules: ['markdown'],
				action: { label: 'New note', command: 'markdown.newNote' }
			},
			{
				id: 'links',
				title: 'Connect your notes',
				text: 'Type [[ to link to another note. CreaCore shows which notes link to each other, as a list and as a graph, and collects your tags.',
				tips: ['Daily Note opens the note of today.', 'New notes can start from a template of yours.'],
				hint: 'Point at or tap a note to see what it links to.',
				modules: ['notes'],
				action: { label: 'Show the graph', command: 'notes.showGraph' }
			},
			{
				id: 'tasks',
				title: 'Keep track of tasks',
				text: 'Every "- [ ]" in your notes comes together in one list or board. Add descriptions, steps, tags, dates and links to files. What you change is written in the note itself.',
				tips: ['Drag cards between columns, and make your own columns.'],
				hint: 'Add a task, and click a card to move it on.',
				modules: ['tasks'],
				action: { label: 'Show tasks', command: 'tasks.show' }
			},
			{
				id: 'boards',
				title: 'Collect ideas on a board',
				text: 'An endless canvas for notes, pictures, video, 3D models and links, with lines between them. It opens and saves the .canvas files of Obsidian.',
				tips: ['Drag files from the Explorer onto the board.'],
				hint: 'Drag the cards around.',
				modules: ['boards'],
				action: { label: 'New board', command: 'boards.new' }
			},
			{
				id: 'diagrams',
				title: 'Draw diagrams from text',
				text: 'Write what is connected to what, and the diagram draws itself as you type (Mermaid). Diagrams from draw.io and Excalidraw open and can be changed too.',
				tips: ['Diagrams also work inside notes.'],
				hint: 'Add a line such as "Edit --> Share".',
				modules: ['diagrams'],
				action: { label: 'New diagram', command: 'diagrams.new' }
			},
			{
				id: 'pdf',
				title: 'Read and change PDFs',
				text: 'Add text, images, drawings and shapes to a PDF, fill in forms, and move or remove pages.',
				tips: [isTauri() ? 'Word, Excel and PowerPoint files open as PDFs through LibreOffice, when that is installed.' : 'In the desktop app, Word, Excel and PowerPoint files open too.', 'Scanned text can be read into text you can copy.'],
				hint: 'Mark a line, add a note, or place your signature.',
				modules: ['documents']
			},
			{
				id: 'ebooks',
				title: 'Read e-books',
				text: 'Open an .epub and read it with the letters and colours you like. It opens again where you stopped.',
				tips: ['Search the book, or jump to a chapter from the contents.'],
				hint: 'Change the size, the letters and the colours.',
				modules: ['ebooks']
			},
			{
				id: 'mail',
				title: 'Open saved mail and calendars',
				text: 'Saved messages (.eml) open with the files in them. Pictures from the internet stay out until you ask, as they tell the sender that you read it.',
				tips: ['Invitations in a message (.ics) open as a calendar.'],
				hint: 'Load the pictures, and see what the sender learns.',
				modules: ['mail']
			},
			{
				id: 'calendar',
				title: 'Look into calendar files',
				text: 'Calendars and invitations (.ics) show by month or as a list, with repeats and time zones worked out.',
				tips: ['An event can become a task in your notes.'],
				hint: 'Click a day with an event.',
				modules: ['calendar']
			}
		]
	},
	{
		title: 'Data',
		topics: [
			{
				id: 'data',
				title: 'JSON, YAML and TOML as a tree',
				text: 'Data files open as text with a tree next to it. Fold, search and change values; comments and layout of the file stay as they are.',
				tips: ['A list of similar objects can be shown as a table.'],
				hint: 'Change a value in the tree and watch the file.',
				modules: ['data-tree'],
				action: { label: 'Show the tree of the open file', command: 'data.showTree' }
			},
			{
				id: 'tables',
				title: 'Work with tables and databases',
				text: 'CSV files open as a table: sort, filter, edit and draw a chart of what you select. SQLite databases open too, with a box to run SQL.',
				tips: ['The file stays a normal CSV that any program can read.'],
				hint: 'Click a column name to sort. Change a number and watch the chart.',
				modules: ['tables'],
				action: { label: 'New table', command: 'tables.new' }
			},
			{
				id: 'hex',
				title: 'See the bytes of any file',
				text: 'The hex editor shows and changes the bytes of any file, also very large ones, and reads the values at the cursor.',
				tips: ['Files that no other editor knows open here.', 'Use Open With to see another file this way.'],
				hint: 'Click a byte to see what it can mean.',
				modules: ['hex'],
				action: { label: 'Show the open file as bytes', command: 'hex.open' }
			},
			{
				id: 'logs',
				title: 'Read log files',
				text: 'Logs of any size, coloured by level, with new lines as they are written. Filter by text, level and time.',
				tips: ['Packed logs (.log.gz) open directly.'],
				hint: 'Turn levels off, or type a word to find.',
				modules: ['log-viewer']
			}
		]
	},
	{
		title: 'Code and projects',
		topics: [
			{
				id: 'code',
				title: 'Write code',
				text: 'Colours for many languages, folding, search, and jumping to symbols and definitions. With language extensions you also get suggestions, explanations and quick fixes.',
				tips: [`${mod}+. shows quick fixes at the cursor.`, 'Right-click a name for its definition and where it is used.'],
				hint: 'Point at or tap a coloured name.',
				modules: ['text-files'],
				action: { label: 'New text file', command: 'file.newTextFile' }
			},
			{
				id: 'git',
				title: 'Keep versions with git',
				text: 'See what you changed, choose what goes in a commit, and switch branches. Pull and push from the same panel.',
				tips: ['Click a changed file to see the difference.', 'Blame shows who last changed each line.', isTauri() ? 'Sign in once under Accounts to push.' : 'Pulling and pushing need the desktop app.'],
				hint: 'Tick files, type a message and commit.',
				modules: ['git'],
				action: { label: 'Clone or open a repository', command: 'git.clone' }
			},
			{
				id: 'terminal',
				title: 'Use the terminal',
				text: 'A terminal inside CreaCore that opens in the folder of the file you are working on.',
				tips: ['Open several next to each other, and drag them like any other panel.'],
				hint: 'Click a command to run it here (nothing really runs).',
				modules: ['terminal'],
				action: { label: 'New terminal', command: 'terminal.new' }
			},
			{
				id: 'scripts',
				title: 'Run project scripts',
				text: 'The scripts of package.json, Cargo, Make and others in one list. One click runs them in the terminal.',
				tips: ['Its button appears in folders that have scripts.'],
				hint: 'Press the arrow of a script.',
				modules: ['scripts'],
				action: { label: 'Run a script', command: 'scripts.run' }
			},
			{
				id: 'snippets',
				title: 'Type less with snippets',
				text: 'Save pieces of code under a short word. Type the word, pick the snippet, and fill in the blanks.',
				tips: ['Make one from selected code.', 'The snippets in the .vscode folder of a project work too.'],
				hint: 'Type "for", "fn" or "log".',
				modules: ['snippets'],
				action: { label: 'Edit snippets', command: 'snippets.edit' }
			},
			{
				id: 'templates',
				title: 'Start a project from a template',
				text: 'Fill in a form and get a working project: websites, mobile and desktop apps, Minecraft plugins, mods and packs. Your own folders and git repositories can be templates too.',
				tips: ['Commands from a template run only after you have seen and approved them.'],
				hint: 'Pick a kind, change the name, and see the files.',
				modules: ['templates'],
				action: { label: 'New project', command: 'templates.newProject' }
			},
			{
				id: 'notebooks',
				title: 'Run notebooks',
				text: 'Read and write Jupyter notebooks: text, code and results together. The code runs with the Python on this computer.',
				tips: ['Opening a notebook runs nothing.'],
				hint: 'Run the cell. Change the number first if you like.',
				modules: ['notebooks'],
				action: { label: 'New notebook', command: 'notebooks.new' }
			},
			{
				id: 'api',
				title: 'Try out web services',
				text: 'Write requests in a text file (.http), send them, and read the answer next to it.',
				tips: ['The file can live in your project, so everyone has the same requests.'],
				hint: 'Pick a request and press Send (nothing is really sent).',
				modules: ['api-client'],
				action: { label: 'New request file', command: 'apiClient.new' }
			},
			{
				id: 'extensions',
				title: 'Add VS Code extensions',
				text: 'Install themes, language support and editors made for VS Code, from Open VSX. This is experimental: not every extension works.',
				tips: ['Most language extensions need Node.js on your computer.', 'Extensions with code start only after you trust the folder.'],
				hint: 'Install an extension and see the code change.',
				modules: ['vscode-extensions'],
				action: { label: 'Show extensions', command: 'vscode.showExtensions' }
			}
		]
	},
	{
		title: 'Music',
		topics: [
			{
				id: 'midi',
				title: 'Play MIDI files',
				text: 'See the notes of a MIDI file as a piano roll, and hear each instrument alone or leave it out.',
				tips: ['Slow it down to learn a piece.'],
				hint: 'Press play, and mute an instrument.',
				modules: ['midi']
			},
			{
				id: 'spotify',
				title: 'Tidy your Spotify playlists',
				text: 'Shuffle, sort and group your playlists, with a history of orders to go back to.',
				tips: ['Sign in with one or more Spotify accounts.'],
				hint: 'Sort or shuffle, then go back.',
				modules: ['spotify'],
				action: { label: 'Sign in to Spotify', command: 'spotify.signIn' }
			}
		]
	},
	{
		title: 'Minecraft',
		topics: [
			{
				id: 'nbt',
				title: 'Open worlds and structures',
				text: 'Data files of Minecraft Java and Bedrock open as a tree whose values you can change. Saved structures show in 3D, and their blocks can be replaced.',
				tips: ['A structure can be exported as a 3D model.', 'The list shows how many of each block it needs.'],
				hint: 'Turn the building and replace a block.',
				modules: ['nbt']
			},
			{
				id: 'datapacks',
				title: 'Make datapacks',
				text: 'Suggestions while you type commands, recipes as they look in the game, and loot tables with their chances.',
				tips: ['Names that do not exist get a warning.', 'New packs can be made for any version.'],
				hint: 'Pick an item and click the squares.',
				modules: ['datapacks'],
				action: { label: 'New datapack', command: 'datapacks.new' }
			},
			{
				id: 'resource-pack',
				title: 'Check a resource pack',
				text: 'Finds missing models, textures and sounds, edits versions, languages and sound events, and exports a zip.',
				tips: ['Its button appears in folders with a resource pack.'],
				hint: 'Fix the problems until the pack is ready.',
				modules: ['resource-pack'],
				action: { label: 'New resource pack', command: 'resourcePack.new' }
			}
		]
	},
	{
		title: 'Connections',
		topics: [
			{
				id: 'sync',
				title: isMobile ? 'Connect your computer' : 'Connect your phone',
				text: "A phone and a computer (or the browser) pair by scanning a code. Then they can open each other's shared folders, send files and share the clipboard. Connections are encrypted.",
				tips: ['Only devices you approve can connect, and only to the folders you share.', 'The phone can back up its photos to your computer.'],
				hint: 'Pair the two devices, then send a file.',
				modules: ['sync'],
				action: { label: 'Open Devices', command: 'sync.show' }
			},
			{
				id: 'live-share',
				title: 'Work together',
				text: 'Share a folder or one file with a link that works for a few minutes. You let each person in after comparing a code, and type in the same files. It goes directly between your devices, encrypted.',
				tips: ['Guests start with viewing; you decide who can edit.', 'Undo only takes back your own typing.', 'Follow somebody to see what they see.', 'Files such as .env stay hidden.'],
				hint: 'Let Grace in, then type in the note.',
				modules: ['live-share'],
				action: { label: 'Open Live Share', command: 'liveShare.show' }
			},
			{
				id: 'assistant',
				title: 'Work with an AI',
				text: 'Chat with an AI about the open folder. It can read and search your files, and change notes, code, boards, tables and video edits. You choose which AI: one with an API key, a model on your own computer, or a program such as Claude Code. It is off until you turn it on in the plugins.',
				tips: [
					'You see each change first and accept it or not. Local History keeps what was before.',
					'Files such as .env, and everything outside the folder, stay hidden from it.',
					'With an API key you pay the service for what you use, apart from a subscription such as ChatGPT Plus or Claude Pro.',
					'AI programs outside CreaCore can be let in too, with a secret token.'
				],
				hint: 'Send the question, then accept the change or refuse it.',
				modules: ['assistant'],
				action: { label: 'Open the AI Assistant', command: 'assistant.show' }
			},
			{
				id: 'accounts',
				title: 'Sign in once',
				text: 'Sign in to GitHub, GitLab or another git host once, and use it to publish and push everywhere in CreaCore.',
				tips: ['Tokens are kept in the safe storage of your computer, not in a file.', 'You need no CreaCore account.'],
				hint: 'Click an account to sign in or out.',
				modules: ['accounts'],
				action: { label: 'Manage accounts', command: 'accounts.manage' }
			},
			{
				id: 'discord',
				title: 'Show what you work on in Discord',
				text: 'Your Discord status can show the kind of file you are working on. You decide what it tells.',
				tips: ['Hide one project, or pause it completely, from the status bar.'],
				hint: 'Choose what others see.',
				modules: ['discord'],
				action: { label: 'Pause or resume', command: 'discord.togglePaused' }
			}
		]
	}
];

export const TOPICS: Topic[] = TOPIC_GROUPS.flatMap((g) => g.topics);
