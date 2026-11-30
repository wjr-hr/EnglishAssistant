"""Package project sources and finalized deliverables without user data or tool runtimes."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'deliverables'
OUTPUT.mkdir(exist_ok=True)
allowed_root = {'README.md','LICENSE','THIRD_PARTY_NOTICES.md','.gitignore','.gitattributes','requirements.txt','start.bat','server.py'}
allowed_dirs = {'web','content','tests','tools','docs'}
target = OUTPUT / 'ReadScope-course-design.zip'
with ZipFile(target, 'w', ZIP_DEFLATED) as archive:
    for file in sorted(ROOT.rglob('*')):
        if not file.is_file():
            continue
        rel = file.relative_to(ROOT)
        if '__pycache__' in rel.parts or file.suffix in {'.pyc','.zip'}:
            continue
        if (len(rel.parts) == 1 and rel.name in allowed_root) or rel.parts[0] in allowed_dirs or (rel.parts[0] == 'deliverables' and file.suffix in {'.webm','.html'}):
            archive.write(file, Path('ReadScope') / rel)
print(f'{target} ({target.stat().st_size:,} bytes)')
