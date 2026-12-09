"""Renders every Пора icon asset from assets/icon-master.png (Option 1 Braun Precision Capsule)
and syncs Android launcher mipmaps, notification icons, and splash logos.

Run: python tools/render-icons.py
"""
from __future__ import annotations

from collections import deque
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"
MASTER = ASSETS / "icon-master.png"
SS = 2

BG_TOP_LEFT = (28, 32, 39)
BG_BOTTOM_RIGHT = (11, 13, 17)


def make_obsidian_bg(size: int) -> Image.Image:
    """Matte obsidian studio background with subtle top-left directional light."""
    base = Image.new("RGB", (size, size))
    px = base.load()
    for y in range(size):
        for x in range(size):
            t = min(1.0, max(0.0, (x * 0.52 + y * 0.68) / (size * 1.15)))
            t = t ** 0.85
            r = int(round(BG_TOP_LEFT[0] + (BG_BOTTOM_RIGHT[0] - BG_TOP_LEFT[0]) * t))
            g = int(round(BG_TOP_LEFT[1] + (BG_BOTTOM_RIGHT[1] - BG_TOP_LEFT[1]) * t))
            b = int(round(BG_TOP_LEFT[2] + (BG_BOTTOM_RIGHT[2] - BG_TOP_LEFT[2]) * t))
            px[x, y] = (r, g, b)
    return base


def extract_capsule_rgba(master: Image.Image) -> Image.Image:
    """Flood-fills the matte obsidian background out of the master artwork to yield a crisp
    transparent RGBA capsule cutout with smooth anti-aliased edges."""
    im = master.convert("RGBA")
    w, h = im.size
    rgb = im.convert("RGB")
    px = rgb.load()

    # Measure background luminance & chroma along the outer border.
    visited = bytearray(w * h)
    bg_mask = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()

    def is_bg_pixel(x: int, y: int) -> bool:
        r, g, b = px[x, y]
        lum = 0.299 * r + 0.587 * g + 0.114 * b
        chroma = max(r, g, b) - min(r, g, b)
        return lum < 54 and chroma < 24

    for x in range(w):
        for y in (0, h - 1):
            idx = y * w + x
            if not visited[idx] and is_bg_pixel(x, y):
                visited[idx] = 1
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            idx = y * w + x
            if not visited[idx] and is_bg_pixel(x, y):
                visited[idx] = 1
                q.append((x, y))

    while q:
        x, y = q.popleft()
        bg_mask[y * w + x] = 1
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                nidx = ny * w + nx
                if not visited[nidx] and is_bg_pixel(nx, ny):
                    visited[nidx] = 1
                    q.append((nx, ny))

    alpha = Image.new("L", (w, h), 255)
    apx = alpha.load()
    for y in range(h):
        row = y * w
        for x in range(w):
            if bg_mask[row + x]:
                apx[x, y] = 0

    # Erode 1px and softly feather to remove dark fringe pixels cleanly.
    alpha = alpha.filter(ImageFilter.MinFilter(3))
    alpha = alpha.filter(ImageFilter.GaussianBlur(1.2))
    alpha = alpha.point(lambda a: 0 if a < 28 else min(255, int((a - 28) * 255 / 205)))

    cutout = im.copy()
    cutout.putalpha(alpha)

    # Trim to tight bounding box and re-center on a square canvas.
    bbox = cutout.getbbox()
    if bbox:
        cropped = cutout.crop(bbox)
        side = max(cropped.size)
        centered = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        centered.alpha_composite(cropped, ((side - cropped.width) // 2, (side - cropped.height) // 2))
        return centered
    return cutout


def place_centered(mark: Image.Image, canvas_size: int, fill_ratio: float) -> Image.Image:
    target = int(round(canvas_size * fill_ratio))
    resized = mark.resize((target, target), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    offset = (canvas_size - target) // 2
    canvas.alpha_composite(resized, (offset, offset))
    return canvas


def draw_mono_capsule(size: int, *, fill_ratio: float, outline_split: bool = True) -> Image.Image:
    """Razor-sharp pure-white 45-degree Braun capsule with center seam notch & recessed dot cutout."""
    big = size * SS
    canvas = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    # Draw upright capsule first, then rotate -45 degrees (bottom-left to top-right).
    cap_h = int(round(big * fill_ratio * 1.05))
    cap_w = int(round(cap_h * 0.46))
    upright = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(upright)
    cx = cy = big // 2
    x0, x1 = cx - cap_w // 2, cx + cap_w // 2
    y0, y1 = cy - cap_h // 2, cy + cap_h // 2
    r = cap_w // 2

    # Full capsule silhouette in pure white.
    d.rounded_rectangle((x0, y0, x1, y1), radius=r, fill=(255, 255, 255, 255))

    if outline_split:
        # Clean horizontal seam gap and center circular Braun dot cutout.
        seam = max(4, int(round(cap_w * 0.065)))
        d.rectangle((x0 - 4, cy - seam // 2, x1 + 4, cy + seam // 2), fill=(0, 0, 0, 0))
        # Outer ring cutout around center dot + solid center dot inside.
        dot_outer = int(round(cap_w * 0.21))
        dot_inner = int(round(cap_w * 0.12))
        d.ellipse((cx - dot_outer, cy - dot_outer, cx + dot_outer, cy + dot_outer), fill=(0, 0, 0, 0))
        d.ellipse((cx - dot_inner, cy - dot_inner, cx + dot_inner, cy + dot_inner), fill=(255, 255, 255, 255))

    rotated = upright.rotate(-45, resample=Image.Resampling.BICUBIC)
    canvas.alpha_composite(rotated)
    return canvas.resize((size, size), Image.Resampling.LANCZOS)


def save_png(image: Image.Image, path: Path, *, flatten: bool = False) -> None:
    if flatten:
        image = image.convert("RGB")
    image.save(path, format="PNG", optimize=True)


def save_webp(image: Image.Image, path: Path) -> None:
    image.save(path, format="WEBP", lossless=True, quality=100)


def circle_masked(image: Image.Image, size: int) -> Image.Image:
    im = image.resize((size, size), Image.Resampling.LANCZOS).convert("RGBA")
    mask = Image.new("L", (size * SS, size * SS), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size * SS - 1, size * SS - 1), fill=255)
    mask = mask.resize((size, size), Image.Resampling.LANCZOS)
    im.putalpha(ImageChops.multiply(im.getchannel("A"), mask))
    return im


def sync_android_res(
    icon: Image.Image,
    bg: Image.Image,
    fg: Image.Image,
    mono: Image.Image,
    notif: Image.Image,
    splash: Image.Image,
) -> None:
    if not ANDROID_RES.exists():
        return

    launcher_sizes = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    adaptive_sizes = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}
    notif_sizes = {"mdpi": 24, "hdpi": 36, "xhdpi": 48, "xxhdpi": 72, "xxxhdpi": 96}
    splash_sizes = {"mdpi": 288, "hdpi": 432, "xhdpi": 576, "xxhdpi": 864, "xxxhdpi": 1152}

    for density, sz in launcher_sizes.items():
        mdir = ANDROID_RES / f"mipmap-{density}"
        if not mdir.exists():
            continue
        save_webp(icon.resize((sz, sz), Image.Resampling.LANCZOS).convert("RGBA"), mdir / "ic_launcher.webp")
        save_webp(circle_masked(icon, sz), mdir / "ic_launcher_round.webp")

    for density, sz in adaptive_sizes.items():
        mdir = ANDROID_RES / f"mipmap-{density}"
        if not mdir.exists():
            continue
        save_webp(bg.resize((sz, sz), Image.Resampling.LANCZOS).convert("RGBA"), mdir / "ic_launcher_background.webp")
        save_webp(fg.resize((sz, sz), Image.Resampling.LANCZOS).convert("RGBA"), mdir / "ic_launcher_foreground.webp")
        save_webp(mono.resize((sz, sz), Image.Resampling.LANCZOS).convert("RGBA"), mdir / "ic_launcher_monochrome.webp")

    for density, sz in notif_sizes.items():
        ddir = ANDROID_RES / f"drawable-{density}"
        if ddir.exists():
            save_png(notif.resize((sz, sz), Image.Resampling.LANCZOS), ddir / "notification_icon.png")

    for density, sz in splash_sizes.items():
        ddir = ANDROID_RES / f"drawable-{density}"
        if ddir.exists():
            save_png(splash.resize((sz, sz), Image.Resampling.LANCZOS), ddir / "splashscreen_logo.png")


def main() -> None:
    if not MASTER.exists():
        raise FileNotFoundError(f"Master icon not found: {MASTER}")

    master = Image.open(MASTER).convert("RGBA")
    capsule = extract_capsule_rgba(master)

    # Full-bleed app icon (1024x1024) — crisp studio obsidian + centered capsule.
    bg = make_obsidian_bg(1024).convert("RGBA")
    fg_full = place_centered(capsule, 1024, 0.56)
    icon = Image.alpha_composite(bg, fg_full)
    save_png(icon, ASSETS / "icon.png", flatten=True)

    # Android adaptive layers (central 66dp safe zone out of 108dp canvas => ~0.48 fill ratio).
    save_png(bg, ASSETS / "android-icon-background.png", flatten=True)
    fg_adaptive = place_centered(capsule, 1024, 0.48)
    save_png(fg_adaptive, ASSETS / "android-icon-foreground.png")
    mono = draw_mono_capsule(1024, fill_ratio=0.48, outline_split=True)
    save_png(mono, ASSETS / "android-icon-monochrome.png")

    # Notification status-bar icon (pure white silhouette on transparent, bold at 24dp).
    notif = draw_mono_capsule(96, fill_ratio=0.78, outline_split=True)
    save_png(notif, ASSETS / "notification-icon.png")

    # Splash icon (isolated color capsule on transparent — works cleanly on both light & dark splash).
    splash = place_centered(capsule, 1024, 0.44)
    save_png(splash, ASSETS / "splash-icon.png")

    # Web favicon.
    favicon = icon.resize((64, 64), Image.Resampling.LANCZOS)
    save_png(favicon, ASSETS / "favicon.png", flatten=True)

    sync_android_res(icon, bg, fg_adaptive, mono, notif, splash)

    # Review contact sheet.
    sheet = Image.new("RGBA", (1120, 440), (24, 26, 31, 255))
    sheet.alpha_composite(icon.resize((360, 360), Image.Resampling.LANCZOS), (30, 40))

    # Adaptive circle mask preview.
    adaptive_comp = Image.alpha_composite(bg, fg_adaptive)
    sheet.alpha_composite(circle_masked(adaptive_comp, 170), (420, 40))

    # Adaptive squircle preview.
    sq = adaptive_comp.resize((170, 170), Image.Resampling.LANCZOS).convert("RGBA")
    sq_mask = Image.new("L", (340, 340), 0)
    ImageDraw.Draw(sq_mask).rounded_rectangle((0, 0, 339, 339), radius=82, fill=255)
    sq.putalpha(sq_mask.resize((170, 170), Image.Resampling.LANCZOS))
    sheet.alpha_composite(sq, (615, 40))

    # Material You monochrome preview.
    my_bg = Image.new("RGBA", (170, 170), (45, 58, 52, 255))
    my_bg.alpha_composite(mono.resize((170, 170), Image.Resampling.LANCZOS))
    sheet.alpha_composite(circle_masked(my_bg, 170), (810, 40))

    # Splash on light & dark previews + notification glyph.
    light_sp = Image.new("RGBA", (150, 150), (246, 245, 241, 255))
    light_sp.alpha_composite(splash.resize((150, 150), Image.Resampling.LANCZOS))
    sheet.alpha_composite(light_sp, (420, 245))

    dark_sp = Image.new("RGBA", (150, 150), (8, 9, 12, 255))
    dark_sp.alpha_composite(splash.resize((150, 150), Image.Resampling.LANCZOS))
    sheet.alpha_composite(dark_sp, (595, 245))

    notif_box = Image.new("RGBA", (150, 150), (40, 44, 52, 255))
    notif_box.alpha_composite(notif.resize((96, 96), Image.Resampling.LANCZOS), (27, 27))
    sheet.alpha_composite(notif_box, (770, 245))

    preview = ROOT / "_incoming" / "icon-sheet.png"
    preview.parent.mkdir(exist_ok=True)
    sheet.save(preview, format="PNG")
    print("Done! Preview sheet:", preview)


if __name__ == "__main__":
    main()
