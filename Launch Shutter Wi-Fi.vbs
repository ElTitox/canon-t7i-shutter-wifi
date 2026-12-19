Option Explicit
Dim shell, fs, folder, executable
Set shell = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
folder = fs.GetParentFolderName(WScript.ScriptFullName)
executable = fs.BuildPath(folder, "node_modules\electron\dist\electron.exe")
If Not fs.FileExists(executable) Then
    MsgBox "Run npm ci and npm start from the project folder to install the desktop application first.", vbInformation, "Shutter Wi-Fi"
    WScript.Quit 1
End If
shell.CurrentDirectory = folder
shell.Run Chr(34) & executable & Chr(34) & " .", 1, False
