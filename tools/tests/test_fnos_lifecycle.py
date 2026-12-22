"""Run with Linux Python: behavioral checks for the native fnOS lifecycle."""
import gzip,hashlib,json,os,shutil,subprocess,sys,tempfile,unittest
from pathlib import Path

SOURCE=Path(__file__).resolve().parents[2]/'packaging/fnos'
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from build_fpk import render_runtime_image
IMAGE_ID='sha256:'+'a'*64
TEST_IMAGE='dk-nas-reader-local:9.8.7'
DOCKER_SHIM=r'''#!/usr/bin/env python3
import json,os,sys
from pathlib import Path
s=Path(os.environ['FAKE_STATE']);a=sys.argv[1:]
with (s/'calls').open('a') as f:f.write(json.dumps(a)+'\n')
if a[0]=='info':sys.exit(1 if os.environ.get('FAKE_DOCKER_DOWN')=='1' else 0)
if a[:2]==['network','ls']:
 if os.environ.get('FAKE_NETWORK_LOOKUP_FAIL')=='1':sys.exit(1)
 print(os.environ.get('FAKE_NETWORKS','bridge\nhost\nnone'))
 sys.exit(0)
if a[:2]==['image','inspect']:
 expected=os.environ.get('FAKE_EXPECT_IMAGE')
 if expected and a[-1]!=expected:
  if a[-1]=='nas-reader-local:1.0.3':print('sha256:'+'d'*64);sys.exit(0)
  sys.exit(1)
 if (s/'loaded').exists():
  style=os.environ.get('FAKE_IMAGE_STYLE','manifest')
  print('sha256:'+('b' if style=='classic' else 'c' if style=='wrong' else 'a')*64);sys.exit(0)
 sys.exit(1)
if a[0]=='load':
 assert Path(a[a.index('--input')+1]).is_file()
 (s/'loaded').touch();sys.exit(0)
if a[0]=='run':
 mount=a[a.index('--volume')+1]
 if '/app/backend/app/fnos_data.py' in a:
  import runpy
  assert a[a.index('--user')+1]=='0:0' and a[a.index('--network')+1]=='none' and '--read-only' in a
  helper=runpy.run_path(os.environ['FAKE_DATA_HELPER'])
  folder=Path(mount.split(':')[0])
  action, uid, gid=a[-3:]
  if action=='repair':helper[action](folder,int(uid),int(gid))
  else:helper[action](folder)
  sys.exit(0)
 target=Path(mount.split(':')[0])/'bootstrap-password'
 assert a[a.index('--user')+1]=='1000:1000'
 target.write_bytes(sys.stdin.buffer.read());sys.exit(0)
if a[0]=='port':
 assert a==['port','dk-nas-reader-web','8765/tcp']
 if not (s/'running').exists():sys.exit(1)
 print(os.environ.get('FAKE_PUBLISHED','0.0.0.0:'+os.environ['wizard_port']))
 sys.exit(0)
if a[0]=='inspect':
 if not (s/'running').exists():sys.exit(1)
 fmt=a[a.index('--format')+1]
 if 'PortBindings' in fmt:
  print(os.environ.get('FAKE_BINDING','0.0.0.0:'+os.environ['wizard_port']))
  sys.exit(0)
 print('healthy' if 'Health.Status' in fmt else a[-1].rsplit('-',1)[0] if 'Labels' in fmt else 'true')
 sys.exit(0)
if a[0]=='logs':
 print(os.environ.get('FAKE_WEB_LOG',''),file=sys.stderr)
 sys.exit(0)
if a[0]=='compose':
 if 'build' in a or 'pull' in a:print('pull access denied: unpublished local image',file=sys.stderr);sys.exit(9)
 if 'up' in a:
  if 'FAKE_EXPECT_NETWORK' in os.environ:
   assert os.environ.get('READER_DOCKER_NETWORK')==os.environ['FAKE_EXPECT_NETWORK']
  expected=os.environ.get('FAKE_EXPECT_IMAGE')
  if expected:
   config=Path(a[a.index('-f')+1]).read_text()
   assert [line.strip().split(' ',1)[1] for line in config.splitlines() if line.strip().startswith('image:')]==[expected,expected]
  assert (s/'loaded').exists(),'fresh host has no image'
  assert '--no-build' in a and '--pull' in a and a[a.index('--pull')+1]=='never'
  (s/'running').touch()
  if os.environ.get('FAKE_WEB_LOG'):
   print('dependency failed to start: container dk-nas-reader-web is unhealthy', file=sys.stderr)
   sys.exit(1)
 elif 'stop' in a or 'down' in a:(s/'running').unlink(missing_ok=True)
 sys.exit(0)
raise SystemExit('unsupported Docker invocation: '+repr(a))
'''

class NativeInstallTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='nas-reader-native-test-')
        self.root=Path(self.tmp.name)
        self.package=self.root/'package files';shutil.copytree(SOURCE,self.package)
        render_runtime_image(self.package/'app/docker',TEST_IMAGE)
        self.data=self.root/'@appdata'/'dk-nas-reader';self.data.mkdir(parents=True)
        self.docs=self.root/'shared documents';self.docs.mkdir()
        self.state=self.root/'docker-state';self.state.mkdir()
        self.bin=self.root/'bin';self.bin.mkdir()
        shim=self.bin/'docker';shim.write_text(DOCKER_SHIM);shim.chmod(0o755)
        image=self.package/'app/docker/image.tar.gz';image.write_bytes(gzip.compress(b'original test runtime'))
        image.with_name('image.sha256').write_text(hashlib.sha256(image.read_bytes()).hexdigest()+'  image.tar.gz\n')
        image.with_name('image.id').write_text(IMAGE_ID+'\n')
        image.with_name('image.ids').write_text(IMAGE_ID+'\nsha256:'+'b'*64+'\n')
        self.env={**os.environ,'PATH':str(self.bin)+':'+os.environ['PATH'],'FAKE_STATE':str(self.state),
            'TRIM_APPDEST':str(self.package/'app'),'TRIM_PKGVAR':str(self.data),'TRIM_PKGTMP':str(self.root/'tmp'),
            'TRIM_TEMP_LOGFILE':str(self.root/'visible-error'),'TRIM_UID':'1000','TRIM_GID':'1000',
            'TRIM_DATA_SHARE_PATHS':str(self.docs),'wizard_port':'18765',
            'READER_SYSTEM_LOG_DIR':str(self.root/'root-owned-logs'),
            'FAKE_DATA_HELPER':str(SOURCE.parents[1]/'backend'/'app'/'fnos_data.py'),
            'wizard_admin_password':'  QA install-password $safe  '}
        Path(self.env['TRIM_PKGTMP']).mkdir()
    def tearDown(self):self.tmp.cleanup()
    def run_script(self,name,*args):
        return subprocess.run(['bash',str(self.package/'cmd'/name),*args],env=self.env,capture_output=True,text=True)
    def ok(self,name,*args):
        r=self.run_script(name,*args);self.assertEqual(r.returncode,0,r.stdout+r.stderr);return r
    def install(self):
        self.ok('install_init')
        # fnOS initializes declared Docker resources before the callback can
        # build the image. A fresh host must not need a remote local-image tag.
        resource=json.loads((self.package/'config/resource').read_text())
        if 'docker-project' in resource:
            r=subprocess.run(['docker','compose','pull','--ignore-buildable'],env=self.env,capture_output=True,text=True)
            self.assertEqual(r.returncode,0,'docker-project initialization: '+r.stderr)
        self.ok('install_callback')
    def calls(self):return [json.loads(x) for x in (self.state/'calls').read_text().splitlines()]

    def test_registered_app_uses_only_its_own_compose_project_and_containers(self):
        self.install();self.ok('main','start');self.ok('main','status');self.ok('main','stop')
        projects=[a[a.index('-p')+1] for a in self.calls() if a[0]=='compose' and '-p' in a]
        inspected={a[-1] for a in self.calls() if a[0]=='inspect'}
        self.assertTrue(projects)
        self.assertEqual(set(projects),{'dk-nas-reader'})
        self.assertEqual(inspected,{'dk-nas-reader-web','dk-nas-reader-worker'})
        compose=(self.package/'app/docker/docker-compose.yaml').read_text()
        self.assertIn('container_name: dk-nas-reader-web',compose)
        self.assertIn('container_name: dk-nas-reader-worker',compose)

    def test_same_version_replaces_implicit_host_binding_and_stops_if_still_dual_stack(self):
        self.install();self.ok('main','start')
        self.env['FAKE_BINDING']=':18765'
        self.ok('main','start')
        self.assertIn('--force-recreate',[c for c in self.calls() if 'up' in c][-1])
        self.env['FAKE_PUBLISHED']='0.0.0.0:18765\n[::]:18765'
        self.assertNotEqual(self.run_script('main','start').returncode,0)
        self.assertFalse((self.state/'running').exists())
        self.assertIn('IPv4',Path(self.env['TRIM_TEMP_LOGFILE']).read_text())

    def test_clean_install_loads_image_before_start_without_remote_pull(self):
        self.install();self.assertEqual((self.data/'bootstrap-password').read_text(),self.env['wizard_admin_password'])
        self.ok('main','start');self.ok('main','status')
        calls=self.calls();load=next(i for i,a in enumerate(calls) if a[0]=='load')
        start=next(i for i,a in enumerate(calls) if a[0]=='compose' and 'up' in a)
        self.assertLess(load,start)
        self.assertFalse(any('pull' in a or 'build' in a for a in calls))
    def test_service_lifecycle_reuses_fnos_existing_network_without_creating_or_removing_it(self):
        self.env.update(FAKE_NETWORKS='bridge\ntrim-default\nhost\nnone',
                        FAKE_EXPECT_NETWORK='trim-default',READER_DOCKER_NETWORK='untrusted-override')
        self.install();self.ok('main','start');self.ok('config_init');self.ok('config_callback')
        self.ok('main','stop');self.ok('uninstall_init')
        network_calls=[c for c in self.calls() if c[0]=='network']
        self.assertTrue(network_calls)
        self.assertTrue(all(c[1]=='ls' for c in network_calls))
        log=(Path(self.env['READER_SYSTEM_LOG_DIR'])/'lifecycle.log').read_text()
        self.assertIn('Docker service network: trim-default (existing)',log)
    def test_falls_back_to_builtin_bridge_with_no_exact_system_network(self):
        self.env.update(FAKE_NETWORKS='trim-default-other\nbridge\nhost\nnone',FAKE_EXPECT_NETWORK='bridge')
        self.install();self.ok('main','start')
        log=(Path(self.env['READER_SYSTEM_LOG_DIR'])/'lifecycle.log').read_text()
        self.assertIn('Docker service network: bridge (existing)',log)
    def test_does_not_start_compose_if_network_inspection_fails_or_both_networks_are_missing(self):
        self.install()
        for fail,names in [('1','bridge'),('0','host\nnone')]:
            with self.subTest(fail=fail,names=names):
                self.env.update(FAKE_NETWORK_LOOKUP_FAIL=fail,FAKE_NETWORKS=names)
                result=self.run_script('main','start')
                self.assertNotEqual(result.returncode,0)
                self.assertIn('Docker 网络',Path(self.env['TRIM_TEMP_LOGFILE']).read_text())
        self.assertFalse(any(c[0]=='compose' and 'up' in c for c in self.calls()))
    def test_missing_docker_fails_before_install_with_clear_message(self):
        self.env['FAKE_DOCKER_DOWN']='1'
        r=self.run_script('install_init');self.assertNotEqual(r.returncode,0)
        message=Path(self.env['TRIM_TEMP_LOGFILE']).read_text()
        self.assertIn('Docker',message);self.assertNotIn(self.env['wizard_admin_password'],message)
    def test_classic_config_digest_is_valid_and_does_not_reload_on_start(self):
        self.env['FAKE_IMAGE_STYLE']='classic'
        self.install();self.ok('main','start');self.ok('main','start')
        self.assertEqual(sum(a[0]=='load' for a in self.calls()),1)
    def test_different_image_is_still_rejected(self):
        self.env['FAKE_IMAGE_STYLE']='wrong'
        r=self.run_script('install_callback');self.assertNotEqual(r.returncode,0)
        self.assertIn('校验',Path(self.env['TRIM_TEMP_LOGFILE']).read_text())
        self.assertFalse(any(a[0]=='run' for a in self.calls()))
    def test_upgrade_uses_the_bundled_tag_even_with_the_old_tag_still_installed(self):
        self.env['FAKE_EXPECT_IMAGE']=TEST_IMAGE
        db=self.data/'reader.sqlite3';db.write_bytes(b'old reader database')
        (self.docs/'book.txt').write_text('NAS original')
        (self.state/'running').touch()
        self.ok('upgrade_init')
        self.ok('upgrade_callback')
        self.ok('main','status')
        self.assertEqual(db.read_bytes(),b'old reader database')
        self.assertEqual((self.docs/'book.txt').read_text(),'NAS original')
        calls=self.calls()
        self.assertTrue(all(c[-1]==TEST_IMAGE for c in calls if c[:2]==['image','inspect']))
        self.assertTrue(any(c[0]=='load' for c in calls))
    def test_build_rejects_a_template_that_pins_the_older_runtime(self):
        shutil.copyfile(SOURCE/'app/docker/lifecycle.sh',self.package/'app/docker/lifecycle.sh')
        config=self.package/'app/docker/docker-compose.yaml'
        config.write_text(config.read_text().replace(TEST_IMAGE,'nas-reader-local:1.0.3'),encoding='utf-8')
        with self.assertRaisesRegex(ValueError,'docker-compose.yaml'):
            render_runtime_image(self.package/'app/docker','dk-nas-reader-local:9.8.8')
    def test_reinstall_config_stop_uninstall_preserve_data_and_originals(self):
        db=self.data/'reader.sqlite3';db.write_bytes(b'existing database and credentials')
        book=self.docs/'book.txt';book.write_text('NAS original')
        self.install();self.assertFalse((self.data/'bootstrap-password').exists())
        self.ok('main','start');self.ok('config_init')
        self.env['wizard_port']='18766';self.ok('config_callback');self.ok('main','status')
        self.ok('main','stop');self.assertEqual(self.run_script('main','status').returncode,3)
        self.ok('main','start');self.ok('uninstall_init')
        self.ok('uninstall_callback')
        self.assertEqual(db.read_bytes(),b'existing database and credentials')
        self.assertEqual(book.read_text(),'NAS original')
        self.assertFalse(any('--volumes' in a or '-v' in a for a in self.calls()))
    def test_damaged_image_fails_before_loading_or_starting(self):
        (self.package/'app/docker/image.tar.gz').write_bytes(b'damaged')
        r=self.run_script('install_callback');self.assertNotEqual(r.returncode,0)
        self.assertIn('校验',Path(self.env['TRIM_TEMP_LOGFILE']).read_text())
        self.assertFalse((self.state/'loaded').exists())
    def test_application_writable_log_symlinks_never_touch_host_targets(self):
        victim=self.root/'host-private';victim.mkdir()
        host_file=victim/'lifecycle.log';host_file.write_text('host file must stay intact')
        host_file.chmod(0o644)
        (self.data/'logs').symlink_to(victim,target_is_directory=True)
        self.install();self.ok('main','start');self.ok('main','stop')
        self.assertEqual(host_file.read_text(),'host file must stay intact')
        self.assertEqual(host_file.stat().st_mode&0o777,0o644)

    def test_sqlite_start_failure_explains_data_access_and_does_not_change_the_database(self):
        database=self.data/'reader.sqlite3'
        database.write_bytes(b'preserve my old database')
        os.chown(database,1000,1000)
        before=database.stat()
        self.install()
        self.env['FAKE_WEB_LOG']='sqlite3.OperationalError: unable to open database file'
        failed=self.run_script('main','start')
        self.assertNotEqual(failed.returncode,0)
        message=Path(self.env['TRIM_TEMP_LOGFILE']).read_text()
        self.assertIn('数据库无法打开',message)
        self.assertIn('1000:1000',message)
        self.assertIn(self.env['FAKE_WEB_LOG'],
                      (Path(self.env['READER_SYSTEM_LOG_DIR'])/'lifecycle.log').read_text())
        self.assertEqual(database.read_bytes(),b'preserve my old database')
        self.assertEqual(database.stat().st_uid,before.st_uid)
        self.assertEqual(database.stat().st_mode,before.st_mode)

    def test_unrelated_container_failure_keeps_generic_start_error(self):
        self.install()
        self.env['FAKE_WEB_LOG']='bind: address already in use'
        failed=self.run_script('main','start')
        self.assertNotEqual(failed.returncode,0)
        self.assertIn('书库服务启动失败',Path(self.env['TRIM_TEMP_LOGFILE']).read_text())

    def test_reinstall_with_legacy_uploads_but_no_database(self):
        uploads=self.data/'uploads'
        uploads.mkdir(mode=0o500)
        self.install()
        self.ok('main','start')
        self.assertEqual(uploads.stat().st_uid,1000)
        self.assertEqual(uploads.stat().st_mode & 0o700,0o700)

    def test_retained_root_owned_database_can_restart_after_reinstall(self):
        database=self.data/'reader.sqlite3'
        database.write_bytes(b'old books and reading state')
        database.chmod(0o600)
        self.install()
        self.ok('uninstall_init');self.ok('uninstall_callback')
        self.assertEqual(database.stat().st_uid,0)
        self.install();self.ok('main','start')
        self.assertEqual(database.stat().st_uid,1000)
        self.assertEqual(database.read_bytes(),b'old books and reading state')

    def test_express_uninstall_purge_makes_reinstall_clean_and_preserves_originals(self):
        database=self.data/'reader.sqlite3'
        database.write_bytes(b'old records')
        for folder in ('uploads','derived','mobile-incoming'):
            (self.data/folder).mkdir()
            (self.data/folder/'app-file').write_text('app data')
        (self.data/'setup-token.txt').write_text('old setup token')
        (self.docs/'original.pdf').write_bytes(b'original')
        self.install()
        self.env['wizard_reader_uninstall_data']='purge-reader-data'
        self.ok('uninstall_init');self.ok('uninstall_callback')
        self.assertEqual(list(self.data.iterdir()),[])
        self.assertEqual((self.docs/'original.pdf').read_bytes(),b'original')
        self.install()
        self.assertTrue((self.data/'bootstrap-password').exists())

    def test_uninstall_blocks_purge_when_the_library_points_inside_application_data(self):
        database=self.data/'reader.sqlite3'
        database.write_bytes(b'originals must be protected')
        (self.data/'uploads').mkdir()
        self.install()
        self.env.update(wizard_reader_uninstall_data='purge-reader-data',
                        wizard_library_root=str(self.data/'uploads'))
        self.assertNotEqual(self.run_script('uninstall_init').returncode,0)
        self.assertEqual(database.read_bytes(),b'originals must be protected')

if __name__=='__main__':unittest.main(verbosity=2)
