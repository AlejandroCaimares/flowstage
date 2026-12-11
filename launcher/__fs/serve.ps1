# Serves this Flowstage copy on this computer and opens it in the browser, for Windows machines without Node.
# PowerShell comes with Windows. powershell -File serve.ps1 -Root <folder> -Port <port>
param([string]$Root = '.', [int]$Port = 4500)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path $Root).Path.TrimEnd('\')
$Types = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'; '.svg' = 'image/svg+xml'
  '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'; '.gif' = 'image/gif'; '.webp' = 'image/webp'
  '.ico' = 'image/x-icon'; '.woff' = 'font/woff'; '.woff2' = 'font/woff2'; '.ttf' = 'font/ttf'; '.otf' = 'font/otf'
  '.wasm' = 'application/wasm'; '.mp4' = 'video/mp4'; '.webm' = 'video/webm'; '.mp3' = 'audio/mpeg'; '.txt' = 'text/plain; charset=utf-8'
  '.map' = 'application/json'
}

$listener = $null
foreach ($p in $Port..($Port + 20)) {
  try {
    $l = New-Object System.Net.HttpListener
    $l.Prefixes.Add("http://localhost:$p/")
    $l.Start()
    $listener = $l; $Port = $p; break
  } catch { }
}
if (-not $listener) { Write-Host "Could not start: no free port from $Port"; Read-Host 'Press Enter to close'; exit 1 }

$url = "http://localhost:$Port/"
Write-Host "`n  Open in your browser:  $url`n`n  Keep this window open while you look. Close it to stop.`n"
Start-Process $url

function Find-File([string]$rel) {
  if ($rel -match '(^|/)\.\.(/|$)') { return $null }
  $file = Join-Path $Root ($rel.TrimStart('/') -replace '/', '\')
  if (Test-Path -LiteralPath $file -PathType Leaf) { return $file }
  $idx = Join-Path $file 'index.html'
  if (Test-Path -LiteralPath $idx -PathType Leaf) { return $idx }
  # Single-page apps: an unknown path without an extension gets the nearest index.html.
  if (-not [System.IO.Path]::GetExtension($rel)) {
    $d = Split-Path $file -Parent
    while ($d -and $d.StartsWith($Root)) {
      $idx = Join-Path $d 'index.html'
      if (Test-Path -LiteralPath $idx -PathType Leaf) { return $idx }
      if ($d -eq $Root) { break }
      $d = Split-Path $d -Parent
    }
  }
  return $null
}

while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $res = $ctx.Response
  try {
    $file = Find-File ([System.Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath))
    if ($file) {
      $bytes = [System.IO.File]::ReadAllBytes($file)
      $ext = [System.IO.Path]::GetExtension($file).ToLower()
      $res.ContentType = if ($Types.ContainsKey($ext)) { $Types[$ext] } else { 'application/octet-stream' }
      $res.Headers.Add('Cache-Control', 'no-store')
      if ($file.Substring($Root.Length) -match '\\flowstage-assets\\') {
        $res.Headers.Add('X-Content-Type-Options', 'nosniff')
        if ($ext -eq '.svg') {
          $res.Headers.Add('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
        }
      }
      $res.ContentLength64 = $bytes.Length
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } else {
      $res.StatusCode = 404
      $msg = [System.Text.Encoding]::UTF8.GetBytes('Not found')
      $res.OutputStream.Write($msg, 0, $msg.Length)
    }
  } catch { } finally { $res.Close() }
}
