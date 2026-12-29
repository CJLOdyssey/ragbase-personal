#!/usr/bin/env python3
"""生成「单模块预览」跳转入口（不复制原型、不注入任何锁定脚本）。

真源：docs/prototype/ragbase_personal.html
      —— 单模块预览已内建在主原型里（查询参数 ?pv=<key>，见主原型内 #v45PvConfig / #v45PvPre / #v45PvPreview 与 #v45-pv-style）。
      本脚本只从主原型的 #v45PvConfig 读模块表，生成 output/preview/ 下 8 个 ~10 行跳转壳；
      产物已 gitignore，可随时重生成，删掉也不影响主原型功能。

用法：
    python3 scripts/build_module_preview.py --list
    python3 scripts/build_module_preview.py --module all
    python3 scripts/build_module_preview.py --module chat settings
"""

import argparse
import html as htmllib
import json
import re
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs/prototype/ragbase_personal.html"
OUT_DIR = ROOT / "output/preview"

CONFIG_RE = re.compile(
    r'<script id="v45PvConfig" type="application/json">\s*(\{.*?\})\s*</script>',
    re.S,
)
PREVIEW_SCRIPT_TAG = '<script id="v45PvPreview">'
# output/preview/ 相对 docs/prototype/ragbase_personal.html 的路径
REL_PROTO = "../../docs/prototype/ragbase_personal.html"


def load_modules() -> dict:
    text = SRC.read_text(encoding="utf-8")
    m = CONFIG_RE.search(text)
    if not m:
        raise SystemExit("主原型缺少 #v45PvConfig 配置块，无法生成模块预览入口")
    modules = json.loads(m.group(1))
    for key, cfg in modules.items():
        for field in ("out", "title", "default", "allow"):
            if not cfg.get(field):
                raise SystemExit(f"模块 {key} 缺少字段 {field}")
        if not re.search(cfg["allow"], cfg["default"]):
            raise SystemExit(f"模块 {key} 的 default={cfg['default']!r} 不满足 allow={cfg['allow']!r}")
    if PREVIEW_SCRIPT_TAG not in text:
        raise SystemExit("主原型缺少 #v45PvPreview 路由守门脚本")
    idx = text.find(PREVIEW_SCRIPT_TAG)
    end = text.find("</script>", idx) + len("</script>")
    if "<script" in text[end:]:
        raise SystemExit("#v45PvPreview 必须是主原型的最后一个脚本块，否则守卫可能被后续脚本覆盖")
    return modules


def build_wrapper(key: str, cfg: dict) -> str:
    url = f"{REL_PROTO}?pv={quote(key)}#{cfg['default']}"
    title = htmllib.escape(cfg["title"])
    return (
        "<!doctype html>\n"
        '<html lang="zh-CN">\n'
        "<head>\n"
        '<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f"<title>{title}</title>\n"
        "<!-- 单模块预览入口：锁定逻辑在主原型自身（?pv=），本文件只是跳转书签；"
        "由 scripts/build_module_preview.py 生成，非新原型 -->\n"
        "</head>\n"
        "<body>\n"
        f"<script>location.replace({json.dumps(url)});</script>\n"
        f'<a href="{htmllib.escape(url)}">{title}</a>\n'
        "</body>\n"
        "</html>\n"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="生成主原型参数化单模块预览的跳转入口")
    parser.add_argument("--module", nargs="+", default=[], help="模块名列表，或 all")
    parser.add_argument("--list", action="store_true", help="列出全部模块与入口文件名")
    args = parser.parse_args()

    modules = load_modules()

    if args.list:
        for key, cfg in modules.items():
            print(f"{key:15s} {cfg['out']:26s} 默认 {cfg['default']:22s} allow={cfg['allow']}")
        return

    names = args.module
    if not names:
        parser.error("请用 --module 指定模块（all 表示全部），--list 查看清单")
    if "all" in names:
        names = list(modules)
    unknown = [n for n in names if n not in modules]
    if unknown:
        raise SystemExit(f"未知模块：{', '.join(unknown)}；可用：{', '.join(modules)}")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name in names:
        out = OUT_DIR / modules[name]["out"]
        out.write_text(build_wrapper(name, modules[name]), encoding="utf-8")
        print(f"已生成 {out.relative_to(ROOT)}（{out.stat().st_size} B 跳转入口 → {REL_PROTO}?pv={name}）")


if __name__ == "__main__":
    main()