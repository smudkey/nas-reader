"""Build the per-user Windows installer on a Linux build host with makensis."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

stage,source = map(Path,sys.argv[1:3])
with tempfile.TemporaryDirectory() as work:
    root = Path(work)
    shutil.copyfile(Path(__file__).with_name('windows.nsi'),root/'windows.nsi')
    shutil.copyfile(stage/'app.ico',root/'app.ico')
    payload = root/'payload'
    shutil.copytree(source,payload)
    subprocess.run(['makensis','-V2','-INPUTCHARSET','UTF8','windows.nsi'],cwd=root,check=True)
    artifact = next(root.glob('*Setup.exe'))
    shutil.copyfile(artifact,stage/artifact.name)
    print(artifact.name,artifact.stat().st_size)
