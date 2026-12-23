/* Panel "Device topology": desain glass dari Topologi Jaringan, diisi data live dashboard.
   Satu sumber data: TOPO_INV. Edit di sini saat perangkat atau konfigurasi berubah.
   Perangkat baru = tambah satu objek di grup yang sesuai; layout, kabel, tabel dokumentasi dan daftar mobile ikut berubah.
   mon: "hpe" | "nas" | "ap" | "omada" | (kosong = cek netwatch INFRA-* lewat regex `re`)
   port = port di core switch CRS326. Perangkat tanpa monitoring memakai status link port ini. */
const TOPO_INV = {
  updated: "2026-11-25",
  source: "RouterOS export of RB3011UiAS and CRS326-24G-2S+ (25 Nov 2026)",
  trunk: {router: "ether5-VLAN", core: "ether24", vlans: "1,10,20,30,40,50,60,70"},
  router: {name: "MikroTik RB3011UiAS"},
  core: {name: "MikroTik CRS326-24G-2S+", ports: 26},
  isps: {   // baris dengan elemen ke-3 = true disembunyikan sampai "Tampilkan detail IP" aktif
    hypernet: {name: "Hypernet", tag: "ISP 1 · Internet", rows: [["Router port", "ether1"]]},
    indibiz: {name: "IndiBiz", tag: "ISP 2 · Internet", rows: [["Router port", "ether2"]]}
  },
  groups: [
    {id: "sw", title: "Switching", devices: [
      {kind: "Access Switch", name: "HPE 1620", sub: "Managed · 24 port", port: "", vlan: "VLAN 1", mon: "hpe"},
      {kind: "Access Switch", name: "TL-SG1024D", sub: "TP-Link · Unmanaged", ip: "", port: "ether1", vlan: "VLAN 10"}]},
    {id: "srv", title: "Server & Storage", devices: [
      {kind: "NAS", name: "Synology DS925+", sub: "", port: "ether20", vlan: "VLAN 1", mon: "nas"},
      {kind: "NAS", name: "WD MyCloud", sub: "", port: "ether19", vlan: "VLAN 1", re: /WD|MYCLOUD|CLOUD/},
      {kind: "Server · HP", name: "ProLiant DL20", sub: "Gen 9", port: "ether21", vlan: "VLAN 1", re: /DL20|PROLIANT|SERVER/},
      {kind: "Controller", name: "Omada Controller", sub: "TP-Link", port: "ether17", vlan: "VLAN 1", mon: "omada"}]},
    {id: "wifi", title: "Wireless", devices: [
      {kind: "Access Point", name: "Lantai 1", sub: "EAP225-Outdoor v3", port: "ether10", vlan: "trunk", mon: "ap", names: ["lantai1", "lt1"]},
      {kind: "Access Point", name: "Office", sub: "EAP670 v2.0", port: "ether9", vlan: "trunk", mon: "ap", names: ["office", "officebod"]},
      {kind: "Access Point", name: "Office-CS", sub: "EAP225 v5.0", port: "ether16", vlan: "trunk", mon: "ap", names: ["officecs", "cs"]},
      {kind: "Access Point", name: "Meeting Area", sub: "EAP653 v1.0", port: "ether11", vlan: "trunk", mon: "ap", names: ["meetingarea", "meetingroom"]},
      {kind: "Access Point", name: "Gym", sub: "TL-WR840N", port: "ether2", vlan: "VLAN 30", mon: "ap", names: ["gym"]},
      {kind: "Access Point", name: "Mess", sub: "EC230 G1", port: "ether23", vlan: "VLAN 70", mon: "ap", names: ["mess"]}]}
  ]
};

/* ---------- ikon isometrik ---------- */
const T2V = {
  rose:   {g: "#ff6aa9", v: "--ic-top:#ffd6ec;--ic-l:#f58fc4;--ic-r:#c45b9d;--ic-dk:#7a2c63"},
  amber:  {g: "#ffc94a", v: "--ic-top:#ffeeb8;--ic-l:#f4c75a;--ic-r:#c99a2c;--ic-dk:#7a5a10"},
  violet: {g: "#7f8cff", v: "--ic-top:#e0d9ff;--ic-l:#a597f6;--ic-r:#7967d8;--ic-dk:#3f3399"}
};
const T2G = {sw: "rose", srv: "amber", wifi: "violet"};
const t2Shadow = w => `<ellipse cx="0" cy="38" rx="${w || 46}" ry="7" fill="rgba(42,23,69,.22)"/>`;
function t2Slab(h, ports, tint){
  const t = tint || ["var(--ic-top)", "var(--ic-l)", "var(--ic-r)"];
  let s = `<polygon points="-46,0 0,-22 46,0 0,22" fill="${t[0]}"/><polygon points="-46,0 0,22 0,${22 + h} -46,${h}" fill="${t[1]}"/><polygon points="0,22 46,0 46,${h} 0,${22 + h}" fill="${t[2]}"/>`;
  if (ports) for (let x = -41; x < -4; x += 6) s += `<rect x="${x}" y="${(x + 46) * .478 + h / 2 - 1}" width="3.4" height="3.4" rx=".8" fill="var(--ic-dk)" opacity=".9"/>`;
  return s;
}
function t2Cube(w, h, stripe){
  const hw = w / 2, d = hw * .5;
  let s = `<polygon points="${-hw},${-d} 0,${-2 * d} ${hw},${-d} 0,0" fill="var(--ic-top)"/><polygon points="${-hw},${-d} 0,0 0,${h} ${-hw},${h - d}" fill="var(--ic-l)"/><polygon points="0,0 ${hw},${-d} ${hw},${h - d} 0,${h}" fill="var(--ic-r)"/>`;
  if (stripe) s += `<polygon points="${-hw + 5},${-d + 6} ${-hw + 11},${-d + 9} ${-hw + 11},${h - d - 6} ${-hw + 5},${h - d - 9}" fill="#2ea0ff"/>`;
  else for (let i = 0; i < 4; i++){ const y = 8 + i * 7; s += `<polygon points="${-hw + 4},${y - d + 2} -4,${y + 2} -4,${y + 4.5} ${-hw + 4},${y - d + 4.5}" fill="var(--ic-dk)" opacity=".8"/>`; }
  return s;
}
const T2ICON = {
  sw: () => t2Shadow(50) + `<g transform="translate(0,6)">${t2Slab(9, true)}</g>`,
  srv: () => { let s = t2Shadow(50) + `<g transform="translate(0,2)">${t2Slab(16, false)}`; for (let i = 0; i < 4; i++){ const x = -38 + i * 9; s += `<line x1="${x}" y1="${(x + 46) * .478 + 4}" x2="${x}" y2="${(x + 46) * .478 + 15}" stroke="var(--ic-dk)" stroke-width="2" opacity=".85"/>`; } return s + "</g>"; },
  nas: () => t2Shadow(34) + `<g transform="translate(0,-10)">${t2Cube(56, 46, false)}</g>`,
  wd: () => t2Shadow(26) + `<g transform="translate(0,-14)">${t2Cube(34, 52, true)}</g>`,
  ctrl: () => t2Shadow(40) + `<ellipse cx="0" cy="12" rx="34" ry="13" fill="var(--ic-r)"/><rect x="-34" y="4" width="68" height="8" fill="var(--ic-l)"/><ellipse cx="0" cy="4" rx="34" ry="13" fill="var(--ic-top)"/><ellipse cx="0" cy="3" rx="13" ry="5" fill="none" stroke="var(--ic-dk)" stroke-width="2.4"/>`,
  ap: () => t2Shadow(40) + `<ellipse cx="0" cy="18" rx="36" ry="13" fill="var(--ic-r)"/><rect x="-36" y="10" width="72" height="8" fill="var(--ic-l)"/><ellipse cx="0" cy="10" rx="36" ry="13" fill="var(--ic-top)"/><ellipse cx="0" cy="10" rx="14" ry="5.5" fill="var(--ic-l)"/><circle cx="0" cy="9" r="3" fill="var(--ic-dk)"/><path class="t2-wf" d="M-8 -14 Q0 -20 8 -14"/><path class="t2-wf b" d="M-16 -20 Q0 -32 16 -20"/><path class="t2-wf c" d="M-24 -26 Q0 -44 24 -26"/>`,
  router: () => t2Shadow(52) + `<line x1="-18" y1="-14" x2="-27" y2="-40" stroke="#ff9bd6" stroke-width="3.4" stroke-linecap="round"/><line x1="8" y1="-16" x2="17" y2="-42" stroke="#ff9bd6" stroke-width="3.4" stroke-linecap="round"/><g transform="translate(0,4)">${t2Slab(10, true, ["#ffe3f3", "#ff9fd2", "#d9559f"])}</g>`,
  core: () => t2Shadow(54) + `<g transform="translate(0,4)">${t2Slab(11, true, ["#ece7ff", "#a99cf5", "#7a68d8"])}</g>`,
  globe: () => `<ellipse cx="0" cy="38" rx="30" ry="5" fill="rgba(0,0,0,.35)"/><g class="t2-float"><circle r="29" fill="url(#t2gGlobe)"/><g clip-path="url(#t2clipGlobe)" fill="none" stroke="rgba(255,255,255,.6)" stroke-width="1.5"><ellipse rx="26" ry="29"><animate attributeName="rx" values="26;0;26" dur="6s" repeatCount="indefinite"/></ellipse><ellipse rx="0" ry="29"><animate attributeName="rx" values="0;26;0" dur="6s" repeatCount="indefinite"/></ellipse><line x1="-29" y1="-14" x2="29" y2="-14"/><line x1="-29" y1="0" x2="29" y2="0"/><line x1="-29" y1="14" x2="29" y2="14"/></g></g>`
};
const t2Icon = n => /access point/i.test(n.kind) ? "ap" : /controller/i.test(n.kind) ? "ctrl" : /server/i.test(n.kind) ? "srv" : /nas/i.test(n.kind) ? (/wd/i.test(n.name) ? "wd" : "nas") : "sw";

/* ---------- layout: dihitung dari TOPO_INV ---------- */
function t2Layout(){
  const M = 14, GAP = 24, DW = 155, P = 15;
  const gs = TOPO_INV.groups.map(g => {
    const n = g.devices.length, cols = n <= 4 ? n : Math.ceil(n / 2), rows = Math.ceil(n / cols);
    return {g, n, cols, rows, w: cols * DW + (cols - 1) * P + 28};
  });
  let x = M; gs.forEach(o => { o.x = x; x += o.w + GAP; });
  const ph = Math.max(...gs.map(o => 42 + o.rows * 200 + (o.rows - 1) * P + 20)), W = Math.max(x - GAP + M, 1000);
  return {gs, W, H: 600 + ph, ph, cx: W / 2};
}

const T2 = {root: null, built: false, lines: null, view: null, holder: null, stage: null, W: 0, H: 0};

function t2Build(root){
  const L = t2Layout(), {gs, W, H, cx} = L, c1 = cx - 231, c2 = cx + 231, I = TOPO_INV;
  const links = [], ends = [[c1, 226], [c2, 226], [cx, 277], [cx, 417], [cx, 526]];
  const link = (id, d, t, dur, dn, up, sp, thin, key) => links.push({id, d, t, dur, dn, up, sp, thin, key: key || ""});
  link("w-isp1", `M${c1} 226V248H${cx}V277`, 1.5, .9, 1, 1, 2.8, 0, "isp-hypernet");
  link("w-isp2", `M${c2} 226V248H${cx}V277`, 1.6, .9, 1, 1, 2.8, 0, "isp-indibiz");
  link("w-rc", `M${cx} 369V417`, 2.5, .6, 2, 1, 1.5);

  const isp = (k, x, t) => {
    const i = I.isps[k];
    const rows = i.rows.map((r, n) => {
      const to = 90 + n * 19, inner = `<span class="k">${esc(r[0])}</span><span class="v">${esc(r[1])}</span>`;
      return r[2] ? `<div class="t2-kv t2-sec" style="top:${to}px">${inner}</div>` : `<div class="t2-kv t2-fix" style="--to:${to}px">${inner}</div>`;
    }).join("");
    return `<div class="t2-g t2-isp t2-rise" data-u="isp-${k}" style="left:${x}px;--t:${t}s"><span class="t2-kd">${esc(i.tag)}</span><span class="t2-pill"><i class="t2-st"></i><span data-u="isp-${k}-t"></span></span><span class="t2-nm">${esc(i.name)}</span><span class="t2-spd" data-u="isp-${k}-dl"></span>${rows}<div class="t2-kv t2-sec" style="top:112px"><span class="k">IP</span><span class="v" data-u="isp-${k}-ip"></span></div><svg class="t2-gl" viewBox="-45 -36 90 80">${T2ICON.globe()}</svg></div>`;
  };
  let h = isp("hypernet", c1 - 205, .7) + isp("indibiz", c2 - 205, .85);
  h += `<div class="t2-g t2-hw t2-rt t2-rise" data-u="rt" style="left:${cx - 180}px;top:281px;--t:2s"><i class="t2-st"></i><svg class="t2-ic" viewBox="-52 -46 104 92" style="--ic-top:#ffe3f3;--ic-l:#ff9fd2;--ic-r:#d9559f;--ic-dk:#7a2c63">${T2ICON.router()}</svg><span class="t2-kd">Router</span><span class="t2-nm">${esc(I.router.name)}</span><span class="t2-stt"><span data-u="rt-ip"></span><span data-u="rt-live"></span><span class="t2-bar" data-u="rt-bar" style="--w:0%"><i></i></span></span></div>`;
  h += `<div class="t2-g t2-hw t2-core t2-rise" data-u="core" tabindex="0" style="left:${cx - 224}px;top:419px;--t:2.7s"><i class="t2-st"></i><svg class="t2-ic" viewBox="-52 -46 104 92" style="--ic-dk:#4a3a9a">${T2ICON.core()}</svg><span class="t2-kd">Core Switch</span><span class="t2-nm">${esc(I.core.name)}</span><span class="t2-ipx" data-u="core-ip"></span><span class="t2-stt"><span data-u="core-live"></span></span><span class="t2-leds">${Array.from({length: I.core.ports}, (_, n) => `<i data-led="${n}"></i>`).join("")}</span></div>`;
  h += `<div class="t2-trunk t2-rise" style="left:${cx + 18}px;top:384px;--t:3.2s">${esc(I.trunk.router)} ⇄ ${esc(I.trunk.core)} · trunk VLAN ${esc(I.trunk.vlans)}</div>`;

  let di = 0;
  gs.forEach((o, gi) => {
    const drop = o.x + o.w / 2;
    ends.push([drop, 600]);
    link("w-g" + gi, `M${cx} 526V571H${drop}V600`, 3.2, 1, 2, 1, 2.8);
    h += `<div class="t2-panel t2-rise" style="left:${o.x}px;top:600px;width:${o.w}px;height:${L.ph}px;--t:${(3.3 + gi * .12).toFixed(2)}s"><span class="t2-plabel">${esc(o.g.title)}</span><span class="t2-pcount">${o.n}</span></div>`;
    o.g.devices.forEach((n, k) => {
      const r = Math.floor(k / o.cols), c = k % o.cols, x = o.x + 14 + c * 170, ty = 642 + r * 215, dcx = x + 77.5, t = 3.5 + di * .1;
      const V = T2V[n.kind === "Controller" ? "violet" : T2G[o.g.id] || "violet"];
      const where = n.port ? `↳ ${n.port}${n.vlan ? " · " + n.vlan : ""}` : n.vlan ? "↳ " + n.vlan : "";
      h += `<div class="t2-g t2-dev t2-rise" tabindex="0" data-u="dev-${di}" style="left:${x}px;top:${ty}px;--t:${t.toFixed(2)}s;--g:${V.g};${V.v}"><i class="t2-st"></i><svg class="t2-ic" viewBox="-52 -46 104 92">${T2ICON[t2Icon(n)]()}</svg><div class="t2-kd">${esc(n.kind)}</div><div class="t2-nm">${esc(n.name)}</div><div class="t2-sb">${esc(n.sub) || "&nbsp;"}</div><div class="t2-ipv" data-u="dev-${di}-ip"></div><div class="t2-pt">${esc(where) || "&nbsp;"}</div><span class="t2-chip" data-u="dev-${di}-live"></span></div>`;
      link("w-d" + di, r === 0 ? `M${drop} 600V634H${dcx}V642` : `M${drop} 600V634H${o.x + 8}V${ty - 8}H${dcx}V${ty}`, 3.9 + di * .08, .6, 1, 1, 1.9 + (di % 3) * .3, 1, "dev-" + di);
      di++;
    });
  });

  let wires = "", pk = "";
  links.forEach((l, i) => {
    const st = `--t:${l.t}s;--dur:${l.dur}s`, kk = l.key ? ` data-w="${l.key}"` : "";
    if (!l.thin) wires += `<path class="t2-wire glow t2-draw"${kk} pathLength="1" style="${st}" d="${l.d}"/>`;
    wires += `<path id="${l.id}" class="t2-wire t2-draw${l.thin ? " thin" : ""}"${kk} pathLength="1" style="${st}" d="${l.d}"/>`;
    const mk = (n, up) => { for (let k = 0; k < n; k++){
      const off = -((l.sp * (k + (up ? .5 : 0) + (i % 4) * .17)) / n);
      pk += `<g class="t2-pkg"${kk}><circle class="${up ? "t2-pk-u" : "t2-pk-d"}" r="${l.thin ? 3 : 4}"><animateMotion dur="${up ? l.sp * 1.25 : l.sp}s" begin="${off.toFixed(2)}s" repeatCount="indefinite"${up ? ' keyPoints="1;0" keyTimes="0;1" calcMode="linear"' : ""}><mpath href="#${l.id}"/></animateMotion></circle></g>`; } };
    mk(l.dn, 0); mk(l.up, 1);
  });
  const nodes = ends.map((p, i) => `<circle class="t2-node t2-fade" style="--t:${(1.4 + i * .3).toFixed(1)}s" cx="${p[0]}" cy="${p[1]}" r="4.5"/>`).join("");
  const lines = `<svg class="t2-lines" id="t2lines" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><defs><linearGradient id="t2gLine" gradientUnits="userSpaceOnUse" x1="0" y1="28" x2="0" y2="${H - 12}"><stop offset="0" stop-color="#12A4D0"/><stop offset=".5" stop-color="#7B55D8"/><stop offset="1" stop-color="#E0309C"/></linearGradient></defs>${wires}<g>${pk}</g>${nodes}</svg>`;

  root.classList.add("topo2", "t2-pre");
  root.innerHTML = `<div class="t2-ctrl"><div class="t2-leg"><span><i style="background:#3fe0a0"></i>normal</span><span><i style="background:#ffc94a"></i>warning</span><span><i style="background:#ff5470"></i>not responding</span><span><i style="background:#8a82ad"></i>not monitored</span><span>packet flow = illustration, status = live data</span></div>
    <div class="t2-btns"><button class="t2-btn" id="t2ip" type="button" aria-pressed="false">Show IP details</button><button class="t2-btn" id="t2replay" type="button">↻ Replay</button><button class="t2-btn" id="t2pause" type="button" aria-pressed="false">Pause</button></div></div>
    <div class="t2-view" id="t2view"><div class="t2-holder" id="t2holder"><div class="t2-stage" id="t2stage" style="width:${W}px;height:${H}px">${lines}${h}</div></div></div>
    <p class="t2-note">Verified ${esc(I.updated)} · source: ${esc(I.source)}</p>`;
  Object.assign(T2, {root, built: true, lines: root.querySelector("#t2lines"), view: root.querySelector("#t2view"), holder: root.querySelector("#t2holder"), stage: root.querySelector("#t2stage"), W, H});

  const ipb = root.querySelector("#t2ip"), pb = root.querySelector("#t2pause");
  ipb.addEventListener("click", () => { const on = root.classList.toggle("t2-ipshow"); ipb.setAttribute("aria-pressed", on); ipb.textContent = on ? "Hide IP details" : "Show IP details"; });
  pb.addEventListener("click", () => {
    const p = root.classList.toggle("t2-paused"); pb.setAttribute("aria-pressed", p); pb.textContent = p ? "Resume" : "Pause";
    try { p ? T2.lines.pauseAnimations() : T2.lines.unpauseAnimations(); } catch (e) {}
  });
  root.querySelector("#t2replay").addEventListener("click", () => {
    root.classList.remove("t2-pre", "play"); void root.offsetWidth; root.classList.add("play");
    try { T2.lines.setCurrentTime(0); } catch (e) {}
  });
  // intro berjalan sekali, saat panel pertama kali terlihat
  const go = () => { root.classList.remove("t2-pre"); root.classList.add("play"); };
  if ("IntersectionObserver" in window) new IntersectionObserver((es, ob) => { if (es.some(e => e.isIntersecting)){ go(); ob.disconnect(); } }, {threshold: .15}).observe(root);
  else go();
  if ("ResizeObserver" in window) new ResizeObserver(t2Fit).observe(T2.view);
  addEventListener("resize", t2Fit); t2Fit();
}
function t2Fit(){
  if (!T2.view) return;
  const s = Math.min(Math.max(T2.view.clientWidth / T2.W, .62), 1.25);
  T2.stage.style.transform = `scale(${s})`;
  T2.holder.style.width = T2.W * s + "px"; T2.holder.style.height = T2.H * s + "px";
}

/* ---------- entry point, dipanggil render() tiap polling ---------- */
function physPanel(p){
  const d = p.data, w = p.wifi && p.wifi.data, sw = p.switch && p.switch.data, hp = p.hpe, hpeD = hp && hp.data, nas = p.nas;
  const infra = Array.isArray(d?.infra) ? d.infra : [];
  const addresses = p.topology || {};
  const lease = p.topologyLeaseDiscovery;
  const liveAddress = key => lease?.live?.includes(key) ? addresses[key] : '';
  const host = re => infra.find(i => re.test(String(i.key)) && i.host)?.host;
  const routerIp = d?.system?.management_ip || p.dns?.host || addresses.router;
  const coreIp = (!p.switch?.error && sw?.management_ip) || liveAddress('core') || host(/^SWITCH$/i) || addresses.core;
  const inf = re => { const x = infra.find(i => re.test(String(i.key))); return x ? (x.status === "up" ? "ok" : x.status === "down" ? "crit" : "na") : "na"; };
  const isp = k => p.error ? undefined : d?.isp?.[k];
  const ispS = k => !isp(k) ? "na" : isp(k).state === "aktif" ? "ok" : isp(k).state === "failover" ? "warn" : "crit";
  const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const portS = n => { const x = sw && n.port && sw.ports.find(q => q.name === n.port); return x ? (x.running ? "ok" : "crit") : "na"; };

  const resolve = n => {   // status + teks live per perangkat
    let s = "na", live = "";
    const discovered = liveAddress(n.port) || liveAddress(n.mon);
    let ip = discovered || addresses[n.port] || addresses[n.mon] || (n.re && host(n.re)) || "";
    if (!ip && n.mon === "hpe") ip = host(/HPE/i);
    if (!ip && n.mon === "nas") ip = host(/SYNOLOGY|DS925/i);
    if (n.mon === "hpe"){
      s = inf(/HPE/);
      if (hp && hp.enabled){
        if (hpeD){ s = hpeD.ports.some(x => x.new_errors > 0) ? "warn" : "ok"; live = `${hpeD.ports.filter(x => x.up).length}/${hpeD.ports.length} ports up`; }
        else { s = hp.error ? "crit" : "na"; live = hp.error ? "unreadable" : "loading…"; }
      }
    } else if (n.mon === "nas"){
      s = inf(/SYNOLOGY|DS925|NAS/);
      if (nas && nas.enabled){
        const nd = nas.data;
        if (nd){
          const bad = nd.disks.some(x => ![1, 2].includes(x.status)) || nd.raids.some(r => r.status !== 1);
          const v = nd.volumes[0], q = v && v.total ? v.used / v.total * 100 : 0;
          s = bad || q >= 95 ? "crit" : q >= 85 ? "warn" : "ok"; live = v ? `${nf0.format(q)}% used` : "online";
        } else { s = nas.error ? "crit" : "na"; live = nas.error ? "unreadable" : "loading…"; }
      }
    } else if (n.mon === "ap"){
      const a = w && w.aps.find(x => (n.names || []).includes(norm(x.name)));
      if (a){ ip = discovered || a.ip || ip; s = a.online ? "ok" : "crit"; live = `${a.clients} clients`; }
    } else if (n.mon === "omada"){
      const o = p.wifi;
      if (o && o.enabled){
        s = o.data && !o.error ? "ok" : o.error ? "crit" : "na";
        live = s === "ok" ? `${o.data.aps.length} AP managed` : o.error ? "unreadable" : "loading…";
      }
    } else if (n.re) s = inf(n.re);
    if (s === "na"){ const ps = portS(n); if (ps !== "na"){ s = ps; live = `${n.port} ${ps === "ok" ? "link up" : "link down"}`; } }
    if (!live) live = s === "na" ? "not monitored" : s === "crit" ? "not responding" : "reachable";
    return {s, live, ip};
  };
  const groups = TOPO_INV.groups.map(g => ({...g, devices: g.devices.map(n => ({...n, ...resolve(n)}))}));
  const swUp = sw ? sw.ports.filter(x => x.running).length : 0;
  const swS = sw ? "ok" : (p.switch && p.switch.enabled && p.switch.error ? "crit" : inf(/SWITCH/));
  const R = {name: TOPO_INV.router.name, s: p.error ? "crit" : !d ? "na" : d.system.cpu >= 80 ? "warn" : "ok",
    live: p.error ? "Router data unavailable" : !d ? "Waiting for router data" : `CPU ${nf0.format(d.system.cpu)}%`};
  const S = {name: TOPO_INV.core.name, ip: coreIp, s: swS, live: sw ? `${swUp}/${sw.ports.length} ports up · CPU ${nf0.format(sw.cpu)}%` : "not monitored"};

  /* --- diagram: dibangun sekali, sesudah itu hanya nilai yang diperbarui --- */
  const root = $("#phys");
  if (!T2.built) t2Build(root);
  const U = {};
  KEYS.forEach(k => {
    const x = isp(k);
    const address=addresses[k];
    const live=p.topologyLeaseDiscovery?.wan?.includes(k);
    U[`isp-${k}-ip`] = {t: address ? address+(live?"":" · Reference") : "Unavailable"};
    U["isp-" + k] = {s: ispS(k)}; U[`isp-${k}-t`] = {t: x ? (STATE[x.state] || STATE.gangguan).t : "No data yet"};
    U[`isp-${k}-dl`] = {t: x ? "↓ " + rate(x.dl) : "—"}; U["w-isp-" + k] = {off: x?.state !== "aktif"};
  });
  U["rt-ip"] = {t: routerIp || ""};
  U["core-ip"] = {t: coreIp || ""};
  U.rt = {s: R.s}; U["rt-live"] = {t: R.live}; U["rt-bar"] = {w: Math.min(100, p.error ? 0 : d?.system?.cpu || 0)};
  U.core = {s: S.s}; U["core-live"] = {t: S.live};
  let di = 0;
  groups.forEach(g => g.devices.forEach(n => {
    U[`dev-${di}-ip`] = {t: n.ip || ""};
    U["dev-" + di] = {s: n.s}; U[`dev-${di}-live`] = {t: n.live}; U["w-dev-" + di] = {off: n.s === "crit"}; di++;
  }));
  root.querySelectorAll("[data-u]").forEach(el => {
    const v = U[el.dataset.u]; if (!v) return;
    if (v.s){ el.classList.remove("t2s-ok", "t2s-warn", "t2s-crit", "t2s-na"); el.classList.add("t2s-" + v.s); }
    if (v.t != null && el.textContent !== v.t) el.textContent = v.t;
    if (v.w != null) el.style.setProperty("--w", v.w + "%");
  });
  root.querySelectorAll("[data-w]").forEach(el => el.classList.toggle("off", !!(U["w-" + el.dataset.w] || {}).off));
  root.querySelectorAll("[data-led]").forEach(el => { const q = sw && sw.ports[+el.dataset.led]; el.classList.toggle("on", !!(q && q.running)); });

  /* --- dokumentasi: tabel inventaris dari data yang sama --- */
  const C = {ok: "#157F54", warn: "#E0A100", crit: "#E5253D", na: "#A596BC"};
  const st = s => `<i style="background:${C[s]}"></i>`;
  const row = (nm, role, ip, up, vlan, s) => `<tr><td>${st(s)}<b>${esc(nm)}</b></td><td>${esc(role)}</td><td>${String(ip || (nm.includes("Unmanaged") ? "Unmanaged" : "-")).split(", ").map(value=>`<code>${esc(value)}</code>`).join("<br>")}</td><td>${esc(up || "-")}</td><td>${esc(vlan || "-")}</td></tr>`;
  const tr = t => `<tr class="tier"><td colspan="5">${esc(t)}</td></tr>`;
  const T = TOPO_INV.trunk;
  const leaseStatus = lease?.state === "connected" ? `Router DHCP lease · ${Number(lease.matched)||0} devices matched` :
    lease?.state === "unconfigured" ? "Router DHCP lease · RouterOS settings missing on portal server" :
    lease?.state === "failed" ? "Router DHCP lease · read failed, check portal log" :
    lease?.state === "waiting" ? "Router DHCP lease · waiting for first read" :
    lease?.state === "disabled" ? "Router DHCP lease · disabled on portal server" : "";
  const switchStatus = lease?.switch === 'connected' ? `Switch neighbor discovery · ${Number(lease.neighbors)||0} addresses matched` :
    lease?.switch === 'failed' ? 'Switch neighbor discovery · read failed, check portal log' : '';
  const docHtml = `<summary>Inventory &amp; documentation <span class="muted sub">· layout verified ${esc(TOPO_INV.updated)}</span></summary>
    <div class="tablewrap"><table><thead><tr><th>Device</th><th>Role</th><th>IP</th><th>Uplink port (core)</th><th>VLAN</th></tr></thead><tbody>
    ${tr("Tier 1 · Internet")}${row("Hypernet", "ISP 1", addresses.hypernet, "router ether1", "-", ispS("hypernet"))}${row("IndiBiz", "ISP 2", addresses.indibiz, "router ether2", "-", ispS("indibiz"))}
    ${tr("Tier 2 · Edge")}${row(R.name, "Router, NAT, QoS, failover", routerIp, `${T.router} → core ${T.core}`, "trunk " + T.vlans, R.s)}
    ${tr("Tier 3 · Core")}${row(S.name, "Core switch, VLAN bridge", S.ip, T.core + " (backbone)", "trunk", S.s)}
    ${groups.map(g => tr("Tier 4 · " + g.title) + g.devices.map(n => row(n.name + (n.sub ? " (" + n.sub + ")" : ""), n.kind, n.ip, n.port, n.vlan, n.s)).join("")).join("")}
    </tbody></table></div>
    <div class="lgd"><span><i style="background:${C.ok}"></i>OK</span><span><i style="background:${C.warn}"></i>Warning</span><span><i style="background:${C.crit}"></i>Down / not responding</span><span><i style="background:${C.na}"></i>Not monitored</span></div>
    <ul>${[leaseStatus,switchStatus].filter(Boolean).map(status=>'<li>'+esc(status)+'</li>').join('')}<li>LAN addresses use matched router leases and switch neighbors where available. ISP addresses come from router WAN interfaces. A dash means no address is available or the device is unmanaged.</li><li>Port status alone does not confirm that a device is reachable.</li></ul>`;
  setHtml($("#physDoc"), "physdoc", docHtml, docHtml);

  /* --- daftar mobile --- */
  const prow = n => `<li><span class="pd ${n.s}"></span><b>${esc(n.name)}${n.ip ? `<code>${esc(n.ip)}</code>` : ""}</b><span class="muted">${esc(n.sub || n.live || "")}</span></li>`;
  const line = (name, key) => prow({name, ip: addresses[key], s: ispS(key), sub: isp(key) ? "↓ " + rate(isp(key).dl) : "No data yet"});
  const mob = `<li class="grp">Internet</li>${line("Hypernet", "hypernet")}${line("IndiBiz", "indibiz")}` +
    `<li class="grp">Core</li>${prow({name: R.name, ip: routerIp, s: R.s, sub: R.live})}${prow({name: S.name, ip: coreIp, s: S.s, sub: S.live})}` +
    groups.map(g => `<li class="grp">${esc(g.title)}</li>${g.devices.map(n => prow({name: n.name, ip: n.ip, s: n.s, sub: (n.port ? n.port + " · " : "") + n.live})).join("")}`).join("");
  setHtml($("#physM"), "physm", mob, mob);
}
