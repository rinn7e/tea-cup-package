#!/usr/bin/env bash
# Generates the sample files of the example app into public/samples: pictures
# of different sizes and ratios, a video, an audio, a PDF, a text and a file
# of an unknown kind. Everything is drawn here, so the samples are free to
# use. Needs ImageMagick 7 (`magick`), ffmpeg and python3.
set -euo pipefail

cd "$(dirname "$0")/../public/samples"
FONT="${FONT:-/System/Library/Fonts/Supplemental/Arial.ttf}"

picture() {
  # name, size, gradient, label
  magick -size "$2" "gradient:$3" \
    -font "$FONT" -fill white -gravity center -pointsize "$5" \
    -annotate 0 "$4" -quality 85 "$1"
}

picture landscape.jpg 1600x900 '#0ea5e9-#1e3a8a' 'Landscape 16:9' 96
picture portrait.jpg 900x1600 '#f59e0b-#7c2d12' 'Portrait 9:16' 72
picture square.png 1000x1000 '#10b981-#064e3b' 'Square 1:1' 80
picture panorama.jpg 3000x600 '#a855f7-#1e1b4b' 'Panorama 5:1' 120
picture small.png 320x200 '#f43f5e-#4c0519' 'Small 320 x 200' 28

# A fine grid, to see the zoom
magick -size 2000x1500 xc:'#111827' \
  -stroke '#334155' -strokewidth 2 \
  -draw "$(for x in $(seq 0 50 2000); do printf 'line %d,0 %d,1500 ' "$x" "$x"; done)" \
  -draw "$(for y in $(seq 0 50 1500); do printf 'line 0,%d 2000,%d ' "$y" "$y"; done)" \
  -stroke none -fill '#f8fafc' -font "$FONT" -gravity center -pointsize 64 \
  -annotate 0 'Zoom in: a grid of 50 px' -quality 85 grid.jpg

# The thumbnails
for f in landscape.jpg portrait.jpg square.png panorama.jpg small.png grid.jpg; do
  magick "$f" -thumbnail 160x160^ -gravity center -extent 160x160 -quality 80 "thumb-${f%.*}.jpg"
done

# A video of 6 s with a tone, and its poster
ffmpeg -loglevel error -y \
  -f lavfi -i testsrc2=size=640x360:rate=30:duration=6 \
  -f lavfi -i sine=frequency=440:duration=6 \
  -c:v libx264 -pix_fmt yuv420p -profile:v baseline -crf 30 \
  -c:a aac -b:a 64k -shortest -movflags +faststart video.mp4
ffmpeg -loglevel error -y -ss 1 -i video.mp4 -frames:v 1 -vf scale=160:160:force_original_aspect_ratio=increase,crop=160:160 thumb-video.jpg

# An audio of 5 s: two tones
ffmpeg -loglevel error -y \
  -f lavfi -i "sine=frequency=330:duration=5" -f lavfi -i "sine=frequency=495:duration=5" \
  -filter_complex amix=inputs=2 -c:a aac -b:a 64k audio.m4a

# A text longer than the example's text limit, to show the partial notice
python3 - <<'EOF'
lines = ["A sample text file of the gallery example.", ""]
for i in range(1, 401):
    lines.append(f"Line {i:3}: the quick brown fox jumps over the lazy dog, again and again.")
open("notes.txt", "w").write("\n".join(lines) + "\n")
EOF

# A PDF of 3 pages, written by hand
python3 - <<'EOF'
pages = [
    "Page 1: a sample PDF of the gallery example",
    "Page 2: the browser draws it in a frame",
    "Page 3: the last page",
]
objects = []
def add(body):
    objects.append(body)
    return len(objects)
font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
page_ids = []
pages_id = len(pages) * 2 + 2
for text in pages:
    stream = f"BT /F1 24 Tf 72 720 Td ({text}) Tj ET".encode()
    content = add(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
    page_ids.append(add(
        b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 612 792] /Contents %d 0 R /Resources << /Font << /F1 %d 0 R >> >> >>"
        % (pages_id, content, font)))
kids = " ".join(f"{p} 0 R" for p in page_ids).encode()
assert add(b"<< /Type /Pages /Kids [" + kids + b"] /Count %d >>" % len(page_ids)) == pages_id
catalog = add(b"<< /Type /Catalog /Pages %d 0 R >>" % pages_id)
out = bytearray(b"%PDF-1.4\n")
offsets = []
for i, body in enumerate(objects, 1):
    offsets.append(len(out))
    out += b"%d 0 obj\n" % i + body + b"\nendobj\n"
xref = len(out)
out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
for o in offsets:
    out += b"%010d 00000 n \n" % o
out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, catalog, xref)
open("document.pdf", "wb").write(out)
EOF

# A file of no kind the gallery knows
head -c 4096 /dev/urandom > archive.bin

ls -la
