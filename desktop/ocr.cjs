// Run the packaged Chinese and English recognizer locally, without a network or language downloads.
const fs = require('node:fs');
const path = require('node:path');
const create = require('./ocr/tesseract-core-lstm.wasm.js');
async function run(){
  const engine = await create();
  for (const language of ['chi_sim','eng']) {
    const file = language + '.traineddata';
    engine.FS.writeFile('/'+file,fs.readFileSync(path.join(__dirname,'ocr',file)));
  }
  const api = new engine.TessBaseAPI();
  if (api.Init(null,'chi_sim+eng',1,null)!==0) throw new Error('OCR initialization failed');
  api.SetVariable('user_defined_dpi','200');
  for(const name of process.argv.slice(2)){
    engine.FS.writeFile('/input',fs.readFileSync(name+'.png'));
    if(api.SetImageFile(1,0)===1 || api.Recognize(null)!==0) throw new Error('OCR failed');
    fs.writeFileSync(name+'.txt',api.GetUTF8Text());
    const renderer=new engine.TessPDFRenderer('layer','/',true);
    renderer.BeginDocument('OCR');
    renderer.AddImage(api);
    renderer.EndDocument();
    fs.writeFileSync(name+'.pdf',engine.FS.readFile('/layer.pdf'));
    engine.FS.unlink('/layer.pdf');
    api.Clear();
  }
  api.End();
}
run().catch(error=>{console.error(error.message);process.exitCode=1;});
