# Reproducible Windows icon generated from the official BHD MapCore logo.
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$images = @()
$logo = [Drawing.Image]::FromFile((Join-Path $root 'resources\BHD\editor_icons\mapcore-logo.png'))
try {
    foreach ($size in $sizes) {
        $bmp = New-Object Drawing.Bitmap $size,$size
        $g = [Drawing.Graphics]::FromImage($bmp)
        $ms = New-Object IO.MemoryStream
        try {
            $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $g.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
            $g.Clear([Drawing.Color]::Transparent)
            $g.DrawImage($logo,[Drawing.Rectangle]::new(0,0,$size,$size))
            $bmp.Save($ms,[Drawing.Imaging.ImageFormat]::Png)
            $images += ,$ms.ToArray()
        } finally {$ms.Dispose();$g.Dispose();$bmp.Dispose()}
    }
} finally {$logo.Dispose()}
$out = [IO.File]::Create((Join-Path $root 'electron\mapcore.ico'))
$w = New-Object IO.BinaryWriter $out
try {
    $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
    $offset = 6+16*$sizes.Count
    for($i=0;$i -lt $sizes.Count;$i++){
        $dimension = [byte]($sizes[$i] % 256)
        $w.Write($dimension);$w.Write($dimension);$w.Write([byte]0);$w.Write([byte]0)
        $w.Write([uint16]1);$w.Write([uint16]32);$w.Write([uint32]$images[$i].Length);$w.Write([uint32]$offset)
        $offset += $images[$i].Length
    }
    foreach($image in $images){$w.Write([byte[]]$image)}
} finally {$w.Dispose()}
