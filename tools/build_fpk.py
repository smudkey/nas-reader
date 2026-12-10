"""Official fnpack builds: signed by default, explicit development RCs."""
import argparse,hashlib,json,re,shutil,subprocess,tarfile,tempfile
from pathlib import Path
from image_identity import image_identities
ROOT=Path(__file__).resolve().parents[1]
FNOS_APP_ID='dk-nas-reader'
FNOS_IMAGE=f'{FNOS_APP_ID}-local'

def signing_arguments(development,key,cert):
    if development:
        if key or cert:raise ValueError('Development builds cannot use signing credentials.')
        return ['--nosign']
    if bool(key)!=bool(cert):raise ValueError('Provide both --key and --cert, or use certificates already imported into fnpack.')
    if not key:return []
    paths=[Path(key).resolve(),Path(cert).resolve()]
    if any(not p.is_file() for p in paths):raise ValueError('Signing files are missing.')
    if any(p.is_relative_to(ROOT) for p in paths):raise ValueError('Keep signing material outside the application workspace.')
    return ['--key',str(paths[0]),'--cert',str(paths[1])]

def package_information(version,development):
    return {'app_id':FNOS_APP_ID,'version':version,'channel':'candidate' if development else 'release','signature':'unsigned' if development else 'developer-signed'}

def check_inputs(folder):
    for path in Path(folder).rglob('*'):
        if path.is_symlink():raise ValueError('Release inputs cannot contain symlinks: '+str(path))
        name=path.name.lower()
        if name=='__pycache__' or name.endswith('.pyc'):continue
        sensitive=name in ['setup-token.txt','bootstrap-password','.env','id_rsa','id_ed25519'] or name.endswith(('.key','.pem','.p12','.pfx','.sqlite3','.sqlite3-wal','.sqlite3-shm','.db'))
        qa=bool(re.match(r'reader-.*(?:qa|baseline).*\.(?:html|js|json)$',name))
        if sensitive or qa:raise ValueError('Private/runtime/QA file cannot enter the package: '+str(path))

def verify_package_mode(package,development):
    with tarfile.open(package) as archive:
        members={m.name.removeprefix('./'):m for m in archive.getmembers()}
        names=['META-INF/signature.json','META-INF/checksums.json','META-INF/developer.crt']
        if development:
            if any(name in members for name in names):raise ValueError('Unexpected signing metadata in an unsigned build.')
            return
        if any(name not in members or not members[name].isfile() or not 1<=members[name].size<=4*1024*1024 for name in names):raise ValueError('fnpack did not produce complete signing metadata; no release artifact was exported.')
        for name in names[:2]:
            value=json.load(archive.extractfile(members[name]))
            if not isinstance(value,(dict,list)) or not value:raise ValueError('Invalid fnpack signing metadata.')
        certificate=archive.extractfile(members[names[2]]).read()
        if not (certificate.startswith(b'-----BEGIN CERTIFICATE-----') or certificate.startswith(b'0') and len(certificate)>128):raise ValueError('Invalid embedded developer certificate.')

def render_runtime_image(folder,reference):
    """Keep the image checked by the lifecycle and both Compose services in sync."""
    placeholder='__NAS_READER_RUNTIME_IMAGE__'
    if not re.fullmatch(rf'{FNOS_IMAGE}:[0-9]+\.[0-9]+\.[0-9]+',reference):
        raise ValueError('Invalid offline runtime image reference.')
    replacements=[]
    for name,pattern,count in [
        ('lifecycle.sh',r'^READER_IMAGE=(.+)$',1),
        ('docker-compose.yaml',r'^[ \t]*image:[ \t]*(.+)$',2),
    ]:
        path=folder/name
        text=path.read_text(encoding='utf-8')
        if re.findall(pattern,text,flags=re.M)!=[placeholder]*count or text.count(placeholder)!=count:
            raise ValueError(f'{name} must use the runtime image template in all {count} image declarations.')
        replacements.append((path,text.replace(placeholder,reference)))
    for path,text in replacements:
        path.write_text(text,encoding='utf-8',newline='\n')

def stage_inputs(args):
    fields=dict(line.split('=',1) for line in (ROOT/'packaging/fnos/manifest').read_text(encoding='utf-8').splitlines() if '=' in line)
    version=fields['version'].strip()
    if fields.get('appname')!=FNOS_APP_ID:raise ValueError('fnOS manifest does not match the registered package ID.')
    if fields.get('source')!='thirdparty':raise ValueError('The real application source must remain thirdparty.')
    code_version=re.search(r"^VERSION=['\"]([^'\"]+)['\"]",(ROOT/'backend/app/release.py').read_text(encoding='utf-8'),re.M)
    if not code_version or code_version[1]!=version or json.loads((ROOT/'frontend/package.json').read_text(encoding='utf-8'))['version']!=version:raise ValueError('Backend, frontend and fnOS versions must match before release.')
    archive=args.image_archive.resolve();metadata=json.loads(Path(str(archive)+'.json').read_text(encoding='utf-8'))
    if metadata.get('os')!='linux' or metadata.get('architecture')!='amd64' or metadata.get('image')!=f'{FNOS_IMAGE}:{version}':raise ValueError('Offline image architecture/tag does not match the fnOS package.')
    if not re.fullmatch(r'sha256:[0-9a-f]{64}',metadata.get('image_id','')):raise ValueError('Invalid offline image ID.')
    with archive.open('rb') as stream:digest=hashlib.file_digest(stream,'sha256').hexdigest()
    if digest!=metadata.get('sha256'):raise ValueError('Offline image archive checksum mismatch.')
    identities=image_identities(archive,metadata['image'],metadata['image_id'],require_reader_runtime=True)
    frontend=(args.frontend_dist or ROOT/'frontend/dist').resolve()
    if not (frontend/'index.html').is_file():raise ValueError('Build a clean frontend first.')
    for folder in [ROOT/'packaging/fnos',ROOT/'backend/app',frontend]:check_inputs(folder)
    stage=(ROOT/'packaging/build'/FNOS_APP_ID).resolve()
    assert stage.is_relative_to((ROOT/'packaging/build').resolve()) and stage.name==FNOS_APP_ID
    if stage.exists():shutil.rmtree(stage)
    shutil.copytree(ROOT/'packaging/fnos',stage)
    render_runtime_image(stage/'app/docker',metadata['image'])
    shutil.copytree(ROOT/'backend/app',stage/'app/docker/backend/app',ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
    shutil.copy(ROOT/'backend/requirements.txt',stage/'app/docker/backend/requirements.txt')
    # Compose starts the bundled offline image. It already contains the built
    # frontend; a second copy next to the image is not used by fnOS.
    shutil.copyfile(archive,stage/'app/docker/image.tar.gz')
    for name,value in [('image.id',metadata['image_id']),('image.ids','\n'.join(identities)),('image.sha256',digest+'  image.tar.gz')]:
        (stage/'app/docker'/name).write_text(value+'\n',encoding='utf-8',newline='\n')
    (stage/'app/docker/package-info.json').write_text(json.dumps(package_information(version,args.development),indent=2)+'\n',encoding='utf-8',newline='\n')
    for path in [*list((stage/'cmd').iterdir()),*list((stage/'app').rglob('*.sh'))]:
        path.write_text(path.read_text(encoding='utf-8').replace('\r\n','\n'),encoding='utf-8',newline='\n');path.chmod(0o755)
    for folder in ['config','wizard']:
        for path in (stage/folder).iterdir():json.loads(path.read_text(encoding='utf-8'))
    return stage,version

def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fnpack');parser.add_argument('--stage-only',action='store_true');parser.add_argument('--frontend-dist',type=Path);parser.add_argument('--image-archive',type=Path,required=True)
    parser.add_argument('--development',action='store_true',help='Explicit unsigned local release candidate; never a trusted store release.')
    parser.add_argument('--key',type=Path);parser.add_argument('--cert',type=Path);parser.add_argument('--output-dir',type=Path)
    args=parser.parse_args(argv)
    if not args.stage_only and not args.fnpack:parser.error('--fnpack is required unless --stage-only is used')
    signing=signing_arguments(args.development,args.key,args.cert)
    stage,version=stage_inputs(args)
    if args.stage_only:print(stage);return 0
    fnpack=shutil.which(args.fnpack) or str(Path(args.fnpack).resolve())
    with tempfile.TemporaryDirectory(prefix='nas-reader-fpk-') as folder:
        working=Path(folder)/'package';shutil.copytree(stage,working)
        for path in working.rglob('*'):path.chmod(0o755 if path.is_dir() or path.parent==working/'cmd' else 0o644)
        subprocess.run([fnpack,'build','--directory',str(working),*signing],cwd=working,check=True)
        packages=list(working.glob('*.fpk'))
        if len(packages)!=1:raise ValueError('fnpack did not produce exactly one FPK.')
        verify_package_mode(packages[0],args.development)
        output=(args.output_dir or ROOT/'dist').resolve();output.mkdir(parents=True,exist_ok=True)
        suffix='-rc.1-fnos-offline-dev.fpk' if args.development else '-fnos-offline.fpk'
        target=output/(FNOS_APP_ID+'-'+version+suffix);partial=target.with_name(target.name+'.part')
        shutil.copyfile(packages[0],partial);partial.replace(target)
        with target.open('rb') as stream:digest=hashlib.file_digest(stream,'sha256').hexdigest()
        record={**package_information(version,args.development),'package':target.name,'size_bytes':target.stat().st_size,'sha256':digest,'signature_metadata_present':not args.development}
        target.with_suffix(target.suffix+'.json').write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8')
        (output/('SHA256SUMS-'+version+'.txt')).write_text(digest+'  '+target.name+'\n',encoding='utf-8')
        print(target)
    return 0

if __name__=='__main__':
    try:raise SystemExit(main())
    except (ValueError,OSError,subprocess.CalledProcessError) as error:raise SystemExit('Build failed: '+str(error))
