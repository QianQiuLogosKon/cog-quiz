"""把 index.html 和 data/*.js 合成一个独立的 HTML 文件，方便直接发给别人。

用法（在「刷题」文件夹里运行）：python build_single.py
生成：../认知基础刷题-单文件版.html

改题请改 data/ 里的源文件，再重新运行本脚本。
"""
import re
from pathlib import Path

here = Path(__file__).resolve().parent
html = (here / "index.html").read_text(encoding="utf-8")


def inline(match):
    src = match.group(1)
    js = (here / src).read_text(encoding="utf-8")
    js = js.replace("</script", "<\\/script")
    return f"<script>/* {src} */\n{js}\n</script>"


out, n = re.subn(r'<script src="((?:data/)?[^"/]+\.js)"></script>', inline, html)
assert n >= 11, f"只内联了 {n} 个脚本，检查 index.html"
target = here.parent / "认知基础刷题-单文件版.html"
target.write_text(out, encoding="utf-8")
print(f"内联 {n} 个脚本 -> {target} ({target.stat().st_size // 1024} KB)")
