import gzip,hashlib,io,json,sys,tarfile,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from image_identity import image_identities

def sha(data):return 'sha256:'+hashlib.sha256(data).hexdigest()
def fixture(path,classic=False,corrupt=False,arch='amd64',runtime=None):
    tag='nas-reader-local:0.1.2'
    config=json.dumps({'os':'linux','architecture':arch,'rootfs':{'type':'layers','diff_ids':[]},'config':runtime or {}}).encode()
    config_id=sha(config);name=config_id[7:]+'.json' if classic else 'blobs/sha256/'+config_id[7:]
    entries={name:config+b' ' if corrupt else config}
    entries['manifest.json']=json.dumps([{'Config':name,'RepoTags':[tag],'Layers':[]}]).encode()
    manifest_id=None
    if not classic:
        manifest=json.dumps({'schemaVersion':2,'config':{'digest':config_id},'layers':[]}).encode()
        manifest_id=sha(manifest)
        entries['blobs/sha256/'+manifest_id[7:]]=manifest
        entries['index.json']=json.dumps({'schemaVersion':2,'manifests':[{'digest':manifest_id}]}).encode()
    with tarfile.open(path,'w:gz') as t:
        for name,data in entries.items():
            info=tarfile.TarInfo(name);info.size=len(data);t.addfile(info,io.BytesIO(data))
    return tag,manifest_id or config_id,config_id

class ImageIdentityTests(unittest.TestCase):
    def setUp(self):self.tmp=tempfile.TemporaryDirectory();self.path=Path(self.tmp.name)/'image.tar.gz'
    def tearDown(self):self.tmp.cleanup()
    def test_containerd_and_classic_ids_come_from_same_verified_archive(self):
        tag,manifest_id,config_id=fixture(self.path)
        self.assertEqual(set(image_identities(self.path,tag,manifest_id)),{manifest_id,config_id})
    def test_classic_archive_has_a_single_config_identity(self):
        tag,source_id,config_id=fixture(self.path,classic=True)
        self.assertEqual(image_identities(self.path,tag,source_id),[config_id])
    def test_mismatched_metadata_or_image_tag_are_rejected(self):
        tag,source_id,_=fixture(self.path)
        for expected_tag,expected_id in [(tag,'sha256:'+'f'*64),('other:tag',source_id)]:
            with self.assertRaises(ValueError):image_identities(self.path,expected_tag,expected_id)
    def test_corrupt_config_is_rejected(self):
        tag,source_id,_=fixture(self.path,corrupt=True)
        with self.assertRaises(ValueError):image_identities(self.path,tag,source_id)
    def test_wrong_runtime_architecture_is_rejected(self):
        tag,source_id,_=fixture(self.path,arch='arm64')
        with self.assertRaises(ValueError):image_identities(self.path,tag,source_id)
    def test_release_archive_must_start_the_web_server_and_provide_a_healthcheck(self):
        main=['uvicorn','app.main:app','--host','0.0.0.0','--port','8765']
        settings={'Cmd':main,'WorkingDir':'/app/backend'}
        tag,source_id,_=fixture(self.path,runtime=settings)
        with self.assertRaisesRegex(ValueError,'healthcheck'):
            image_identities(self.path,tag,source_id,require_reader_runtime=True)
        settings['Healthcheck']={'Test':['CMD-SHELL',"python -c \"import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/api/health')\""]}
        tag,source_id,_=fixture(self.path,runtime=settings)
        self.assertIn(source_id,image_identities(self.path,tag,source_id,require_reader_runtime=True))
        settings['Cmd']=['python3']
        tag,source_id,_=fixture(self.path,runtime=settings)
        with self.assertRaisesRegex(ValueError,'startup'):
            image_identities(self.path,tag,source_id,require_reader_runtime=True)

if __name__=='__main__':unittest.main(verbosity=2)
