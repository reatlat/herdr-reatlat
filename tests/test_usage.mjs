import assert from 'node:assert/strict';
import { usagePositions, usageRows, usageSummary } from '../mods/prodsovet/usage-data.js';

for (const zoom of [1, 1.2, 1.5]) {
  const {list, detail, width, height, listHeight} = usagePositions({width:1600, height:900}, zoom, 4);
  assert.ok(list.y + listHeight * zoom < 900 - 20 * zoom);
  assert.equal(detail.y + height * zoom, list.y + listHeight * zoom);
  assert.ok(detail.x + width * zoom < list.x);
}
const calls = [];
const exec = async (command, args, options) => {
  calls.push([command,args,options.on]);
  if (command === 'which') return {code:1,stdout:'/bin/claude\n/bin/hermes\n/bin/ollama\n/bin/copilot\n/bin/pi\n/bin/codex\n'};
  if (command === 'ollama') return {code:0,stdout:'NAME ID SIZE PROCESSOR UNTIL\nqwen:latest abc 1GB 100% CPU Forever\n'};
  throw Error('Unexpected command');
};
for (const machine of [null, 'remote']) {
  const active = await usageRows(exec, machine, false, key => assert.notEqual(key, 'ollama'));
  assert.ok(!active.some(row => row.key === 'ollama'));
  assert.ok(!calls.some(([cmd,args]) => cmd === 'ollama' || args.includes('ollama')));
}
calls.length = 0;
const rows = await usageRows(exec, 'remote', false, null, true);
assert.deepEqual(rows.map(row=>row.name), ['Claude Code','Codex','Copilot','Pi','Ollama']);
assert.match(rows.find(row=>row.name==='Claude Code').detail,/\/usage/);
assert.match(rows.find(row=>row.name==='Pi').detail,/provider/);
assert.ok(!calls.some(([cmd,args])=>cmd==='hermes'||args.includes('hermes')));
assert.deepEqual(rows.map(row=>row.key),['claude','codex','copilot','pi','ollama']);
assert.equal(usageSummary(rows[1]),'');
assert.equal(usageSummary(rows.at(-1)),'1');
assert.equal(rows.find(row=>row.name==='Ollama').detail,'1 model loaded');
assert.ok(calls.every(([, ,on])=>on==='remote'));
assert.deepEqual(await usageRows(async()=>{throw Error('offline');},'remote'),[]);
const future = Date.now() / 1000 + 3600;
const local = await usageRows(exec, null, false, async key => ({
  codex: {plan:'prolite', windows:[{label:'Weekly',used:10,resets:future}]},
  claude: {windows:[{label:'5h',used:0,resets:null}]},
  copilot: {windows:[{label:'AIC',used:0,resets:future}]},
  ollama: {windows:[{label:'Session', used:0}, {label:'Weekly', used:19.9}], plan:'Cloud', detail:'Ollama Cloud'},
})[key], true);
assert.deepEqual(local.map(row=>usageSummary(row)), ['0%', '10%', '0%', '', '19.9%']);
assert.equal(local[1].plan,'prolite');
assert.equal(usageSummary(local[1],future),'');
assert.deepEqual(calls.filter(([, ,on])=>!on).map(([cmd,args])=>[cmd,args]), [['which',['claude','codex','copilot','pi','ollama']]]);
assert.equal(usageSummary({windows:[{label:'Completions',value:'Unlimited'}, {label:'AIC',value:'2,400 AIC'}]}), '2,400 AIC');
assert.equal(usageSummary({windows:[{label:'Completions',value:'Unlimited'}, {label:'Chat',used:25}]}), '25%');
console.log('CLI usage: PASS');