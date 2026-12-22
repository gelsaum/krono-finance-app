// Run against a local build with synthetic data only. No requests reach production.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdir } from 'node:fs/promises';

const sizes = [[320,568],[360,800],[384,768],[390,844],[412,915],[430,932],[667,375]];
const issues = [];
const server = await preview({configFile:false,preview:{host:'127.0.0.1',port:0,open:false}});
let browser;
try {
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
  const page = await browser.newPage({isMobile:true,hasTouch:true,serviceWorkers:'block',locale:'pt-BR',viewport:{width:390,height:844}});
  page.setDefaultTimeout(6000);
  page.on('pageerror', e=>issues.push(e.message));
  const url = server.resolvedUrls.local[0];
  await page.route('**/*', route=>route.request().url().startsWith(url) ? route.continue() : route.abort());
  await page.goto(url);
  await page.waitForFunction(()=>window.app?.localSync);
  await page.addStyleTag({content:'* {transition:none!important; animation:none!important; scroll-behavior:auto!important}'});
  async function audit(label,selector){
    const sheet=page.locator(selector);
    await sheet.waitFor({state:'visible'});
    for(const [width,height] of sizes) {
      await page.setViewportSize({width,height});
      const errors=await sheet.evaluate(async root=>{
        await document.fonts.ready;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const problems=new Set();
        const controls=root.querySelectorAll('button, input, select, textarea, summary, label.btn-secondary');
        if(root.scrollWidth>root.clientWidth+1) problems.add('rolagem horizontal');
        let checked=0;
        for(const node of controls) {
          if(!node.getClientRects().length || getComputedStyle(node).visibility==='hidden') continue;
          checked++;
          const name=node.id || node.textContent.trim().slice(0,35) || node.className;
          node.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
          const box=node.getBoundingClientRect();
          if(box.left < -1 || box.right>document.documentElement.clientWidth+1 ||
             box.top < -1 || box.bottom>innerHeight+1) problems.add(name+' fora da tela');
          for(let parent=node.parentElement;parent;parent=parent.parentElement){
            const bounds=parent.getBoundingClientRect();
            if(parent.matches('.bottom-sheet,.settings-section-card,.sync-vault-card,.form-row,.form-group,.google-user-badge,.settings-subcard,form,.form-subcard')) {
              const css=getComputedStyle(parent);
              if(box.left<bounds.left+parseFloat(css.paddingLeft)-1 || box.right>bounds.right-parseFloat(css.paddingRight)+1)
                problems.add(name+' ultrapassa '+(parent.id||parent.classList[0]));
            }
            if(parent===root) break;
          }
          if(node.matches('button,summary') && (node.scrollWidth>node.clientWidth+1 || node.scrollHeight>node.clientHeight+1))
            problems.add(name+' com texto cortado');
          const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
          if(!node.disabled && !node.contains(hit)) problems.add(name+' encoberto');
        }
        if(!checked) problems.add('sem controles visíveis');
        return [...problems];
      });
      if(errors.length){
        const key=label+'-'+width+'x'+height;
        issues.push(key+': '+errors.join(', '));
        await mkdir('layout-failures',{recursive:true});
        await page.screenshot({path:'layout-failures/'+key+'.png'});
      }
    }
    console.log(label, sizes.length+' telas avaliadas');
    await page.evaluate(()=>window.app.modals.closeAll());
    await page.waitForSelector('#modal-backdrop.active',{state:'detached'});
    await page.setViewportSize({width:390,height:844});
  }
  await page.evaluate(()=>app.localSync.ready);
  if(await page.locator('.starter[open]').count())await page.click('.starter .hub-text');
  await page.click('[data-tab="vaults"]');
  await page.click('#btn-quick-add-bank');
  await page.selectOption('#new-acc-type','CREDIT_CARD');
  await page.selectOption('#new-acc-currency','BRL');
  await page.waitForSelector('#new-acc-limit');
  await audit('cartao','#add-account-sheet');
  await page.click('[data-tab="payables"]');
  await page.click('[data-plan="sub"]');
  await page.click('#btn-add-subscription');
  await page.click('#sub-split summary');
  await audit('assinatura','#subscription-form-sheet');
  await page.click('[data-plan="bills"]');
  await page.click('#btn-add-payable');
  await audit('parcelas','#add-payable-sheet');
  await page.click('[data-payables-mode="receivables"]');
  await page.click('#btn-add-receivable');
  await audit('receber','#add-receivable-sheet');
  await page.click('#hub-open');
  await page.click('[data-hub=settings]');
  await page.evaluate(()=>{
    Object.assign(window.app.localSync,{serverMode:'multi',enabled:true,googleEnabled:true,
      vaultKey:'krono_demo_layout_only',googleUser:{picture:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',name:'Pessoa com um nome bastante comprido',email:'usuario.conta.muito.comprida@example.org'}});
    window.app.maintenance.renderReminder();
  });
  await page.waitForSelector('#sync-google-logout-btn');
  await audit('configuracoes','#settings-sheet');
  const address='usuario.conta.muito.comprida@example.org';
  await page.route('**/api/auth/spaces',route=>route.fulfill({json:{
    sub:'demo',email:address,invites:[{id:'invite',member:'demo',owner:address,name:'Família'}],
    spaces:[{id:'primary',home:true,name:'Ateliê com um nome bastante comprido',role:'owner',owner:address,
      members:[{id:'guest',email:address,active:true}]}]
  }}));
  await page.click('#spaces-open');
  await page.waitForSelector('[data-space=manage]');
  await audit('espacos','#spaces-dialog');
  await page.click('[data-space=manage]');
  await audit('membros','#spaces-dialog');
  await page.locator('#spaces-dialog header button').click();
  await audit('cabecalho','.top-header');
  if(issues.length) throw Error(issues.join('\n'));
} finally {
  await browser?.close();
  await server.close();
}
