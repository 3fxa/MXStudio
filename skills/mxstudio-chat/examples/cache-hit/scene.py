"""A moving request and response illustrate the two routes to the same image."""
from functools import lru_cache

from PIL import Image, ImageDraw


INK = "#183038"
MUTED = "#536A6B"
TEAL = "#167C6F"
GOLD = "#C77819"
PAPER = "#F5F3E9"


@lru_cache(maxsize=16)
def character(face, width):
    with Image.open(MXSTUDIO_ASSETS / "xixi" / f"{face}.webp") as source:
        sprite = source.convert("RGBA")
    sprite.thumbnail((width, width), Image.Resampling.LANCZOS)
    return sprite


def render(t, width, height, font):
    image = Image.new("RGB", (width, height), PAPER)
    pen = ImageDraw.Draw(image)
    unit = min(width, height)
    margin = round(width * 0.08)
    browser = (width * 0.25, height * 0.40)
    server = (width * 0.75, browser[1])
    cache = (browser[0], height * 0.69)
    half_w, half_h = unit * 0.124, unit * 0.059
    stroke = max(2, round(unit * 0.005))

    pen.text((margin, height * 0.055), "浏览器的图片缓存", fill=INK, font=font(round(unit * 0.066), True))
    first_visit = t < 3.75
    heading = "第一次打开页面" if first_visit else "再次打开同一页面"
    pen.text((margin, height * 0.147), heading, fill=MUTED, font=font(round(unit * 0.040)))
    pen.line((margin, height * 0.22, width - margin, height * 0.22), fill="#C7CCC1", width=stroke)

    # Connect the adjacent edges of the boxes, keeping the packet above the wire.
    browser_net = (browser[0] + half_w, browser[1])
    server_net = (server[0] - half_w, server[1])
    browser_disk = (browser[0], browser[1] + half_h)
    cache_disk = (cache[0], cache[1] - half_h)
    pen.line((browser_net, server_net), fill=TEAL if first_visit else "#C6CECA", width=stroke)
    pen.line((browser_disk, cache_disk), fill=TEAL if t >= 2.55 else "#C6CECA", width=stroke)
    small = font(round(unit * 0.031))
    pen.text((width * 0.5, browser[1] - unit * 0.055), "网络", font=small, fill=MUTED, anchor="mm")
    pen.text((cache[0] + unit * 0.035, (browser[1] + cache[1]) / 2),
             "本机", font=small, fill=MUTED, anchor="lm")

    for center, label in [(browser, "浏览器"), (server, "服务器"), (cache, "缓存")]:
        x, y = center
        filled = center == cache and t >= 3.4
        pen.rounded_rectangle((x - half_w, y - half_h, x + half_w, y + half_h),
                              radius=unit * 0.023, fill=TEAL if filled else "#FFFEF9",
                              outline=TEAL if filled else INK, width=stroke)
        pen.text(center, label, font=font(round(unit * 0.046), True),
                 fill="white" if filled else INK, anchor="mm")

    if t < 1.35:
        start, end, local, span = browser_net, server_net, t, 1.35
        action, color = "请求图片", GOLD
    elif t < 2.55:
        start, end, local, span = server_net, browser_net, t - 1.35, 1.20
        action, color = "返回图片", TEAL
    elif first_visit:
        start, end, local, span = browser_disk, cache_disk, t - 2.55, 1.20
        action, color = "写入副本", TEAL
    elif t < 5.20:
        start, end, local, span = browser_disk, cache_disk, t - 3.75, 1.45
        action, color = "查找副本", GOLD
    else:
        start, end, local, span = cache_disk, browser_disk, t - 5.20, 1.20
        action, color = "读取副本", TEAL
    progress = min(1.0, max(0.0, local / span))
    progress = progress * progress * (3 - 2 * progress)
    x = start[0] + (end[0] - start[0]) * progress
    y = start[1] + (end[1] - start[1]) * progress
    radius = unit * 0.019
    pen.ellipse((x - radius, y - radius, x + radius, y + radius), fill=color, outline=PAPER, width=stroke)
    pen.text((width * 0.69, cache[1]), action, font=font(round(unit * 0.05), True), fill=color, anchor="mm")
    face = "curious" if t < 1.35 else "explaining" if first_visit else "approval"
    sprite = character(face, round(unit * 0.12))
    image.paste(sprite, (margin, round(height * 0.79)), sprite)
    return image
