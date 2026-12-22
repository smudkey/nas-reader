"""Assemble the desktop runtime. Build Darwin bundles on a POSIX filesystem for symlink support."""
import hashlib
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tarfile
import zipfile

src = Path(__file__).resolve().parent
repo = src.parent
lock = json.loads((src/'runtime-lock.json').read_text('utf8'))
version = json.loads((repo/'frontend/package.json').read_text('utf8'))['version']
stage, dest = map(Path, sys.argv[1:3])
target = sys.argv[3]
darwin = target.startswith('darwin')
triple = {'win32-x64':'x86_64-pc-windows-msvc','darwin-x64':'x86_64-apple-darwin',
          'darwin-arm64':'aarch64-apple-darwin'}[target]
dest.mkdir(parents=True,exist_ok=False)


def checked(name):
    file = stage / ('deps' if name.endswith('.whl') else 'cache') / name
    with file.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest() != lock[name]:
            raise ValueError(f'Checksum failed for {name}')
    return file


electron = checked('electron-v45.8.2-'+target+'.zip')
if darwin:
    subprocess.run(['unzip','-qq',str(electron),'-d',str(dest)],check=True)
    bundle = dest/'书香纳馆.app'
    (dest/'Electron.app').rename(bundle)
    res = bundle/'Contents'/'Resources'
    for license in ['LICENSE','LICENSES.chromium.html']:
        shutil.move(dest/license,res/license)
    plist = bundle/'Contents/Info.plist'
    info = plistlib.loads(plist.read_bytes())
    info.update(CFBundleIdentifier='com.dongkuifeng.shuxiang',CFBundleName='书香纳馆',
                CFBundleDisplayName='书香纳馆',CFBundleVersion=version,CFBundleShortVersionString=version,
                NSDocumentsFolderUsageDescription='读取选定的图书目录。',
                NSDownloadsFolderUsageDescription='导入书籍及保存备份。')
    plist.write_bytes(plistlib.dumps(info))
    for language, title in [('en','Shuxiang'),('zh-Hans','书香纳馆'),('zh-Hant','书香纳馆')]:
        local = res/f'{language}.lproj'
        local.mkdir(exist_ok=True)
        (local/'InfoPlist.strings').write_text(f'"CFBundleName" = "{title}";\n"CFBundleDisplayName" = "{title}";\n','utf-16')
    shutil.copyfile(stage/'electron.icns',res/'electron.icns')
else:
    with zipfile.ZipFile(electron) as z:
        z.extractall(dest)
    (dest/'electron.exe').rename(dest/'Shuxiang.exe')
    res = dest/'resources'
(res/'default_app.asar').unlink(missing_ok=True)
app = res/'app'
app.mkdir()
for name in ['main.cjs','preload.cjs','commands.cjs']:
    shutil.copyfile(src/name,app/name)
shutil.copyfile(repo/'packaging/fnos/ICON_256.PNG',app/'icon.png')
(app/'package.json').write_text(json.dumps(dict(name='shuxiang',productName='书香纳馆',
    author='Dong Kuifeng',version=version,main='main.cjs'),ensure_ascii=False),'utf8')
lib = res/'library'
lib.mkdir()
for name in ['server.py','local_pdf.py','ocr.cjs','library_data.py']:
    shutil.copyfile(src/name,lib/name)
for name in ('backend/app','frontend/dist'):
    if name.startswith('backend'):
        folder = lib/name
        folder.mkdir(parents=True)
        for file in (repo/name).rglob('*.py'):
            output = folder/file.relative_to(repo/name)
            output.parent.mkdir(exist_ok=True,parents=True)
            shutil.copyfile(file,output)
    else:
        shutil.copytree(stage/'desktop-web-final',lib/name)
        index = lib/name/'index.html'
        index.write_text(index.read_text('utf8').replace('<title>NAS 书库</title>', '<title>书香纳馆</title>'),'utf8')
        manifest = lib/name/'manifest.webmanifest'
        meta = json.loads(manifest.read_text('utf8'))
        meta.update(name='书香纳馆', short_name='书香纳馆')
        manifest.write_text(json.dumps(meta,ensure_ascii=False),'utf8')
ocr = lib/'ocr'
ocr.mkdir()
for item in ['tesseract-core-lstm.wasm.js','eng.traineddata','chi_sim.traineddata']:
    shutil.copyfile(stage/'mobile/dist/ocr'/item,ocr/item)
shutil.copyfile(stage/'mobile/dist/licenses/tesseract-core.txt',ocr/'LICENSE.txt')
with tarfile.open(checked(next(n for n in lock if n.startswith('cpython-') and triple in n))) as tar:
    # Keep the interpreter and its licenses, not developer headers, pip or bytecode caches.
    skip = ('python/include/', 'python/libs/', 'python/Scripts/', 'python/Lib/site-packages/',
            'python/lib/python3.12/site-packages/', 'python/Lib/ensurepip/', 'python/lib/python3.12/ensurepip/')
    files = [member for member in tar if not member.name.startswith(skip)
             and '__pycache__' not in member.name and not member.name.endswith(('.pyc','.pyo'))]
    tar.extractall(lib,members=files,filter='data')
suffixes = ('-any.whl','_universal2.whl',('_arm64.whl' if target=='darwin-arm64' else '_x86_64.whl')) if darwin else ('-any.whl','-win_amd64.whl')
for name in lock:
    if name.endswith(suffixes):
        with zipfile.ZipFile(checked(name)) as z:
            z.extractall(lib/'packages')
if not (lib/'packages/pypdfium2').exists():
    raise RuntimeError('No PDF renderer')
print(target,version,dest,flush=True)
if darwin:
    # Preserve symlinks, executable permissions and Mach-O signatures.
    signer = checked('apple-codesign-0.29.0-x86_64-unknown-linux-musl.tar.gz')
    with tarfile.open(signer) as tar:
        tar.extractall(dest,filter='data')
    tool = next(dest.glob('apple-codesign-*/rcodesign'))
    subprocess.run([tool,'sign',bundle],check=True)
    output = stage/f'Shuxiang-{version}-{target}.zip'
    with zipfile.ZipFile(output,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
        for f in bundle.rglob('*'):
            name = f.relative_to(dest).as_posix()
            if f.is_symlink():
                entry = zipfile.ZipInfo(name)
                entry.create_system = 3
                entry.external_attr = 0o120777 << 16
                z.writestr(entry,os.readlink(f))
            else:
                z.write(f,name)
    print(output,flush=True)
