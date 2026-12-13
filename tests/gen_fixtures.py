#!/usr/bin/env python3
"""Generate black-box fixtures for the TXT reader acceptance run.

Usage: python3 -I tests/gen_fixtures.py <outdir>

Fixtures are derived from docs/00 R1/R2/R5, not from internal/reader tests.
"""
import os
import sys

out = sys.argv[1]
os.makedirs(out, exist_ok=True)


def w(name, data):
    with open(os.path.join(out, name), "wb") as f:
        f.write(data)


def wt(name, text, enc="utf-8"):
    w(name, text.encode(enc))


para = "这是第一段文字，用来测试分页窗口是否连续。"
u8 = (
    "第一章 起点\n\n"
    + (para * 8 + "\n\n") * 30
    + "第二章 转折\n\n"
    + "又一段，含句号。" * 2000
    + "\n"
)
wt("u8.txt", u8)
w("bom.txt", b"\xef\xbb\xbf" + u8.encode("utf-8"))
w("u16le.txt", b"\xff\xfe" + u8.encode("utf-16-le"))
w("u16be.txt", b"\xfe\xff" + u8.encode("utf-16-be"))
wt("crlf.txt", u8.replace("\n", "\r\n"))
wt("gb18030.txt", u8, "gb18030")

b5 = (
    "第一章 起點\n\n"
    + ("這是第一段文字，用來測試分頁視窗是否連續。" * 8 + "\n\n") * 30
)
wt("big5.txt", b5, "big5")

# 135KB single line, no newline, 3-byte runes (rune-aligned starts are multiples of 3).
w("longline.txt", ("这" * 45000).encode("utf-8"))

# ~210KB, two chapters, blank-separated paragraphs.
lp = "长段落内容用于验证章节偏移与窗口连续性。"
long = "第一章 长书\n\n" + (lp * 10 + "\n\n") * 300 + "第二章 长转折\n\n" + (lp * 10 + "\n\n") * 50
wt("long.txt", long)

# ~1.45MB; byte offset 928018 is an ASCII rune boundary by construction.
part2 = "\n第一章 远章\n\n" + ("远处的正文段落，用于验证任意起点窗口。" * 12 + "\n\n") * 800
w("big.txt", ("A" * 928018 + part2).encode("utf-8"))

# Paragraph-mode fixtures.
wt("blank30.txt", ("这是一个完整的段落，长度足以判定为空行分段模式。" * 2 + "\n\n") * 30)
wt("line30.txt", "\n".join(["老书每一行就是一段内容"] * 30))
wt("hardwrap.txt", ("这是一行硬折行的长句内容，长度超过十八个字。\n这是一行硬折行的长句内容，长度超过十八个字。\n\n") * 10)
wt("poem.txt", ("床前明月光\n疑是地上霜\n\n") * 10)

# Empty / whitespace-only / non-TXT.
w("empty.txt", b"")
wt("blankonly.txt", " \n\t\n\u3000\n")
w("x.epub", b"x")
w("x.pdf", b"%PDF-1.4\n")

print(out)
