#!/usr/bin/env python3
"""Конвертує .docx у Markdown-текст без сторонніх залежностей (лише stdlib).

Зберігає порядок абзаців і таблиць, заголовки (стилі Heading/Title) → #, таблиці → pipe-таблиці,
списки → «- ». Мета — повний читабельний текст для агента; оригінальний DOCX лишається джерелом істини.

Використання: python3 scripts/docx_to_md.py input.docx output.md
"""
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'


def run_text(node):
    parts = []
    for el in node.iter():
        if el.tag == W + 't' and el.text:
            parts.append(el.text)
        elif el.tag == W + 'tab':
            parts.append('\t')
        elif el.tag in (W + 'br', W + 'cr'):
            parts.append('\n')
    return ''.join(parts)


def para_to_md(p):
    text = run_text(p).strip()
    if not text:
        return ''
    ppr = p.find(W + 'pPr')
    style = ''
    is_list = False
    if ppr is not None:
        ps = ppr.find(W + 'pStyle')
        if ps is not None:
            style = ps.get(W + 'val', '')
        is_list = ppr.find(W + 'numPr') is not None
    m = re.match(r'(?i)heading\s*(\d)|заголовок\s*(\d)', style)
    if m:
        level = int(m.group(1) or m.group(2))
        return '#' * min(level + 1, 6) + ' ' + text
    if style.lower() == 'title':
        return '# ' + text
    if is_list or style.lower().startswith('list'):
        return '- ' + text
    return text


def cell_text(tc):
    paras = [run_text(p).strip() for p in tc.iter(W + 'p')]
    return ' <br> '.join(x for x in paras if x).replace('|', '\\|')


def table_to_md(tbl):
    rows = []
    for tr in tbl.findall(W + 'tr'):
        rows.append([cell_text(tc) for tc in tr.findall(W + 'tc')])
    if not rows:
        return ''
    width = max(len(r) for r in rows)
    rows = [r + [''] * (width - len(r)) for r in rows]
    out = ['| ' + ' | '.join(rows[0]) + ' |', '|' + '---|' * width]
    out += ['| ' + ' | '.join(r) + ' |' for r in rows[1:]]
    return '\n'.join(out)


def convert(path):
    with zipfile.ZipFile(path) as z:
        root = ET.fromstring(z.read('word/document.xml'))
    body = root.find(W + 'body')
    blocks = []
    for child in body:
        if child.tag == W + 'p':
            md = para_to_md(child)
        elif child.tag == W + 'tbl':
            md = table_to_md(child)
        else:
            md = ''
        if md:
            blocks.append(md)
    return '\n\n'.join(blocks) + '\n'


if __name__ == '__main__':
    src, dst = sys.argv[1], sys.argv[2]
    with open(dst, 'w', encoding='utf-8') as f:
        f.write(convert(src))
