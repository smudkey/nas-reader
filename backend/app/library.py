import hashlib,json,zipfile,posixpath,re,stat
from pathlib import Path
from .release import DESKTOP
from functools import lru_cache
from xml.etree import ElementTree as ET
from pypdf import PdfReader
from bs4 import BeautifulSoup
from charset_normalizer import from_bytes
from .storage import uid,now
from .background_io import verified_bytes
from .wishlist import edition_key,reconcile_wishlist,source_isbn

SUPPORTED={'.pdf','.epub','.txt','.md','.markdown','.zip'}

def sha(path):
    h=hashlib.sha256()
    with path.open('rb') as f:
        while data:=f.read(1024*1024):
            h.update(data)
            verified_bytes(len(data))
    return h.hexdigest()


class VersionFileError(Exception):
    def __init__(self,status,detail):
        super().__init__(detail);self.status=status;self.detail=detail


class DigestMismatch(ValueError):
    pass


class SourceChangedError(ValueError):
    pass


def scan_signature(path):
    """A scan hint, never a substitute for checking hashes when serving files."""
    try:
        canonical=path.resolve()
    except RuntimeError as error:
        raise SourceChangedError('扫描过程中原文件位置发生变化') from error
    if canonical != path:
        raise SourceChangedError('扫描过程中原文件位置发生变化')
    info=path.lstat()
    if not stat.S_ISREG(info.st_mode):
        raise SourceChangedError('扫描项目已不再是普通文件')
    return (info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns,info.st_ctime_ns)


@lru_cache(maxsize=256)
def _verified_hash(path,signature):
    # Reuse verification for PDF range requests; replacing/remounting a file
    # changes the device/inode, size, mtime or ctime and invalidates this key.
    return sha(Path(path))


def _source_error(error):
    if isinstance(error, PermissionError):
        return VersionFileError(403, '没有原书读取权限，请检查文件夹权限。' if DESKTOP else
                                '没有原书读取权限，请检查飞牛授权目录及子目录的读取权限。')
    if isinstance(error, (FileNotFoundError, NotADirectoryError)):
        return VersionFileError(404, '原文件已移动或磁盘未连接，请检查文件夹并重新扫描。' if DESKTOP else
                                '原路径找不到文件。请检查文档根目录，重新扫描所在目录或重新上传同一原件。')
    return VersionFileError(404, '原文件暂不可用，请检查磁盘连接和文件夹权限。' if DESKTOP else
                            '原文件暂不可访问，请检查 NAS 挂载与目录权限。')


def _source_file(store,version,roots):
    source=Path(version['path']).resolve()
    bounds=[Path(r).resolve() for r in roots]+[(store.root/'uploads').resolve()]
    if not any(source.is_relative_to(r) for r in bounds):
        raise VersionFileError(403,'原文件不在已选文件夹内，请重新选择并扫描。阅读记录与笔记已保留。' if DESKTOP else '原文件不在当前授权目录；请挂载原文档目录或重新扫描。原有记录与笔记已保留。')
    try:
        info=source.stat()
        if not stat.S_ISREG(info.st_mode):raise FileNotFoundError()
    except (OSError,ValueError) as e:
        raise _source_error(e) from e
    return source,info


def check_indexed_source(store,version,roots):
    # This is only an availability hint for text already stored in pages.
    # Never use it to serve source bytes: those require version_file's hash.
    if version.get('derived'):
        derived=Path(version['derived']).resolve()
        if derived.is_relative_to((store.root/'derived').resolve()) and derived.is_file():return
    _source_file(store,version,roots)


def version_file(store,version,roots,prefer_derived=True,*,max_size=None):
    cache_root=(store.root/'derived').resolve()
    if prefer_derived and version.get('derived'):
        derived=Path(version['derived']).resolve()
        if derived.is_relative_to(cache_root) and derived.is_file():return derived
    source,info=_source_file(store,version,roots)
    if max_size is not None and info.st_size>max_size:
        raise VersionFileError(413,'原文件过大，无法生成封面')
    try:
        signature=(info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns,info.st_ctime_ns)
        digest=_verified_hash(str(source),signature)
        after=source.stat()
        stable=signature==(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns)
    except (OSError,ValueError) as e:
        raise _source_error(e) from e
    if not stable or digest!=version['hash']:
        store.run('UPDATE versions SET available=0 WHERE id=?',(version['id'],))
        raise VersionFileError(409,'此路径的文件内容已改变，请重新扫描目录。旧版记录与笔记已保留，不会关联到替换后的文件。')
    return source

def markdown_parts(source):
    """Keep headings inside fences literal and preserve continuous table rows.
    Counts match the local reader's Unicode scalar count, including non-BMP text.
    """
    start = 0
    fence = None
    previous_row = False
    for m in re.finditer(r'[^\n]*\n|[^\n]+$', source):
        line = m[0].rstrip('\r\n')
        boundary = m.start()
        marker = re.match(r'^ {0,3}(\x60{3,}|~{3,})(.*)$', line)
        row = '|' in line and not fence
        if boundary > start and not fence and (
                re.match(r'^(?:第[一二三四五六七八九十百\d]+[章节部]|#{1,3}[\t ])', line)
                or boundary-start >= 24000 and line.strip() and not (row and previous_row)):
            yield source[start:boundary]
            start = boundary
        if marker:
            if not fence:
                fence = marker[1]
            elif marker[1].startswith(fence) and not marker[2].strip():
                fence = None
        previous_row = row
    if start < len(source):
        yield source[start:]


def extract(path,fmt):
    meta={};sections=[]
    if fmt=='pdf':
        pdf=PdfReader(path)
        if pdf.is_encrypted and not pdf.decrypt(''):raise ValueError('PDF 已加密，无法提取文字')
        m=pdf.metadata or {}
        meta={'title':str(m.get('/Title','')).strip(),'author':str(m.get('/Author','')).strip()}
        meta['isbn']=source_isbn(m.get('/ISBN'))
        meta['subject']=' '.join(str(m.get(k,'')) for k in ('/Subject','/Keywords'))
        for i,p in enumerate(pdf.pages):sections.append({'n':i,'title':f'原第 {i+1} 页','text':p.extract_text() or ''})
    elif fmt=='epub':
        with zipfile.ZipFile(path) as z:
            if sum(i.file_size for i in z.infolist())>400*1024*1024:raise ValueError('EPUB 解压体积超过限制')
            container=ET.fromstring(z.read('META-INF/container.xml'))
            opf=next(e.attrib['full-path'] for e in container.iter() if e.tag.endswith('rootfile'))
            root=ET.fromstring(z.read(opf));base=posixpath.dirname(opf)
            for name,key in [('title','title'),('creator','author'),('publisher','publisher'),('date','year')]:
                values=[e.text for e in root.iter() if e.tag.endswith('}'+name) and e.text]
                if values:meta[key]='、'.join(values)
            for key in ('subject','description'):
                meta[key]=' '.join(e.text for e in root.iter() if e.tag.endswith('}'+key) and e.text)
            isbn_codes={code for e in root.iter() if e.tag.endswith('}identifier') and (code:=source_isbn(e.text))}
            if isbn_codes and len({edition_key(code) for code in isbn_codes})==1:
                meta['isbn']=edition_key(next(iter(isbn_codes)))
            entries={e.attrib['id']:e.attrib.get('href','') for e in root.iter() if e.tag.endswith('}item')}
            for e in root.iter():
                if e.tag.endswith('}itemref'):
                    name=posixpath.normpath(posixpath.join(base,entries.get(e.attrib['idref'],'')))
                    soup=BeautifulSoup(z.read(name),'html.parser')
                    for el in soup(['script','style','iframe','object']):el.decompose()
                    heading=soup.find(['h1','h2','title']);content=soup.get_text('\n',strip=True)
                    sections.append({'n':len(sections),'title':heading.get_text(strip=True) if heading else f'第 {len(sections)+1} 节','text':content})
    else:
        raw=path.read_bytes()
        try:content=raw.decode('utf-8-sig')
        except UnicodeDecodeError:
            match=from_bytes(raw).best();content=str(match) if match else raw.decode('gb18030',errors='replace')
        if fmt in ('md','markdown'):
            chunks=markdown_parts(content)
        else:
            parts=re.split(r'(?m)(?=^(?:第[一二三四五六七八九十百\d]+[章节部]|#{1,3} ))',content)
            chunks=(part[i:i+24000] for part in parts if part.strip() for i in range(0,len(part),24000))
        for chunk in chunks:
            if chunk and (fmt=='txt' or chunk.strip()):
                sections.append({'n':len(sections),'title':chunk.splitlines()[0][:64] or '正文','text':chunk})
    return meta,sections

def rebuild_missing_pages(store, version, source):
    """Populate a restored version from a verified file without overwriting OCR."""
    vid = version['id']
    if store.one('SELECT 1 FROM pages WHERE version_id=? LIMIT 1', (vid,)):
        return
    _, sections = extract(source, version['format'])
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        if db.execute('SELECT 1 FROM pages WHERE version_id=? LIMIT 1', (vid,)).fetchone():
            return
        db.executemany('INSERT INTO pages VALUES(?,?,?,?)',
                       ((vid, s['n'], s['title'], s['text']) for s in sections))
        db.execute("UPDATE versions SET text_pages=?,error='' WHERE id=?",
                   (sum(bool(s['text'].strip()) for s in sections), vid))
        db.execute('DELETE FROM layouts WHERE version_id=?', (vid,))


def import_file(store,path,roots=None,*,parent_id=None,original_name=None,report=False,expected_signature=None,force_hash=False,expected_digest=None):
    path=Path(path) if expected_signature is not None else Path(path).resolve()
    ext=path.suffix.lower()
    def require_stable():
        if expected_signature is not None and scan_signature(path)!=expected_signature:
            raise SourceChangedError('文件正在写入或已被替换，请稍后重新扫描')
    require_stable()
    if ext not in SUPPORTED:return None
    original=Path(original_name.replace(chr(92),'/')).name if original_name else ''
    # Share a verified digest with the cover and layout readers only for
    # this exact path + file identity. Full scans always read the bytes.
    signature=expected_signature or scan_signature(path)
    digest=sha(path) if force_hash else _verified_hash(str(path),signature)
    if scan_signature(path)!=signature:
        raise SourceChangedError('文件正在写入或已被替换，请稍后重新扫描')
    if expected_digest is not None and digest!=expected_digest:
        raise DigestMismatch('文件校验失败，请重试同步')
    def reuse(existing):
        old=Path(existing['path'])
        bounds=None if roots is None else [Path(r).resolve() for r in roots]+[(store.root/'uploads').resolve()]
        try:valid=(bounds is None or any(old.resolve().is_relative_to(r) for r in bounds)) and old.is_file() and (old==path or sha(old)==digest)
        except OSError:valid=False
        require_stable()
        with store.db() as d:
            d.execute('UPDATE versions SET available=0 WHERE path=? AND hash<>?',(str(path),digest))
            d.execute('UPDATE versions SET path=?,available=1 WHERE id=?',(str(old if valid else path),existing['id']))
            if original:
                d.execute('INSERT OR IGNORE INTO source_names VALUES(?,?)',(existing['id'],original))
            if parent_id is None and not existing['available'] and existing['book_id']:reconcile_wishlist(d)
        if existing['book_id'] and not store.one('SELECT 1 FROM pages WHERE version_id=? LIMIT 1', (existing['id'],)):
            from .structure import queue_layout
            if existing['format'] in ('txt', 'md', 'markdown'):
                rebuild_missing_pages(store, existing, path)
            queue_layout(store, existing, parent_id=parent_id)
        outcome='failed' if report and existing['error'] and (existing['format'] in ('epub','pdf') and existing['pages']==0 and not existing['text_pages']) else (
            'unchanged' if valid and existing['available'] else 'relinked')
        return (existing['book_id'],outcome,existing['id']) if report else existing['book_id']
    existing=store.one('SELECT * FROM versions WHERE hash=?',(digest,))
    if existing:
        return reuse(existing)
    fmt=ext.lstrip('.');bid=None if fmt=='zip' else uid();vid=uid();meta={};sections=[];error=''
    if fmt!='zip':
        try:meta,sections=extract(path,fmt)
        except Exception as e:error=str(e)[:600]
    stem=Path(original).stem.strip()[:240] if original else path.stem
    if bid:
        from .auto_topic import classify, evidence
        from .topics import names
        signals=evidence(stem,meta,sections)
    cover=None
    if fmt in ('pdf','epub'):
        # Render outside SQLite, then commit the thumbnail with the book so the
        # first catalog response never depends on when the background worker runs.
        from .covers import generate_automatic_cover
        cover_roots=roots if roots is not None else (path.parent,)
        cover=generate_automatic_cover(store,cover_roots,{'id':vid,'hash':digest,'path':str(path),'format':fmt})
    require_stable()
    with store.db() as d:
        d.execute('BEGIN IMMEDIATE')
        # Upload and the scan worker can finish hashing the same file at the
        # same time. Only one creates a version and its associated metadata.
        concurrent=d.execute('SELECT * FROM versions WHERE hash=?',(digest,)).fetchone()
        if not concurrent:
            d.execute('UPDATE versions SET available=0 WHERE path=? AND hash<>?',(str(path),digest))
            if bid:
                year=str(meta.get('year',''))[:4];year=int(year) if year.isdigit() else None
                # Only first insertion classifies; a rescan must preserve even a manual reset to 待分类.
                topic=classify(names(d),signals)
                d.execute('INSERT INTO books(id,title,author,publisher,year,isbn,topic,created,updated) VALUES(?,?,?,?,?,?,?,?,?)',(bid,meta.get('title') or stem or path.stem,meta.get('author',''),meta.get('publisher',''),year,meta.get('isbn',''),topic,now(),now()))
            d.execute('INSERT INTO versions(id,book_id,hash,path,format,pages,text_pages,error,created) VALUES(?,?,?,?,?,?,?,?,?)',(vid,bid,digest,str(path),fmt,len(sections) if fmt=='pdf' else 0,sum(bool(s['text'].strip()) for s in sections),error,now()))
            if bid and not topic and fmt=='pdf' and not error and any(not s['text'].strip() for s in sections):
                d.execute('INSERT INTO pending_topics VALUES(?,?,?)',(vid,signals[0],signals[1]))
            if original:d.execute('INSERT INTO source_names VALUES(?,?)',(vid,original))
            if cover is not None:
                d.execute('INSERT INTO automatic_covers(version_id,revision,jpeg,retry_after) VALUES(?,?,?,?)',(vid,*cover))
            d.executemany('INSERT INTO pages VALUES(?,?,?,?)',[(vid,s['n'],s['title'],s['text']) for s in sections])
            if bid and not error and parent_id is None:reconcile_wishlist(d)
    if concurrent:
        return reuse(concurrent)
    # Source typography is optional derived metadata. Keep import's canonical
    # text stable and perform the extra PDF/EPUB parsing in the serial worker.
    if bid and not error:
        from .structure import queue_layout
        queue_layout(store,{'id':vid,'hash':digest,'format':fmt},parent_id=parent_id)
    return (bid,'failed' if error else 'added',vid) if report else bid
