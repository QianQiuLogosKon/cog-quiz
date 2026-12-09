"""生成桌面图标：蓝底圆角方块上写「认知」。运行：python make_icons.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

here = Path(__file__).resolve().parent
FONT = "C:/Windows/Fonts/msyhbd.ttc"  # 微软雅黑粗体
BLUE = (47, 111, 237)


def draw(size, pad_ratio, rounded):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0) if rounded else BLUE + (255,))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * 0.22), fill=BLUE)
    inner = size * (1 - 2 * pad_ratio)
    font = ImageFont.truetype(FONT, int(inner * 0.40))
    text = "认知"
    box = d.textbbox((0, 0), text, font=font)
    w, h = box[2] - box[0], box[3] - box[1]
    d.text(((size - w) / 2 - box[0], (size - h) / 2 - box[1] - size * 0.06), text, font=font, fill="white")
    small = ImageFont.truetype(FONT, int(inner * 0.13))
    t2 = "刷题"
    b2 = d.textbbox((0, 0), t2, font=small)
    d.text(((size - (b2[2] - b2[0])) / 2 - b2[0], size / 2 + inner * 0.18), t2, font=small, fill=(255, 255, 255, 210))
    return img


draw(192, 0.08, True).save(here / "icon-192.png")
draw(512, 0.08, True).save(here / "icon-512.png")
draw(512, 0.20, False).save(here / "icon-maskable-512.png")  # 安卓自适应图标，内容留足安全边距
draw(180, 0.10, False).convert("RGB").save(here / "icon-180.png")  # iPhone 用
print("ok")
