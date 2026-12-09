; Hooks for the NSIS installer (tauri.conf.json bundle.windows.nsis.installerHooks).

; Removes the "Open with" and Default apps registration the app made for
; the current user (see src/file_types.rs) before its files are deleted.
!macro NSIS_HOOK_PREUNINSTALL
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --unregister-file-types'
!macroend
