import {useState} from 'react';
import {Dialog} from './components';

// The iframe owns original-layout URLs; reflow owns its own temporary blobs.
// The viewer only borrows a URL and never opens a file or changes the page.
export default function EpubImagePreview({src,close}:{src:string;close:()=>void}){
 const [zoom,setZoom]=useState(1);
 const fit=()=>setZoom(1);
 return <Dialog title="原书插图" className="reader-original-preview" onClose={close} dismissOnBackdrop>
  <div className="reader-preview-controls" role="group" aria-label="插图缩放">
   <button aria-label="缩小插图" disabled={zoom<=1} onClick={()=>setZoom(zoom-.5)}>−</button>
   <button className="preview-fit" disabled={zoom===1} onClick={fit}>适应窗口</button>
   <button aria-label="放大插图" disabled={zoom>=4} onClick={()=>setZoom(zoom+.5)}>+</button>
  </div>
  <div className="epub-image-view">
   <img src={src} alt="原书插图" className={zoom>1?'zoomed':''} draggable={false}
    onLoad={({currentTarget:img})=>img.style.setProperty('--image-ratio',String(img.naturalWidth/img.naturalHeight))}
    style={{width:'calc(var(--fit-width) * '+zoom+')'}} onClick={()=>setZoom(zoom===1?2:1)}/>
  </div>
 </Dialog>;
}
