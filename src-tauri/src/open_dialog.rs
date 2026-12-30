//! One Open dialog for a file or a folder.
//!
//! Neither the Windows file dialog nor the dialog plugin picks both at once,
//! so on Windows this shows the ordinary Open dialog with an extra
//! "Open Folder" button: it takes the selected folder, or else the folder
//! being shown. Other systems use the dialog plugin's file picker instead
//! (`src/lib/app/native.ts`).

use serde::Serialize;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Picked {
    pub path: String,
    pub folder: bool,
}

#[cfg(windows)]
pub use win::pick;

#[cfg(windows)]
mod win {
    use std::sync::{Arc, Mutex};

    use windows::core::{implement, w, Interface, Ref, Result, HSTRING, PWSTR};
    use windows::Win32::Foundation::{ERROR_CANCELLED, HWND};
    use windows::Win32::System::SystemServices::{SFGAO_FILESYSTEM, SFGAO_FOLDER, SFGAO_STREAM};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{
        FileOpenDialog, IFileDialog, IFileDialogControlEvents, IFileDialogControlEvents_Impl, IFileDialogCustomize, IFileDialogEvents,
        IFileDialogEvents_Impl, IFileOpenDialog, IShellItem, FDE_OVERWRITE_RESPONSE, FDE_SHAREVIOLATION_RESPONSE, FOS_FILEMUSTEXIST,
        FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST, SIGDN_FILESYSPATH,
    };

    use super::Picked;
    use crate::util::Locked;

    const OPEN_FOLDER: u32 = 1;

    /// A folder on disk; zip files are folders to the shell too, but streams.
    ///
    /// # Safety
    /// COM is set up on this thread, the one that `item` belongs to.
    unsafe fn is_folder(item: &IShellItem) -> bool {
        let wanted = SFGAO_FOLDER | SFGAO_FILESYSTEM | SFGAO_STREAM;
        item.GetAttributes(wanted).map(|a| a & (SFGAO_FOLDER | SFGAO_FILESYSTEM | SFGAO_STREAM) == SFGAO_FOLDER | SFGAO_FILESYSTEM).unwrap_or(false)
    }

    /// # Safety
    /// COM is set up on this thread, the one that `item` belongs to.
    unsafe fn path_of(item: &IShellItem) -> Option<String> {
        let name: PWSTR = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let path = name.to_string().ok();
        CoTaskMemFree(Some(name.0 as _));
        path
    }

    #[implement(IFileDialogEvents, IFileDialogControlEvents)]
    struct Events {
        folder: Arc<Mutex<Option<String>>>,
    }

    impl IFileDialogControlEvents_Impl for Events_Impl {
        fn OnButtonClicked(&self, customize: Ref<IFileDialogCustomize>, id: u32) -> Result<()> {
            if id != OPEN_FOLDER {
                return Ok(());
            }
            let dialog: IFileDialog = customize.ok()?.cast()?;
            // SAFETY: the dialog calls this on the thread it runs on, where `pick` set up COM.
            unsafe {
                let selected = dialog.GetCurrentSelection().ok().filter(|item| is_folder(item));
                let item = match selected {
                    Some(item) => item,
                    None => dialog.GetFolder()?,
                };
                if let Some(path) = path_of(&item) {
                    *self.folder.locked() = Some(path);
                    dialog.Close(ERROR_CANCELLED.to_hresult())?;
                }
            }
            Ok(())
        }
        fn OnItemSelected(&self, _: Ref<IFileDialogCustomize>, _: u32, _: u32) -> Result<()> {
            Ok(())
        }
        fn OnCheckButtonToggled(&self, _: Ref<IFileDialogCustomize>, _: u32, _: windows::core::BOOL) -> Result<()> {
            Ok(())
        }
        fn OnControlActivating(&self, _: Ref<IFileDialogCustomize>, _: u32) -> Result<()> {
            Ok(())
        }
    }

    impl IFileDialogEvents_Impl for Events_Impl {
        fn OnFileOk(&self, _: Ref<IFileDialog>) -> Result<()> {
            Ok(())
        }
        fn OnFolderChanging(&self, _: Ref<IFileDialog>, _: Ref<IShellItem>) -> Result<()> {
            Ok(())
        }
        fn OnFolderChange(&self, _: Ref<IFileDialog>) -> Result<()> {
            Ok(())
        }
        fn OnSelectionChange(&self, _: Ref<IFileDialog>) -> Result<()> {
            Ok(())
        }
        fn OnShareViolation(&self, _: Ref<IFileDialog>, _: Ref<IShellItem>) -> Result<FDE_SHAREVIOLATION_RESPONSE> {
            Ok(FDE_SHAREVIOLATION_RESPONSE(0))
        }
        fn OnTypeChange(&self, _: Ref<IFileDialog>) -> Result<()> {
            Ok(())
        }
        fn OnOverwrite(&self, _: Ref<IFileDialog>, _: Ref<IShellItem>) -> Result<FDE_OVERWRITE_RESPONSE> {
            Ok(FDE_OVERWRITE_RESPONSE(0))
        }
    }

    /// Shows the dialog (modal to `owner`) and waits; `None` when cancelled.
    pub fn pick(owner: isize, title: &str) -> Option<Picked> {
        // SAFETY: COM is set up first, and all interfaces stay on this thread and end in here.
        // `owner` is only a number to Windows: a window that is gone makes `Show` fail.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
            let _ = dialog.SetTitle(&HSTRING::from(title));
            let options = dialog.GetOptions().ok()?;
            let _ = dialog.SetOptions(options | FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST | FOS_PATHMUSTEXIST);
            let _ = dialog.SetOkButtonLabel(w!("Open File"));
            let customize: IFileDialogCustomize = dialog.cast().ok()?;
            let _ = customize.AddPushButton(OPEN_FOLDER, w!("Open Folder"));
            let folder = Arc::new(Mutex::new(None));
            let events: IFileDialogEvents = Events { folder: folder.clone() }.into();
            let cookie = dialog.Advise(&events).ok()?;
            let shown = dialog.Show(Some(HWND(owner as _)));
            let _ = dialog.Unadvise(cookie);
            if let Some(path) = folder.locked().take() {
                return Some(Picked { path, folder: true });
            }
            shown.ok()?;
            let item = dialog.GetResult().ok()?;
            let path = path_of(&item)?;
            Some(Picked { folder: std::path::Path::new(&path).is_dir(), path })
        }
    }
}
