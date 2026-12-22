Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "FileFunc.nsh"
!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\DongKuifeng.Shuxiang"
!define DEFAULT_DIR "$LOCALAPPDATA\Programs\DongKuifeng\Shuxiang"
Name "书香纳馆"
OutFile "Shuxiang-1.3.3-Windows-x64-Setup.exe"
InstallDir "${DEFAULT_DIR}"
InstallDirRegKey HKCU "${REG}" "InstallLocation"
RequestExecutionLevel user
Icon "app.ico"
UninstallIcon "app.ico"
SetCompressor /FINAL zlib
VIProductVersion "1.3.3.72"
VIAddVersionKey "ProductName" "书香纳馆"
VIAddVersionKey "CompanyName" "Dong Kuifeng"
VIAddVersionKey "FileDescription" "书香纳馆 · Shuxiang 安装程序"
VIAddVersionKey "LegalCopyright" "Dong Kuifeng"
VIAddVersionKey "FileVersion" "1.3.3"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Shuxiang.exe"
!define MUI_FINISHPAGE_RUN_TEXT "打开 书香纳馆"
!insertmacro MUI_PAGE_WELCOME
!define MUI_DIRECTORYPAGE_TEXT_TOP "点击「浏览」或直接输入程序安装路径。默认书库数据保存在安装目录下的 Library，可在「设置 → 备份与恢复」更改。"
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "程序安装位置"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckDirectory
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "点击「卸载」后将自动关闭书香纳馆，按所选方式处理书库，然后清空下方程序安装目录。请先移走自行放入程序目录的其他文件。"
UninstPage custom un.DataPage un.DataLeave
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Var KeepBooks
Var BackupFolder
Var KeepControl
Var BackupButton
Var BackupLabel

Function un.ChooseBackup
  nsDialogs::SelectFolderDialog "选择书库备份的保存位置" "$BackupFolder"
  Pop $0
  StrCmp $0 error done
  StrCpy $BackupFolder $0
  ${NSD_SetText} $BackupLabel "$BackupFolder"
  done:
FunctionEnd

Function un.DataPage
  !insertmacro MUI_HEADER_TEXT "处理本机书库数据" "扫描目录中的原书不会被删除。"
  nsDialogs::Create 1018
  Pop $0
  StrCmp $0 error 0 +2
    Abort
  ${NSD_CreateRadioButton} 0 0 100% 14u "保留并备份到其他目录（推荐）"
  Pop $KeepControl
  ${NSD_Check} $KeepControl
  ${NSD_CreateLabel} 12u 19u 95% 27u "将复制并校验数据库、导入副本、封面、阅读记录与笔记。请选择程序安装目录外的位置。"
  Pop $0
  ${NSD_CreateButton} 12u 49u 85u 17u "选择备份位置…"
  Pop $BackupButton
  ${NSD_OnClick} $BackupButton un.ChooseBackup
  ${NSD_CreateLabel} 12u 71u 94% 28u "$BackupFolder"
  Pop $BackupLabel
  ${NSD_CreateRadioButton} 0 104u 100% 14u "不保留，删除本机书库数据"
  Pop $0
  ${NSD_CreateLabel} 12u 124u 94% 25u "将删除当前书库（包括自定义数据目录中的书库文件）及安装目录内的旧副本。此操作不可撤销。"
  Pop $0
  nsDialogs::Show
FunctionEnd

Function un.DataLeave
  ${NSD_GetState} $KeepControl $KeepBooks
  StrCmp $KeepBooks ${BST_CHECKED} backup
  MessageBox MB_YESNO|MB_DEFBUTTON2|MB_ICONEXCLAMATION "确定不保留书库数据？已导入的图书副本、笔记和阅读记录将被永久删除。外部扫描原书不受影响。" IDYES done
  Abort
  backup:
    StrCmp $BackupFolder "" 0 done
    Call un.ChooseBackup
    StrCmp $BackupFolder "" 0 done
    Abort
  done:
FunctionEnd

Function un.SaveBooks
  ; The application stays locked while the bundled interpreter copies the database.
  ${If} $R1 != 0
    System::Call 'kernel32::CloseHandle(p R1)'
    StrCpy $R1 0
  ${EndIf}
  IfSilent silent interactive
  silent:
    StrCpy $KeepBooks ${BST_CHECKED}
    StrCpy $BackupFolder "$DOCUMENTS"
  interactive:
  StrCpy $0 '"$INSTDIR\resources\library\python\python.exe" -I -B -X utf8 "$INSTDIR\resources\library\library_data.py"'
  StrCpy $1 '"$APPDATA\Shuxiang" "$INSTDIR" "$INSTDIR\Library"'
  ${If} $KeepBooks == ${BST_CHECKED}
    DetailPrint "正在复制并校验书库数据：$BackupFolder"
    nsExec::ExecToStack '$0 backup $1 "$BackupFolder\."'
  ${Else}
    nsExec::ExecToStack '$0 discard $1'
  ${EndIf}
  Pop $2
  Pop $3
  StrCmp $2 "0" done
    MessageBox MB_OK|MB_ICONSTOP "书库数据处理未完成，已停止卸载。请核对磁盘空间、备份位置和目录权限，备份位置不能在安装目录或书库内。" /SD IDOK
    SetErrorLevel 5
    Abort "书库数据处理失败。"
  done:
FunctionEnd

Function CheckDirectory
  ; NSIS GetFullPathName fails if the chosen directory does not yet exist.
  System::Call 'kernel32::GetFullPathNameW(w "$INSTDIR", i ${NSIS_MAX_STRLEN}, w .r1, p 0) i .r2'
  ${If} $2 == 0
  ${OrIf} $2 >= ${NSIS_MAX_STRLEN}
    Goto invalid
  ${EndIf}
  StrCpy $INSTDIR $1
  System::Call 'shlwapi::PathIsPrefixW(w "$INSTDIR", w "$APPDATA\Shuxiang") i .r2'
  StrCmp $2 0 +2
    Goto invalid
  System::Call 'shlwapi::PathIsPrefixW(w "$APPDATA\Shuxiang", w "$INSTDIR") i .r2'
  StrCmp $2 0 +2
    Goto invalid
  ${GetRoot} "$INSTDIR" $0
  ${If} $0 == ""
  ${OrIf} $INSTDIR == "$0\"
  ${OrIf} $INSTDIR == "$0"
    Goto invalid
  ${EndIf}

  ReadRegStr $1 HKCU "${REG}" "InstallLocation"
  ${If} $1 != ""
  ${AndIf} ${FileExists} "$1\Shuxiang.exe"
    ${If} $INSTDIR != $1
      MessageBox MB_OK|MB_ICONEXCLAMATION "已安装在：$1$\r$\n$\r$\n更换位置前，请退出 书香纳馆，在 Windows「设置 → 应用」中卸载旧版，再运行安装程序。请在卸载时选择保留并备份书库数据。" /SD IDOK
      Goto reject
    ${EndIf}
    Return
  ${EndIf}

  ; Never mix application files into an existing collection or another app.
  FindFirst $2 $3 "$INSTDIR\*"
  ${DoWhile} $3 != ""
    ${If} $3 != "."
    ${AndIf} $3 != ".."
      FindClose $2
      Goto invalid
    ${EndIf}
    FindNext $2 $3
  ${Loop}
  FindClose $2
  ClearErrors
  Return
  invalid:
    MessageBox MB_OK|MB_ICONEXCLAMATION "请选择新的文件夹或空文件夹，例如 D:\Shuxiang。请勿选择磁盘根目录或已有图书的目录。" /SD IDOK
  reject:
    IfSilent 0 +2
      SetErrorLevel 2
    Abort
FunctionEnd

Section "书香纳馆"
  ; Silent installs skip the directory page.
  Call CheckDirectory
  SetOutPath "$INSTDIR"
  File /r "payload\*"
  File "app.ico"
  WriteINIStr "$INSTDIR\.shuxiang-install.ini" "Shuxiang" "Product" "DongKuifeng.Shuxiang"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\书香纳馆.lnk" "$INSTDIR\Shuxiang.exe" "" "$INSTDIR\app.ico"
  CreateShortcut "$SMPROGRAMS\书香纳馆.lnk" "$INSTDIR\Shuxiang.exe" "" "$INSTDIR\app.ico"
  WriteRegStr HKCU "${REG}" "DisplayName" "书香纳馆"
  WriteRegStr HKCU "${REG}" "DisplayVersion" "1.3.3"
  WriteRegStr HKCU "${REG}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REG}" "Publisher" "Dong Kuifeng"
  WriteRegStr HKCU "${REG}" "DisplayIcon" "$INSTDIR\app.ico"
  WriteRegStr HKCU "${REG}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
; Only close an Electron window belonging to this copy of Shuxiang.
; A title alone is not unique, and the same executable also runs OCR jobs.
Function un.RequestClose
  StrCpy $0 0
  nextWindow:
    System::Call 'user32::FindWindowExW(p 0, p r0, w "Chrome_WidgetWin_1", p 0) p .r0'
    StrCmp $0 0 done
    System::Call 'user32::GetWindowThreadProcessId(p r0, *i .r1) i .r2'
    StrCmp $2 0 nextWindow
    ; PROCESS_QUERY_LIMITED_INFORMATION
    System::Call 'kernel32::OpenProcess(i 0x1000, i 0, i r1) p .r2'
    StrCmp $2 0 nextWindow
    System::Call 'kernel32::QueryFullProcessImageNameW(p r2, i 0, w .r3, *i ${NSIS_MAX_STRLEN}) i .r4'
    System::Call 'kernel32::CloseHandle(p r2)'
    StrCmp $4 0 nextWindow
    StrCmp $3 "$INSTDIR\Shuxiang.exe" 0 nextWindow
    System::Call 'user32::GetWindowTextLengthW(p r0) i .r4'
    StrCmp $4 0 nextWindow
    ; WM_CLOSE follows the normal window close / server shutdown path.
    System::Call 'user32::PostMessageW(p r0, i 0x10, p 0, p 0) i .r4'
    StrCmp $4 0 nextWindow
    StrCpy $5 1
  done:
FunctionEnd

; A running Windows image cannot be opened for writing. Hold each successful
; handle with FILE_SHARE_DELETE until its executable is removed, so it cannot
; relaunch during cleanup. Never create a missing file on a partial install.
Function un.LockImage
  System::Call 'kernel32::CreateFileW(w r6, i 0x40000000, i 4, p 0, i 3, i 0, p 0) p .r7 ?e'
  Pop $8
  StrCmp $7 -1 0 done
  StrCmp $8 2 missing
  StrCmp $8 3 missing done
  missing:
    StrCpy $7 0
  done:
FunctionEnd

Function un.StopLibrary
  DetailPrint "正在关闭书香纳馆，等待本机书库服务退出…"
  StrCpy $R0 -1
  StrCpy $R1 -1
  retry:
    StrCpy $5 0
    StrCpy $9 100
  check:
    StrCmp $R0 -1 0 backend
    StrCpy $6 "$INSTDIR\Shuxiang.exe"
    Call un.LockImage
    StrCpy $R0 $7
    StrCmp $R0 -1 0 backend
    StrCmp $5 1 wait
    Call un.RequestClose
    Goto wait
  backend:
    StrCpy $6 "$INSTDIR\resources\library\python\python.exe"
    Call un.LockImage
    StrCpy $R1 $7
    StrCmp $R1 -1 0 ready
  wait:
    Sleep 200
    IntOp $9 $9 - 1
    IntCmp $9 0 timeout timeout check
  timeout:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "书香纳馆或本机书库服务仍在运行，或程序文件被占用。请关闭书库窗口，等待后台任务结束后重试。取消会保留当前安装。" /SD IDCANCEL IDRETRY retry
    SetErrorLevel 2
    Abort "卸载已停止，未删除程序文件。"
  ready:
    DetailPrint "书库已停止，正在卸载程序文件…"
FunctionEnd

; Verify both the registered installation and the installer-owned marker before
; closing windows or removing anything. A copied uninstaller must do nothing.
Function un.CheckLocation
  System::Call 'shlwapi::PathIsPrefixW(w "$INSTDIR", w "$APPDATA\Shuxiang") i .r4'
  System::Call 'shlwapi::PathIsPrefixW(w "$APPDATA\Shuxiang", w "$INSTDIR") i .r5'
  ReadRegStr $0 HKCU "${REG}" "InstallLocation"
  ReadINIStr $1 "$INSTDIR\.shuxiang-install.ini" "Shuxiang" "Product"
  ${GetRoot} "$INSTDIR" $2
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i .r3'
  IntOp $3 $3 & 0x400
  ${If} $0 != "$INSTDIR"
  ${OrIf} $1 != "DongKuifeng.Shuxiang"
  ${OrIf} $2 == ""
  ${OrIf} $INSTDIR == "$2\"
  ${OrIf} $INSTDIR == "$2"
  ${OrIf} $3 != 0
  ${OrIf} $4 != 0
  ${OrIf} $5 != 0
    MessageBox MB_OK|MB_ICONSTOP "无法核对书香纳馆的安装目录。请从系统「已安装的应用」卸载，或在原位置重新安装后再试。" /SD IDOK
    SetErrorLevel 3
    Abort
  ${EndIf}
FunctionEnd

; $0 is the directory to empty. Keep the uninstaller and marker for a retry.
; Do not traverse reparse points (including junctions to external book folders).
Function un.EmptyDirectory
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  FindFirst $1 $2 "$0\*"
  next:
    StrCmp $2 "" finished
    StrCmp $2 "." advance
    StrCmp $2 ".." advance
    StrCpy $3 "$0\$2"
    StrCmp $3 "$INSTDIR\Uninstall.exe" advance
    StrCmp $3 "$INSTDIR\.shuxiang-install.ini" advance
    StrLen $4 $3
    IntCmp $4 1000 failed +1 failed
    System::Call 'kernel32::GetFileAttributesW(w r3) i .r4'
    StrCmp $4 -1 failed
    IntOp $5 $4 & 0x400
    ${If} $5 == 0
      IntOp $5 $4 & 1
      ${If} $5 != 0
        IntOp $5 $4 & 0xFFFFFFFE
        System::Call 'kernel32::SetFileAttributesW(w r3, i r5)'
      ${EndIf}
      IntOp $5 $4 & 0x10
      ${If} $5 != 0
        Push $0
        StrCpy $0 $3
        Call un.EmptyDirectory
        Pop $0
      ${EndIf}
    ${EndIf}
    IntOp $5 $4 & 0x10
    ${If} $5 != 0
      System::Call 'kernel32::RemoveDirectoryW(w r3) i .r5'
    ${Else}
      System::Call 'kernel32::DeleteFileW(w r3) i .r5'
    ${EndIf}
    StrCmp $5 0 failed
    ${If} $3 == "$INSTDIR\Shuxiang.exe"
    ${AndIf} $R0 != 0
      System::Call 'kernel32::CloseHandle(p R0)'
      StrCpy $R0 0
    ${EndIf}
    ${If} $3 == "$INSTDIR\resources\library\python\python.exe"
    ${AndIf} $R1 != 0
      System::Call 'kernel32::CloseHandle(p R1)'
      StrCpy $R1 0
    ${EndIf}
    Goto advance
  failed:
    StrCpy $R2 $3
    Goto finished
  advance:
    StrCmp $R2 "" 0 finished
    FindNext $1 $2
    Goto next
  finished:
    FindClose $1
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
FunctionEnd

Section "Uninstall"
  Call un.CheckLocation
  Call un.StopLibrary
  Call un.SaveBooks
  SetOutPath "$TEMP"
  clean:
    StrCpy $R2 ""
    StrCpy $0 "$INSTDIR"
    Call un.EmptyDirectory
    ${If} $R2 != ""
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "无法清理：$R2$\r$\n请关闭占用该文件的程序后重试。" /SD IDCANCEL IDRETRY clean
      SetErrorLevel 4
      Abort "未清理完毕，可重新运行卸载程序。"
    ${EndIf}
  Delete "$INSTDIR\.shuxiang-install.ini"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  IfFileExists "$INSTDIR\*.*" 0 removed
    SetErrorLevel 4
    Abort "安装目录仍被占用，请关闭占用后重新清理。"
  removed:
  Delete "$DESKTOP\书香纳馆.lnk"
  Delete "$SMPROGRAMS\书香纳馆.lnk"
  DeleteRegKey HKCU "${REG}"
SectionEnd
