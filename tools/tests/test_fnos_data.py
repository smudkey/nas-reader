import os
from pathlib import Path
import tempfile
import unittest
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'backend'))
from app.fnos_data import purge, repair, check_nested_mounts


@unittest.skipUnless(sys.platform.startswith('linux'), 'Linux file descriptors and ownership are required')
class FnOSDataTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.data=self.root/'data'
        self.data.mkdir()

    @unittest.skipUnless(getattr(os,'geteuid',lambda: -1)()==0, 'Root fixture needs to change ownership')
    def test_repair_keeps_bytes_and_fixes_only_database_files(self):
        db=self.data/'reader.sqlite3'
        wal=self.data/'reader.sqlite3-wal'
        extra=self.data/'unrelated'
        for path in (db,wal,extra):
            path.write_bytes(b'old reader data')
            path.chmod(0o400)
        repair(self.data,1000,1000)
        for path in (db,wal):
            self.assertEqual((path.stat().st_uid,path.stat().st_gid),(1000,1000))
            self.assertEqual(path.stat().st_mode & 0o600,0o600)
            self.assertEqual(path.read_bytes(),b'old reader data')
        self.assertEqual(extra.stat().st_uid,0)

    @unittest.skipUnless(getattr(os,'geteuid',lambda: -1)()==0, 'Root fixture needs to change ownership')
    def test_repair_pins_upload_directories_without_changing_originals(self):
        for name in ('uploads','mobile-incoming','derived'):
            folder=self.data/name
            folder.mkdir(mode=0o500)
            (folder/'fixture').write_bytes(b'preserve me')
        repair(self.data,1000,1001)
        for folder in self.data.iterdir():
            info=folder.stat()
            self.assertEqual((info.st_uid,info.st_gid,info.st_mode & 0o777),(1000,1001,0o700))
            self.assertEqual((folder/'fixture').stat().st_uid,0)
            self.assertEqual((folder/'fixture').read_bytes(),b'preserve me')

    def test_repair_rejects_redirected_uploads_before_any_change(self):
        other=self.root/'documents'
        other.mkdir()
        (self.data/'uploads').symlink_to(other,target_is_directory=True)
        before=(other.stat().st_uid,self.data.stat().st_uid)
        with self.assertRaises((ValueError,OSError)):
            repair(self.data,1000,1000)
        self.assertEqual(before,(other.stat().st_uid,self.data.stat().st_uid))

    def test_repair_rejects_external_database_symlinks_and_hardlinks(self):
        other=self.root/'original'
        other.write_bytes(b'leave me alone')
        db=self.data/'reader.sqlite3'
        db.symlink_to(other)
        with self.assertRaises((ValueError,OSError)):
            repair(self.data,1000,1000)
        db.unlink()
        os.link(other,db)
        with self.assertRaises((ValueError,OSError)):
            repair(self.data,1000,1000)
        self.assertEqual(other.read_bytes(),b'leave me alone')

    def test_purge_removes_reader_files_without_following_symlinks(self):
        original=self.root/'originals'
        original.mkdir()
        (original/'book.txt').write_bytes(b'keep original')
        (self.data/'reader.sqlite3').write_bytes(b'remove database')
        (self.data/'reader.sqlite3-wal').write_bytes(b'remove journal')
        (self.data/'bootstrap-password').write_text('remove password')
        (self.data/'unrelated').write_text('not a reader file')
        (self.data/'uploads').symlink_to(original,target_is_directory=True)
        derived=self.data/'derived'
        derived.mkdir()
        (derived/'book.pdf').write_bytes(b'remove cache')
        (derived/'escape').symlink_to(original,target_is_directory=True)
        purge(self.data)
        self.assertEqual([p.name for p in self.data.iterdir()],['unrelated'])
        self.assertEqual((original/'book.txt').read_bytes(),b'keep original')

    def test_purge_rejects_a_bind_mount_inside_purge_targets(self):
        with self.assertRaises(ValueError):
            check_nested_mounts('/data',
                '2 1 0:1 / /data rw - ext4 /dev/one rw\n3 2 0:1 /orig /data/uploads/library rw - ext4 /dev/one rw')
        check_nested_mounts('/data','2 1 0:1 / /data rw - ext4 /dev/one rw')
