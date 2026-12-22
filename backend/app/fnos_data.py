"""Restricted maintenance entry point; the web and worker do not use root."""
from contextlib import ExitStack, contextmanager
import os
from pathlib import Path
import shutil
import stat
import sys

SQLITE_FILES = ('reader.sqlite3', 'reader.sqlite3-wal', 'reader.sqlite3-shm', 'reader.sqlite3-journal')
DATA_FILES = SQLITE_FILES + ('setup-token.txt', 'bootstrap-password')
DATA_DIRS = ('uploads', 'derived', 'mobile-incoming')


def check_nested_mounts(root, mounts, names=DATA_FILES+DATA_DIRS):
    protected = {root.rstrip('/')+'/'+name for name in names}
    for line in mounts.splitlines():
        fields = line.split()
        if len(fields) > 4 and any(fields[4] == child or fields[4].startswith(child+'/') for child in protected):
            raise ValueError('应用数据项内含其他挂载，已停止以保护原书和其他文件')


@contextmanager
def checked_root(root, names):
    root = Path(root)
    if not root.is_absolute() or root.resolve()!=root:
        raise ValueError('应用数据目录不是可核对的独立目录')
    check_nested_mounts(str(root),Path('/proc/self/mountinfo').read_text(encoding='utf-8'),names)
    fd = os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:
        yield fd
    finally:
        os.close(fd)


def repair(root, uid, gid):
    if uid<=0 or gid<0:
        raise ValueError('应用权限修复必须使用非 root 应用用户')
    with checked_root(root,SQLITE_FILES+DATA_DIRS) as directory, ExitStack() as opened:
        targets = []
        # A reinstall can assign a different app UID. A writable database
        # alone does not allow moving completed phone uploads into uploads/.
        # Only pin the three managed directories; never walk users' files.
        for name in SQLITE_FILES+DATA_DIRS:
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            if name in DATA_DIRS:
                flags |= os.O_DIRECTORY
            try:
                fd = os.open(name,flags,dir_fd=directory)
            except FileNotFoundError:
                continue
            opened.callback(os.close,fd)
            info = os.fstat(fd)
            if name in SQLITE_FILES and (not stat.S_ISREG(info.st_mode) or info.st_nlink!=1):
                raise ValueError('数据库项不是单独的普通文件，未更改权限')
            targets.append((fd,info))
        # Pin the file descriptors before adjusting ownership. A symlink or
        # a renamed entry cannot redirect fchown to a different file.
        for fd,info in [(directory,os.fstat(directory)),*targets]:
            if (info.st_uid,info.st_gid)!=(uid,gid):
                os.fchown(fd,uid,gid)
            current=stat.S_IMODE(os.fstat(fd).st_mode)
            required=0o700 if stat.S_ISDIR(info.st_mode) else 0o600
            if current & required != required:
                os.fchmod(fd,current|required)


def purge(root):
    if not shutil.rmtree.avoids_symlink_attacks:
        raise ValueError('当前系统不能安全删除应用数据')
    with checked_root(root,DATA_FILES+DATA_DIRS) as directory:
        entries = []
        # Validate all names before deleting any payload.
        for name in DATA_FILES+DATA_DIRS:
            try:
                info=os.stat(name,dir_fd=directory,follow_symlinks=False)
            except FileNotFoundError:
                continue
            if (stat.S_ISDIR(info.st_mode) and name not in DATA_DIRS
                    or not any(rule(info.st_mode) for rule in (stat.S_ISREG,stat.S_ISLNK,stat.S_ISDIR))):
                raise ValueError('应用数据项类型异常，未执行删除')
            entries.append((name,stat.S_ISDIR(info.st_mode)))
        for name,is_directory in entries:
            if is_directory:
                shutil.rmtree(name,dir_fd=directory)
            else:
                os.unlink(name,dir_fd=directory)


if __name__ == '__main__':
    try:
        operation,uid,gid=sys.argv[1:]
        if operation=='repair':
            repair(Path('/data'),int(uid),int(gid))
        elif operation=='purge':
            purge(Path('/data'))
        else:
            raise ValueError('应用数据操作无效')
    except (OSError,ValueError) as error:
        raise SystemExit(str(error)) from None
