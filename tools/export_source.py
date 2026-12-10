"""Export only application source, public assets, tests and build documentation."""
import hashlib
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TREES = ('backend/app', 'backend/tests', 'frontend/src', 'frontend/public',
         'frontend/tests', 'packaging/fnos', 'tools', 'docs')
FILES = ('README.md', 'THIRD_PARTY_NOTICES.md', '.gitignore', '.dockerignore',
         '.env.example', 'compose.yaml', 'Dockerfile', 'backend/requirements.txt',
         'frontend/package.json', 'frontend/package-lock.json', 'frontend/index.html',
         'frontend/tsconfig.json', 'frontend/tsconfig.app.json',
         'frontend/tsconfig.node.json', 'frontend/vite.config.ts')


def source_files():
    paths = {ROOT / name for name in FILES if (ROOT / name).is_file()}
    for tree in TREES:
        folder = ROOT / tree
        for path in folder.rglob('*'):
            if path.is_symlink():
                raise ValueError('Source export does not follow symlinks: ' + str(path))
            if path.is_file() and '__pycache__' not in path.parts and path.suffix != '.pyc':
                paths.add(path)
    for path in sorted(paths):
        name = path.name.lower()
        if (name in ('.env', 'setup-token.txt', 'bootstrap-password', 'id_rsa', 'id_ed25519')
                or name.endswith(('.key', '.pem', '.p12', '.pfx', '.db', '.sqlite3',
                                  '.sqlite3-wal', '.sqlite3-shm'))):
            raise ValueError('Private/runtime file in source input: ' + str(path))
        yield path


def main():
    version = json.loads((ROOT / 'frontend/package.json').read_text(encoding='utf-8'))['version']
    destination = ROOT / 'dist' / ('nas-reader-' + version + '-rc.1-source.zip')
    destination.parent.mkdir(exist_ok=True)
    partial = destination.with_suffix('.zip.part')
    paths = list(source_files())
    prefix = 'nas-reader-' + version + '-rc.1/'
    with zipfile.ZipFile(partial, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        for path in paths:
            relative = path.relative_to(ROOT).as_posix()
            entry = zipfile.ZipInfo(prefix + relative)
            executable = relative.startswith('packaging/fnos/cmd/') or path.suffix == '.sh'
            entry.external_attr = (0o100755 if executable else 0o100644) << 16
            data = path.read_bytes()
            if executable:
                data = data.replace(b'\r\n', b'\n')
            archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED)
    with zipfile.ZipFile(partial) as archive:
        if archive.testzip() is not None:
            raise ValueError('Source ZIP integrity check failed')
    partial.replace(destination)
    with destination.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    result = {'archive': destination.name, 'files': len(paths), 'sha256': digest,
              'size_bytes': destination.stat().st_size}
    destination.with_suffix('.zip.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
