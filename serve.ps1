# Local test server for LiftScroller (no installs needed).
# Easiest: double-click start.cmd in this folder.
#   or: powershell -ExecutionPolicy Bypass -File serve.ps1
# Opens http://localhost:5500 (or the next free port). Close the window to stop.
param([int]$Port = 5500, [switch]$NoBrowser)

$root = [IO.Path]::GetFullPath($PSScriptRoot + [IO.Path]::DirectorySeparatorChar)
$mime = @{
  ".html" = "text/html; charset=utf-8"; ".js" = "text/javascript; charset=utf-8"; ".css" = "text/css; charset=utf-8"
  ".json" = "application/json"; ".webmanifest" = "application/manifest+json"; ".svg" = "image/svg+xml"
  ".png" = "image/png"; ".ttf" = "font/ttf"; ".woff2" = "font/woff2"; ".ico" = "image/x-icon"; ".md" = "text/plain; charset=utf-8"; ".sql" = "text/plain; charset=utf-8"
}

# Use the requested port, or the next free one if another program already has it
$listener = $null
foreach ($p in @($Port, 5501, 5502, 5173, 3000, 8765)) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://localhost:$p/")
  try { $l.Start(); $listener = $l; $Port = $p; break }
  catch { $l.Close() }
}
if (-not $listener) {
  Write-Host "Could not start the server: all the usual ports are in use by other programs." -ForegroundColor Red
  if (-not $NoBrowser) { Read-Host "Press Enter to close" }
  exit 1
}

$url = "http://localhost:$Port/"
Write-Host ""
Write-Host "  LiftScroller is running at $url" -ForegroundColor Green
if ($Port -ne 5500) {
  Write-Host "  NOTE: port 5500 was busy, so this uses port $Port." -ForegroundColor Yellow
  Write-Host "  Add $url to Supabase -> Authentication -> URL Configuration -> Redirect URLs." -ForegroundColor Yellow
}
Write-Host "  Keep this window open while you use the app. Close it to stop."
Write-Host ""
if (-not $NoBrowser) { Start-Process $url }

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $res = $ctx.Response
    try {
      $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
      if ($rel -eq '') { $rel = 'index.html' }
      $full = [IO.Path]::GetFullPath((Join-Path $root $rel))
      if ($full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $full -PathType Leaf)) {
        $bytes = [IO.File]::ReadAllBytes($full)
        $ext = [IO.Path]::GetExtension($full).ToLower()
        $res.ContentType = $(if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' })
        $res.Headers.Add('Cache-Control', 'no-cache')
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      } else {
        $res.StatusCode = 404
      }
    } catch {
      $res.StatusCode = 500
    } finally {
      $res.Close()
    }
  }
} finally {
  $listener.Stop()
}
