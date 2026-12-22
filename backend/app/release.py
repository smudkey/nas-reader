"""Conservative package build information; fnOS validates signing and trust."""
import json
import os
from pathlib import Path

VERSION='1.3.3'
AUTHOR='Dong Kuifeng'
FNOS_APP_ID='dk-nas-reader'
DESKTOP=os.getenv('READER_DESKTOP')=='1'
PRODUCT_NAME='书香纳馆' if DESKTOP else 'NAS 书库'
EXPORT_PREFIX='Shuxiang' if DESKTOP else 'nas-reader'

def runtime_app_id():
    if DESKTOP:return 'com.dongkuifeng.shuxiang'
    return FNOS_APP_ID if os.getenv('READER_FNOS_APP_ID')==FNOS_APP_ID else 'nas-reader'

def information():
    app_id=runtime_app_id()
    result={'name':PRODUCT_NAME,'app_id':app_id,'version':VERSION,'author':AUTHOR,'channel':'candidate','signature':'unverified'}
    path=Path(os.getenv('READER_PACKAGE_INFO',f'/run/{app_id}/package-info.json'))
    try:
        if not path.is_file() or path.stat().st_size>8192:return result
        data=json.loads(path.read_text(encoding='utf-8'))
        valid=isinstance(data,dict) and data.get('app_id')==app_id and data.get('version')==VERSION
        pair=(data.get('channel'),data.get('signature')) if isinstance(data,dict) else None
        if valid and pair in [('candidate','unsigned'),('release','developer-signed')]:
            result.update(channel=data['channel'],signature=data['signature'])
    except (OSError,ValueError,TypeError):pass
    return result
