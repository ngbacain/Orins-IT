import { execFile, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { get as httpsGet } from 'node:https';
import { createConnection, isIPv4 } from 'node:net';
import { dirname, resolve } from 'node:path';
import { collectorFile } from './module-files.mjs';

const source = resolve(import.meta.dirname, '..', 'OrinsCorp Infrastructure');
const bundled = resolve(import.meta.dirname, '..', collectorFile);
const allowed = /^(ROUTER_|OMADA_|SWITCH_|NAS_|HPE_|DSM_)/;
const persistentSettings = resolve(import.meta.dirname, 'data', 'collector.settings.json');

function optionalText(path: string) {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
}

function collectorDirectory(){
  return resolve(process.env.OPS_COLLECTOR_DIR||source);
}

function deviceSettings(settings: string | Record<string,unknown>) {
  const result: Record<string,string> = {};
  if (typeof settings !== 'string') {
    for (const [name, value] of Object.entries(settings)) {
      const key = name.toUpperCase();
      if (allowed.test(key) && typeof value === 'string' && value) result[key] = value;
    }
    return result;
  }
  for (const line of settings.split(/\r?\n/)) {
    const assignment = /^\s*\$env:([A-Z_]+)\s*=\s*(?:'((?:[^']|'')*)'|"([^"$`]+)")\s*;?\s*(?:#.*)?$/i.exec(line);
    if (!assignment) continue;
    const [, name, single, double] = assignment;
    const key = name.toUpperCase();
    if (allowed.test(key)) result[key] = single === undefined ? double : single.replace(/''/g, "'");
  }
  return result;
}

function inventorySettings(directory=collectorDirectory()) {
  const settings = deviceSettings(optionalText(resolve(directory, 'monitoring.ps1')));
  const override = process.env.OPS_COLLECTOR_SETTINGS;
  const paths = [resolve(directory, 'collector.settings.json'), persistentSettings];
  if (override) paths.push(resolve(import.meta.dirname, override));
  for (const path of new Set(paths)) {
    const raw = optionalText(path).trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        Object.assign(settings, deviceSettings(parsed));
        continue;
      }
    } catch {}
    console.warn('Invalid collector.settings.json. Check the local device settings.');
  }
  return settings;
}

export function persistCollectorSettings() {
  if (process.env.OPS_COLLECTOR_SETTINGS || statSync(persistentSettings,{throwIfNoEntry:false})) return;
  const settings = inventorySettings();
  if (!settings.ROUTER_HOST || !settings.ROUTER_USER || !settings.ROUTER_PASS) return;
  try {
    mkdirSync(dirname(persistentSettings), { recursive: true });
    writeFileSync(persistentSettings, JSON.stringify(settings, null, 2)+'\n', { flag:'wx', mode:0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      console.warn('Cannot save the legacy collector settings in ops-app/data. Check the server folder permissions.');
    }
  }
}

function localTarget(url?: string) {
  const target = url ? URL.parse(url) : null;
  if (target?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(target.hostname) && target.port) {
    return { host: target.hostname, port: Number(target.port) };
  }
}

function collectorEnvironment(settings: string | Record<string,string>, port?: number) {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    const upper = key.toUpperCase();
    env[process.platform === 'win32' || allowed.test(upper) ? upper : key] = value;
  }
  env.LISTEN_HOST = '127.0.0.1';
  if (port) env.LISTEN_PORT = String(port);
  for (const key of ['TELEGRAM_TOKEN', 'TELEGRAM_CHAT_ID', 'SMTP_HOST', 'MAIL_TO']) delete env[key];

  for (const [key, value] of Object.entries(deviceSettings(settings))) {
    if (!env[key]) env[key] = value;
  }
  return env;
}

// Read only known address fields. Never evaluate the legacy dashboard or send its source.
export function topologyAddresses(settings: string | Record<string,string>, legacy: string, overrides: Record<string, string> = {}, local=true) {
  const env:NodeJS.ProcessEnv = local ? collectorEnvironment(settings) : {};
  const addresses: Record<string, string> = {};
  const keys = ['router','core','hpe','nas','omada','ether19','ether21','ether10','ether9','ether16','ether11','ether2','ether23','hypernet','indibiz'];
  function put(key: string, value?: string) {
    if (!keys.includes(key) || typeof value !== 'string') return;
    const [ip, prefix, ...extra] = value.split('/');
    if (!isIPv4(ip) || extra.length || (prefix !== undefined && !/^(?:[0-9]|[12]\d|3[0-2])$/.test(prefix))) return;
    addresses[key] = value;
  }
  for (const line of legacy.split(/\r?\n/)) {
    const ip = line.match(/\bip:\s*"([^"]+)"/)?.[1];
    const key = line.match(/\bmon:\s*"(hpe|nas|omada)"/)?.[1] || line.match(/\bport:\s*"(ether\d+)"/)?.[1];
    if (key) put(key, ip);
    // Older topology pages also list WAN addresses in their inventory rows.
    for (const [, name, addr] of line.matchAll(/row\(["'](Hypernet|IndiBiz)["'],\s*["']ISP [12]["'],\s*["']([^"']+)["']/gi)) {
      put(name.toLowerCase(), addr.trim());
    }
    const card = /^\s*(hypernet|indibiz):\s*\{.*?\[\s*"(?:(?:Public|Private|WAN) IP)"\s*,\s*"([^"]+)"/i.exec(line);
    // A range in the reference card is documentation, so use the inventory
    // row's single address when available.
    if (card && !addresses[card[1].toLowerCase()]) put(card[1].toLowerCase(),card[2].trim());
  }
  for (const key of keys) put(key, overrides[key]);
  put('router', env.ROUTER_HOST);
  put('core', env.SWITCH_HOST);
  put('hpe', env.HPE_HOST);
  put('nas', env.NAS_HOST || URL.parse(env.DSM_URL || '')?.hostname);
  put('omada', URL.parse(env.OMADA_URL || '')?.hostname);
  return addresses;
}

export function localTopology(url?: string) {
  const file = optionalText(resolve(import.meta.dirname, 'data', 'topology.json'));
  let overrides = {};
  try { overrides = JSON.parse(file.trim() || '{}') || {}; }
  catch { console.warn('Invalid data/topology.json. Using collector settings.'); }
  const directory=collectorDirectory();
  const reference = [
    optionalText(resolve(directory, 'static', 'index.html')),
    optionalText(resolve(directory, 'static', 'topology.js')),
  ].join('\n');
  const legacy=localTarget(url)?reference:reference.split(/\r?\n/).filter(line=>
    /row\(["'](?:Hypernet|IndiBiz)["']|^\s*(?:hypernet|indibiz):\s*\{/i.test(line)).join('\n');
  return topologyAddresses(inventorySettings(), legacy, overrides);
}

export type CollectorStartupState='idle'|'external'|'disabled'|'starting'|'started'|'port-in-use'|
  'missing-script'|'missing-router-config'|'python-unavailable'|'python-spawn-failed'|'collector-exited'|'python-import-error';
export type CollectorStartup={state:CollectorStartupState;exitCode?:number};
class CollectorStartupError extends Error {
  readonly state:CollectorStartupState;
  constructor(state:CollectorStartupState,message:string){super(message);this.state=state;}
}
type PythonCommand={file:string;args:string[]};
function pythonCandidates(env:NodeJS.ProcessEnv,platform:NodeJS.Platform):PythonCommand[]{
  const configured=env.OPS_PYTHON?.trim().replace(/^"(.+)"$/,'$1');
  if(configured)return [{file:configured,args:[]}];
  if(platform!=='win32')return [{file:'python3',args:[]},{file:'python',args:[]}];
  // PATH on a scheduled task may contain a Microsoft Store alias before Python.
  const commands=[{file:'py.exe',args:['-3']},{file:'python.exe',args:[]},{file:'python3.exe',args:[]}];
  for(const parent of [env.LOCALAPPDATA&&resolve(env.LOCALAPPDATA,'Programs','Python'),env.PROGRAMFILES]){
    if(!parent)continue;
    try{
      for(const dir of readdirSync(parent,{withFileTypes:true}).filter(d=>d.isDirectory()&&/^Python3\d{1,2}$/i.test(d.name))
        .sort((a,b)=>Number(b.name.slice(6))-Number(a.name.slice(6)))){
        commands.push({file:resolve(parent,dir.name,'python.exe'),args:[]});
      }
    }catch{}
  }
  return commands;
}

async function pythonFor(env:NodeJS.ProcessEnv){
  for(const candidate of pythonCandidates(env,process.platform)){
    const valid=await new Promise<boolean>(done=>{
      execFile(candidate.file,[...candidate.args,'--version'],{env,windowsHide:true,timeout:2500,encoding:'utf8'},
        (error,stdout,stderr)=>done(!error&&/^Python 3\.\d+/m.test(stdout+'\n'+stderr)));
    });
    if(valid)return candidate;
  }
  throw new CollectorStartupError('python-unavailable','Python 3 tidak ditemukan atau tidak bisa dijalankan oleh akun portal. Periksa OPS_PYTHON.');
}

async function launchCollector(port?:number,stdio:'inherit'|'pipe'='inherit',signal?:AbortSignal){
  const localScript = resolve(collectorDirectory(), 'server.py');
  const candidates = process.env.OPS_COLLECTOR_DIR ? [localScript, bundled] : [bundled, localScript];
  const script = candidates.find(path => statSync(path,{throwIfNoEntry:false})?.isFile());
  if(!script){
    throw new CollectorStartupError('missing-script','Collector bawaan ops-app/collector/server.py tidak ditemukan. Periksa hasil pull.');
  }
  const env=collectorEnvironment(inventorySettings(),port);
  if(!env.ROUTER_HOST||!env.ROUTER_USER||!env.ROUTER_PASS){
    throw new CollectorStartupError('missing-router-config','Konfigurasi ROUTER_HOST, ROUTER_USER, atau ROUTER_PASS belum lengkap di .env, collector.settings.json atau monitoring.ps1.');
  }
  const python=await pythonFor(env);
  if(signal?.aborted)return;
  const managed = script === bundled && stdio === 'pipe';
  delete env.OPS_COLLECTOR_PARENT_PIPE;
  if (managed) env.OPS_COLLECTOR_PARENT_PIPE = '1';
  const child = spawn(python.file,[...python.args,'-u',script,'--collector-only'],{
    cwd:dirname(script),env,stdio:managed?['pipe','pipe','pipe']:stdio==='pipe'?['ignore','pipe','pipe']:stdio,windowsHide:true,
  });
  child.stdin?.on('error', () => {});
  return child;
}

function portInUse(target: { host: string; port: number }) {
  return new Promise<boolean>(resolve => {
    const socket = createConnection(target);
    const finish = (inUse: boolean) => {
      socket.destroy();
      resolve(inUse);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(1500, () => finish(false));
  });
}

export function superviseCollector(url?: string,startup:CollectorStartup={state:'idle'},retryInterval=5000) {
  const target = localTarget(url);
  if (!target){startup.state=url?'external':'idle';return;}
  if(process.env.OPS_AUTOSTART_COLLECTOR==='0'){startup.state='disabled';return;}
  const { port } = target;

  let stopped = false;
  let retry: NodeJS.Timeout | undefined;
  let child: Awaited<ReturnType<typeof launchCollector>>;
  const abort=new AbortController();
  let reported = '';
  const report = (message: string) => {
    if (reported !== message) console.error(message);
    reported = message;
  };
  const schedule = () => {
    if (!stopped) retry = setTimeout(check, retryInterval).unref();
  };
  const check = async () => {
    const occupied = await portInUse(target);
    if (stopped) return;
    if (occupied) {
      reported = '';
      startup.state='port-in-use';
      delete startup.exitCode;
      schedule();
      return;
    }
    try {
      const collector = await launchCollector(port,'pipe',abort.signal);
      if(!collector)return;
      child = collector;
      let failure:CollectorStartupState='collector-exited';
      collector.stdout?.resume();
      collector.stderr?.on('data',(chunk:Buffer)=>{
        if(/ModuleNotFoundError|ImportError/.test(chunk.toString()))failure='python-import-error';
      });
      collector.once('spawn',()=>{
        startup.state='started';
        delete startup.exitCode;
      });
      collector.once('error', () => {
        failure='python-spawn-failed';
        startup.state=failure;
        report('Collector: Python ditemukan tetapi tidak dapat memulai proses collector.');
      });
      collector.once('close', code => {
        child = undefined;
        if (!stopped){
          startup.state=failure;
          if(code!==null)startup.exitCode=code;
          report(code === null ? 'Collector berhenti. Mencoba lagi.' :
            `Collector berhenti (kode ${code}). Mencoba lagi.`);
        }
        schedule();
      });
    } catch (error) {
      startup.state=error instanceof CollectorStartupError?error.state:'python-spawn-failed';
      delete startup.exitCode;
      report(`Collector: ${(error as Error).message}`);
      schedule();
    }
  };

  startup.state='starting';
  void check();
  return () => {
    stopped = true;
    abort.abort();
    clearTimeout(retry);
    child?.kill();
  };
}

if (import.meta.main) {
  const target = localTarget(process.env.OPS_MONITOR_URL);
  if (process.env.OPS_MONITOR_URL && !target) {
    throw new Error('Collector lokal memerlukan OPS_MONITOR_URL HTTP menuju localhost dengan port.');
  }
  const child = await launchCollector(target?.port);
  if(!child)throw Error('Collector dibatalkan.');
  child.on('error', () => {
    console.error('Python tidak dapat dijalankan. Isi OPS_PYTHON dengan path python.exe.');
    process.exitCode = 1;
  });
  child.on('exit', code => { process.exitCode = code ?? 1; });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill());
}

type RouterRow = Record<string,string>;

// Match only known device identities in the router's active DHCP leases.
// Compact the text so RouterOS host names and administrator comments match alike.
const leaseIdentities:Record<string,RegExp> = {
  hpe:/^(?:hpe1620|hp1620|hp162024g|hpe162024g)$/,
  ether17:/^(?:omadacontroller|oc(?:200|300)[a-f0-9]{0,12})$/,
  ether19:/^(?:wdmycloud|mycloud|orinscloud)$/,
  ether20:/^(?:synologynas|synologyds925|ds925|orinsnas)$/,
  ether21:/^(?:orinsserver01|proliantdl20(?:gen9)?|dl20)$/,
  ether2:/^(?:apgym|gym|(?:tl)?wr840n)$/,
  ether23:/^(?:apmess|mess|ec230g1|ec230)$/,
};

const neighborIdentities = {
  ...leaseIdentities,
  core:/^(?:orinscorpcoreswitch|orinscoreswitch|crs32624g2s)$/,
  ether9:/^(?:office|officebod)$/,
  ether10:/^(?:lantai1|lt1)$/,
  ether11:/^(?:meetingarea|meetingroom)$/,
  ether16:/^(?:officecs|cs)$/,
};

const identityKey = (value: string | undefined) => (value || '').toLowerCase().replace(/[^a-z0-9]/g,'');

export function neighborIps(rows: RouterRow[], matchPorts = true) {
  const result: Record<string,string> = {};
  for (const [key, expected] of Object.entries(neighborIdentities)) {
    const isPort = key.startsWith('ether');
    if (isPort && !matchPorts) continue;
    const matches = new Map<string,string>();
    for (const row of rows) {
      if (!isIPv4(row.address) || !expected.test(identityKey(row.identity))) continue;
      if (isPort && !row.interface?.toLowerCase().split(/[ ,/]+/).includes(key)) continue;
      matches.set((row['mac-address'] || '').toUpperCase()+'|'+row.address,row.address);
    }
    if (matches.size === 1) result[key] = [...matches.values()][0];
  }
  return result;
}

export function inventoryIps(wan: RouterRow[], leases: RouterRow[], dhcpClients: RouterRow[] = []) {
  const result: Record<string,string> = {};
  for (const [key, port] of [['hypernet','ether1'],['indibiz','ether2']]) {
    const addressOnWan = (r:RouterRow) => [key,port].includes(r.interface?.toLowerCase()) &&
      isIPv4(r.address?.split('/')[0]);
    const ips = wan.filter(r => !['true','yes'].includes(String(r.disabled)) &&
      !['true','yes'].includes(String(r.invalid)) && addressOnWan(r)).map(r => r.address);
    const dynamic = dhcpClients.filter(r=>r.status==='bound' && addressOnWan(r)).map(r=>r.address);
    if (ips.length||dynamic.length) result[key] = [...new Set(ips.length?ips:dynamic)].join(', ');
  }
  const bound=leases.filter(r=>r.status==='bound' && !['true','yes'].includes(String(r.disabled)));
  for (const [port,expected] of Object.entries(leaseIdentities)) {
    const identifies = (text:string) => expected.test(identityKey(text));
    const matches=bound.filter(r=>identifies(r.comment)||identifies(r['host-name']));
    // Duplicate rows for the same device/address are harmless. Multiple devices
    // or conflicting addresses for one identity leave the live result unset.
    const seen=new Map<string,string>();
    for(const row of matches){
      const ip=row['active-address']||row.address;
      const mac=(row['active-mac-address']||row['mac-address']||'').toUpperCase();
      if(isIPv4(ip))seen.set(mac+'|'+ip,ip);
    }
    if(seen.size===1)result[port]=[...seen.values()][0];
  }
  return result;
}

export type LeaseDiscovery = {
  state: 'disabled'|'waiting'|'unconfigured'|'connected'|'failed';
  matched: number;
  wan?: string[];
  switch?: 'waiting'|'connected'|'failed'|'unconfigured';
  neighbors?: number;
  live?: string[];
};

function routerDevice(env: NodeJS.ProcessEnv, prefix: 'ROUTER'|'SWITCH') {
  const host = env[prefix+'_HOST'], pass = env[prefix+'_PASS'];
  const scheme = env[prefix+'_SCHEME'] || 'http', port = Number(env[prefix+'_PORT'] || 80);
  if (!host || !/^[a-z0-9.-]+$/i.test(host) || !pass || !['http','https'].includes(scheme) ||
      !Number.isInteger(port) || port < 1 || port > 65535) return;
  const user = env[prefix+'_USER'] || 'dashboard';
  const headers = { Authorization: 'Basic '+Buffer.from(user+':'+pass).toString('base64'), Accept: 'application/json' };
  return { base: `${scheme}://${host}:${port}/rest/`, headers, allowSelfSigned: scheme === 'https' && env[prefix+'_VERIFY_TLS'] === '0' };
}

function routerJson(url: string, device: NonNullable<ReturnType<typeof routerDevice>>) {
  const signal = AbortSignal.timeout(6000);
  if (!device.allowSelfSigned) return fetch(url, { headers: device.headers, signal, redirect:'error' }).then(async res => ({
    status: res.status, list: res.ok ? await res.json() : null,
  }));
  return new Promise<{status: number; list: unknown}>((resolve, reject) => {
    httpsGet(url, { headers:device.headers, signal, rejectUnauthorized:false }, async response => {
      try {
        const status = response.statusCode || 0;
        if (status !== 200) { response.resume(); resolve({ status, list:null }); return; }
        const chunks: Buffer[] = [];
        for await (const chunk of response) chunks.push(chunk);
        resolve({ status, list:JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      } catch (error) { reject(error); }
    }).on('error', reject);
  });
}

export function watchInventory(url: string | undefined, target: Record<string,string>, settings: string | Record<string,string> = inventorySettings(),
  discovery: LeaseDiscovery = {state:'waiting',matched:0}) {
  if (!url || process.env.OPS_TOPOLOGY_DISCOVERY==='0') {
    discovery.state='disabled';
    return;
  }
  // Collector autostart controls the Python process only. A separate collector
  // can feed /api/data while the portal still reads RouterOS for inventory.
  const env = collectorEnvironment(settings);
  const router = routerDevice(env,'ROUTER'), core = routerDevice(env,'SWITCH');
  discovery.state = router ? 'waiting' : 'unconfigured';
  discovery.switch = core ? 'waiting' : 'unconfigured';
  if (!router && !core) return;
  const configured = {...target};
  const results = new Map<string,string>();
  let lastWarning = '';
  let stopped = false;
  let timer: NodeJS.Timeout;
  async function rows(path: string, device = router, label='router'): Promise<RouterRow[]> {
    if (!device) return [];
    const key=label+' '+path.split('?')[0];
    try {
      const {status,list} = await routerJson(device.base+path,device);
      if (Array.isArray(list)) {
        results.delete(key);
        return list;
      }
      results.set(key,'HTTP '+status);
    } catch {
      results.set(key,'unreachable or TLS validation failed');
    }
    return [];
  }
  async function refresh(){
    const neighborPath='ip/neighbor?.proplist=address,identity,mac-address,interface';
    const [wan,leases,dhcpClients,routerNeighbors,switchNeighbors]=await Promise.all([
      rows('ip/address?.proplist=address,interface,disabled,invalid'),
      rows('ip/dhcp-server/lease?status=bound&.proplist=address,active-address,mac-address,active-mac-address,status,host-name,comment,disabled'),
      rows('ip/dhcp-client?.proplist=interface,address,status'),
      rows(neighborPath),
      core ? rows(neighborPath,core,'switch') : [],
    ]);
    if (stopped) return;
    const live=inventoryIps(wan,leases,dhcpClients);
    const switchMatches = neighborIps(switchNeighbors);
    const neighbors = { ...neighborIps(routerNeighbors,false), ...switchMatches };
    if (router) discovery.state=results.has('router ip/dhcp-server/lease')?'failed':'connected';
    if (core) discovery.switch=results.has('switch ip/neighbor')?'failed':'connected';
    discovery.neighbors=Object.keys(switchMatches).length;
    discovery.matched=Object.keys(live).filter(key=>key in leaseIdentities).length;
    discovery.wan=['hypernet','indibiz'].filter(key=>Boolean(live[key]));
    discovery.live=[...new Set([...Object.keys(neighbors),...Object.keys(live)])];
    for(const key of Object.keys(target)) delete target[key];
    Object.assign(target,configured,neighbors,live);
    const warning=[...results].sort(([a],[b])=>a.localeCompare(b)).map(([path,status])=>path+' ('+status+')').join(', ');
    if(warning && warning!==lastWarning)console.warn('Topology IP lookup: '+warning);
    lastWarning=warning;
  }
  const poll=async()=>{
    try { await refresh(); } catch { console.warn('Inventory refresh failed.'); }
    if (!stopped) timer=setTimeout(poll,120000).unref();
  };
  void poll();
  return ()=>{stopped=true;clearTimeout(timer);};
}
