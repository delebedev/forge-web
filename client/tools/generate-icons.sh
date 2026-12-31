#!/bin/sh
# Regenerate the checked-in browser and installed app icons with ImageMagick.
set -eu
cd "$(dirname "$0")/../public"

# Keep the launcher square and opaque. The platform applies its own mask.
{
  echo '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
  echo '  <rect width="512" height="512" rx="104" fill="#1b1a19"/>'
  echo '  <g transform="translate(96 76) scale(10)">'
  sed '1d; $d; s/^/  /' forge.svg
  echo '  </g>'
  echo '</svg>'
} > icon-512.svg
magick -background '#1b1a19' -density 384 icon-512.svg -resize 512x512 -strip PNG24:icon-512.png
magick icon-512.png -resize 192x192 -strip PNG24:icon-192.png
magick -background none -density 384 icon-512.svg -define icon:auto-resize=48,32,16 favicon.ico
