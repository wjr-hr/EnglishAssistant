"""Generate readable, printable HTML from the repository design report; standard library only."""
import html
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def inline(text):
    text = html.escape(text)
    text = re.sub(r'!\[([^]]*)\]\(([^)]+)\)', r'<figure><img src="\2" alt="\1"><figcaption>\1</figcaption></figure>', text)
    text = re.sub(r'\[([^]]+)\]\(([^)]+)\)', r'<a href="\2">\1</a>', text)
    text = re.sub(r'`([^`]+)`', r'<code>\1</code>', text)
    return text


def render(source):
    result = []
    lines = source.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        if line.startswith('```'):
            block = []
            i += 1
            while i < len(lines) and not lines[i].startswith('```'):
                block.append(lines[i])
                i += 1
            result.append('<pre>' + html.escape('\n'.join(block)) + '</pre>')
        elif line.startswith('|'):
            rows = []
            while i < len(lines) and lines[i].startswith('|'):
                cells = [cell.strip() for cell in lines[i].strip('|').split('|')]
                if not all(re.fullmatch(r':?-+:?', cell) for cell in cells):
                    tag = 'th' if not rows else 'td'
                    rows.append('<tr>' + ''.join(f'<{tag}>{inline(cell)}</{tag}>' for cell in cells) + '</tr>')
                i += 1
            result.append('<table><thead>' + rows[0] + '</thead><tbody>' + ''.join(rows[1:]) + '</tbody></table>')
            continue
        elif line.startswith('#'):
            match = re.match(r'(#+)\s+(.*)',line)
            level = min(6,len(match[1]))
            result.append(f'<h{level}>{inline(match[2])}</h{level}>')
        elif line.startswith('- '):
            result.append('<p class="reference">' + inline(line[2:]) + '</p>')
        elif line.startswith('!['):
            result.append(inline(line))
        else:
            result.append('<p>' + inline(line) + '</p>')
        i += 1
    return '\n'.join(result)


if __name__ == '__main__':
    content = render((ROOT / 'docs/DESIGN.md').read_text(encoding='utf-8'))
    style = '''body{font-family:"Microsoft YaHei","Segoe UI",sans-serif;color:#222;background:#eef2ef;margin:0;font-size:15px;line-height:1.9}main{max-width:920px;margin:35px auto;background:white;padding:65px 75px;box-shadow:0 4px 30px #22332210}h1{font-size:30px;line-height:1.5;margin:0 0 35px;color:#000}h2{font-size:23px;margin:38px 0 18px;color:#000}h3{font-size:18px;margin:25px 0 12px;color:#000}p{margin:0 0 15px;text-align:justify}table{border-collapse:collapse;width:100%;font-size:13px;line-height:1.7;margin:22px 0;table-layout:auto}th,td{padding:10px 12px;border:1px solid #ccd5cd;text-align:left;vertical-align:top}th{background:#edf2ed;color:#213e2c}pre{font-family:Consolas,"Microsoft YaHei",monospace;white-space:pre-wrap;font-size:13px;line-height:1.8;background:#f3f6f3;padding:22px;border:1px solid #dde5de;overflow-wrap:anywhere}img{max-width:100%;display:block;border:1px solid #dfe6df}figure{margin:28px 0}figcaption{font-size:12px;color:#777;text-align:center;margin-top:9px}a{color:#2d674d;overflow-wrap:anywhere}.reference{font-size:13px}code{font-size:.9em;background:#f0f3f0;padding:2px 4px}.print-note{max-width:920px;margin:25px auto;color:#617564;font-size:13px;text-align:center}@page{size:A4;margin:20mm 18mm}@media print{body{background:white;font-size:10.5pt}main{max-width:none;margin:0;padding:0;box-shadow:none}h1{font-size:22pt}h2{font-size:16pt;break-after:avoid}h3{font-size:12pt;break-after:avoid}p{orphans:3;widows:3}table,pre{font-size:9pt}tr,figure{break-inside:avoid}img{max-height:215mm;margin:auto}thead{display:table-header-group}.print-note{display:none}a{color:inherit;text-decoration:none}}'''
    target = ROOT / 'docs/课程设计报告.html'
    target.write_text('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>阅界 ReadScope 外刊学习助手课程设计报告</title><style>' + style + '</style><div class="print-note">课程设计报告 · 可直接阅读，或使用浏览器打印另存为 PDF</div><main>' + content + '</main></html>\n', encoding='utf-8', newline='\n')
    print(target)
