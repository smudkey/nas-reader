"""Derive Docker classic/config and containerd/manifest IDs from saved bytes."""
import hashlib,json,re,tarfile

def _digest(data):return 'sha256:'+hashlib.sha256(data).hexdigest()

def _check_reader_runtime(config):
    settings=config.get('config') or {}
    startup=['uvicorn','app.main:app','--host','0.0.0.0','--port','8765']
    if settings.get('Cmd')!=startup or settings.get('Entrypoint') or settings.get('WorkingDir')!='/app/backend':
        raise ValueError('Saved runtime startup must run the NAS Reader web service on port 8765.')
    health=(settings.get('Healthcheck') or {}).get('Test') or []
    if (len(health)<2 or health[0] not in ('CMD','CMD-SHELL') or
            'http://127.0.0.1:8765/api/health' not in ' '.join(health)):
        raise ValueError('Saved runtime must include the NAS Reader web healthcheck.')

def image_identities(archive,tag,source_id,*,require_reader_runtime=False):
    # Configs and manifests are small; never extract or retain filesystem layers.
    small={}
    with tarfile.open(archive,mode='r|gz') as stream:
        for member in stream:
            if member.isfile() and member.size<=1024*1024:
                small[member.name.removeprefix('./')]=stream.extractfile(member).read()
    entries=json.loads(small.get('manifest.json',b'[]'))
    matches=[entry for entry in entries if tag in entry.get('RepoTags',[])]
    if len(matches)!=1:raise ValueError('Saved runtime must contain exactly one matching tagged image.')
    config_path=matches[0]['Config'].removeprefix('./')
    config_bytes=small.get(config_path)
    if config_bytes is None:raise ValueError('Missing runtime config blob.')
    config_id=_digest(config_bytes)
    filename=config_path.rsplit('/',1)[-1].removesuffix('.json')
    if config_id!='sha256:'+filename:raise ValueError('Runtime config digest does not match saved bytes.')
    config=json.loads(config_bytes)
    if config.get('os')!='linux' or config.get('architecture')!='amd64':raise ValueError('Runtime must be linux/amd64.')
    if require_reader_runtime:_check_reader_runtime(config)
    identities={config_id}
    index=json.loads(small.get('index.json',b'{}'))
    for descriptor in index.get('manifests',[]):
        digest=descriptor.get('digest','')
        if not re.fullmatch(r'sha256:[0-9a-f]{64}',digest):continue
        data=small.get('blobs/sha256/'+digest[7:])
        if data is None or _digest(data)!=digest:raise ValueError('Runtime manifest digest does not match saved bytes.')
        manifest=json.loads(data)
        if manifest.get('config',{}).get('digest')==config_id:identities.add(digest)
    if source_id not in identities:raise ValueError('Source image ID is not a config/manifest identity of this archive.')
    return sorted(identities)
