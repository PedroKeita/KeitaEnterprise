# Cria os atalhos "Escritório IA" na Área de Trabalho e no Menu Iniciar, apontando para o aplicativo.
$dir = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $dir 'node_modules\electron\dist\electron.exe'
$ico = Join-Path $dir 'desktop\icone.ico'
if (-not (Test-Path $exe)) { Write-Host 'Electron nao instalado (rode npm install).'; exit 1 }
$sh = New-Object -ComObject WScript.Shell
$destinos = @(
  [Environment]::GetFolderPath('Desktop'),
  (Join-Path ([Environment]::GetFolderPath('Programs')) '')
)
foreach ($d in $destinos) {
  $lnk = $sh.CreateShortcut((Join-Path $d 'Escritorio IA.lnk'))
  $lnk.TargetPath = $exe
  $lnk.Arguments = '"' + $dir + '"'
  $lnk.WorkingDirectory = $dir
  $lnk.IconLocation = $ico
  $lnk.Description = 'Escritorio IA'
  $lnk.Save()
}
Write-Host 'Atalhos criados na Area de Trabalho e no Menu Iniciar.'
