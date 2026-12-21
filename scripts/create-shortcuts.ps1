# Creates "Escritorio IA" shortcuts on the Desktop and in the Start Menu, pointing to the app.
$dir = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $dir 'node_modules\electron\dist\electron.exe'
$ico = Join-Path $dir 'electron\icon.ico'
if (-not (Test-Path $exe)) { Write-Host 'Electron is not installed (run npm install).'; exit 1 }
$sh = New-Object -ComObject WScript.Shell
$targets = @(
  [Environment]::GetFolderPath('Desktop'),
  (Join-Path ([Environment]::GetFolderPath('Programs')) '')
)
foreach ($d in $targets) {
  $lnk = $sh.CreateShortcut((Join-Path $d 'Escritorio IA.lnk'))
  $lnk.TargetPath = $exe
  $lnk.Arguments = '"' + $dir + '"'
  $lnk.WorkingDirectory = $dir
  $lnk.IconLocation = $ico
  $lnk.Description = 'Escritorio IA'
  $lnk.Save()
}
Write-Host 'Shortcuts created on the Desktop and in the Start Menu.'
