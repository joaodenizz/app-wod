#!/usr/bin/env python3
"""Gera os ícones PWA do woD: quadrado vermelho profundo #A61A2D,
logo woD (w e o minúsculos, D maiúsculo) em creme #F4F0E8 na fonte Deniz Display.

Uso: python3 scripts/generate-icons.py  (ou: npm run icons)
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
FONT = ROOT / "public" / "fonts" / "DenizDisplay-Regular.ttf"
OUT = ROOT / "public" / "icons"
RED = (166, 26, 45, 255)      # #A61A2D vermelho profundo
CREAM = (244, 240, 232, 255)  # #F4F0E8 creme
TEXT = "woD"


def draw(size: int, rounded: bool, text_ratio: float) -> Image.Image:
    # Desenha em 4x e reduz para suavizar as bordas.
    scale = 4
    canvas = size * scale
    img = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle([0, 0, canvas - 1, canvas - 1],
                            radius=int(canvas * 0.22), fill=RED)
    else:
        d.rectangle([0, 0, canvas, canvas], fill=RED)

    # Ajusta o tamanho da fonte até o texto ocupar text_ratio da largura.
    target_w = canvas * text_ratio
    font_size = int(canvas * 0.5)
    while font_size > 10:
        font = ImageFont.truetype(str(FONT), font_size)
        bbox = d.textbbox((0, 0), TEXT, font=font)
        if bbox[2] - bbox[0] <= target_w:
            break
        font_size -= 8
    font = ImageFont.truetype(str(FONT), font_size)
    bbox = d.textbbox((0, 0), TEXT, font=font)
    x = (canvas - (bbox[2] - bbox[0])) / 2 - bbox[0]
    y = (canvas - (bbox[3] - bbox[1])) / 2 - bbox[1]
    d.text((x, y), TEXT, font=font, fill=CREAM)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    draw(192, rounded=True, text_ratio=0.62).save(OUT / "icon-192.png")
    draw(512, rounded=True, text_ratio=0.62).save(OUT / "icon-512.png")
    # Maskable: fundo cheio, logo dentro da zona segura (círculo central).
    draw(512, rounded=False, text_ratio=0.5).save(OUT / "maskable-512.png")
    draw(180, rounded=False, text_ratio=0.62).save(OUT / "apple-touch-icon.png")
    print("ícones gerados em", OUT)


if __name__ == "__main__":
    main()
