'use strict';

// Only permit access from the same hotspot interface used by MGU Store.
const cp=require('child_process');
const tag='g38-hud-phone';
const chain=['ip','filter','input'];
const run=args=>cp.execFileSync('nft',args,{encoding:'utf8',timeout:2500,maxBuffer:1024*1024});
const action=process.argv[2];
try {
  const rules=run(['-a','list','chain'].concat(chain));
  for(const line of rules.split('\n')) {
    const match=/comment "g38-hud-phone"\s+# handle (\d+)\s*$/.exec(line);
    if(match) run(['delete','rule'].concat(chain,['handle',match[1]]));
  }
  if(action==='open') {
    run(['insert','rule'].concat(chain,['iifname','"wlan_bridge"','tcp','dport','8471','accept','comment','"'+tag+'"']));
  }
} catch(error) {
  console.error('G38 HUD phone access: '+error.message);
  process.exitCode=1;
}
