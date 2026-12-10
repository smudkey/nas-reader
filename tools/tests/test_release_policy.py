import io,json,sys,tarfile,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from build_fpk import signing_arguments,package_information,verify_package_mode,check_inputs

class ReleasePolicyTests(unittest.TestCase):
 def setUp(self):self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
 def tearDown(self):self.tmp.cleanup()
 def test_release_is_signed_by_default_and_development_is_explicit(self):
  self.assertEqual(signing_arguments(False,None,None),[])
  self.assertEqual(signing_arguments(True,None,None),['--nosign'])
  self.assertEqual(package_information('1.0.0',True)['signature'],'unsigned')
  self.assertEqual(package_information('1.0.0',False)['channel'],'release')
 def test_registered_id_matches_the_manifest_resources_and_release_metadata(self):
  fnos=Path(__file__).resolve().parents[2]/'packaging/fnos'
  registered='dk-nas-reader'
  fields=dict(line.split('=',1) for line in (fnos/'manifest').read_text(encoding='utf-8').splitlines() if '=' in line)
  privilege=json.loads((fnos/'config/privilege').read_text(encoding='utf-8'))
  resources=json.loads((fnos/'config/resource').read_text(encoding='utf-8'))
  desktop=json.loads((fnos/'app/ui/config').read_text(encoding='utf-8'))
  self.assertEqual(fields['appname'],registered)
  self.assertEqual(fields['display_name'],'NAS 书库')
  self.assertEqual(fields['desktop_applaunchname'],registered+'.main')
  self.assertIn(fields['desktop_applaunchname'],desktop['.url'])
  self.assertEqual((privilege['username'],privilege['groupname']),(registered,registered))
  self.assertEqual(resources['data-share']['shares'][0]['name'],registered+'/documents')
  self.assertEqual(package_information(fields['version'],False)['app_id'],registered)
 def test_incomplete_or_contradictory_credentials_are_rejected(self):
  for args in [(False,self.root/'key',None),(True,self.root/'key',self.root/'crt')]:
   with self.assertRaises(ValueError):signing_arguments(*args)
 def test_explicit_keys_are_passed_by_path_without_being_read_into_metadata(self):
  key=self.root/'developer.key';cert=self.root/'developer.crt';key.write_text('private-do-not-read');cert.write_text('certificate')
  self.assertEqual(signing_arguments(False,key,cert),['--key',str(key.resolve()),'--cert',str(cert.resolve())])
  self.assertNotIn('private-do-not-read',json.dumps(package_information('1.0.0',False)))
 def test_signed_build_rejects_an_unsigned_artifact_instead_of_renaming_it(self):
  p=self.root/'unsigned.fpk'
  with tarfile.open(p,'w') as archive:
   item=tarfile.TarInfo('manifest');item.size=1;archive.addfile(item,io.BytesIO(b'x'))
  verify_package_mode(p,True)
  with self.assertRaises(ValueError):verify_package_mode(p,False)
 def test_signing_metadata_must_be_well_formed_and_complete(self):
  p=self.root/'broken.fpk'
  with tarfile.open(p,'w') as archive:
   for name,data in [('META-INF/signature.json',b'{}'),('META-INF/checksums.json',b'not-json'),('META-INF/developer.crt',b'not-pem')]:
    item=tarfile.TarInfo(name);item.size=len(data);archive.addfile(item,io.BytesIO(data))
  with self.assertRaises(ValueError):verify_package_mode(p,False)
 def test_release_inputs_reject_private_keys_databases_and_qa_harnesses(self):
  for name in ['developer.key','secrets.p12','reader.sqlite3','setup-token.txt','reader-swipe-qa-012.js']:
   folder=self.root/name.replace('.','-');folder.mkdir();(folder/name).write_text('must not ship')
   with self.assertRaises(ValueError,msg=name):check_inputs(folder)
 def test_release_inputs_accept_built_assets_and_public_licenses(self):
  (self.root/'index.html').write_text('<html></html>');(self.root/'LICENSE').write_text('Public dependency license');check_inputs(self.root)

if __name__=='__main__':unittest.main(verbosity=2)
