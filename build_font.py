"""Build the paged HUD glyph atlas from Noto Sans SC's variable TTF."""

from pathlib import Path
import struct
import sys
import zlib

from PIL import Image, ImageDraw, ImageFont


GLYPH_WIDTH = 32
GLYPH_HEIGHT = 40
BASELINE = 32
SYMBOLS = (0x2026, 0x2190, 0x2191, 0x2192, 0x2196, 0x2197,
           0x21B6, 0x21B7, 0x25A1, 0x2691, 0x27F3, 0x3000)


def build(font_path, output_path):
    font = ImageFont.truetype(font_path, GLYPH_WIDTH)
    font.set_variation_by_name('Medium')
    codes = [*range(32, 127), *SYMBOLS, *range(0x4E00, 0xA000)]
    pages = {}
    for code in codes:
        char = chr(code)
        image = Image.new('L', (GLYPH_WIDTH, GLYPH_HEIGHT))
        left, _, right, _ = font.getbbox(char, anchor='ls')
        inset = max(0, -left)
        ImageDraw.Draw(image).text((inset, BASELINE), char, font=font, fill=255, anchor='ls')
        advance = min(GLYPH_WIDTH, max(1, round(font.getlength(char)), right + inset))
        pages.setdefault(code >> 8, bytearray()).extend(
            struct.pack('<HB', code, advance) + image.tobytes()
        )

    header = bytearray(b'G38G' + bytes(256 * 8))
    offset = len(header)
    blocks = []
    for page, records in sorted(pages.items()):
        block = zlib.compress(records, 9)
        struct.pack_into('<II', header, 4 + page * 8, offset, len(block))
        blocks.append(block)
        offset += len(block)
    output_path.write_bytes(header + b''.join(blocks))


if __name__ == '__main__':
    build(sys.argv[1], Path(__file__).resolve().parent / 'tool/files/noto-sc-g38.bin')
