# عرض صفحات PDF بمحرك ويندوز المستقل (Windows.Data.Pdf) للتحقق من صحة الخطوط المضمّنة
param([string]$PdfPath, [string]$OutDir, [string]$Prefix, [int]$MaxPages = 4)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$ms = [System.WindowsRuntimeSystemExtensions].GetMethods()
$asTaskGen = ($ms | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asTaskAct = ($ms | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and -not $_.IsGenericMethod -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Await($op, $type) { $t = $asTaskGen.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
function AwaitAct($op) { $t = $asTaskAct.Invoke($null, @($op)); $t.Wait(-1) | Out-Null }

$pdfPath = (Resolve-Path $PdfPath).Path
$outDir = $OutDir
$prefixName = $Prefix
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($pdfPath)) ([Windows.Storage.StorageFile])
$pdf = Await ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
Write-Output ('WINPDF pages: ' + $pdf.PageCount)
$folder = Await ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($outDir)) ([Windows.Storage.StorageFolder])
$n = [Math]::Min($MaxPages, [int]$pdf.PageCount)
for ($i = 0; $i -lt $n; $i++) {
  $page = $pdf.GetPage([uint32]$i)
  $name = $prefixName + '-p' + ($i + 1) + '.png'
  $out = Await ($folder.CreateFileAsync($name, [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])
  $stream = Await ($out.OpenAsync([Windows.Storage.FileAccessMode]::ReadWrite)) ([Windows.Storage.Streams.IRandomAccessStream])
  $opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $opts.DestinationWidth = [uint32]900
  AwaitAct ($page.RenderToStreamAsync($stream, $opts))
  $stream.Dispose(); $page.Dispose()
  Write-Output ('WINPDF rendered: ' + (Join-Path $outDir $name))
}
