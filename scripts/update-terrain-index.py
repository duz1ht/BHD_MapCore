from pathlib import Path
import re,json,subprocess
root=Path(__file__).resolve().parent.parent
html=root/'index.html'
terrains=root/'resources/BHD/terrains'
index={}
for folder in sorted(terrains.iterdir(),key=lambda p:p.name.casefold()):
    if not folder.is_dir(): continue
    files=sorted((f.name for f in folder.iterdir() if f.is_file()),key=str.casefold)
    names={f.casefold():f for f in files}
    assert len(names)==len(files),f'Case collision: {folder}'
    trns=[f for f in files if f.lower().endswith('.trn')]
    if not trns: continue
    for trn in trns:
        text=(folder/trn).read_text(encoding='latin-1')
        for key in ('polytrn_polydata','polytrn_colormap'):
            m=re.search(r'^\s*'+key+r'\s+"?([^\s"]+)',text,re.I|re.M)
            if not m or m[1].casefold() not in names:
                raise ValueError(f'{folder.name}/{trn}: unresolved {key}: {m[1] if m else None}')
    index[folder.name]=files
raw=html.read_bytes()
text=raw.decode('utf-8')
match=re.search(r'(?m)^  const TERRAIN_FILE_INDEX=(\{[^\r\n]*\});',text)
assert match,'Terrain index not found'
old=json.loads(match[1])
assert set(old)==set(index),f'Unexpected folder difference: {set(old)^set(index)}'
# Preserve existing order and every exact filename (case-sensitive HTTP).
new={k:index[k] for k in old}
tracked=set(subprocess.check_output(['git','ls-files','resources/BHD/terrains'],cwd=root,text=True).splitlines())
for folder,files in new.items():
    for f in files:
        assert f'resources/BHD/terrains/{folder}/{f}' in tracked, f'Not tracked or case mismatch: {folder}/{f}'
replacement='  const TERRAIN_FILE_INDEX='+json.dumps(new,ensure_ascii=True)+';'
updated=text[:match.start()]+replacement+text[match.end():]
if '--check' in __import__('sys').argv:
    assert text==updated,'Terrain index out of date; run this script without --check'
else:
    html.write_bytes(updated.encode('utf-8'))
print(f'Validated {len(new)} terrain folders; {sum(map(len,new.values()))} files; previous index: {sum(map(len,old.values()))} files.')
