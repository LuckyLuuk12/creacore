; Hooks for the NSIS installer (tauri.conf.json bundle.windows.nsis.installerHooks).

; An in-app update starts the installer and then ends CreaCore, which takes
; a moment (WebView2 shuts down). Checked during that moment, Windows
; reports the exiting app as one it has no permission to close, and the
; update stops with "Insufficient permissions to close CreaCore". So an
; update first waits, up to 20 seconds, until the program file is no longer
; in use, which is when the app has fully exited. The installer's own
; check runs after this hook and still handles an app that keeps running.
!macro NSIS_HOOK_PREINSTALL
  ${If} $UpdateMode = 1
  ${AndIf} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    StrCpy $R9 0
    creacore_wait_for_exit:
      ClearErrors
      FileOpen $R8 "$INSTDIR\${MAINBINARYNAME}.exe" a
      ${IfNot} ${Errors}
        FileClose $R8
        Goto creacore_exited
      ${EndIf}
      IntOp $R9 $R9 + 1
      ${If} $R9 < 80
        Sleep 250
        Goto creacore_wait_for_exit
      ${EndIf}
    creacore_exited:
  ${EndIf}
!macroend

; Removes the "Open with" and Default apps registration the app made for
; the current user (see src/file_types.rs) before its files are deleted.
!macro NSIS_HOOK_PREUNINSTALL
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --unregister-file-types'
!macroend
