// Run with Vite running. Install Playwright outside the repo if necessary and
// point NODE_PATH to that installation's node_modules. No browser UI state used.
import {createRequire} from 'node:module';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
const {chromium}=createRequire(import.meta.url)('playwright');
const output=fileURLToPath(new URL('./',import.meta.url));
const label=process.argv[2]??'after';
const browser=await chromium.launch({headless:true,...(process.env.TIGER_QA_BROWSER?{executablePath:process.env.TIGER_QA_BROWSER}:{channel:'msedge'})});
try{
  const page=await browser.newPage({viewport:{width:1344,height:1848},deviceScaleFactor:1});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`${process.env.TIGER_QA_URL??'http://127.0.0.1:3000'}/docs/references/tiger/compare.html`);
  await page.waitForFunction(()=>Object.keys(window.tigerQA??{}).length===4);
  await page.locator('#reference').evaluate(img=>img.decode());
  await page.waitForFunction(()=>Object.values(window.tigerQA).every(view=>{
    const nodes=view.measure();
    return nodes['left-continuous-track'] && nodes['right-continuous-track']
      && nodes['front-armored-plate'] && nodes['rear-stowage-bin'] && nodes['muzzle-brake-baffle-2'];
  }));
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:`${output}${label}.png`});
  const bounds=await page.evaluate(()=>window.tigerQA.front.measure());
  fs.writeFileSync(`${output}${label}-bounds.json`,JSON.stringify(bounds,null,2)+'\n');
  await page.locator('#reference').evaluate(el=>el.remove());
  await page.screenshot({path:`${output}${label}-model.png`});
  if(errors.length)throw Error(errors.join('\n'));
  console.log(`Captured four production-renderer orthographic views; ${Object.keys(bounds).length} measured parts; no browser exceptions.`);
}finally{await browser.close();}
