import { escapeHtml } from './text';

export function uploadPage(name: string, part: number, max: number): string {
  return `<!doctype html>
<html lang="el"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Ανέβασμα αρχείου · Κυψέλη</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:640px;margin:48px auto;padding:0 20px;color:#1d2327;line-height:1.5}
h1{font-size:1.5rem;margin:0 0 4px}.muted{color:#646970}
.drop{margin:24px 0;border:2px dashed #b0b5ba;border-radius:12px;padding:40px 20px;text-align:center;cursor:pointer}
.drop.over{border-color:#2271b1;background:#f0f6fc}
progress{width:100%;height:10px}
.done{background:#f0f6fc;border-radius:10px;padding:16px;margin-top:16px}
code{display:block;word-break:break-all;background:#fff;border:1px solid #dcdcde;border-radius:6px;padding:10px;margin:8px 0;font-size:.95rem}
button{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #2271b1;background:#2271b1;color:#fff;cursor:pointer}
.err{color:#b32d2e}
</style></head><body>
<h1>Ανέβασμα αρχείου</h1>
<p class="muted">${escapeHtml(name)} · PDF ή εικόνα, έως ${Math.round(max / 1048576)} MB</p>
<label class="drop" id="drop"><input type="file" id="file" hidden>
<strong>Επιλέξτε ή σύρετε εδώ ένα αρχείο</strong></label>
<progress id="bar" value="0" max="1" hidden></progress>
<p id="msg"></p>
<div id="out"></div>
<script>
const PART=${part},MAX=${max};
const drop=document.getElementById('drop'),input=document.getElementById('file'),bar=document.getElementById('bar'),msg=document.getElementById('msg'),out=document.getElementById('out');
drop.ondragover=e=>{e.preventDefault();drop.classList.add('over')};
drop.ondragleave=()=>drop.classList.remove('over');
drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');if(e.dataTransfer.files[0])send(e.dataTransfer.files[0])};
input.onchange=()=>input.files[0]&&send(input.files[0]);
const base=location.pathname.replace(/\\/$/,'');
async function post(url,body){const r=await fetch(url,{method:'POST',body});const j=await r.json().catch(()=>({error:'HTTP '+r.status}));if(!r.ok)throw new Error(j.error||('HTTP '+r.status));return j}
async function send(f){
  msg.className='';out.innerHTML='';
  if(f.size>MAX){msg.className='err';msg.textContent='Το αρχείο είναι μεγαλύτερο από '+Math.round(MAX/1048576)+' MB.';return}
  const id=crypto.randomUUID(),parts=Math.max(1,Math.ceil(f.size/PART));
  bar.hidden=false;bar.max=parts+1;bar.value=0;msg.textContent='Ανέβασμα: '+f.name;
  try{
    for(let n=0;n<parts;n++){await post(base+'/part?id='+id+'&n='+n,f.slice(n*PART,(n+1)*PART));bar.value=n+1}
    msg.textContent='Αποθήκευση…';
    const r=await post(base+'/finish?id='+id+'&parts='+parts+'&name='+encodeURIComponent(f.name));
    bar.value=parts+1;msg.textContent='';
    out.innerHTML='<div class="done"><strong>Έτοιμο.</strong> Δώστε στο Claude αυτή τη διαδρομή:<code id="p"></code><button id="c">Αντιγραφή</button> <span class="muted">Το αρχείο θα είναι διαθέσιμο στο site σε περίπου 2 λεπτά.</span></div>';
    document.getElementById('p').textContent=r.path;
    document.getElementById('c').onclick=()=>navigator.clipboard.writeText(r.path);
  }catch(e){bar.hidden=true;msg.className='err';msg.textContent='Σφάλμα: '+e.message}
}
</script></body></html>`;
}
