Option Explicit

' Portable Pulse launcher.
' Finds main.js and Electron next to this file and starts the app.
' No absolute paths, so it keeps working after the project folder is moved.

Dim fso, sh, appDir, electron, mainJs
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
mainJs = fso.BuildPath(appDir, "main.js")
electron = fso.BuildPath(appDir, "node_modules\electron\dist\electron.exe")

If Not fso.FileExists(mainJs) Then
  MsgBox "main.js was not found next to Pulse.vbs." & vbCrLf & vbCrLf & _
         "Put this launcher in the Pulse project folder.", vbExclamation, "Pulse"
  WScript.Quit 1
End If

If Not fso.FileExists(electron) Then
  MsgBox "Electron is not installed." & vbCrLf & vbCrLf & _
         "Open the project folder and run:" & vbCrLf & _
         "npm install", vbExclamation, "Pulse"
  WScript.Quit 1
End If

sh.CurrentDirectory = appDir
sh.Run """" & electron & """" & " """ & appDir & """", 1, False
