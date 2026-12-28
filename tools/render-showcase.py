"""Renders GitHub 2.0.0 banners, feature showcase, social preview, and RuStore store slides
from real 2.0.0 screenshots in docs/assets/screens.

    python tools/render-showcase.py
"""
from __future__ import annotations

import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "assets"
SCREENS = OUT / "screens"
FONTS = ROOT / "assets" / "fonts"
RUSTORE_DIR = ROOT / "dist" / "rustore-2.1.0"

OBSIDIAN = (8, 9, 12)
CARD_DARK = (18, 20, 26)
LINE_DARK = (42, 46, 56)
PAPER = (246, 245, 241)
WHITE = (255, 255, 255)
INK = (17, 19, 22)
MUTED_LIGHT = (102, 109, 120)
INK_DARK = (245, 246, 248)
MUTED_DARK = (138, 144, 158)
EMERALD = (45, 212, 168)
EMERALD_DARK = (14, 159, 110)
LINE_LIGHT = (228, 226, 218)


def font(size: int, weight: int = 600) -> ImageFont.FreeTypeFont:
    mapping = {
        400: FONTS / "Onest_400Regular.ttf",
        500: FONTS / "Onest_500Medium.ttf",
        600: FONTS / "Onest_600SemiBold.ttf",
        700: FONTS / "Onest_700Bold.ttf",
        800: FONTS / "Onest_800ExtraBold.ttf",
    }
    path = mapping.get(weight, mapping[600])
    return ImageFont.truetype(str(path), size=size)


def make_obsidian_field(size: tuple[int, int]) -> Image.Image:
    w, h = size
    base = Image.new("RGB", size, OBSIDIAN)
    px = base.load()
    for y in range(h):
        for x in range(w):
            t = min(1.0, max(0.0, (x * 0.45 + y * 0.75) / (w * 0.45 + h * 0.75)))
            r = int(round(19 - 11 * (t ** 0.85)))
            g = int(round(22 - 13 * (t ** 0.85)))
            b = int(round(29 - 17 * (t ** 0.85)))
            px[x, y] = (r, g, b)
    return base.convert("RGBA")


def app_icon(size: int) -> Image.Image:
    src = Image.open(ROOT / "assets" / "icon.png").convert("RGBA")
    src = ImageOps.contain(src, (size, size), Image.Resampling.LANCZOS)
    mask = Image.new("L", (size * 2, size * 2), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size * 2 - 1, size * 2 - 1), radius=int(size * 0.46), fill=255)
    mask = mask.resize((size, size), Image.Resampling.LANCZOS)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(src, (0, 0), mask)
    return out


def crop_clean_screen(shot: Image.Image) -> Image.Image:
    """Strips Android system status bar (top) and gesture bar (bottom), replacing with clean app-bg margin."""
    w, h = shot.size
    if h >= 2200:
        bg = shot.getpixel((20, 150))
        body = shot.crop((0, 108, w, 2337))
        pad_top = 26
        pad_bot = 14
        out = Image.new("RGB", (w, body.height + pad_top + pad_bot), bg)
        out.paste(body, (0, pad_top))
        return out
    return shot


def floating_card(
    img: Image.Image,
    width: int,
    radius: int = 36,
    shadow: int = 34,
    stroke: tuple[int, int, int, int] | None = None,
) -> Image.Image:
    """Renders a crisp anti-aliased floating card (2x supersampled corners + soft studio shadow)."""
    scale = width / img.width
    height = int(round(img.height * scale))
    card = img.resize((width, height), Image.Resampling.LANCZOS).convert("RGBA")

    # 2x supersampled rounded mask + optional stroke for zero jagged corners at 200% zoom
    ss = 2
    mask_2x = Image.new("L", (width * ss, height * ss), 0)
    ImageDraw.Draw(mask_2x).rounded_rectangle(
        (0, 0, width * ss - 1, height * ss - 1), radius=radius * ss, fill=255
    )
    mask = mask_2x.resize((width, height), Image.Resampling.LANCZOS)

    pad = shadow * 2
    tile = Image.new("RGBA", (width + 2 * pad, height + 2 * pad), (0, 0, 0, 0))
    sh = Image.new("RGBA", tile.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle(
        (pad, pad + shadow // 3, pad + width, pad + height + shadow // 3),
        radius=radius,
        fill=(0, 0, 0, 155),
    )
    tile.alpha_composite(sh.filter(ImageFilter.GaussianBlur(shadow)))
    tile.paste(card, (pad, pad), mask)

    if stroke is not None:
        ov_2x = Image.new("RGBA", (width * ss, height * ss), (0, 0, 0, 0))
        ImageDraw.Draw(ov_2x).rounded_rectangle(
            (1, 1, width * ss - 2, height * ss - 2),
            radius=radius * ss - 1,
            outline=stroke,
            width=2 * ss,
        )
        ov = ov_2x.resize((width, height), Image.Resampling.LANCZOS)
        tile.alpha_composite(ov, (pad, pad))
    return tile


def phone(
    screen_name: str,
    width: int,
    shadow: int = 36,
    dark_frame: bool = True,
    strip_system_bars: bool = True,
) -> Image.Image:
    shot = Image.open(SCREENS / screen_name).convert("RGB")
    if strip_system_bars:
        shot = crop_clean_screen(shot)
    bezel = max(8, width // 42)
    inner_w = width - 2 * bezel
    shot = ImageOps.contain(shot, (inner_w, 10_000), Image.Resampling.LANCZOS)
    height = shot.height + 2 * bezel
    pad = shadow * 2
    tile = Image.new("RGBA", (width + 2 * pad, height + 2 * pad), (0, 0, 0, 0))

    sh = Image.new("RGBA", tile.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle(
        (pad, pad + shadow // 2, pad + width, pad + height + shadow // 2),
        radius=width // 9,
        fill=(0, 0, 0, 165 if dark_frame else 88),
    )
    tile.alpha_composite(sh.filter(ImageFilter.GaussianBlur(shadow)))

    # 2x supersampled frame & inner screen mask for smooth anti-aliased corners at 200% zoom
    ss = 2
    fw, fh = width * ss, height * ss
    frad = (width // 9) * ss
    frame_2x = Image.new("RGBA", (fw, fh), (0, 0, 0, 0))
    fd = ImageDraw.Draw(frame_2x)
    frame_fill = (16, 18, 23, 255)
    frame_stroke = (66, 72, 84, 255) if dark_frame else (42, 46, 54, 255)
    fd.rounded_rectangle((0, 0, fw - 1, fh - 1), radius=frad, fill=frame_fill)
    fd.rounded_rectangle(
        (3, 3, fw - 4, fh - 4),
        radius=frad - 3,
        outline=frame_stroke,
        width=2 * ss,
    )
    frame = frame_2x.resize((width, height), Image.Resampling.LANCZOS)
    tile.alpha_composite(frame, (pad, pad))

    mask_2x = Image.new("L", (shot.width * ss, shot.height * ss), 0)
    ImageDraw.Draw(mask_2x).rounded_rectangle(
        (0, 0, shot.width * ss - 1, shot.height * ss - 1),
        radius=max(8, (width // 9 - bezel) * ss),
        fill=255,
    )
    mask = mask_2x.resize(shot.size, Image.Resampling.LANCZOS)
    tile.paste(shot, (pad + bezel, pad + bezel), mask)
    return tile


def pill(draw: ImageDraw.ImageDraw, xy: tuple[int, int], text: str, fnt: ImageFont.FreeTypeFont, *, dark: bool = True) -> int:
    x, y = xy
    bbox = draw.textbbox((0, 0), text, font=fnt)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    px, py = 22, 11
    w, h = tw + 2 * px, th + 2 * py
    fill = (24, 28, 36, 255) if dark else (234, 232, 225, 255)
    stroke = (50, 56, 68, 255) if dark else (210, 206, 196, 255)
    fg = INK_DARK if dark else INK
    draw.rounded_rectangle((x, y, x + w, y + h), radius=h // 2, fill=fill, outline=stroke, width=2)
    draw.text((x + px, y + py - bbox[1]), text, font=fnt, fill=fg)
    return w


def render_banner_desktop() -> None:
    size = (2400, 920)
    canvas = make_obsidian_field(size)
    d = ImageDraw.Draw(canvas)

    # Left column: icon, wordmark, headline, badges.
    canvas.alpha_composite(app_icon(112), (108, 118))
    d.text((246, 114), "пора", font=font(76, 800), fill=INK_DARK)
    d.text((250, 214), "ВЕРСИЯ 2.1 · ANDROID · RUSTORE", font=font(22, 700), fill=EMERALD)

    d.multiline_text(
        (108, 304),
        "Напоминания о приеме\nлекарств без лишнего шума",
        font=font(64, 800),
        fill=INK_DARK,
        spacing=12,
    )
    d.multiline_text(
        (108, 492),
        "Точные будильники, контроль остатков в аптечке,\nистория для врача и справочник ЕСКЛП офлайн.",
        font=font(32, 500),
        fill=MUTED_DARK,
        spacing=12,
    )

    x = 108
    for tag in ("Без аккаунта и рекламы", "23 366 препаратов ЕСКЛП", "Светлая и темная тема"):
        w = pill(d, (x, 646), tag, font(24, 700), dark=True)
        x += w + 16

    d.text((108, 804), "Павел Логачев · logachev.net", font=font(24, 500), fill=(104, 110, 124))

    # Right column: two phones (dark Today hero + dark Cabinet).
    p_back = phone("cabinet-dark.png", 390, shadow=34)
    p_front = phone("today-dark.png", 440, shadow=42)
    canvas.alpha_composite(p_back, (1810, 120))
    canvas.alpha_composite(p_front, (1330, 48))

    canvas.convert("RGB").save(OUT / "pora-banner.png", optimize=True)
    print("wrote pora-banner.png")


def render_banner_mobile() -> None:
    size = (1080, 1418)
    canvas = make_obsidian_field(size)
    d = ImageDraw.Draw(canvas)

    canvas.alpha_composite(app_icon(96), (72, 72))
    d.text((192, 66), "пора", font=font(64, 800), fill=INK_DARK)
    d.text((196, 152), "ANDROID · БЕЗ АККАУНТА И СЕТИ", font=font(20, 700), fill=EMERALD)

    d.multiline_text(
        (72, 230),
        "Напоминания о приеме\nлекарств без лишнего шума",
        font=font(54, 800),
        fill=INK_DARK,
        spacing=10,
    )
    d.multiline_text(
        (72, 388),
        "Точные будильники, остатки, история для врача\nи справочник ЕСКЛП (23 366 препаратов).",
        font=font(28, 500),
        fill=MUTED_DARK,
        spacing=10,
    )

    p_left = phone("today-dark.png", 470, shadow=32)
    p_right = phone("cabinet-dark.png", 420, shadow=28)
    canvas.alpha_composite(p_right, (550, 560))
    canvas.alpha_composite(p_left, (46, 480))

    canvas.convert("RGB").save(OUT / "pora-banner-mobile.png", optimize=True)
    print("wrote pora-banner-mobile.png")


def render_features() -> None:
    size = (2400, 1100)
    canvas = Image.new("RGBA", size, PAPER + (255,))
    d = ImageDraw.Draw(canvas)
    d.text((100, 68), "Три главных экрана «Поры» 2.1", font=font(64, 800), fill=INK)
    d.text((100, 148), "Точные приемы, контроль остатков и честная история для врача", font=font(28, 500), fill=MUTED_LIGHT)

    panels = [
        ("today.png", "СЕГОДНЯ", "Таймлайн дня", "Ближайший прием в одно касание,\nотсрочка и точный прогресс."),
        ("cabinet-dark.png", "АПТЕЧКА", "Остатки по шкале", "12-сегментный запас, прогноз в днях\nи пополнение упаковки за секунду."),
        ("history-dark.png", "ИСТОРИЯ", "Сводка для врача", "Календарь соблюдения, серия дней,\nтекстовая сводка и экспорт CSV."),
    ]
    col_w = 746
    panel_w, panel_h = 708, 820
    for index, (name, tag, title, text) in enumerate(panels):
        x0 = 100 + index * col_w
        panel = Image.new("RGBA", (panel_w, panel_h), WHITE + (255,))
        pd = ImageDraw.Draw(panel)
        pd.text((48, 38), tag, font=font(21, 700), fill=EMERALD_DARK)
        pd.text((48, 72), title, font=font(40, 800), fill=INK)
        pd.multiline_text((48, 134), text, font=font(24, 500), fill=MUTED_LIGHT, spacing=8)
        tile = phone(name, 336, shadow=24, dark_frame=False)
        panel.alpha_composite(tile, ((panel_w - tile.width) // 2, 214))

        mask = Image.new("L", panel.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, panel_w, panel_h), radius=36, fill=255)
        canvas.paste(panel, (x0, 224), mask)
        d.rounded_rectangle((x0, 224, x0 + panel_w, 224 + panel_h), radius=36, outline=LINE_LIGHT, width=2)

    canvas.convert("RGB").save(OUT / "pora-features.png", optimize=True)
    print("wrote pora-features.png")


def render_social_preview() -> None:
    size = (1280, 640)
    canvas = make_obsidian_field(size)
    d = ImageDraw.Draw(canvas)

    canvas.alpha_composite(app_icon(88), (68, 72))
    d.text((178, 66), "пора", font=font(58, 800), fill=INK_DARK)
    d.text((180, 146), "ANDROID · ОФЛАЙН · ЕСКЛП", font=font(18, 700), fill=EMERALD)

    d.multiline_text(
        (68, 222),
        "Напоминания о приеме\nлекарств без лишнего",
        font=font(44, 800),
        fill=INK_DARK,
        spacing=8,
    )
    d.multiline_text(
        (68, 358),
        "Точные будильники, остатки в аптечке,\nистория для врача и 23 366 препаратов.",
        font=font(24, 500),
        fill=MUTED_DARK,
        spacing=8,
    )
    d.text((68, 554), "github.com/pavel-logachev/pora · logachev.net", font=font(20, 500), fill=(104, 110, 124))

    p = phone("today-dark.png", 336, shadow=30)
    canvas.alpha_composite(p, (810, 26))

    canvas.convert("RGB").save(OUT / "pora-social-preview.png", optimize=True)
    print("wrote pora-social-preview.png")


def render_widget_and_notif_slide(slides_dir: Path) -> None:
    """Slide 2: real notification + real dark & light widgets on obsidian field (zero third-party icons)."""
    size = (1080, 1920)
    canvas = make_obsidian_field(size)
    d = ImageDraw.Draw(canvas)

    d.text((84, 84), "УВЕДОМЛЕНИЕ И ВИДЖЕТ", font=font(26, 700), fill=EMERALD)
    d.multiline_text(
        (84, 130),
        "Отметка «Принял»\nс экрана телефона",
        font=font(68, 800),
        fill=INK_DARK,
        spacing=10,
    )
    d.multiline_text(
        (84, 314),
        "Прямо из уведомления или с виджета\nв светлой и темной теме",
        font=font(35, 500),
        fill=MUTED_DARK,
        spacing=10,
    )

    # 1. Real Android notification card (cropped cleanly without system shade)
    notif_src = Image.open(SCREENS / "notification-card.png").convert("RGB")
    d.text((84, 444), "НАПОМИНАНИЕ В ШТОРКЕ", font=font(21, 700), fill=(116, 124, 138))
    notif_tile = floating_card(notif_src, width=912, radius=38, shadow=30)
    canvas.alpha_composite(notif_tile, (84 - 60, 480 - 60))

    # 2. Real dark 4x2 widget & light 3x2 widget (cropped cleanly without Android launcher / third-party icons)
    wd_full = Image.open(SCREENS / "widget-dark.png").convert("RGB")
    wd_card = wd_full.crop((70, 549, 1011, 1132))
    wl_full = Image.open(SCREENS / "widget-light.png").convert("RGB")
    wl_card = wl_full.crop((318, 550, 1008, 1129))

    d.text((84, 902), "ВИДЖЕТ · ТЕМНАЯ ТЕМА", font=font(21, 700), fill=(116, 124, 138))
    wd_tile = floating_card(
        wd_card, width=660, radius=36, shadow=34, stroke=(58, 64, 78, 255)
    )
    canvas.alpha_composite(wd_tile, (84 - 68, 938 - 68))

    d.text((510, 1404), "ВИДЖЕТ · СВЕТЛАЯ ТЕМА", font=font(21, 700), fill=(116, 124, 138))
    wl_tile = floating_card(wl_card, width=486, radius=36, shadow=34)
    canvas.alpha_composite(wl_tile, (510 - 68, 1440 - 68))

    canvas.convert("RGB").save(slides_dir / "02_widget.png", optimize=True)
    print("wrote rustore 02_widget.png")


def render_rustore_slides() -> None:
    slides_dir = RUSTORE_DIR / "screenshots"
    slides_dir.mkdir(parents=True, exist_ok=True)

    # 512x512 RuStore icon
    icon_512 = Image.open(ROOT / "assets" / "icon.png").convert("RGB").resize((512, 512), Image.Resampling.LANCZOS)
    icon_512.save(RUSTORE_DIR / "icon-512.png", format="PNG", optimize=True)

    render_widget_and_notif_slide(slides_dir)

    slides = [
        ("01_today.png", "today.png", False, "НАПОМИНАНИЯ БЕЗ РЕКЛАМЫ", "Прием лекарств\nв одно касание", "Точные будильники, быстрая отсрочка\nи спокойный таймлайн всего дня"),
        ("03_cabinet.png", "cabinet.png", False, "ДОМАШНЯЯ АПТЕЧКА", "Остатки и прогноз,\nна сколько хватит", "Шкала запасов подскажет заранее,\nкогда пора купить новую упаковку"),
        ("04_history.png", "history.png", False, "ИСТОРИЯ И СВОДКА", "Календарь приемов\nи сводка для врача", "Процент соблюдения, серия дней,\nотправка врачу и экспорт в CSV"),
        ("05_catalog.png", "course-form.png", True, "СПРАВОЧНИК МИНЗДРАВА ОФЛАЙН", "23 366 препаратов\nвсегда под рукой", "Поиск по базе ЕСКЛП без интернета\nи добавление курса за один экран"),
    ]

    for out_name, screen_name, dark, eyebrow, headline, sub in slides:
        size = (1080, 1920)
        canvas = make_obsidian_field(size) if dark else Image.new("RGBA", size, PAPER + (255,))
        d = ImageDraw.Draw(canvas)

        eyebrow_color = EMERALD if dark else EMERALD_DARK
        title_color = INK_DARK if dark else INK
        sub_color = MUTED_DARK if dark else MUTED_LIGHT

        d.text((84, 84), eyebrow, font=font(26, 700), fill=eyebrow_color)
        d.multiline_text((84, 130), headline, font=font(68, 800), fill=title_color, spacing=10)
        d.multiline_text((84, 314), sub, font=font(35, 500), fill=sub_color, spacing=10)

        # Complete rounded phone silhouette (no Android status/nav bar, zero sliced text at bottom)
        tile = phone(screen_name, 692, shadow=38, dark_frame=dark)
        canvas.alpha_composite(tile, ((1080 - tile.width) // 2, 444 - 76))

        canvas.convert("RGB").save(slides_dir / out_name, optimize=True)
        print("wrote rustore", out_name)


def main() -> None:
    render_banner_desktop()
    render_banner_mobile()
    render_features()
    render_social_preview()
    render_rustore_slides()


if __name__ == "__main__":
    main()
