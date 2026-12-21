import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { DatabaseSync } from 'node:sqlite';
import { LaptopAgents, agentPortal } from './laptop-agent.mjs';

const terminal = createInterface({input:process.stdin,output:process.stdout});
try {
  const hostname=(await terminal.question('Windows computer name (run hostname on the PC): ')).trim().toUpperCase();
  if (!/^[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?$/.test(hostname)) throw new Error('Invalid Windows computer name.');
  const portal=agentPortal((await terminal.question('Portal URL [http://10.10.1.20:3000]: ')).trim() || 'http://10.10.1.20:3000');
  const filename=process.env.OPS_DB || resolve(import.meta.dirname,'data','ops.sqlite');
  if (!existsSync(filename)) throw new Error('Portal database not found. Run this on the Orins IT server with the same OPS_DB setting as the portal.');
  const db=new DatabaseSync(filename,{open:false});
  const packages=join(process.env.LOCALAPPDATA || homedir(),'Orins IT','Agent Packages');
  mkdirSync(packages,{recursive:true,mode:0o700});
  const folder=mkdtempSync(join(packages,hostname+'-'));
  for(const file of ['Install Laptop Agent.cmd','Install-LaptopAgent.ps1','Send-LaptopInventory.ps1','Collect-LaptopInventory.ps1']){
    copyFileSync(join(import.meta.dirname,file),join(folder,file));
  }
  db.open();
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const agents=new LaptopAgents(db);
    const existing=db.prepare('SELECT 1 FROM laptop_agent WHERE hostname=?').get(hostname);
    if(existing){
      const answer=(await terminal.question('This PC is already enrolled. Replace its current credentials? [y/N]: ')).trim().toLowerCase();
      if(answer!=='y')throw new Error('Package cancelled. Existing credentials are still active.');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const config=agents.enroll(hostname,portal);
      writeFileSync(join(folder,'agent.json'),JSON.stringify(config,null,2),{flag:'wx',mode:0o600});
      db.exec('COMMIT');
    } catch(error) {
      db.exec('ROLLBACK');
      throw error;
    }
    console.log('Package folder: '+folder);
    console.log('Send this folder privately to the matching PC. Run Install Laptop Agent.cmd there.');
  } finally {
    db.close();
  }
} catch(error) {
  console.error(error.message);
  process.exitCode=1;
} finally {
  terminal.close();
}
