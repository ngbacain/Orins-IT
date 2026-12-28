const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const nf1 = new Intl.NumberFormat("en-US", {maximumFractionDigits: 1});
const nf0 = new Intl.NumberFormat("en-US", {maximumFractionDigits: 0});
function rate(bps){
  if (bps == null) return "–";
  if (bps >= 1e9) return nf1.format(bps/1e9) + " Gbps";
  if (bps >= 1e6) return nf1.format(bps/1e6) + " Mbps";
  if (bps >= 1e3) return nf1.format(bps/1e3) + " kbps";
  return nf0.format(bps) + " bps";
}
function bytes(b){
  const u = ["B","KB","MB","GB","TB"]; let i = 0;
  while (b >= 1024 && i < u.length-1){ b /= 1024; i++; }
  return nf1.format(b) + " " + u[i];
}
function ago(s){
  if (s == null) return "never";
  if (s < 60) return nf0.format(s) + " s ago";
  if (s < 3600) return nf0.format(s/60) + " min ago";
  if (s < 86400) return nf0.format(s/3600) + " h ago";
  return nf0.format(s/86400) + " d ago";
}
const STATE = {
  aktif:    {t: "Active",     c: "#4ADE9F"},
  failover: {t: "Failed over", c: "#FF9F43"},
  gangguan: {t: "Fault",  c: "#FF7B7B"},
  putus:    {t: "Down",     c: "#FF7B7B"},
};
const TOPO_ST = {aktif: "#0E8F5B", failover: "#B86200", gangguan: "#C42B2B", putus: "#C42B2B"};
const KEYS = ["hypernet", "indibiz"];
const SHORT = {hypernet: "hyp", indibiz: "ind"};
const COLOR = {hypernet: "var(--hyp-d)", indibiz: "var(--ind-d)"};

/* ---------- mode animasi ---------- */
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const calm = () => document.body.classList.contains("calm") || reduce.matches;
function setCalm(on, save = false){
  document.body.classList.toggle("calm", on);
  const b = $("#calmBtn");
  b.textContent = on ? "Animation: off" : "Animation: on";
  b.setAttribute("aria-pressed", String(on));
  if (save) try { localStorage.setItem("orins-calm", on ? "1" : "0"); } catch (e) {}
}
$("#calmBtn").addEventListener("click", () => setCalm(!document.body.classList.contains("calm"), true));
$("#fsBtn").addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else (document.documentElement.requestFullscreen || (() => Promise.resolve())).call(document.documentElement).catch(() => {});
});
document.addEventListener("fullscreenchange", () => { $("#fsBtn").textContent = document.fullscreenElement ? "Exit full screen" : "Full screen"; });
const calmByDefault = document.documentElement.dataset.module !== "infrastruktur";
try {
  const saved = localStorage.getItem("orins-calm");
  setCalm(saved === null ? calmByDefault : saved === "1");
} catch (e) { setCalm(calmByDefault); }
function setTv(on){
  document.body.classList.toggle("tv", on);
  const b = $("#tvBtn"); b.textContent = on ? "Exit TV mode" : "TV mode"; b.setAttribute("aria-pressed", String(on));
}
$("#tvBtn").addEventListener("click", () => {
  const on = !document.body.classList.contains("tv"); setTv(on);
  if (on && !document.fullscreenElement) (document.documentElement.requestFullscreen || (() => Promise.resolve())).call(document.documentElement).catch(() => {});
  if (!on && document.fullscreenElement) document.exitFullscreen();
});
if (/[?&]tv=1\b/.test(location.search)) setTv(true);

function tween(el, to, fmt){
  if (!el) return;
  el.textContent = fmt(to);   // langsung lompat ke angka berikutnya
  el.__v = to;
}
function flash(el, force){
  if (!el || (calm() && !(force && !reduce.matches))) return;
  el.classList.remove("flash"); void el.getBoundingClientRect(); el.classList.add("flash");
}

const hhmm = t => new Date(t * 1000).toLocaleTimeString([], {hour: "2-digit", minute: "2-digit", hour12: false});
function topoBanner(d, p, stale, ageS){
  const items = [];
  if (stale) items.push(["stale", "◌", p && p.error ? `Router unreachable. These values are from ${ago(ageS)} and may be out of date.` : `Data is stale (last update ${ago(ageS)}). These values may be out of date.`]);
  if (d){
    const bad = KEYS.filter(k => d.isp[k].state !== "aktif");
    const since = k => { const e = ((p && p.events) || []).filter(z => z.key === k && z.to !== "aktif").pop(); return e ? ` since ${hhmm(e.t)}` : ""; };
    const how = {failover: "failed over", gangguan: "not responding (all probes failing)", putus: "down (interface not running)"};
    if (bad.length === 2) items.push(["crit", "⚠", "Both internet paths are down, so no VLAN has internet access."]);
    else bad.forEach(k => {
      const o = KEYS.find(z => z !== k), ox = d.isp[o], moved = d.vlans.filter(v => v.pref === k && v.eff === o).map(v => v.label);
      const load = ox.util >= 0.7 ? ` ${ox.name} is now at ${nf0.format(ox.util * 100)}% of its capacity.` : "";
      items.push([d.isp[k].state === "failover" ? "warn" : "crit", "⚠",
        `${d.isp[k].name} is ${how[d.isp[k].state] || d.isp[k].state}${since(k)}. ` +
        (moved.length ? `${moved.length} VLAN${moved.length > 1 ? "s" : ""} rerouted to ${ox.name}: ${moved.join(", ")}.` : "No VLAN was using it.") + load]);
    });
  }
  const fo = d && d.failover, nm = k => d.isp[k].name;
  if (fo && fo.status === "ok") items.push(["ok", "✓", `Failover verified: ${rate(fo.seen)} from the rerouted VLANs is flowing through ${nm(fo.to)}.`]);
  if (fo && fo.status === "fail") items.push(["crit", "⚠", `Failover is not carrying traffic: ${fo.vlans.length} rerouted VLAN${fo.vlans.length > 1 ? "s" : ""} (${fo.clients} clients) show only ${rate(fo.seen)} on ${nm(fo.to)}. Check the routing rules and the default route of ${nm(fo.to)}.`]);
  const html = items.map(([l, ic, t]) => `<div class="tb ${l}"><b>${ic}</b><span>${esc(t)}</span></div>`).join("");
  setHtml($("#topoAlert"), "tbanner", html, html);
  $("#ov").classList.toggle("stale", !!stale);
}
function topoChecks(d, p){
  const chips = [], L = (l, t, tip) => chips.push([l, t, tip || ""]);
  const dns = p.dns, tg = dns && dns.targets && dns.targets[dns.host];
  if (tg) L(dns.status === "ok" ? "ok" : dns.status === "slow" ? "warn" : "crit", tg.ms == null ? "DNS no answer" : `DNS ${nf0.format(tg.ms)} ms`,
    "Time for the router's DNS to resolve a name that is not in its cache (the resolver your clients use)");
  else L("muted", dns && dns.error ? "DNS n/a" : "DNS measuring…");
  KEYS.forEach(k => { const x = d.dns_isp && d.dns_isp[k]; if (x) L(x.status === "up" ? "ok" : x.status === "down" ? "crit" : "muted", `DNS via ${d.isp[k].name} ${x.status === "up" ? "up" : x.status === "down" ? "down" : "checking…"}`, `Router netwatch DNS probe${x.server ? " to " + x.server : ""}`); });
  const fo = d.failover || {status: "none"};
  if (fo.status === "ok") L("ok", `Failover verified · ${rate(fo.seen)} via ${d.isp[fo.to].name}`);
  else if (fo.status === "pending") L("warn", "Failover: verifying traffic…");
  else if (fo.status === "fail") L("crit", `Failover: no traffic on ${d.isp[fo.to].name}`);
  else if (fo.status === "idle") L("muted", "Failover: rerouted VLANs are idle");
  else L("muted", "Failover not active");
  const pools = d.vlans.filter(v => v.pool).sort((a, b) => b.pool.pct - a.pool.pct);
  if (!pools.length) L("muted", "DHCP pools n/a", "The router did not report address pools");
  else {
    const hot = pools.filter(v => v.pool.pct >= 85);
    if (hot.length) hot.slice(0, 3).forEach(v => L(v.pool.pct >= 95 ? "crit" : "warn", `DHCP ${v.label} ${nf0.format(v.pool.pct)}%`, `${v.pool.used} of ${v.pool.total} addresses in use`));
    else L("ok", `DHCP pools OK · max ${nf0.format(pools[0].pool.pct)}% (${pools[0].label})`, `${pools[0].pool.used} of ${pools[0].pool.total} addresses in use`);
  }
  const html = `<span class="evh">Checks</span>` + chips.map(([l, t, tip]) => `<span class="ck ${l}" title="${esc(tip)}"><i></i>${esc(t)}</span>`).join("");
  setHtml($("#topoChk"), "tev chk", html, html);
}
function topoEvents(p){
  const ev = ((p && p.events) || []).slice(-4).reverse(), L = {aktif: "active", failover: "failed over", gangguan: "not responding", putus: "down"};
  const html = ev.length ? `<span class="evh">Recent</span>` + ev.map(e => `<span class="evi"><b>${hhmm(e.t)}</b> ${esc(e.name)}: ${L[e.from] || e.from} → ${L[e.to] || e.to}</span>`).join("")
    : `<span class="evh">Recent</span><span class="evi muted">no ISP state changes since the dashboard server started</span>`;
  setHtml($("#topoEv"), "tev", html, html);
}
/* detail VLAN: klik pill di peta */
let vpopKey = null, apKey = null, ssidKey = null, lastD = null, lastP = null;
function renderVpop(){
  const el = $("#vpop"), d = lastD;
  const v = d && d.vlans.find(z => z.key === vpopKey);
  if (!v){ if (!apKey) el.hidden = true; return; }
  const isp = d.isp[v.eff], moved = v.pref !== v.eff, pr = (d.vlan_profile || {})[v.key] || {avg: [], samples: 0};
  const sum = o => (o.hyp || 0) + (o.ind || 0), lim = v.eff === "hypernet" ? v.dl.limit_hyp : v.dl.limit_ind, limU = v.eff === "hypernet" ? v.ul.limit_hyp : v.ul.limit_ind;
  const avg = pr.avg.map(x => x || 0), mx = Math.max(1, ...avg), hr = new Date().getHours();
  const peak = avg.indexOf(Math.max(...avg)), ready = pr.samples >= 720;
  const bars = avg.map((x, h) => `<i class="${h === hr ? "now" : ""}" style="height:${Math.max(3, x / mx * 100)}%" title="${String(h).padStart(2, "0")}:00 · avg ${rate(x)}"></i>`).join("");
  el.innerHTML = `<div class="vp-card" role="dialog" aria-label="${esc(v.label)} details">
    <button class="vp-x" type="button" aria-label="Close">×</button>
    <h3>${esc(v.label)} <small>${esc(v.subnet)}</small></h3>
    <dl class="vp-kv">
      <div><dt>Clients</dt><dd>${nf0.format(v.clients || 0)}</dd></div>
      <div><dt>Exit path</dt><dd>${esc(isp.name)}${moved ? ` <em>rerouted</em>` : ""}</dd></div>
      <div><dt>Download now</dt><dd>${rate(sum(v.dl))}${lim ? ` <small>of ${rate(lim)}</small>` : ""}</dd></div>
      <div><dt>Upload now</dt><dd>${rate(sum(v.ul))}${limU ? ` <small>of ${rate(limU)}</small>` : ""}</dd></div>
    </dl>
    ${v.pool ? `<div class="vp-pool"><div class="vp-ph"><span>DHCP pool <b>${esc(v.pool.name)}</b></span><span class="${v.pool.pct >= 95 ? "crit" : v.pool.pct >= 85 ? "warn" : ""}">${nf0.format(v.pool.used)} of ${nf0.format(v.pool.total)} addresses (${nf0.format(v.pool.pct)}%)</span></div><div class="vp-pb"><i class="${v.pool.pct >= 95 ? "crit" : v.pool.pct >= 85 ? "warn" : ""}" style="width:${Math.min(100, v.pool.pct)}%"></i></div></div>` : ""}
    ${moved ? `<p class="vp-note">Prefers ${esc(d.isp[v.pref].name)}, currently using ${esc(isp.name)} because the preferred path is not active.</p>` : ""}
    <div class="vp-h"><b>Busy hours</b><span>${ready ? `busiest around ${String(peak).padStart(2, "0")}:00 (avg ${rate(avg[peak])})` : "still collecting data, check again after a few hours"}</span></div>
    <div class="vp-bars">${bars}</div>
    <div class="vp-axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div></div>`;
  el.hidden = false;
}
function openVlan(key){ apKey = null; ssidKey = null; vpopKey = key; renderVpop(); const x = $("#vpop .vp-x"); if (x) x.focus(); }
function closeVlan(){ vpopKey = null; apKey = null; ssidKey = null; $("#vpop").hidden = true; }
function renderAp(){
  const el = $("#vpop"), w = lastP && lastP.wifi, a = w && w.data && w.data.aps.find(z => z.name === apKey);
  if (!a){ el.hidden = true; return; }
  const list = a.list || [];
  const sig = c => c.sig != null ? ` · ${c.sig}%` : c.rssi != null ? ` · ${c.rssi} dBm` : "";
  el.innerHTML = `<div class="vp-card wide" role="dialog" aria-label="${esc(a.name)} clients">
    <button class="vp-x" type="button" aria-label="Close">×</button>
    <h3>${esc(a.name)} <small>${esc(a.model || "")}${a.ip ? " · " + esc(a.ip) : ""}</small></h3>
    <div class="vp-h"><b>${list.length} connected devices</b><span>${a.online ? "Online" : "Offline"}</span></div>
    ${list.length ? `<ul class="apcl">${list.map(c => `<li><span><b>${esc(c.name)}</b>
      <div class="sub muted">${esc(c.ip || "")} · ${esc(c.mac || "")}</div>
      <div class="sub muted">${esc(c.ssid || "")}${c.band ? " · " + esc(c.band) : ""}${sig(c)}</div></span>
      <span class="sub">${bytes(c.bytes)}</span></li>`).join("")}</ul>` : '<p class="empty">No devices connected.</p>'}</div>`;
  el.hidden = false;
}
function openAp(n){ vpopKey = null; ssidKey = null; apKey = n; renderAp(); const x = $("#vpop .vp-x"); if (x) x.focus(); }
function renderSsid(){
  const el = $("#vpop"), w = lastP && lastP.wifi, d = w && w.data;
  if (!d || !ssidKey){ el.hidden = true; return; }
  const rows = [];
  d.aps.forEach(a => (a.list || []).forEach(c => { if (c.ssid === ssidKey) rows.push({...c, ap: a.name}); }));
  rows.sort((a, b) => b.bytes - a.bytes);
  const perAp = {}; rows.forEach(c => { perAp[c.ap] = (perAp[c.ap] || 0) + 1; });
  const sig = c => c.sig != null ? ` · ${c.sig}%` : c.rssi != null ? ` · ${c.rssi} dBm` : "";
  el.innerHTML = `<div class="vp-card wide" role="dialog" aria-label="${esc(ssidKey)} clients">
    <button class="vp-x" type="button" aria-label="Close">×</button>
    <h3>${esc(ssidKey)} <small>SSID</small></h3>
    <div class="vp-h"><b>${rows.length} connected devices</b><span>${Object.keys(perAp).length} AP</span></div>
    ${rows.length ? `<div class="chips" style="margin:0 0 6px">${Object.entries(perAp).sort((a, b) => b[1] - a[1]).map(([n, k]) => `<span class="chip">${esc(n)} · ${k}</span>`).join("")}</div>
    <ul class="apcl">${rows.map(c => `<li><span><b>${esc(c.name)}</b>
      <div class="sub muted">${esc(c.ip || "")} · ${esc(c.mac || "")}</div>
      <div class="sub muted">AP: <b>${esc(c.ap)}</b>${c.band ? " · " + esc(c.band) : ""}${sig(c)}</div></span>
      <span class="sub">${bytes(c.bytes)}</span></li>`).join("")}</ul>` : '<p class="empty">No devices connected to this SSID.</p>'}</div>`;
  el.hidden = false;
}
function openSsid(n){ vpopKey = null; apKey = null; ssidKey = n; renderSsid(); const x = $("#vpop .vp-x"); if (x) x.focus(); }
$("#wifi").addEventListener("click", e => { const c = e.target.closest(".chip[data-ssid]"); if (c) openSsid(c.dataset.ssid); });
$("#wifi").addEventListener("click", e => { const c = e.target.closest(".ap[data-ap]"); if (c) openAp(c.dataset.ap); });
$("#wifi").addEventListener("keydown", e => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const c = e.target.closest && e.target.closest(".ap[data-ap]");
  if (c){ e.preventDefault(); openAp(c.dataset.ap); }
});
$("#vpop").addEventListener("click", e => { if (e.target.id === "vpop" || e.target.closest(".vp-x")) closeVlan(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeVlan(); });
/* ---------- grafik: dibangun sekali, garis bergeser halus ---------- */
function buildChart(el, name){
  el.innerHTML = `
    <figcaption>
      <span><b class="nm">${name}</b> <span class="muted st"></span></span>
      <span>↓ <b class="dlv">–</b> &nbsp; ↑ <b class="ulv">–</b> &nbsp; <span class="muted">peak ↓ <span class="pk">–</span></span></span>
    </figcaption>
    <div class="plot">
      <svg viewBox="0 0 400 120" preserveAspectRatio="none" aria-hidden="true">
        <g class="grid"><line x1="0" x2="400" y1="29" y2="29"/><line x1="0" x2="400" y1="57" y2="57"/><line x1="0" x2="400" y1="85" y2="85"/></g>
        <path class="a"/><path class="l1"/><path class="l2"/>
      </svg>
      <span class="ymax muted"></span><span class="live"></span>
    </div>
    <p class="muted legend">Solid line = download, dashed = upload</p>`;
}
function setD(p, v){ p.setAttribute("d", v); p.style.d = `path("${v}")`; }
function updChart(el, hist, iDl, iUl, state){
  el.querySelector(".st").textContent = (STATE[state] || {}).t || "";
  if (hist.length < 2) return;
  const W = 400, H = 120;
  const t0 = hist[0][0], t1 = hist[hist.length - 1][0] || t0 + 1;
  const max = Math.max(1e6, ...hist.map(p => Math.max(p[iDl], p[iUl]))) * 1.12;
  const x = t => ((t - t0) / (t1 - t0) * W).toFixed(1);
  const y = v => (H - 3 - (v / max) * (H - 10)).toFixed(1);
  const path = i => hist.map((p, k) => (k ? "L" : "M") + x(p[0]) + " " + y(p[i])).join("");
  setD(el.querySelector(".a"), path(iDl) + `L${W} ${H}L0 ${H}Z`);
  setD(el.querySelector(".l1"), path(iDl));
  setD(el.querySelector(".l2"), path(iUl));
  const last = hist[hist.length - 1];
  el.querySelector(".live").style.top = (y(last[iDl]) / H * 100) + "%";
  el.querySelector(".ymax").textContent = rate(max / 1.12);
  tween(el.querySelector(".dlv"), last[iDl], rate);
  tween(el.querySelector(".ulv"), last[iUl], rate);
  tween(el.querySelector(".pk"), Math.max(...hist.map(p => p[iDl])), rate);
}

/* ---------- tabel VLAN: baris tetap, isi diperbarui ---------- */
function buildVlan(d){
  const cell = n => `<td><div class="cell"><div class="val"><b class="${n}v">–</b><span class="muted ${n}l"></span></div>
    <span class="bar"><i class="${n}h" style="background:var(--hyp)"></i><i class="${n}i" style="background:var(--ind)"></i></span></div></td>`;
  $("#vlanBody").innerHTML = d.vlans.map(v => `<tr data-k="${esc(v.key)}">
    <td><b>${esc(v.label)}</b><div class="muted sub">${esc(v.subnet)}</div><div class="muted sub pl"></div></td>
    <td class="r"><span class="cl">0</span></td><td class="jl"></td>${cell("dl")}${cell("ul")}</tr>`).join("");
}
function updVlan(d){
  const name = k => k === "hypernet" ? "Hypernet" : "IndiBiz";
  d.vlans.forEach(v => {
    const tr = $(`#vlanBody tr[data-k="${v.key}"]`); if (!tr) return;
    tween(tr.querySelector(".cl"), v.clients, x => nf0.format(x));
    const pl = tr.querySelector(".pl");
    pl.textContent = v.pool ? `DHCP pool ${nf0.format(v.pool.used)}/${nf0.format(v.pool.total)} (${nf0.format(v.pool.pct)}%)` : "";
    pl.className = "muted sub pl" + (v.pool && v.pool.pct >= 95 ? " crit" : v.pool && v.pool.pct >= 85 ? " warn" : "");
    const jl = tr.querySelector(".jl"), sig = v.pref + ">" + v.eff;
    if (jl.dataset.sig !== sig){
      jl.dataset.sig = sig;
      jl.innerHTML = v.pref === v.eff
        ? `<span class="isp-tag"><i style="background:var(--${SHORT[v.eff]})"></i>${name(v.eff)}</span>`
        : `<span class="moved">${name(v.pref)} → ${name(v.eff)}</span>`;
    }
    [["dl", v.dl], ["ul", v.ul]].forEach(([n, dir]) => {
      const lim = v.eff === "hypernet" ? dir.limit_hyp : dir.limit_ind, cap = Math.max(lim, 1);
      let h = dir.hyp / cap * 100, i = dir.ind / cap * 100;
      const s = h + i; if (s > 100){ h = h / s * 100; i = i / s * 100; }
      tween(tr.querySelector("." + n + "v"), dir.hyp + dir.ind, rate);
      tr.querySelector("." + n + "l").textContent = "limit " + (lim ? rate(lim) : "–");
      tr.querySelector("." + n + "h").style.width = h + "%";
      tr.querySelector("." + n + "i").style.width = i + "%";
    });
  });
}

/* ---------- panel router: gauge ala speedometer ---------- */
const ARC = "M21.9 80A44 44 0 1 1 98.1 80";
function gaugeHtml(id, label){
  return `<div class="gauge"><svg viewBox="0 0 120 92" role="img" aria-label="${label}">
    <path class="gt" d="${ARC}" pathLength="100"/>
    <path class="gv" id="${id}A" d="${ARC}" pathLength="100" style="stroke-dasharray:0 100;stroke:#5B338A"/>
    <g class="nd" id="${id}N"><line x1="60" y1="58" x2="60" y2="26"/><circle cx="60" cy="58" r="4"/></g>
    <text class="gx" id="${id}V" x="60" y="84" text-anchor="middle">–</text></svg>
    <div class="gl">${label}</div><div class="gs" id="${id}S"></div></div>`;
}
function setGauge(id, pct, val, fmt, sub, lvl){
  pct = Math.max(0, Math.min(100, pct || 0));
  const a = $(`#${id}A`); a.style.strokeDasharray = `${pct} 100`;
  a.style.stroke = lvl === "crit" ? "#E5253D" : lvl === "warn" ? "#F0B400" : "#5B338A";
  $(`#${id}N`).style.transform = `rotate(${-120 + pct * 2.4}deg)`;
  tween($(`#${id}V`), val, fmt); $(`#${id}S`).textContent = sub;
}
function buildSys(){
  $("#sys").innerHTML = `<div class="gauges">${[["cpu", "CPU"], ["mem", "Memory"], ["hdd", "Storage"], ["tmp", "Temp"], ["cnx", "Connections"]].map(([i, l]) => gaugeHtml(i, l)).join("")}</div>
    <dl><dt>Uptime</dt><dd id="upt"></dd><dt>RouterOS</dt><dd id="ver"></dd><div id="gw" style="display:contents"></div></dl>`;
}
const lv = (p, w, c) => p >= c ? "crit" : p >= w ? "warn" : "ok";
function updSys(d){
  const s = d.system, pc = v => v == null ? "–" : nf0.format(v) + "%";
  const mem = s.mem_total ? (1 - s.mem_free / s.mem_total) * 100 : 0, hdd = s.hdd_total ? (1 - s.hdd_free / s.hdd_total) * 100 : 0;
  setGauge("cpu", s.cpu, s.cpu, pc, "current load", lv(s.cpu, 50, 80));
  setGauge("mem", mem, mem, pc, `${bytes(s.mem_total - s.mem_free)} / ${bytes(s.mem_total)}`, lv(mem, 70, 90));
  setGauge("hdd", hdd, hdd, pc, `${bytes(s.hdd_total - s.hdd_free)} / ${bytes(s.hdd_total)}`, lv(hdd, 75, 90));
  const t = s.temperature;
  setGauge("tmp", t, t, v => v == null ? "–" : nf0.format(v) + "°", t == null ? "unavailable" : "scale 0–100 °C", t == null ? "ok" : lv(t, 55, 70));
  const c = s.conn_total, cp = c != null && s.conn_max ? c / s.conn_max * 100 : 0;
  setGauge("cnx", cp, c, v => v == null ? "–" : nf0.format(v), s.conn_max ? `of ${nf0.format(s.conn_max)}` : "", lv(cp, 60, 85));
  $("#upt").textContent = s.uptime || "–";
  $("#ver").textContent = s.version || "–";
  $("#gw").innerHTML = d.gateways.map(g => `<dt>${esc(g.name.replace("DIAG-", "Gateway ").replace("-GW", ""))}</dt>
    <dd>${g.status === "up" ? '<span class="ok-t">Responding</span>' : g.status === "down" ? '<span class="crit-t">Not responding</span>' : '<span class="muted">Checking…</span>'}</dd>`).join("");
}

/* ---------- panel lain: hanya digambar ulang jika isinya berubah ---------- */
const sigs = {};
function setHtml(el, key, sig, html){
  if (sigs[key] === sig) return;
  sigs[key] = sig; el.innerHTML = html;
}
function vpnPanel(d){
  const sig = JSON.stringify(d.vpn.map(p => [p.name, p.endpoint, p.connected, Math.round((p.handshake ?? -1) / 10), p.rx, p.tx]));
  setHtml($("#vpn"), "vpn", sig, d.vpn.length ? d.vpn.map(p => `
    <li><span><b>${esc(p.name)}</b><div class="sub">${p.endpoint ? esc(p.endpoint) + " · " : ""}handshake ${ago(p.handshake)}</div></span>
    <span style="text-align:right">${p.connected ? '<span class="ok-t">Connected</span>' : '<span class="muted">Inactive</span>'}
    <div class="sub">↓ ${bytes(p.rx)} ↑ ${bytes(p.tx)}</div></span></li>`).join("")
    : '<li class="empty">No WireGuard peers yet.</li>');
}
function secPanel(d){
  const names = {ssh_blacklist: "SSH (port 953)", winbox_blacklist: "Winbox (port 9000)", blocked: "DoS detected", blacklist: "General blacklist"};
  setHtml($("#secCounts"), "sc", JSON.stringify(d.security.counts), Object.entries(d.security.counts).map(([k, n]) =>
    `<dt>${names[k] || k}</dt><dd>${n ? `<b class="warn-t">${n}</b> addresses` : '<span class="muted">0</span>'}</dd>`).join(""));
  setHtml($("#secRecent"), "sr", JSON.stringify(d.security.recent.map(r => [r.address, r.list])), d.security.recent.length ? d.security.recent.map(r =>
    `<li><span><b>${esc(r.address)}</b></span><span class="sub">${esc(names[r.list] || r.list)} · left ${esc(r.timeout || "–")}</span></li>`).join("")
    : '<li class="empty">No addresses are currently blocked.</li>');
}
const seenLog = new Set(); let logReady = false;
function logPanel(d){
  const keyOf = l => l.time + "|" + l.message;
  const sig = d.log.map(keyOf).join("\n");
  if (sigs.log === sig) return;
  sigs.log = sig;
  $("#log").innerHTML = d.log.length ? d.log.map(l => {
    const lvl = /critical/.test(l.topics) ? "critical" : /error/.test(l.topics) ? "error" : /warning/.test(l.topics) ? "warning" : "info";
    const fresh = logReady && !seenLog.has(keyOf(l)) ? " fresh" : "";
    return `<div class="logline ${lvl}${fresh}"><span class="tm">${esc(l.time)}</span><span class="msg">${esc(l.message)}</span></div>`;
  }).join("") : '<p class="empty">No important events yet.</p>';
  d.log.forEach(l => seenLog.add(keyOf(l)));
  logReady = true;
}

/* ---------- WiFi (Omada) + KPI ---------- */
function wifiAlerts(w){
  if (!w || !w.enabled) return [];
  const out = (w.data ? w.data.aps : []).filter(a => !a.online).map(a => ({level: "crit", text: `AP ${a.name} offline`}));
  if (w.error) out.push({level: "warn", text: "Omada unreadable: " + w.error});
  return out;
}
function wifiPanel(w){
  const el = $("#wifi");
  if (!w || !w.enabled){ setHtml(el, "wifi", "off", '<p class="empty">Omada is not configured (set OMADA_URL, OMADA_CLIENT_ID, OMADA_CLIENT_SECRET).</p>'); return; }
  const d = w.data;
  if (!d){ setHtml(el, "wifi", "err" + w.error, `<p class="empty">${w.error ? "Could not read Omada: " + esc(w.error) : "Loading Omada data…"}</p>`); return; }
  const total = Math.max(1, d.aps.reduce((s, a) => s + a.clients, 0));
  $("#wifiMeta").textContent = `${d.clients_wifi} WiFi clients · ${d.aps.filter(a => a.online).length}/${d.aps.length} AP online`;
  setHtml(el, "wifi", JSON.stringify(d) + (w.error || ""), `
        <div class="aps">${d.aps.map(a => `<div class="ap${a.online ? "" : " off"}" data-ap="${esc(a.name)}" tabindex="0" role="button" aria-label="${esc(a.name)}: connected devices">
      <div class="apn"><b>${esc(a.name)}</b><span class="pill ${a.online ? "ok" : "crit"}">${a.online ? "Online" : "Offline"}</span></div>
      <div class="apc"><span class="big">${a.clients}</span> clients</div>
      <span class="bar"><i style="width:${a.clients / total * 100}%;background:linear-gradient(90deg,var(--yellow),var(--pink))"></i></span>
      <div class="sub muted">${esc(a.model || "")} ${a.ip ? "· " + esc(a.ip) : ""}</div></div>`).join("")}</div>
    ${d.ssids.length ? `<div class="chips">${d.ssids.map(s => `<button type="button" class="chip" data-ssid="${esc(s.name)}" title="Show devices on ${esc(s.name)}">${esc(s.name)} · ${s.count}</button>`).join("")}</div>` : ""}
    ${d.top.length ? `<ul class="list">${d.top.map(c => `<li><span><b>${esc(c.name)}</b><div class="sub">${esc(c.ip || "")} ${c.ssid ? "· " + esc(c.ssid) : ""} ${c.ap ? "· " + esc(c.ap) : ""}</div></span><span class="sub">${bytes(c.bytes)}</span></li>`).join("")}</ul>` : ""}
    ${w.error ? `<p class="errnote">Last update failed: ${esc(w.error)}</p>` : ""}`);
}
function kpis(d, w){
  const wd = w && w.data, it = (l, v) => `<span class="ovs-i"><small>${l}</small><b>${v}</b></span>`;
  const tdl = KEYS.reduce((s, k) => s + (d.isp[k].dl || 0), 0), tul = KEYS.reduce((s, k) => s + (d.isp[k].ul || 0), 0);
  const parts = [it("Total ↓", rate(tdl)), it("Total ↑", rate(tul))];
  if (wd) parts.push(it("WiFi clients", nf0.format(wd.clients_wifi)), it("AP online", `${wd.aps.filter(a => a.online).length}/${wd.aps.length}`));
  const html = parts.join("");
  setHtml($("#kpis"), "kpis", html, html);
}

/* ---------- device icons ---------- */
const ICON = {
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3.2 3.2 3.2 14.8 0 18M12 3c-3.2 3.2-3.2 14.8 0 18"/>',
  router: '<rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 16.5h.01M11 16.5h.01M7 13V8M17 13V8"/>',
  switch: '<rect x="2.5" y="7" width="19" height="10" rx="2"/><path d="M6.5 11v3M10.5 11v3M14.5 11v3M18 11v3"/>',
  ap: '<path d="M5 10a10 10 0 0 1 14 0M8 13.5a6 6 0 0 1 8 0"/><circle cx="12" cy="17.5" r="1.3"/>'
};
function icon(k, x, y, s, color){
  return `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[k] || ""}</g>`;
}

  let swBuilt = false;
function swPanel(s){
  const el = $("#swBody");
  if (!s || !s.enabled){ swBuilt = false; setHtml(el, "sw", "off", '<p class="empty">Switch is not configured (set SWITCH_HOST and SWITCH_PASS in start.ps1).</p>'); return; }
  const d = s.data;
  if (!d){ swBuilt = false; setHtml(el, "sw", "err" + s.error, `<p class="empty">${s.error ? "Could not read switch: " + esc(s.error) : "Loading switch data…"}</p>`); return; }
  if (!swBuilt){
    el.innerHTML = `<div class="gauges">${gaugeHtml("scpu", "CPU")}${gaugeHtml("smem", "Memory")}${gaugeHtml("stmp", "Temp")}</div><div id="swPorts"></div>`;
    swBuilt = true; sigs.sw = null;
  }
  const spc = v => v == null ? "–" : nf0.format(v) + "%", smem = d.mem_total ? (1 - d.mem_free / d.mem_total) * 100 : 0;
  setGauge("scpu", d.cpu, d.cpu, spc, "load", lv(d.cpu || 0, 50, 80));
  setGauge("smem", smem, smem, spc, d.mem_total ? bytes(d.mem_total - d.mem_free) + " / " + bytes(d.mem_total) : "", lv(smem, 70, 90));
  setGauge("stmp", d.temperature, d.temperature, v => v == null ? "–" : nf0.format(v) + "°", d.temperature == null ? "unavailable" : "scale 0–100 °C", d.temperature == null ? "ok" : lv(d.temperature, 55, 70));
  const slow = p => p.running && /^ether/.test(p.name) && /^(10|100)M/i.test(p.speed || "");
  const cls = p => p.disabled ? "dis" : p.flaps_recent > 0 ? "flap" : !p.running ? "" : slow(p) ? "slow" : "up";
  const up = d.ports.filter(p => p.running).length;
  $("#swMeta").textContent = `${esc(d.identity)} · ${up}/${d.ports.length} ports up · CPU ${d.cpu}%${d.temperature != null ? " · " + d.temperature + " °C" : ""} · uptime ${d.uptime || "–"}`;
  const attn = d.ports.filter(p => p.flaps_recent > 0 || p.errors > 0 || slow(p));
  const top = d.ports.filter(p => p.running).sort((a, b) => ((b.rx || 0) + (b.tx || 0)) - ((a.rx || 0) + (a.tx || 0))).slice(0, 5);
  const tip = p => esc([p.name + (p.comment ? " – " + p.comment : ""), "speed: " + (p.speed || "unknown"), `↓ ${rate(p.rx)}  ↑ ${rate(p.tx)}`, `total link downs: ${p.link_downs} (since dashboard started: ${p.flaps})`].join("\n"));
  const spd = s => { const m = String(s || "").match(/([\d.]+)\s*([GMK])/i); return m ? m[1] + m[2].toUpperCase() : (s ? String(s).replace(/bps/i, "") : "–"); };
  const spdCls = s => { const m = String(s || "").match(/([\d.]+)\s*([GMK])/i); if (!m) return ""; const v = parseFloat(m[1]) * ({G: 1000, M: 1, K: .001}[m[2].toUpperCase()]); return v >= 10000 ? "s10g" : v >= 2500 ? "s25g" : v >= 1000 ? "s1g" : "s100m"; };
  const speedCount = {};
  d.ports.filter(p => p.running).forEach(p => { const k = spd(p.speed); speedCount[k] = (speedCount[k] || 0) + 1; });
  const speedChips = Object.entries(speedCount).sort((a, b) => parseFloat(b[0]) * (/G/.test(b[0]) ? 1000 : 1) - parseFloat(a[0]) * (/G/.test(a[0]) ? 1000 : 1))
    .map(([k, n]) => `<span class="chip">${esc(k)} · ${n} port</span>`).join("");
  setHtml($("#swPorts"), "sw", JSON.stringify(d), `
    <div class="ports">${d.ports.map(p => `<div class="port ${cls(p)} ${p.running ? spdCls(p.speed) : ""}" title="${tip(p)}"><span class="pn">${esc(p.name.replace(/^ether/, "").replace(/^sfp-?(sfpplus)?/, "S"))}</span><b class="ps">${p.running ? esc(spd(p.speed)) : "–"}</b><small>${p.disabled ? "off" : p.running ? "link" : "down"}</small></div>`).join("")}</div>
    ${speedChips ? `<div class="chips" style="margin-top:0">${speedChips}</div>` : ""}
    ${d.speed_note ? `<p class="errnote">The speeds above are the configured values, not the negotiated ones (${esc(d.speed_note)}). Give the dashboard user on the switch the "read" and "test" policies so the real link speed can be read.</p>` : ""}
    <div class="legend2"><span class="lg s10g">10G</span><span class="lg s25g">2.5G</span><span class="lg s1g">1G</span><span class="lg s100m">10/100M</span><span class="lg flapk">Flapping</span><span class="lg downk">Down</span></div>
    <div class="grid2"><div><b>Needs attention</b>${attn.length ? `<ul class="list">${attn.map(p => `<li><span><b>${esc(p.name)}</b><div class="sub">${esc(p.comment || "")}</div></span><span class="sub" style="text-align:right">${p.flaps_recent > 0 ? `<span class="crit-t">flap ${p.flaps_recent}x · last ${hhmm(p.last_flap)}</span> · ` : ""}${slow(p) ? `<span class="warn-t">${esc(p.speed)}</span> · ` : ""}${p.errors ? p.errors + " error · " : ""}link down ${p.link_downs}</span></li>`).join("")}</ul>` : '<p class="empty">All ports normal.</p>'}</div>
    <div><b>Top traffic</b><ul class="list">${top.map(p => `<li><span><b>${esc(p.name)}</b><div class="sub">${esc(p.comment || "")}</div></span><span class="sub">↓ ${rate(p.rx)} · ↑ ${rate(p.tx)}</span></li>`).join("")}</ul></div></div>`);
}
function infraAlerts(p){
  const out = [], d = p.data;
  (d?.infra || []).filter(x => x.status === "down").forEach(x => out.push({level: "crit", text: `Device ${x.key} is not responding`}));
  const sw = p.switch;
  if (sw && sw.enabled && sw.error) out.push({level: "warn", text: "Switch unreadable: " + sw.error});
    if (sw && sw.data) sw.data.ports.filter(x => x.flaps_recent > 0).forEach(x => out.push({level: "warn",
    text: `Port ${x.name}${x.comment ? " (" + x.comment + ")" : ""} flapped ${x.flaps_recent}x in the last 15 min (last at ${hhmm(x.last_flap)})`}));
  return out;
}

/* ---------- smoothing: displayed values move slowly toward the new value ---------- */
const SM = {};
const sm = (k, v, a = 1) => { if (v == null) return v; SM[k] = SM[k] == null ? v : SM[k] + (v - SM[k]) * a; return SM[k]; };
function smoothData(d){
  KEYS.forEach(k => { const x = d.isp[k]; if(!x)return; x.dl = sm("dl" + k, x.dl); x.ul = sm("ul" + k, x.ul); });
  d.vlans.forEach(v => ["dl", "ul"].forEach(n => ["hyp", "ind"].forEach(i => { v[n][i] = sm(`v${v.key}${n}${i}`, v[n][i]); })));
  if(d.system.cpu!=null)d.system.cpu = sm("cpu", d.system.cpu);
}

/* ---------- Synology NAS (SNMP) ---------- */
const DISK = {1: ["Normal", "ok"], 2: ["Initialized", "ok"], 3: ["Not initialized", "warn"], 4: ["Partition failed", "crit"], 5: ["Crashed", "crit"]};
const raidInfo = s => s === 1 ? ["Normal", "ok"] : s === 11 ? ["Degraded", "crit"] : s === 12 ? ["Crashed", "crit"] : ["Working (" + s + ")", "warn"];
let nasBuilt = false;
function nasMsg(el, t){ nasBuilt = false; if (sigs.nasmsg !== t){ el.innerHTML = `<p class="empty">${t}</p>`; sigs.nasmsg = t; } }
function nasPanel(n, dsmInfo){
  const el = $("#nasBody");
  if (!n || !n.enabled){ nasMsg(el, "NAS is not configured (set NAS_HOST and NAS_COMMUNITY in start.ps1)."); return; }
  const d = n.data;
  if (!d){ nasMsg(el, n.error ? "Could not read NAS: " + esc(n.error) : "Loading NAS data…"); return; }
  if (!nasBuilt){
    el.innerHTML = `<div class="gauges">${gaugeHtml("ncpu", "CPU")}${gaugeHtml("nmem", "Memory")}${gaugeHtml("ntmp", "Temp")}</div>
      <div id="nasVol"></div><div id="nasShares"></div><div class="aps" id="nasDisk" style="margin-top:12px"></div><ul class="list" id="nasNic" style="margin-top:12px"></ul>`;
    nasBuilt = true; sigs.nasmsg = null; sigs.nasv = sigs.nasd = sigs.nasn = sigs.nass = null;
  }
  const up = d.uptime_s ? Math.floor(d.uptime_s / 86400) + "d " + Math.floor(d.uptime_s % 86400 / 3600) + "h" : "–";
  $("#nasMeta").textContent = [d.model, d.version, "uptime " + up].filter(Boolean).join(" · ");
  const pc = v => v == null ? "–" : nf0.format(v) + "%";
  setGauge("ncpu", d.cpu, d.cpu, pc, "load", lv(d.cpu || 0, 50, 80));
  setGauge("nmem", d.mem_pct, d.mem_pct, pc, d.mem_total ? bytes(d.mem_total) : "", lv(d.mem_pct || 0, 75, 90));
  setGauge("ntmp", d.temp, d.temp, v => v == null ? "–" : nf0.format(v) + "°", d.temp == null ? "unavailable" : "system", d.temp == null ? "ok" : lv(d.temp, 50, 60));
  const vols = d.volumes.map(v => { const p = v.total ? v.used / v.total * 100 : 0;
    return `<div class="vol"><div class="vrow"><b>${esc(v.name)}</b><span class="muted">${bytes(v.used)} / ${bytes(v.total)} · ${nf0.format(p)}%</span></div>
      <span class="bar"><i style="width:${p}%;background:${p >= 95 ? "var(--crit)" : p >= 85 ? "#F0B400" : "var(--purple)"}"></i></span></div>`; }).join("");
  const raids = d.raids.map(r => { const [t, c] = raidInfo(r.status); return `<span class="chip ${c === "ok" ? "" : c}">${esc(r.name)} · ${t}</span>`; }).join("");
  setHtml($("#nasVol"), "nasv", vols + raids, (vols || '<p class="empty">No volumes found.</p>') + (raids ? `<div class="chips">${raids}</div>` : ""));
  sharesPanel(dsmInfo, d.volumes);
  setHtml($("#nasDisk"), "nasd", JSON.stringify(d.disks), d.disks.map(x => { const [t, c] = DISK[x.status] || ["Unknown", "warn"];
    return `<div class="ap"><div class="apn"><b>${esc(x.name)}</b><span class="pill ${c}">${t}</span></div><div class="apc"><span class="big">${x.temp ?? "–"}</span> °C</div><div class="sub muted">${esc(x.model)}</div></div>`; }).join(""));
  setHtml($("#nasNic"), "nasn", JSON.stringify(d.nics), d.nics.map(x => `<li><span><b>${esc(x.name)}</b></span><span class="sub">${x.up ? "up" : "down"} · ↓ ${rate(x.rx)} · ↑ ${rate(x.tx)}</span></li>`).join(""));
}
function sharesPanel(dsmInfo, vols){
  const el = $("#nasShares");
  if (!dsmInfo || !dsmInfo.enabled){ setHtml(el, "nass", "off", '<p class="empty" style="font-size:13px">Per-folder sizes are off (set DSM_USER and DSM_PASS in start.ps1).</p>'); return; }
  if (!dsmInfo.data){ setHtml(el, "nass", "e" + dsmInfo.error, `<p class="empty" style="font-size:13px">${dsmInfo.error ? "Could not read shared folders: " + esc(dsmInfo.error) : "Loading shared folders… (the first result can take a moment)"}</p>`); return; }
  const rows = dsmInfo.data.shares, known = rows.filter(s => s.used != null), max = Math.max(1, ...known.map(s => s.used));
  const vt = Object.fromEntries(vols.map(v => [v.name, v.total]));
  setHtml(el, "nass", JSON.stringify(rows) + (dsmInfo.error || ""), `<div class="shares"><b>Shared folders</b>${known.length ? known.map(s => `
    <div class="vol"><div class="vrow"><span>${esc(s.name)}</span><span class="muted">${bytes(s.used)}${vt[s.path] ? " · " + nf1.format(s.used / vt[s.path] * 100) + "% of volume" : ""}</span></div>
    <span class="bar"><i style="width:${s.used / max * 100}%;background:linear-gradient(90deg,var(--yellow),var(--pink))"></i></span></div>`).join("") : '<p class="empty" style="font-size:13px">DSM did not return folder sizes.</p>'}
    ${dsmInfo.error ? `<p class="errnote">Last refresh failed: ${esc(dsmInfo.error)}</p>` : ""}</div>`);
}
function nasAlerts(p){
  const out = [], n = p.nas;
  if (!n || !n.enabled) return out;
  if (n.error) out.push({level: "warn", text: "NAS unreadable: " + n.error});
  const d = n.data; if (!d) return out;
  d.disks.filter(x => ![1, 2].includes(x.status)).forEach(x => out.push({level: "crit", text: `NAS disk ${x.name}: ${(DISK[x.status] || ["unknown"])[0]}`}));
  d.raids.filter(r => r.status !== 1).forEach(r => { const [t, c] = raidInfo(r.status); out.push({level: c, text: `NAS volume ${r.name}: ${t}`}); });
  d.volumes.forEach(v => { const q = v.total ? v.used / v.total * 100 : 0; if (q >= 85) out.push({level: q >= 95 ? "crit" : "warn", text: `NAS ${v.name} is ${nf0.format(q)}% full`}); });
  return out;
}

/* ---------- quality / talkers / HPE / mobile ---------- */
const dhm = s => s ? Math.floor(s / 86400) + "d " + Math.floor(s % 86400 / 3600) + "h" : "–";
function qualityPanel(q){
  const el = $("#quality");
  if (!q || !q.data){ setHtml(el, "q", String(q && q.error), `<p class="empty">${q && q.error ? "Could not measure: " + esc(q.error) : "Measuring… (first result in about 15 s)"}</p>`); return; }
  const grade = x => x.loss >= 5 || x.latency >= 150 || x.jitter >= 40 ? ["Poor", "crit"] : x.loss >= 1 || x.latency >= 80 || x.jitter >= 20 ? ["Fair", "warn"] : ["Good", "ok"];
  const card = (k, name, c) => {
    const x = q.data[k]; if (!x) return "";
    const g = x.latency == null ? ["No reply", "crit"] : grade(x), pts = x.hist.filter(p => p[1] != null);
    const max = Math.max(20, ...pts.map(p => p[1])) * 1.15;
    const path = pts.length > 1 ? pts.map((p, i) => (i ? "L" : "M") + (i / (pts.length - 1) * 200).toFixed(1) + " " + (44 - p[1] / max * 40).toFixed(1)).join("") : "";
    return `<div class="qcard" style="--c:${c}"><div class="qhead"><b>${name}</b><span class="pill ${g[1]}">${g[0]}</span></div>
      <div class="qstats"><div><b>${x.latency == null ? "–" : nf1.format(x.latency)}</b><span>latency (ms)</span></div>
      <div><b>${x.loss == null ? "–" : nf1.format(x.loss)}</b><span>loss (%)</span></div>
      <div><b>${x.jitter == null ? "–" : nf1.format(x.jitter)}</b><span>jitter (ms)</span></div></div>
      <svg viewBox="0 0 200 46" preserveAspectRatio="none" aria-hidden="true"><path d="${path}" fill="none" stroke="${c}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg></div>`;
  };
  setHtml(el, "q", JSON.stringify(q.data), `<div class="qgrid">${card("hypernet", "Hypernet", "var(--hyp)")}${card("indibiz", "IndiBiz", "var(--ind)")}</div>`);
}
function talkersPanel(t){
  const el = $("#talkers");
  if (!t || !t.data){ setHtml(el, "t", String(t && t.error), `<p class="empty">${t && t.error ? "Could not read connections: " + esc(t.error) : "Loading…"}</p>`); return; }
  const d = t.data, max = Math.max(1, ...d.top.map(x => x.dl + x.ul));
  $("#talkMeta").textContent = `total ↓ ${rate(d.total_dl)} · ↑ ${rate(d.total_ul)} · ${d.clients} active devices`;
  setHtml(el, "t", JSON.stringify(d.top), d.top.length ? `<ul class="list talk">${d.top.map(x => `<li><div class="tmain"><span><b>${esc(x.name || x.ip)}</b><div class="sub muted">${esc(x.ip)}${x.vlan ? " · " + esc(x.vlan) : ""} · ${x.conns} conn</div>${(x.apps || []).length ? `<div class="apps">${x.apps.map(a => `<span title="${esc(a.h || a.l)}">${esc(a.l)} <em>${rate(a.r)}</em></span>`).join("")}</div>` : ""}</span><span class="sub">↓ ${rate(x.dl)} · ↑ ${rate(x.ul)}</span></div>
    <span class="bar"><i style="width:${(x.dl + x.ul) / max * 100}%;background:linear-gradient(90deg,var(--yellow),var(--pink))"></i></span></li>`).join("")}</ul>` : '<p class="empty">No active internet traffic right now.</p>');
}
function hpePanel(s){
  const el = $("#hpeBody");
  if (!s || !s.enabled){ setHtml(el, "hpe", "off", '<p class="empty">HPE switch is not configured (set HPE_HOST and HPE_COMMUNITY in start.ps1).</p>'); return; }
  const d = s.data;
  if (!d){ setHtml(el, "hpe", "e" + s.error, `<p class="empty">${s.error ? "Could not read HPE switch: " + esc(s.error) : "Loading HPE data…"}</p>`); return; }
  const mb = p => p.speed ? (p.speed >= 1000 ? p.speed / 1000 + "G" : p.speed + "M") : "up";
  const sc = p => !p.speed ? "s1g" : p.speed >= 10000 ? "s10g" : p.speed >= 2500 ? "s25g" : p.speed >= 1000 ? "s1g" : "s100m";
  const slow = p => p.up && p.speed && p.speed < 1000;
  const cls = p => !p.up ? "" : p.new_errors > 0 ? "flap" : sc(p);
  const pno = p => (p.name.match(/(\d+)$/) || [0, p.name])[1];
  const up = d.ports.filter(p => p.up).length;
  $("#hpeMeta").textContent = `${d.name || ""} · ${up}/${d.ports.length} ports up · uptime ${dhm(d.uptime_s)}`;
  const attn = d.ports.filter(p => p.new_errors > 0 || slow(p));
  const top = d.ports.filter(p => p.up).sort((a, b) => ((b.rx || 0) + (b.tx || 0)) - ((a.rx || 0) + (a.tx || 0))).slice(0, 5);
  const tip = p => esc([p.name, "speed: " + (p.speed ? p.speed + " Mbps" : "unknown"), `↓ ${rate(p.rx)}  ↑ ${rate(p.tx)}`, `errors: ${p.errors} (new: ${p.new_errors})`].join("\n"));
  const cnt = {}; d.ports.filter(p => p.up).forEach(p => { const k = mb(p); cnt[k] = (cnt[k] || 0) + 1; });
  const chips = Object.entries(cnt).map(([k, n]) => `<span class="chip">${esc(k)} · ${n} port</span>`).join("");
  setHtml(el, "hpe", JSON.stringify(d), `
    <div class="ports">${d.ports.map(p => `<div class="port ${cls(p)}" title="${tip(p)}"><span class="pn">${esc(pno(p))}</span><b class="ps">${p.up ? mb(p) : "–"}</b><small>${p.up ? "link" : "down"}</small></div>`).join("")}</div>
    ${chips ? `<div class="chips" style="margin-top:0">${chips}</div>` : ""}
    <div class="legend2"><span class="lg s10g">10G</span><span class="lg s25g">2.5G</span><span class="lg s1g">1G</span><span class="lg s100m">10/100M</span><span class="lg flapk">New errors</span><span class="lg downk">Down</span></div>
    <div class="grid2"><div><b>Needs attention</b>${attn.length ? `<ul class="list">${attn.map(p => `<li><span><b>${esc(p.name)}</b></span><span class="sub">${slow(p) ? `<span class="warn-t">${p.speed}M</span> · ` : ""}${p.new_errors ? `<span class="crit-t">${p.new_errors} new errors</span>` : ""}</span></li>`).join("")}</ul>` : '<p class="empty">All ports normal.</p>'}</div>
    <div><b>Top traffic</b><ul class="list">${top.map(p => `<li><span><b>${esc(p.name)}</b></span><span class="sub">↓ ${rate(p.rx)} · ↑ ${rate(p.tx)}</span></li>`).join("")}</ul></div></div>`);
}
/* ---------- Overview mobile: satu kartu per ISP, ketuk untuk detail ---------- */
const MOPEN = {};
function topoMobile(d, p){
  p = p || lastP || {};
  const tops = (p.talkers && p.talkers.data && p.talkers.data.top) || [];
  const card = k => {
    const x = d.isp[k], st = STATE[x.state] || STATE.gangguan, on = x.state === "aktif", c = COLOR[k];
    const cap = x.cap || 100e6, pct = Math.min(100, (x.dl || 0) / cap * 100);
    const lvl = !on ? "off" : pct >= 85 ? "crit" : pct >= 70 ? "warn" : "";
    const vs = d.vlans.filter(v => v.eff === k).sort((a, b) => (b.dl.hyp + b.dl.ind) - (a.dl.hyp + a.dl.ind));
    const vmax = Math.max(1, ...vs.map(v => v.dl.hyp + v.dl.ind));
    const clients = vs.reduce((t, v) => t + (v.clients || 0), 0);
    const [dn, du] = ovSplit(x.dl);
    const vals = (p.history || []).map(r => r[k === "hypernet" ? 1 : 3] || 0);
    let spark = "", pk = 0, av = 0;
    if (vals.length > 2){
      const mx = Math.max(2e6, ...vals); pk = Math.max(...vals); av = vals.reduce((s, v) => s + v, 0) / vals.length;
      const line = vals.map((v, n) => (n ? "L" : "M") + (n / (vals.length - 1) * 300).toFixed(1) + " " + (38 - v / mx * 34).toFixed(1)).join("");
      spark = `<svg class="mc-spk" viewBox="0 0 300 40" preserveAspectRatio="none" aria-hidden="true"><path d="${line}L300 40L0 40Z" fill="${c}" opacity=".18"/><path d="${line}" fill="none" stroke="${c}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
    }
    const q = p.quality && p.quality.data && p.quality.data[k];
    const qc = !q ? "#A596BC" : q.latency == null || q.loss >= 5 || q.latency >= 150 || q.jitter >= 40 ? "#FF7B7B" : q.loss >= 1 || q.latency >= 80 || q.jitter >= 20 ? "#FF9F43" : "#4ADE9F";
    const qt = !q ? "measuring…" : q.latency == null ? "no reply to probes" : `${nf0.format(q.latency)} ms · ${nf1.format(q.loss || 0)}% loss · jitter ${nf0.format(q.jitter || 0)} ms`;
    const labels = new Set(vs.map(v => v.label)), mine = tops.filter(t => labels.has(t.vlan)).slice(0, 3);
    const open = !!MOPEN[k];
    return `<div class="mc ${lvl}" style="--c:${c}">
      <div class="mc-h"><i class="mc-d"></i><b>${esc(x.name)}</b><span class="mc-st" style="--s:${st.c}">${st.t}</span></div>
      <div class="mc-big"><i>↓</i><span>${dn}</span><small>${du}</small></div>
      <div class="mc-sub"><span>↑ ${rate(x.ul)}</span><span>${on ? nf0.format(pct) : 0}% of ${rate(cap)}</span></div>
      <span class="mc-bar"><i style="width:${on ? Math.max(pct, 1.5) : 0}%"></i></span>
      ${spark}
      <div class="mc-q"><i style="background:${qc}"></i>${qt}</div>
      <div class="mc-vh">Via ${esc(x.name)} · ${vs.length ? nf0.format(clients) + " clients" : "no VLANs"}</div>
      <ul class="mc-vl">${vs.map(v => { const r = v.dl.hyp + v.dl.ind; return `<li><button type="button" class="mc-vr" data-v="${esc(v.key)}"><span><b>${esc(v.label)}${v.pref !== v.eff ? "*" : ""}</b> <span class="mc-cn">${nf0.format(v.clients || 0)}</span></span><em>↓ ${rate(r)}</em><span class="mc-vb"><i style="width:${Math.max(2, r / vmax * 100)}%"></i></span></button></li>`; }).join("") || '<li class="mc-none">No VLANs use this path</li>'}</ul>
      ${vs.some(v => v.pref !== v.eff) ? '<div class="mc-note">* rerouted from its preferred ISP</div>' : ""}
      <button type="button" class="mc-more" data-m="${k}" aria-expanded="${open}">${open ? "Hide details ▴" : "Details ▾"}</button>
      <div class="mc-dt"${open ? "" : " hidden"}>
        <div><span>Peak today</span><b>${x.peak_dl ? rate(x.peak_dl) + (x.peak_t ? " · " + hhmm(x.peak_t) : "") : "–"}</b></div>
        <div><span>Peak 15 min</span><b>${pk ? rate(pk) : "–"}</b></div>
        <div><span>Average 15 min</span><b>${av ? rate(av) : "–"}</b></div>
        <div><span>Probes</span><b>${x.probe_up}/${x.probe_up + x.probe_down + (x.probe_unknown || 0)}</b></div>
        ${mine.length ? `<div class="mc-uh">Top users</div>` + mine.map(t => `<div><span class="mc-un">${esc(t.name || t.ip)}</span><b>${rate(t.dl + t.ul)}</b></div>`).join("") : '<div class="mc-uh">Top users</div><div><span>No active traffic</span></div>'}
      </div></div>`;
  };
  const s = d.system, cpu = s.cpu || 0, mt = s.mem_total, mp = mt ? Math.max(0, Math.min(100, (mt - (s.mem_free || 0)) / mt * 100)) : 0;
  const bc = (v, w, cr) => v >= cr ? "#FF7B7B" : v >= w ? "#FF9F43" : "#CDB9EB";
  const rt = `<div class="mc" style="--c:#ff5fc8">
    <div class="mc-h"><i class="mc-d"></i><b>${esc(s.identity)}</b><span class="mc-sm">${esc(s.board || "")}</span></div>
    <div class="mc-kv"><div><span>CPU</span><b>${nf0.format(cpu)}%</b></div><span class="mc-bar"><i style="width:${Math.max(1.5, Math.min(100, cpu))}%;background:${bc(cpu, 60, 80)}"></i></span>
    <div><span>RAM</span><b>${mt ? bytes(mt - (s.mem_free || 0)) + " / " + bytes(mt) : "–"}</b></div><span class="mc-bar"><i style="width:${Math.max(1.5, mp)}%;background:${bc(mp, 75, 90)}"></i></span>
    <div><span>Uptime</span><b>${esc(s.uptime || "–")}</b></div></div></div>`;
  const html = card("hypernet") + card("indibiz") + rt;
  setHtml($("#topoM"), "topom", html, html);
}
$("#topoM").addEventListener("click", e => {
  const v = e.target.closest(".mc-vr[data-v]"); if (v) return openVlan(v.dataset.v);
  const m = e.target.closest(".mc-more[data-m]");
  if (m){ MOPEN[m.dataset.m] = !MOPEN[m.dataset.m]; if (lastD) topoMobile(lastD, lastP); }
});
function extraAlerts(p){
  const out = [], d = p.data;
  const hp = p.hpe;
  if (hp && hp.enabled && hp.error) out.push({level: "warn", text: "HPE switch unreadable: " + hp.error});
  if (hp && hp.data) hp.data.ports.filter(x => x.new_errors > 0).forEach(x => out.push({level: "warn", text: `HPE port ${x.name}: ${x.new_errors} new errors`}));
  if (!d) return out;
  d.vlans.forEach(v => ["dl", "ul"].forEach(n => {
    const dir = v[n], lim = v.eff === "hypernet" ? dir.limit_hyp : dir.limit_ind, cur = dir.hyp + dir.ind;
    if (lim && cur / lim >= .9) out.push({level: "warn", text: `VLAN ${v.label} ${n === "dl" ? "download" : "upload"} is at ${nf0.format(cur / lim * 100)}% of its ${rate(lim)} limit`});
  }));
  const q = p.quality && p.quality.data;
  if (q) KEYS.forEach(k => { const x = q[k];
    if (x && d.isp[k].state === "aktif" && (x.loss >= 5 || x.latency >= 150))
      out.push({level: "warn", text: `${d.isp[k].name} quality is poor: ${x.latency == null ? "no reply" : nf0.format(x.latency) + " ms"}, ${nf0.format(x.loss || 0)}% loss`}); });
  return out;
}

/* ---------- notifikasi: chip di hero + panel samping ---------- */
const NOTIF = {open: false, mute: {}, last: []};
try { NOTIF.mute = JSON.parse(localStorage.getItem("orins-mute") || "{}"); } catch (e) {}
const saveMute = () => { try { localStorage.setItem("orins-mute", JSON.stringify(NOTIF.mute)); } catch (e) {} };
const nkey = t => String(t).replace(/(^|[^A-Za-z])\d+(\.\d+)?/g, "$1#");   // angka diabaikan, supaya mute tetap berlaku saat nilainya berubah
const ncat = t => /flapp|HPE|Switch|Port /i.test(t) ? "Switch & ports"
  : /VLAN .* (download|upload)/i.test(t) ? "Bandwidth"
  : /NAS/i.test(t) ? "Storage"
  : /\bAP\b|Omada/i.test(t) ? "WiFi"
  : /CPU|temperature|memory/i.test(t) ? "Router"
  : /Hypernet|IndiBiz|ISP|DHCP|failover|DNS|internet|router/i.test(t) ? "Internet" : "Other";
function notifPanel(alerts){
  NOTIF.last = alerts;
  const now = Date.now();
  Object.keys(NOTIF.mute).forEach(k => { if (now - NOTIF.mute[k] > 3600e3){ delete NOTIF.mute[k]; saveMute(); } });
  const live = alerts.filter(a => a.level !== "ok").map(a => ({...a, key: nkey(a.text), cat: ncat(a.text)}));
  const shown = live.filter(a => a.connection || !NOTIF.mute[a.key]), muted = live.filter(a => !a.connection && NOTIF.mute[a.key]);
  const crit = shown.filter(a => a.level === "crit"), warn = shown.filter(a => a.level !== "crit");
  const lvl = crit.length ? "crit" : warn.length ? "warn" : "ok";
  const parts = [];
  if (crit.length) parts.push(`${crit.length} critical`);
  if (warn.length) parts.push(`${warn.length} warning${warn.length > 1 ? "s" : ""}`);
  if (muted.length) parts.push(`${muted.length} muted`);
  const label = shown.length ? parts.join(" · ") : "All clear" + (muted.length ? ` · ${muted.length} muted` : "");
  const hero = crit.map(a => `<div class="alert crit">${esc(a.text)}</div>`).join("") +
    `<button class="nchip ${lvl}" type="button" data-n="open" aria-haspopup="dialog" aria-controls="notif" aria-expanded="${NOTIF.open}"><i></i>${esc(label)}<span>View details</span></button>`;
  setHtml($("#alerts"), "alerts", hero, hero);

  const order = ["Internet", "Router", "Switch & ports", "Bandwidth", "WiFi", "Storage", "Other"];
  const item = (a, m) => `<li class="n-${a.level}"><span class="ndot"></span><span class="nt">${esc(a.text)}</span>${a.connection ? "" : `<button type="button" data-n="${m ? "unmute" : "mute"}" data-k="${encodeURIComponent(a.key)}">${m ? "Unmute" : "Mute 1 h"}</button>`}</li>`;
  const body = (shown.length ? order.map(c => { const xs = shown.filter(a => a.cat === c);
      return xs.length ? `<div class="np-g">${c}</div><ul class="np-l">${xs.map(a => item(a, false)).join("")}</ul>` : ""; }).join("")
    : '<p class="np-empty">No active notifications.</p>') +
    (muted.length ? `<div class="np-g">Muted (1 h)</div><ul class="np-l np-muted">${muted.map(a => item(a, true)).join("")}</ul>` : "");
  const html = `<div class="np-card" role="dialog" aria-label="Notifications"><div class="np-h"><b>Notifications</b><button class="np-x" type="button" data-n="close" aria-label="Close">×</button></div>${body}</div>`;
  setHtml($("#notif"), "notif", html, html);
  $("#notif").hidden = !NOTIF.open;
}
function closeNotifications(){
  NOTIF.open = false;
  notifPanel(NOTIF.last);
  $('#alerts [data-n="open"]')?.focus();
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-n]");
  if (b){
    const a = b.dataset.n;
    if (a === "open") NOTIF.open = true;
    else if (a === "close"){ closeNotifications(); return; }
    else if (a === "mute"){ NOTIF.mute[decodeURIComponent(b.dataset.k)] = Date.now(); saveMute(); }
    else if (a === "unmute"){ delete NOTIF.mute[decodeURIComponent(b.dataset.k)]; saveMute(); }
    notifPanel(NOTIF.last);
    if (NOTIF.open && (a === "open" || !$("#notif").contains(document.activeElement))) $('#notif [data-n="close"]')?.focus();
  } else if (e.target.id === "notif") closeNotifications();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && NOTIF.open){ e.preventDefault(); closeNotifications(); }
});
/* ---------- render utama ---------- */
let built = false;
function render(p){
  const d = p.data, age = d ? Math.max(0,(p.server_time ?? Date.now()/1000) - d.ts) : null;
  if(d){
    d.alerts ??= [];
    d.vlans ??= [];
    d.system ??= {};
    d.isp ??= {};
    p.history ??= [];
    p.events ??= [];
  }
  const stale = !!p.error || age > (p.poll || 5) * 4;
  const connOk = d && !stale;
  $("#connDot").className = "dot " + (connOk ? "ok" : "crit");
  $("#connTxt").textContent = connOk ? `Updated ${nf0.format(age)} s ago`
    : p.error ? p.error + (d ? ` · last updated ${ago(age)}` : "") : d ? `Stale data · updated ${ago(age)}` : "Waiting for the first collector update…";

  const alerts = [];
  if (p.error) alerts.push({level: "crit", text: p.error, connection: true});
  else if (stale) alerts.push({level: "warn", text: "Router data is stale. Check the collector.", connection: true});
  else if (!d) alerts.push({level: "warn", text: "The collector has not sent its first update.", connection: true});
  if (d) d.alerts.forEach(a => alerts.push(a));
  try { wifiAlerts(p.wifi).forEach(a => alerts.push(a)); } catch (e) { console.error(e); }
  try { infraAlerts(p).forEach(a => alerts.push(a)); } catch (e) { console.error(e); }
  try { nasAlerts(p).forEach(a => alerts.push(a)); } catch (e) { console.error(e); }
  try { extraAlerts(p).forEach(a => alerts.push(a)); } catch (e) { console.error(e); }
  if(d && KEYS.some(key=>!d.isp[key])) alerts.push({level:"warn",text:"Incomplete ISP data."});
  if (d && !alerts.length) alerts.push({level: "ok", text: "All internet links are up and there are no warnings."});
  try { notifPanel(alerts); } catch (e) { console.error(e); }
  const fails = [];
  const run = (n, f) => { try { f(); } catch (e) { fails.push(n + ": " + e.message); console.error(e); } };
  const source = key => p[key] || (p.error ? { enabled: true, error: p.error } : undefined);
  run("wifi", () => wifiPanel(source("wifi")));
  run("nas", () => nasPanel(source("nas"), p.dsm));
  run("hpe", () => hpePanel(source("hpe")));
  run("switch", () => swPanel(source("switch")));
  run("topology", () => physPanel(p));
  run("quality", () => qualityPanel(p.quality?.data || p.quality?.error || !p.error ? p.quality : {error: "Connection quality data is unavailable."}));
  run("talkers", () => talkersPanel(source("talkers")));
  const showFailures = () => setHtml($("#jsErr"), "jserr", fails.join("|"), fails.length ? "Panels that failed to render: " + esc(fails.join(" · ")) : "");
  if (!d) {
    const received = [["wifi", "Omada"], ["nas", "Synology"], ["hpe", "HPE"], ["switch", "Switch"]]
      .filter(([key]) => p[key]?.data && !p[key]?.error).map(([, label]) => label);
    $("#meta").textContent = received.length ? "Live data: " + received.join(", ") : "Waiting for device data.";
    showFailures();
    return;
  }

  run("smoothing", () => smoothData(d));
  lastD = d; lastP = p;
  const first = !built;
  if (first){
    [buildTopo, () => buildChart($("#chHyp"), "Hypernet"), () => buildChart($("#chInd"), "IndiBiz"), () => buildVlan(d), buildSys].forEach(f => run("build", f));
    built = true;
  }
  $("#meta").textContent = [d.system.identity, d.system.board, "RouterOS " + (d.system.version || "?"), "uptime " + (d.system.uptime || "?")].concat(p.notify && p.notify.length ? ["alerts → " + p.notify.join(" + ")] : []).join("  ·  ");
  run("link map", () => updTopo(d, first, p));
  run("banner", () => topoBanner(d, p, stale, age));
  run("checks", () => topoChecks(d, p));
  run("events", () => topoEvents(p));
  run("vlan detail", () => { if (ssidKey) renderSsid(); else if (apKey) renderAp(); else if (vpopKey) renderVpop(); });

  const h = p.history;
  if (h.length > 1) $("#chartSpan").textContent = nf0.format((h[h.length - 1][0] - h[0][0]) / 60) + " min window";
  if(d.isp.hypernet)run("Hypernet",()=>updChart($("#chHyp"), h, 1, 2, d.isp.hypernet.state));
  if(d.isp.indibiz)run("IndiBiz",()=>updChart($("#chInd"), h, 3, 4, d.isp.indibiz.state));

  [["vlan", () => updVlan(d)], ["router", () => updSys(d)], ["vpn", () => vpnPanel(d)], ["security", () => secPanel(d)], ["log", () => logPanel(d)], ["topoM", () => topoMobile(d, p)], ["summary", () => kpis(d, p.wifi)]].forEach(([n, f]) => run(n, f));
  showFailures();

  const errs = Object.entries(d.errors || {});
  setHtml($("#sysErr"), "syserr", JSON.stringify(errs), errs.length
    ? `<p class="errnote">Some data could not be read: ${errs.map(([k, v]) => esc(k + " (" + v + ")")).join(", ")}</p>` : "");
}

let polling = false;
async function tick(){
  if (polling) return;
  polling = true;
  try {
    const r = await fetch("/api/data", {cache: "no-store", signal: AbortSignal.timeout(12000)});
    const payload = await r.json();
    if (r.status === 401 || r.status === 403) {
      render({error:r.status===401 ? "Session expired. Sign in again." : "Infrastructure access is required."});
      return;
    }
    try { render(payload); }
    catch (error) {
      console.error(error);
      $("#jsErr").textContent = "Unable to display part of the collector data.";
    }
  } catch (e) {
    render({error: "The infrastructure API could not be reached."});
    if (lastD && lastP){ try { topoBanner(lastD, {error: "dashboard server unreachable", events: lastP.events}, true, Date.now() / 1000 - lastD.ts); } catch (e2) {} }
  } finally {
    polling = false;
  }
}
tick();
// Read partial device results while RouterOS is still collecting the first sample.
const startedAt = Date.now();
async function pollCollector(){
  await tick();
  setTimeout(pollCollector, !lastD && Date.now()-startedAt < 15000 ? 1200 : 4000);
}
setTimeout(pollCollector,1200);
window.addEventListener('message', event=>{
  if(event.origin===location.origin && event.source===window.parent && event.data==='orins:module-visible')tick();
});
