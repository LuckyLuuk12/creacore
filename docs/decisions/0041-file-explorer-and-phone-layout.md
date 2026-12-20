# 0041: File explorer mode, Android and the phone layout

**Context.** The Explorer shows one project folder. Users want the app to
stand in for the system file manager (standard folders, drives, folder
windows with details and icons), and the app now builds for Android, where
a desktop layout with side panels, hover menus and window controls does not
fit a phone.

**Decision.**
- A `files` module adds a File Explorer button to the toolbar. It shows a
  Places panel on the left (standard folders such as Desktop and Downloads,
  the open project, drives with their free space) and opens folder windows
  as editors, so several folders can be open as tabs and split like files.
- Places come from the `fs_places` command: Tauri's path resolver for the
  standard folders, `GetLogicalDrives` and `GetDiskFreeSpaceExW` on
  Windows, `/`, `/Volumes`, `/media` and `/run/media` with `statvfs`
  elsewhere, and `/storage/emulated/0` plus `/storage/*` cards on Android.
  Listing uses the existing `fs_list_dir`.
- A folder window keeps back and forward history and shows its entries as
  details (sortable columns), list, medium or large icons (`files.view`).
  Pictures and videos get thumbnails once scrolled into view. Double-click
  (one tap on touch screens) opens folders in place and files in their
  editor; Enter, Backspace, Alt+arrows, F2, F5 and Delete work like a file
  manager. The context menu offers open in a new tab, open as project,
  open with, copy path, rename, delete and new folder.
- Android: the main activity pads the page by the system bar, cutout and
  keyboard insets (edge to edge left the title bar under the status bar)
  and exposes `CreaCoreAndroid` to the page, so the file explorer can ask
  for "All files access" (`MANAGE_EXTERNAL_STORAGE`), which shared
  storage needs. Phones have no trash: deleting there is permanent, after
  a confirmation that says so. The frontend skips the window API
  (`isMobile`), which Android does not have.
- The phone layout (`compactLayout`: on phones, and in windows narrower
  than 700px) shows one view at a time by maximizing its dock group: a
  side panel or the editors. The toolbar becomes a tab bar at the bottom
  with an Editors button; opening an editor returns to the editors. The
  saved desktop layout is not changed while it is active. The title bar
  drops the document title, menus and rows get finger-sized on touch
  screens, and editors such as Settings and the folder window rearrange
  with container queries.

**Consequences.** The file explorer works the same on desktop and phones.
Shared storage on Android needs the user to allow "All files access" once.
Desktop-only features (terminal, Node extensions, FFmpeg export, Discord,
the native open dialog) still report errors on phones when used; hiding
them there is future work.

## Back button

`core/platform/back.ts` keeps one list of "go back" handlers, by priority: an open dialog or menu closes first, then a full-screen panel returns to the editors, then the visible folder window goes back a folder (its history, then its parent). Android's `MainActivity` sends the system back button and gesture there, and leaves the app only when no handler takes it; on desktop the mouse's back button does the same. Android storage roots (`/storage/emulated/0`, SD cards) count as top folders, so back from them leaves the app instead of reaching folders the app cannot read.

On touch, a tap opens an entry; a long press enters selection mode, where taps add or remove entries until the selection is empty (or back is pressed). Without "All files access" Android lists shared folders as empty rather than failing, so the folder window shows an "Allow access" banner until it is granted.

## Simple mode on phones

Phones start as a file explorer and viewer (`simpleMode` context key, from
the `workbench.phoneEditing` setting, off by default; never on computers):
- Pictures, videos and audio open in the media viewer (`files.viewer`:
  pinch, double tap or wheel to zoom, swipe or arrow keys for the next file
  of the folder). Editors marked `simpleMode: 'advanced'` (image, video,
  Blockbench) are then only offered by "Open With".
- The toolbar shows only items marked `simple` (editors, file explorer,
  devices, theme, settings and the Editing Tools toggle), and commands that
  only create or edit those files (`when: '!simpleMode'`) are hidden.
- Text, Markdown and HTML are edited as usual. The Editing Tools button in
  the toolbar switches simple mode off and on in one tap; on computers the
  viewer is an "Open With" choice.

## Open files on phones

Phones show open files as a phone browser shows pages (`workbench.phoneTabs`,
default `pages`; `tabs` brings back the tab bar):

- The title bar holds the logo, the open file's name, a box with the number
  of open files and the menu button (`shell/PhoneTabs.svelte`,
  `shell/PhoneMenu.svelte`). The number opens all files as a two-column grid
  of cards (pictures as thumbnails) to switch, close or add one.
- Back closes the open file and shows the one active before it
  (`EditorAreaService.goBack`, by most recent use); with one file left it
  goes on to Android.
- Buttons and tabs are finger sized (`--cc-size-control`, `--cc-size-tab`) on
  phones (`cc-touch` class) and touch screens.
- The viewer steps through every file of the folder: files it cannot show
  are a card with an Open button, so swiping never stops. Its arrows fade
  after 2.5 seconds without touching, and the audio player sits at the
  bottom, clear of them.
