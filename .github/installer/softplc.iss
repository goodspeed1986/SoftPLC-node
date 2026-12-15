#define AppName "SoftPLC"
#ifndef AppVersion
  #define AppVersion "1.7.0"
#endif

[Setup]
AppId={{8E9A0F26-7C3A-4C5B-AE77-8A6B9E9B71D2}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=SoftPLC
DefaultDirName={autopf}\SoftPLC
DefaultGroupName=SoftPLC
OutputDir=..\..\dist
OutputBaseFilename=SoftPLC-{#AppVersion}-win32-x64-Setup
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
PrivilegesRequired=admin
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\SoftPLC.exe

[Files]
Source: "..\..\dist\SoftPLC-win32-x64\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\SoftPLC"; Filename: "{app}\Start-SoftPLC.bat"
Name: "{autodesktop}\SoftPLC"; Filename: "{app}\Start-SoftPLC.bat"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional icons:"; Flags: unchecked

[Run]
Filename: "{app}\Start-SoftPLC.bat"; Description: "Launch SoftPLC"; Flags: postinstall nowait skipifsilent
