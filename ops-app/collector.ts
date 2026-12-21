import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createConnection, isIPv4 } from 'node:net';
import { resolve } from 'node:path';

const source = resolve(import.meta.dirname, '..', 'OrinsCorp Infrastructure');
const allowed = /^(ROUTER_|OMADA_|SWITCH_|NAS_|HPE_|DSM_)/;

function optionalText(path: string) {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
}

function inventorySettings() {
  return optionalText(resolve(source, 'monitoring.ps1'));
}

function localTarget(url?: string) {
  const target = url ? URL.parse(url) : null;
  if (target?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(target.hostname) && target.port) {
    return { host: target.hostname, port: Number(target.port) };
  }
}

function collectorEnvironment(settings: string, port?: number) {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    const upper = key.toUpperCase();
    env[process.platform === 'win32' || allowed.test(upper) ? upper : key] = value;
  }
  env.LISTEN_HOST = '127.0.0.1';
  if (port) env.LISTEN_PORT = String(port);
  for (const key of ['TELEGRAM_TOKEN', 'TELEGRAM_CHAT_ID', 'SMTP_HOST', 'MAIL_TO']) delete env[key];

  // Match the original PowerShell launcher's device assignments.
  for (const line of settings.split(/\r?\n/)) {
    const assignment = /^\s*\$env:([A-Z_]+)\s*=\s*(?:'((?:[^']|'')*)'|"([^"$`]+)")\s*;?\s*(?:#.*)?$/i.exec(line);
    if (assignment && allowed.test(assignment[1].toUpperCase())) {
      const [, name, single, double] = assignment;
      env[name.toUpperCase()] = single === undefined ? double : single.replace(/''/g, "'");
    }
  }
  return env;
}

// Read only known address fields. Never evaluate the legacy dashboard or send its source.
export function topologyAddresses(settings: string, legacy: string, overrides: Record<string, string> = {}, local=true) {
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
  const reference = [
    optionalText(resolve(source, 'static', 'index.html')),
    optionalText(resolve(source, 'static', 'topology.js')),
  ].join('\n');
  const legacy=localTarget(url)?reference:reference.split(/\r?\n/).filter(line=>
    /row\(["'](?:Hypernet|IndiBiz)["']|^\s*(?:hypernet|indibiz):\s*\{/i.test(line)).join('\n');
  return topologyAddresses(inventorySettings(), legacy, overrides);
}

function launchCollector(port?: number) {
  const env = collectorEnvironment(readFileSync(resolve(source, 'monitoring.ps1'), 'utf8'), port);
  if (!env.ROUTER_HOST || !env.ROUTER_USER || !env.ROUTER_PASS) {
    throw new Error('Lengkapi konfigurasi router pada monitoring.ps1 atau environment collector.');
  }
  return spawn(env.OPS_PYTHON || 'python.exe', ['-u', 'server.py', '--collector-only'],
    { cwd: source, env, stdio: 'inherit', windowsHide: true });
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

export function superviseCollector(url?: string) {
  const target = localTarget(url);
  if (!target || process.env.OPS_AUTOSTART_COLLECTOR === '0') return;
  const { port } = target;

  let stopped = false;
  let retry: NodeJS.Timeout | undefined;
  let child: ReturnType<typeof launchCollector> | undefined;
  let reported = '';
  const report = (message: string) => {
    if (reported !== message) console.error(message);
    reported = message;
  };
  const schedule = () => {
    if (!stopped) retry = setTimeout(check, 5000).unref();
  };
  const check = async () => {
    const occupied = await portInUse(target);
    if (stopped) return;
    if (occupied) {
      reported = '';
      schedule();
      return;
    }
    try {
      const collector = launchCollector(port);
      child = collector;
      collector.once('error', () => report('Collector: Python tidak dapat dijalankan. Periksa OPS_PYTHON.'));
      collector.once('close', code => {
        child = undefined;
        if (!stopped && collector.pid) report(code === null ? 'Collector berhenti. Mencoba lagi.' :
          `Collector berhenti (kode ${code}). Mencoba lagi.`);
        schedule();
      });
    } catch (error) {
      report(`Collector: ${(error as Error).message}`);
      schedule();
    }
  };

  void check();
  return () => {
    stopped = true;
    clearTimeout(retry);
    child?.kill();
  };
}

if (import.meta.main) {
  const target = localTarget(process.env.OPS_MONITOR_URL);
  if (process.env.OPS_MONITOR_URL && !target) {
    throw new Error('Collector lokal memerlukan OPS_MONITOR_URL HTTP menuju localhost dengan port.');
  }
  const child = launchCollector(target?.port);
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
  ether17:/^(?:omadacontroller|oc(?:200|300)[a-f0-9]{0,12})$/,
  ether19:/^(?:wdmycloud|mycloud|orinscloud)$/,
  ether20:/^(?:synologynas|synologyds925|ds925|orinsnas)$/,
  ether21:/^(?:orinsserver01|proliantdl20(?:gen9)?|dl20)$/,
  ether2:/^(?:apgym|gym|(?:tl)?wr840n)$/,
  ether23:/^(?:apmess|mess|ec230g1|ec230)$/,
};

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
    const identifies = (text:string) => expected.test((text||'').toLowerCase().replace(/[^a-z0-9]/g,''));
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
};

export function watchInventory(url: string | undefined, target: Record<string,string>, settings = inventorySettings(),
  discovery: LeaseDiscovery = {state:'waiting',matched:0}) {
  if (!url || process.env.OPS_TOPOLOGY_DISCOVERY==='0') {
    discovery.state='disabled';
    return;
  }
  // Collector autostart controls the Python process only. A separate collector
  // can feed /api/data while the portal still reads RouterOS for inventory.
  const env = collectorEnvironment(settings);
  const routerScheme=env.ROUTER_SCHEME||'http';
  const routerPort=Number(env.ROUTER_PORT||80);
  if (!isIPv4(env.ROUTER_HOST||'') || !env.ROUTER_PASS || !['http','https'].includes(routerScheme) ||
      !Number.isInteger(routerPort) || routerPort<1 || routerPort>65535) {
    discovery.state='unconfigured';
    console.warn('Topology IP lookup is waiting for RouterOS settings in monitoring.ps1 or the portal environment.');
    return;
  }
  const configured = {...target};
  const results = new Map<string,string>();
  let lastWarning = '';
  async function rows(path: string): Promise<RouterRow[]> {
    const token=Buffer.from((env.ROUTER_USER||'dashboard')+':'+env.ROUTER_PASS).toString('base64');
    const key=path.split('?')[0];
    try {
      const res=await fetch(routerScheme+'://'+env.ROUTER_HOST+':'+routerPort+'/rest/'+path,{
        headers:{Authorization:'Basic '+token,Accept:'application/json'}, redirect:'error', signal:AbortSignal.timeout(6000)
      });
      if (res.ok) {
        const list=await res.json();
        if (Array.isArray(list)) {
          results.delete(key);
          return list;
        }
      }
      results.set(key,'HTTP '+res.status);
    } catch {
      results.set(key,'unreachable or TLS validation failed');
    }
    return [];
  }
  async function refresh(){
    const [wan,leases,dhcpClients]=await Promise.all([
      rows('ip/address?.proplist=address,interface,disabled,invalid'),
      rows('ip/dhcp-server/lease?status=bound&.proplist=address,active-address,mac-address,active-mac-address,status,host-name,comment,disabled'),
      rows('ip/dhcp-client?.proplist=interface,address,status')
    ]);
    const live=inventoryIps(wan,leases,dhcpClients);
    discovery.state=results.has('ip/dhcp-server/lease')?'failed':'connected';
    discovery.matched=Object.keys(live).filter(key=>key in leaseIdentities).length;
    discovery.wan=['hypernet','indibiz'].filter(key=>Boolean(live[key]));
    for(const key of Object.keys(target)) delete target[key];
    Object.assign(target,configured,live);
    const warning=[...results].sort(([a],[b])=>a.localeCompare(b)).map(([path,status])=>path+' ('+status+')').join(', ');
    if(warning && warning!==lastWarning)console.warn('Topology IP lookup: '+warning);
    lastWarning=warning;
  }
  const poll=()=>refresh().catch(()=>console.warn('Inventory refresh failed.'));
  void poll();
  const timer=setInterval(poll,120000).unref();
  return ()=>clearInterval(timer);
}
