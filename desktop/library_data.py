"""Run with the desktop server stopped. Never copy or delete scanned source folders."""
import filecmp
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
import uuid
from contextlib import closing

DB = 'reader.sqlite3'
MARK = '.shuxiang-data'
FILES = ('port', 'folders.json', 'setup-token.txt', 'bootstrap-password', 'before-restore.json')
FOLDERS = ('uploads', 'derived')
PRODUCT = 'com.dongkuifeng.shuxiang'


def atomic(path, text):
    temp = path.with_name('.'+uuid.uuid4().hex)
    temp.write_text(text, 'utf8')
    temp.replace(path)


def linked(p):
    return p.is_symlink() or getattr(p, 'is_junction', lambda: False)()


def disjoint(a, b):
    return not (a.is_relative_to(b) or b.is_relative_to(a))


def check_owned(root):
    if linked(root) or not (root/MARK).is_file() or (root/MARK).read_text('utf8') != PRODUCT:
        raise ValueError('无法验证书库数据目录，请先打开书香纳馆检查数据位置。')
    if not (root/DB).is_file() or linked(root/DB):
        raise ValueError('原书库暂不可用，请检查磁盘和目录。')


def validate_target(target, install, default, source=None):
    if target == Path(target.anchor) or linked(target):
        raise ValueError('不能选择磁盘根目录或链接。')
    if target != default and not disjoint(install, target):
        raise ValueError('请选择程序安装目录之外的位置。')
    if source and not disjoint(source, target):
        raise ValueError('新旧数据目录不能互相包含。')
    if source and (source/'folders.json').exists():
        for path in json.loads((source/'folders.json').read_text('utf8')):
            if not disjoint(Path(path).resolve(),target):
                raise ValueError('请将书库数据与扫描的原书目录分开存放。')


def verify_files(root):
    for name in (*FOLDERS, *FILES, DB, DB+'-wal', DB+'-shm', DB+'-journal', MARK):
        entry = root/name
        if linked(entry):
            raise ValueError('书库数据包含链接，已停止操作。')
        if entry.is_dir():
            for base, dirs, files in os.walk(entry, onerror=raise_error):
                if any(linked(Path(base)/child) for child in dirs+files):
                    raise ValueError('图书副本中包含链接，已停止操作。')


def raise_error(error):
    raise error


def copy_library(source, target):
    if not (source/DB).is_file() or linked(source):
        raise ValueError('未找到原书库，请检查磁盘连接。')
    if target.exists() and any(target.iterdir()):
        raise ValueError('目标不是空文件夹，未覆盖现有数据。')
    verify_files(source)
    target.parent.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix='.shuxiang-copy-',dir=target.parent))
    def checked(src, dst):
        shutil.copy2(src, dst)
        if not filecmp.cmp(src, dst, shallow=False):
            raise ValueError('图书文件复制校验失败。')
        return dst
    try:
        for folder in FOLDERS:
            if (source/folder).is_dir():
                shutil.copytree(source/folder, stage/folder, copy_function=checked)
        for name in FILES:
            if (source/name).is_file():
                checked(source/name, stage/name)
        with closing(sqlite3.connect((source/DB).as_uri()+'?mode=ro', uri=True)) as old, closing(sqlite3.connect(stage/DB)) as new:
            old.backup(new)
            for column, folder in [('path','uploads'), ('derived','derived')]:
                for vid, raw in new.execute(f"SELECT id,{column} FROM versions WHERE {column}<>''"):
                    p=Path(raw)
                    if p.is_relative_to(source/folder) and '..' not in p.parts:
                        new.execute(f'UPDATE versions SET {column}=? WHERE id=?',(str(target/p.relative_to(source)),vid))
            new.commit()
            if new.execute('PRAGMA quick_check').fetchall()!=[('ok',)]:
                raise ValueError('数据库校验失败。')
        (stage/MARK).write_text(PRODUCT,'utf8')
        if target.exists():
            target.rmdir()  # only succeeds for an empty directory
        stage.rename(target)
    finally:
        if stage.exists() and stage.parent == target.parent and stage.name.startswith('.shuxiang-copy-'):
            shutil.rmtree(stage)


def discard(root):
    check_owned(root)
    verify_files(root)
    for folder in FOLDERS:
        if (root/folder).is_dir():
            shutil.rmtree(root/folder)
    for file in (*FILES, DB+'-wal', DB+'-shm', DB+'-journal', DB, MARK):
        (root/file).unlink(missing_ok=True)


def run(action, profile, install, default, destination=None):
    pointer = profile/'library-location.json'
    legacy = profile/'Library'
    config = json.loads(pointer.read_text('utf8')) if pointer.exists() else {}
    active = Path(config.get('path', config.get('initial',default)))
    if linked(active) or linked(default) or not active.is_absolute():
        raise ValueError('数据目录不是有效的本机路径。')
    if active != default and not disjoint(active.resolve(), install):
        raise ValueError('数据目录不能放在程序文件中。')
    if 'path' in config:
        check_owned(active)
    def save(**fields):
        atomic(pointer, json.dumps(fields, ensure_ascii=False))
    if action=='prepare':
        if destination and not config.get('path'):
            validate_target(destination,install,default,legacy)
            if (destination/DB).exists():
                check_owned(destination)
            active=destination
        if config.get('pending'):
            target=Path(config['pending'])
            try:
                validate_target(target, install, default, active)
                if config.get('existing'):
                    check_owned(target)
                else:
                    copy_library(active,target)
            except Exception:
                save(path=str(active))
                raise
            active=target
        elif not config.get('path'):
            if not (active/DB).exists() and not config and (legacy/DB).is_file():
                validate_target(active,install,default,legacy)
                copy_library(legacy,active)
            elif active.exists() and not (active/DB).exists() and any(active.iterdir()):
                raise ValueError('目标文件夹包含其他文件，请更换为空目录。')
        active.mkdir(mode=0o700,parents=True,exist_ok=True)
        if linked(active/DB):
            raise ValueError('不支持链接的书库文件。')
        atomic(active/MARK, PRODUCT)
        # New databases are created by the server, not by this helper.
        if (active/DB).is_file():
            save(path=str(active))
        else:
            save(initial=str(active))
        return str(active)
    if action=='ready':
        check_owned(active)
        save(path=str(active))
        return str(active)
    if action=='schedule':
        check_owned(active)
        validate_target(destination,install,default,active)
        existing=(destination/DB).exists()
        if existing:
            check_owned(destination)
        elif not destination.is_dir() or any(destination.iterdir()):
            raise ValueError('请选择空文件夹或由书香纳馆生成的完整书库目录。')
        save(path=str(active),pending=str(destination),existing=existing)
        return str(destination)
    if action=='backup' or action=='discard':
        roots=[active]
        if default!=active and default.exists():
            roots.append(default)
        roots=[p for p in roots if p.exists() and any(p.iterdir())]
        for root in roots:
            check_owned(root)
        if action=='backup' and roots:
            if destination is None or not destination.is_dir():
                raise ValueError('请先选择备份位置。')
            dest=destination/('Shuxiang-Backup-'+uuid.uuid4().hex[:8])
            for root in roots:
                validate_target(dest,install,default,root)
            dest.mkdir(mode=0o700)
            for i, root in enumerate(roots):
                copy_library(root, dest/('Library' if i==0 else 'PreviousLibrary'))
        elif action=='discard':
            for root in roots:
                if not root.is_relative_to(install):
                    discard(root)
        if profile.is_dir():
            save(fresh=True)
        return 'ok'
    raise ValueError('未知的数据操作。')


if __name__=='__main__':
    try:
        action, profile, install, default, *args = sys.argv[1:]
        print(run(action, Path(profile).resolve(), Path(install).resolve(), Path(default),
                  Path(args[0]).resolve(strict=True) if args else None))
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
