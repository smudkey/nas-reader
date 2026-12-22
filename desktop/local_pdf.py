"""Desktop PDF rendering and OCR adapters. Original files are read-only."""
import math
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import time

import pypdfium2 as pdfium
from pypdf import PdfReader, PdfWriter, Transformation
from app.covers import MAX_SIDE

node = None
pdf_lock = threading.Lock()  # PDFium must not be used concurrently by the cover and scan jobs.


def render(source, number, target, maximum):
    with pdf_lock, pdfium.PdfDocument(str(source)) as pdf:
        page = pdf[number - 1]
        width, height = page.get_size()
        if not all(math.isfinite(n) and n > 0 for n in (width, height)):
            raise ValueError('PDF 页面尺寸无效')
        scale = min(200 / 72, maximum / max(width, height))
        bitmap = page.render(scale=scale)
        try:
            image = bitmap.to_pil().convert('RGB')
            image.save(target, quality=90)
        finally:
            bitmap.close()
            page.close()


def cover(path, page):
    with tempfile.TemporaryDirectory() as temp:
        target = Path(temp) / 'cover.jpg'
        render(path, page, target, MAX_SIDE)
        return target.read_bytes()


def recognize(source, target, pages, small, cancelled):
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        folder = Path(temp)
        for n in pages:
            if cancelled():
                return []
            render(source, n, folder / f'{n}.png', 3000)
        command = [node, str(Path(__file__).with_name('ocr.cjs')), *map(str, pages)]
        with subprocess.Popen(command, cwd=folder, env={**os.environ,'ELECTRON_RUN_AS_NODE':'1'},
                              stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0)) as child:
            deadline = time.monotonic() + 180 * len(pages)
            while child.poll() is None:
                if cancelled():
                    child.kill()
                    return []
                if time.monotonic() > deadline:
                    child.kill()
                    raise RuntimeError('本机文字识别超时')
                time.sleep(.25)
            if child.returncode:
                raise RuntimeError('本机文字识别失败，请检查页面内容和可用内存。')
        results = []
        with PdfReader(source) as original, PdfWriter() as writer:
            if small:
                writer.clone_document_from_reader(original)
            for n in pages:
                leaf = writer.pages[n-1] if small else writer.add_page(original.pages[n-1])
                with PdfReader(folder / f'{n}.pdf') as overlay:
                    layer = overlay.pages[0]
                    box = leaf.cropbox
                    w, h = float(box.width), float(box.height)
                    rot = leaf.rotation % 360
                    dw, dh = (h,w) if rot in (90,270) else (w,h)
                    dx, dy = {0:(0,0),90:(w,0),180:(w,h),270:(0,h)}[rot]
                    transform = Transformation().scale(dw/float(layer.mediabox.width),dh/float(layer.mediabox.height))
                    leaf.merge_transformed_page(layer, transform.rotate(rot).translate(float(box.left)+dx,float(box.bottom)+dy))
                results.append((n,f'原第 {n} 页',(folder / f'{n}.txt').read_text('utf8')))
            writer.write(target)
        return results
