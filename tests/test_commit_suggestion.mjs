import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const context=vm.createContext({JSON,Object,String,Boolean,Number,Math,Map,Error});
const source=fs.readFileSync(new URL('../mods/prodsovet/commit-suggestion.js',import.meta.url),'utf8');
const module=new vm.SourceTextModule(source,{context});await module.link(()=>{});await module.evaluate();
const {CommitSuggestion,changesShown}=module.namespace;
let n=0;
async function test(name,fn){await fn();console.log(`ok ${++n} - ${name}`)}
const snap=(fingerprint='one')=>({fingerprint,text:'diff',empty:false,conflict:false});
const noop=()=>{};
await test('unchanged diff reuses one generated subject',async()=>{
 let generations=0;const s=new CommitSuggestion(async mode=>mode==='snapshot'?snap():{message:`Fix root ${++generations}`});
 await s.update('/repo','en',()=>true,noop);await s.update('/repo','en',()=>true,noop);
 assert.equal(generations,1);assert.equal(s.value,'Fix root 1');
});
await test('diff changed during generation discards stale result',async()=>{
 let reads=0;const s=new CommitSuggestion(async mode=>mode==='snapshot'?snap(++reads===1?'one':'two'):{message:'Outdated'});
 await s.update('/repo','en',()=>true,noop);assert.equal(s.value,'');assert.equal(s.fingerprint,null);
});
await test('late result cannot leak across spaces',async()=>{
 let finish;const pending=new Promise(r=>finish=r);const s=new CommitSuggestion(async mode=>mode==='snapshot'?snap():pending);
 const task=s.update('/old','en',()=>true,noop);await Promise.resolve();s.reset();finish({message:'Old repo'});await task;
 assert.equal(s.value,'');assert.equal(s.busy,false);
});
await test('no generation for empty or conflicting trees',async()=>{
 for(const flag of ['empty','conflict']){let generations=0;const s=new CommitSuggestion(async mode=>mode==='snapshot'?{...snap(),[flag]:true}:++generations);
 await s.update('/repo','en',()=>true,noop);assert.equal(generations,0);assert.equal(s.value,'');}
});
await test('failed generation is not retried every refresh',async()=>{
 let count=0;const s=new CommitSuggestion(async mode=>{if(mode==='snapshot')return snap();count++;throw Error('login');});
 await s.update('/repo','en',()=>true,noop);await s.update('/repo','en',()=>true,noop);
 assert.equal(count,1);assert.equal(s.error,'login');s.tried=null;await s.update('/repo','en',()=>true,noop);assert.equal(count,2);
});
// Exercise the real panel handlers with a native-host shim; no Git writes.
const elements=new Map();let spin=0;
function element(){const state={};let proxy;proxy=new Proxy(state,{get:(o,k)=>k==='then'?undefined:(...a)=>{
 if(k==='id'){o.id=a[0];elements.set(a[0],o);}if(k==='on_key_down')o.key=a[0];if(k==='on_click')o.click=a[0];if(k==='spin')spin=a[0];
 if(k==='when'&&a[0])a[1](proxy);return proxy;
 }});return proxy;}
const input=()=>({text:'',events:{},value(){return this.text},set_value(v){this.text=v},on(k,fn){this.events[k]=fn},focus(){},set_loading(){}});
let activeDir='/repo', git=async()=>{throw Error('Unexpected exec')};
const host={spaces:()=>[{active:true,folder:'/repo',machine:activeDir==='/remote'?'server':null}],panes:()=>[],focused:()=>({cwd:activeDir}),exec:(...args)=>git(...args),readTextFile:noop,watchFolder:noop,theme:()=>({}),settings:()=>({}),appHome:()=>'/app',layout:()=>shownLayout,window:()=>({active:true})};
let shownLayout={id:'root',children:[{id:'panel',children:[{id:'panel-body',type:'stack',active:'changes',children:[{id:'files'},{id:'changes'}]}]}]};
function shim(exports){return new vm.SyntheticModule(Object.keys(exports),function(){for(const[k,v]of Object.entries(exports))this.setExport(k,v)},{context});}
const modules={
 'herdr':shim(host),'gpui-kit':shim({div:element,svg:element}),
 'gpui-base':shim({v_flex:element,h_flex:element,InputState:{new:input},Input:{new:element},Scrollbar:{vertical:element},v_virtual_list:element}),
 './appearance.js':shim({appearance:()=>({weights:{},fonts:{}}),fontSize:()=>12,metric:()=>30,radius:x=>x,labelFont:()=>null,style:()=>false,L:en=>en}),
 './filesystem.js':shim({copyText:noop,fileGlyph:()=>({}),python:(...a)=>host.exec('python3',...a)}),'./commit-suggestion.js':module,
};
const panel=new vm.SourceTextModule(fs.readFileSync(new URL('../mods/prodsovet/changes.js',import.meta.url),'utf8'),{context});
await panel.link(s=>modules[s]);await panel.evaluate();const {Changes}=panel.namespace;
function setup(){
 const tasks=[];const cx={focus_handle:()=>({focus(){},is_focused:()=>false}),notify:noop,stop_propagation:noop,timer:{every:noop,after:noop},spawn(fn){tasks.push(fn(cx))}};
 const p=new Changes();p.refresh=noop;p.init({},cx);p.root='/repo';p.context={key:JSON.stringify({cwd:'/repo',on:null})};
 p.suggestion.value='Fix root discovery';p.suggestion.fingerprint='one';p.suggestion.call=async()=>snap();
 return {p,cx,tasks};
}
await test('generated message fills the input without creating a commit or a shortcut hint',async()=>{
 const {p,cx}=setup();let commits=0;p.commit=()=>commits++;p.syncSuggestion(cx);p.render(cx);
 assert.equal(p.input.value(),'Fix root discovery');assert.equal(p.messageOrigin,'auto');assert.equal(commits,0);
 assert.equal(elements.has('commit-suggestion'),false);
 p.input.events.submit({},cx);assert.equal(commits,1);
});
await test('manual edits and manual clearing survive new generated results',async()=>{
 const {p,cx}=setup();p.syncSuggestion(cx);p.input.text='My own message';p.input.events.change({},cx);
 p.suggestion.value='New result';p.syncSuggestion(cx);assert.equal(p.message,'My own message');
 p.input.text='';p.input.events.change({},cx);p.syncSuggestion(cx);assert.equal(p.message,'');assert.equal(p.messageOrigin,'manual');
});
await test('programmatic change event does not disable future autofill',async()=>{
 const {p,cx}=setup();p.syncSuggestion(cx);p.input.events.change({},cx);assert.equal(p.messageOrigin,'auto');
 p.suggestion.value='Updated result';p.syncSuggestion(cx);assert.equal(p.message,'Updated result');
});
await test('outdated generated text is cleared while a new message is composed',async()=>{
 const {p,cx}=setup();p.syncSuggestion(cx);p.suggestion.value='';p.suggestion.busy=true;p.syncSuggestion(cx);
 assert.equal(p.message,'');assert.equal(p.input.value(),'');
});
await test('commit refuses an autofilled subject when the diff changed',async()=>{
 const {p,cx,tasks}=setup();p.syncSuggestion(cx);p.suggestion.call=async()=>snap('changed');p.commit(cx);await Promise.all(tasks);
 assert.equal(p.message,'');assert.match(p.note,/Changes updated/);assert.equal(p.busy,false);
});

await test('suggestions run only while the Changes panel is on screen',()=>{
 const tree=(hidden,active)=>({id:'root',children:[{id:'panel',hidden,children:[{id:'panel-body',type:'stack',active,children:[{id:'files'},{id:'changes'}]}]}]});
 assert.equal(changesShown(tree(false,'changes'),{active:true}),true);
 assert.equal(changesShown(tree(false,'files'),{active:true}),false);
 assert.equal(changesShown(tree(true,'changes'),{active:true}),false);
 assert.equal(changesShown(tree(false,'changes'),{active:false}),false);
 assert.equal(changesShown({id:'root',children:[]},{active:true}),true);
});
await test('a hidden Changes panel schedules no generation and catches up when shown',async()=>{
 const {p,cx}=setup();let timers=0;cx.timer.after=()=>timers++;p.files=[{path:'a',status:'M'}];p.messageOrigin='empty';
 shownLayout.children[0].children[0].active='files';p.suggest(cx);assert.equal(timers,0);
 p.render(cx);assert.equal(timers,0);
 shownLayout.children[0].children[0].active='changes';p.render(cx);assert.equal(timers,1);
});

await test('only manual refresh spins, for a full turn or until Git finishes',async()=>{
 const {p,cx,tasks}=setup();delete p.refresh;let finish,delay;
 cx.timer.after=(ms,fn)=>{delay=ms;finish=fn;};git=async()=>({code:1});
 const rotation=()=>{spin=0;p.render(cx);return spin;};
 p.refresh(cx);assert.equal(rotation(),0);await tasks[0];
 elements.get('changes-refresh').click({},cx);assert.ok(rotation()>0);assert.equal(spin,delay);
 await tasks[1];assert.equal(rotation(),delay);finish(cx);assert.equal(rotation(),0);
 elements.get('changes-refresh').key({key:'enter'},cx);finish(cx);assert.equal(rotation(),delay);
 await tasks[2];assert.equal(rotation(),0);
});

await test('Changes refresh during a scan rechecks Git once and keeps the draft',async()=>{
 const {p,cx,tasks}=setup();delete p.refresh;p.watch=noop;p.closed=true;p.setMessage('Draft','manual');
 let reads=0;
 git=async(_,args)=>({code:0,stdout:args.includes('status')?(++reads===1?' M old\0':' M new\0?? added\0'):args.includes('--show-toplevel')?'/repo':''});
 p.render(cx);
 const button=elements.get('changes-refresh');assert.ok(button);
 button.click({},cx);button.click({},cx);p.refresh(cx);
 assert.equal(tasks.length,1);
 await tasks[0];assert.equal(tasks.length,2);await tasks[1];
 assert.equal(reads,2);assert.equal(p.files.map(f=>f.path).join(','),'new,added');assert.equal(p.message,'Draft');
});

await test('slow Git reads cannot block a new visit or overwrite it after returning to the original folder',async()=>{
 const {p,cx,tasks}=setup(), pending=[];
 delete p.refresh;
 git=(_cmd,_args,{cwd})=>new Promise(resolve=>pending.push({cwd,resolve}));
 activeDir='/a';p.refresh(cx);const first=p.context;
 activeDir='/b';p.refresh(cx);
 activeDir='/a';p.refresh(cx);
 assert.deepEqual(pending.map(request=>request.cwd),['/a','/b','/a']);
 assert.equal(p.current(first),false);
 pending[0].resolve({code:1});pending[1].resolve({code:1});await Promise.all(tasks.slice(0,2));
 assert.equal(p.loading,true);assert.equal(p.error,null);
 pending[2].resolve({code:1});await tasks[2];assert.equal(p.loading,false);assert.match(p.error,/Not a git/);
 activeDir='/repo';
});
await test('History reads the selected checkout, opens a patch and rejects stale results',async()=>{
 const {execFileSync}=await import('node:child_process');
 const {tmpdir}=await import('node:os');
 const cwd=fs.mkdtempSync(`${tmpdir()}/history-`),cmd=(args,input)=>execFileSync('git',args,{cwd,input,encoding:'utf8'});
 try{
 cmd(['init','-q','-b','main']);
 cmd(['fast-import','--quiet'],Array.from({length:31},(_,i)=>`commit refs/heads/main\ncommitter Test <test@example.org> 1700000000 +0000\ndata 4\nTest\nM 100644 inline note\ndata ${String(i).length}\n${i}\n\n`).join(''));
 const history=new vm.SourceTextModule(fs.readFileSync(new URL('../mods/prodsovet/github.js',import.meta.url),'utf8'),{context});
 await history.link(s=>s==='./changes.js'?panel:modules[s]);await history.evaluate();
 const p=new history.namespace.History(),tasks=[],cx={timer:{every:noop},notify:noop,focus_handle:()=>({is_focused:()=>false}),spawn:fn=>tasks.push(fn(cx))};
 const body=shownLayout.children[0].children[0];body.children.push({id:'github'});body.active='changes';
 p.init({},cx);cx.focus_handle=()=>assert.fail('created a focus handle during render');p.render(cx);assert.equal(tasks.length,0);
 body.active='github';activeDir='/remote';
 let finish;git=(_,args,opts)=>{assert.equal(opts.on,'server');return new Promise(resolve=>finish=resolve)};
 p.render(cx);activeDir='/local';git=async(_,args)=>({code:0,stdout:cmd(args)});p.render(cx);await tasks.at(-1);
 finish({code:1});await Promise.all(tasks);assert.equal(p.commits[0].sha,cmd(['rev-parse','HEAD']).trim());
 const first=p.commits[0];assert.ok(first.author && first.subject);p.render(cx);
 elements.get(`commit-${first.sha}`).click({},cx);await tasks.at(-1);assert.ok(p.rows.some(r=>r.text.startsWith('diff --git')));
 p.render(cx);elements.get('history-back').click({},cx);p.render(cx);assert.equal(p.selected,null);
 if(p.more){const seen=new Set(p.commits.map(c=>c.sha));elements.get('history-next').click({},cx);await tasks.at(-1);assert.ok(p.commits.length && !seen.has(p.commits[0].sha));}
 }finally{fs.rmSync(cwd,{recursive:true,force:true});}
});
console.log(`${n} commit panel tests passed`);
