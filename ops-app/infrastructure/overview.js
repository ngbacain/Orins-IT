/* Overview (hero) v2: hierarki jelas, angka jadi visual, router sebagai pusat jalur.
   Kiri = ISP, tengah = router, kanan = VLAN + pengguna teratas per ISP. */
const OV = {W: 1560, H: 400, width: 0, pending: true, sig: {}, cnt: {}, on: {}, dead: {}, fo: {}, IC: {hypernet: "#FFCE00", indibiz: "#FF2DAE"}};
const OV_ARC = "M10 62A50 50 0 0 1 110 62";
const ovS = (el, s) => { el.classList.remove("t2s-ok", "t2s-warn", "t2s-crit", "t2s-na"); el.classList.add("t2s-" + s); };
function ovSplit(bps){
  if (bps == null) return ["–", ""];
  const t = [[1e9, "Gbps"], [1e6, "Mbps"], [1e3, "kbps"]].find(([m]) => bps >= m);
  return t ? [nf1.format(bps / t[0]), t[1]] : [nf0.format(bps), "bps"];
}

function buildTopo(){
  const root = $("#ov"), IC = OV.IC;
  const isp = k => `<div class="t2-g ov-isp" id="ov-${k}" tabindex="0" style="--g:${IC[k]}">
    <div class="ov-top"><i class="ov-dot"></i><span class="ov-nm">${k === "hypernet" ? "Hypernet" : "IndiBiz"}</span>
      <span class="ov-st"><i class="ov-stl"></i><span id="ov-${k}-st"></span></span></div>
    <div class="ov-mid">
      <div class="ov-num">
        <div class="ov-big"><i class="ov-arr" style="color:${IC[k]}">↓</i><span id="ov-${k}-dn">–</span><span class="ov-un" id="ov-${k}-du"></span></div>
        <div class="ov-sub"><span>↑ <b id="ov-${k}-ul">–</b></span><span id="ov-${k}-pr"></span></div>
      </div>
      <div class="ov-gw"><svg viewBox="0 0 120 70" aria-hidden="true"><path class="ov-gt" d="${OV_ARC}" pathLength="100"/><path class="ov-gv" id="ov-${k}-g" d="${OV_ARC}" pathLength="100" style="stroke-dasharray:0 100"/><text x="60" y="58" text-anchor="middle" id="ov-${k}-gp">–</text></svg>
        <div class="ov-gc" id="ov-${k}-cap"></div></div>
    </div>
    <div class="ov-chart">
      <div class="ov-spk"><svg viewBox="0 0 420 64" preserveAspectRatio="none" aria-hidden="true"><path class="a" id="ov-${k}-spa" fill="${IC[k]}"/><path class="l" id="ov-${k}-spl" stroke="${IC[k]}"/><line class="av" id="ov-${k}-spv" x1="0" x2="420" y1="32" y2="32"/></svg><i class="ov-pkd" id="ov-${k}-pkd" style="background:${IC[k]}"></i></div>
      <div class="ov-cap"><span>peak <b id="ov-${k}-pk">–</b></span><span>avg <b id="ov-${k}-av">–</b></span><span class="dim" id="ov-${k}-win"></span></div>
      <div class="ov-hv" id="ov-${k}-hv"></div>
    </div>
    <div class="ov-q"><i class="ov-qd" id="ov-${k}-qd"></i><span id="ov-${k}-q">measuring…</span></div></div>`;
  const cl = k => `<div class="t2-g ov-cl" id="ov-cl-${k}" style="--g:${IC[k]}"><div class="ov-clh"><i class="ov-dot"></i><span class="ov-ct" id="ov-cl-${k}-t"></span></div>
    <div class="ov-pills" id="ov-cl-${k}-p"></div><div class="ov-tu" id="ov-cl-${k}-u"></div><div class="ov-note" id="ov-cl-${k}-n"></div></div>`;
  const lbl = KEYS.map(k => ["in", "out"].map(dir => `<span class="ov-lbl" id="ov-l-${k}-${dir}" style="border-color:${IC[k]}"></span>`).join("")).join("");
  root.innerHTML = `<div class="ov-view" id="ovview"><div class="ov-holder" id="ovholder"><div class="ov-stage" id="ovstage" style="width:${OV.W}px">
    <svg class="ov-lines" id="ovlines" aria-hidden="true"></svg>
    <div class="ov-col ov-l" id="ov-colL">${isp("hypernet")}${isp("indibiz")}</div>
    <div class="t2-g ov-rt" id="ov-rt" style="--g:#ff5fc8">
      <div class="ov-rtl">
        <div class="ov-rth"><svg class="ov-rico" viewBox="-52 -46 104 92" style="--ic-dk:#7a2c63" aria-hidden="true">${T2ICON.router()}</svg><span class="ov-kd">Router</span></div>
        <div class="ov-rtn" id="ov-rt-name"></div><div class="ov-sub" id="ov-rt-board"></div>
        <div class="ov-row"><span>RAM</span><b id="ov-rt-mem"></b></div><span class="t2-bar ov-bar"><i id="ov-rt-memb"></i></span>
        <div class="ov-sub" style="margin-top:8px"><span>Uptime <b id="ov-rt-up"></b></span></div>
      </div>
      <div class="ov-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="ov-rtk" cx="50" cy="50" r="40"/><circle class="ov-rv" id="ov-rt-ring" cx="50" cy="50" r="40" pathLength="100" style="stroke-dasharray:0 100"/></svg>
        <div class="ov-rc"><b id="ov-rt-cpu">–</b><small>CPU</small></div></div>
    </div>
    <div class="ov-col ov-r" id="ov-colR">${cl("hypernet")}${cl("indibiz")}</div>
    <svg class="ov-lines" id="ovnodes" style="z-index:4" aria-hidden="true"></svg>${lbl}</div></div></div>`;
  root.addEventListener("click", e => {
  const b = e.target.closest(".ov-vp[data-v]"); if (b) return openVlan(b.dataset.v);
  const c = e.target.closest(".ov-isp"); if (c) c.classList.toggle("hv");
});
  const view = $("#ovview");
  if ("ResizeObserver" in window) new ResizeObserver(() => {
    if (view.clientWidth !== OV.width || (view.clientWidth > 0 && OV.pending)) ovLayout();
  }).observe(view);
  else window.addEventListener("resize", ovLayout);
  window.addEventListener("message", event => {
    if (event.origin === location.origin && event.source === window.parent && event.data === "orins:module-visible") {
      requestAnimationFrame(ovLayout);
    }
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(ovLayout);
}

function ovFit(){
  if (!OV.width) return;
  const s = Math.min(OV.width / OV.W, 1.15);
  $("#ovstage").style.transform = `scale(${s})`;
  const h = $("#ovholder"); h.style.width = OV.W * s + "px"; h.style.height = OV.H * s + "px";
}

/* ukuran kartu menentukan tinggi panggung dan titik sambung kabel */
function ovLayout(){
  const st = $("#ovstage"), view = $("#ovview"); if (!st || !view) return;
  OV.width = view.clientWidth;
  // Cached frames can receive data while hidden. Recalculate when the overview is visible again.
  if (!OV.width || !st.getClientRects().length) { OV.pending = true; return; }
  const W = OV.W, pad = 26, L = $("#ov-colL"), R = $("#ov-colR"), rt = $("#ov-rt");
  L.style.height = R.style.height = "auto";
  const H = Math.ceil(Math.max(L.offsetHeight, R.offsetHeight, rt.offsetHeight) + pad * 2);
  [L, R].forEach(c => { c.style.top = pad + "px"; c.style.height = (H - pad * 2) + "px"; });
  rt.style.top = Math.round((H - rt.offsetHeight) / 2) + "px";
  st.style.height = H + "px"; OV.H = H; OV.pending = false;
  const cy = (col, id) => { const e = $(id); return col.offsetTop + e.offsetTop + e.offsetHeight / 2; };
  const rtL = rt.offsetLeft, rtR = rtL + rt.offsetWidth, rc = rt.offsetTop + rt.offsetHeight / 2;
  const iR = L.offsetLeft + L.offsetWidth, cL = R.offsetLeft, m1 = (iR + rtL) / 2, m2 = (rtR + cL) / 2;
  let wires = "", pk = "", nodes = "";
  KEYS.forEach((k, i) => {
    const yi = cy(L, `#ov-${k}`), yc = cy(R, `#ov-cl-${k}`), yr = rc + (i ? 24 : -24), c = OV.IC[k];
    const geo = {in: [`M${iR} ${yi}C${m1} ${yi} ${m1} ${yr} ${rtL} ${yr}`, m1, (yi + yr) / 2], out: [`M${rtR} ${yr}C${m2} ${yr} ${m2} ${yc} ${cL} ${yc}`, m2, (yr + yc) / 2]};
    ["in", "out"].forEach((dir, j) => {
      const [d, lx, ly] = geo[dir], key = `${k}-${dir}`;
      wires += `<path class="ov-w glow" data-w="${key}" stroke="${c}" d="${d}"/><path class="ov-w" id="ov-w-${k}-${dir}" data-w="${key}" stroke="${c}" d="${d}"/>`;
      for (let n = 0; n < 2; n++) pk += `<g class="ov-pk" data-w="${key}"><circle r="3.5" fill="#fff" stroke="${c}" stroke-width="2.5"><animateMotion dur="${(2.8 + i * .3 + j * .2).toFixed(1)}s" begin="-${(n * 1.4 + i * .5 + j * .3).toFixed(1)}s" repeatCount="indefinite"${dir === "out" ? ' keyPoints="1;0" keyTimes="0;1" calcMode="linear"' : ""}><mpath href="#ov-w-${k}-${dir}"/></animateMotion></circle></g>`;
      const l = $(`#ov-l-${k}-${dir}`); l.style.left = lx + "px"; l.style.top = ly + "px";
    });
    // titik konektor di tepi kartu, tengah-tengah kartu
    nodes += [[iR, yi, k + "-in"], [rtL, yr, k + "-in"], [rtR, yr, k + "-out"], [cL, yc, k + "-out"]]
      .map(([x, y, w]) => `<circle class="ov-node" data-w="${w}" cx="${x}" cy="${y}" r="5.5" stroke="${c}"/>`).join("");
  });
  [$("#ovlines"), $("#ovnodes")].forEach(svg => { svg.setAttribute("width", W); svg.setAttribute("height", H); svg.setAttribute("viewBox", `0 0 ${W} ${H}`); });
  $("#ovlines").innerHTML = wires + pk;
  $("#ovnodes").innerHTML = nodes;
  ovFit(); ovApply();
}
function ovApply(){
  document.querySelectorAll("#ov [data-w]").forEach(el => {
    const w = el.dataset.w, dead = !!OV.dead[w];
    el.classList.toggle("on", !!OV.on[w] && !dead);
    el.classList.toggle("dead", dead);
    el.classList.toggle("fo", !!OV.fo[w]);
  });
}

/* sparkline: garis, rata-rata (putus-putus), titik puncak. Mengembalikan statistik 15 menit. */
function ovSpark(k, hist){
  const a = $(`#ov-${k}-spa`), l = $(`#ov-${k}-spl`);
  if (!a || !hist || hist.length < 3) return null;
  const i = k === "hypernet" ? 1 : 3, vals = hist.map(r => r[i] || 0), n = vals.length, H = 64;
  const mx = Math.max(2e6, ...vals), y = v => (H - 4 - v / mx * (H - 14));
  const line = vals.map((v, j) => (j ? "L" : "M") + (j / (n - 1) * 420).toFixed(1) + " " + y(v).toFixed(1)).join("");
  l.setAttribute("d", line); a.setAttribute("d", line + `L420 ${H}L0 ${H}Z`);
  const avg = vals.reduce((s, v) => s + v, 0) / n, pk = Math.max(...vals), pi = vals.indexOf(pk);
  const av = $(`#ov-${k}-spv`); av.setAttribute("y1", y(avg)); av.setAttribute("y2", y(avg));
  const d = $(`#ov-${k}-pkd`);
  d.style.left = Math.min(96, Math.max(4, pi / (n - 1) * 100)) + "%"; d.style.top = Math.max(8, y(pk) / H * 100) + "%";
  $(`#ov-${k}-pk`).textContent = rate(pk); $(`#ov-${k}-av`).textContent = rate(avg);
  $(`#ov-${k}-win`).textContent = nf0.format((hist[n - 1][0] - hist[0][0]) / 60) + " min";
  return {pk, avg};
}
function ovQuality(k, q){
  const t = $(`#ov-${k}-q`), dot = $(`#ov-${k}-qd`), x = q && q.data && q.data[k];
  if (!x){ t.textContent = q && q.error ? "quality n/a" : "measuring…"; dot.style.background = "#A596BC"; return; }
  if (x.latency == null){ t.textContent = "no reply to probes"; dot.style.background = "#FF7B7B"; return; }
  dot.style.background = x.loss >= 5 || x.latency >= 150 || x.jitter >= 40 ? "#FF7B7B" : x.loss >= 1 || x.latency >= 80 || x.jitter >= 20 ? "#FF9F43" : "#4ADE9F";
  t.textContent = `${nf0.format(x.latency)} ms · ${nf1.format(x.loss || 0)}% loss · jitter ${nf0.format(x.jitter || 0)} ms`;
}

function updTopo(d, first, p){
  let relayout = !!first || OV.pending;
  const tops = (p && p.talkers && p.talkers.data && p.talkers.data.top) || [];
  const recv = {}; d.vlans.forEach(v => { if (v.pref !== v.eff) recv[v.eff] = true; });
  KEYS.forEach(k => {
    const x = d.isp[k], on = x.state === "aktif", st = STATE[x.state] || STATE.gangguan, IC = OV.IC[k];
    ovS($(`#ov-${k}`), on ? "ok" : x.state === "failover" ? "warn" : "crit");
    $(`#ov-${k}-st`).textContent = st.t;
    const [dn, du] = ovSplit(x.dl);
    $(`#ov-${k}-dn`).textContent = dn; $(`#ov-${k}-du`).textContent = du;
    $(`#ov-${k}-ul`).textContent = rate(x.ul);
    $(`#ov-${k}-pr`).textContent = x.probe_unknown && !x.probe_up && !x.probe_down ? "probes checking…" : `probes ${x.probe_up}/${x.probe_up + x.probe_down + (x.probe_unknown || 0)}`;

    // gauge kapasitas (berubah warna mendekati batas)
    const pct = Math.min(100, (x.dl || 0) / (x.cap || 100e6) * 100), g = $(`#ov-${k}-g`);
    g.style.strokeDasharray = `${on ? Math.max(pct, 1.5) : 0} 100`;
    g.style.stroke = on && pct >= 85 ? "#FF7B7B" : on && pct >= 70 ? "#FF9F43" : IC;
    $(`#ov-${k}-gp`).textContent = (on ? nf0.format(pct) : 0) + "%";
    $(`#ov-${k}-cap`).textContent = "of " + rate(x.cap || 100e6);

    const stat = ovSpark(k, p && p.history); ovQuality(k, p && p.quality);

    // VLAN: diurutkan dari trafik terbesar, struktur dibangun ulang hanya jika berubah
    const names = d.vlans.filter(v => v.eff === k).sort((a, b) => (b.dl.hyp + b.dl.ind) - (a.dl.hyp + a.dl.ind)), has = names.length > 0;
    const sig = names.map(v => v.key + (v.pref !== v.eff ? "*" : "")).join(",");
    if (OV.sig[k] !== sig){
      OV.sig[k] = sig;
      $(`#ov-cl-${k}-p`).innerHTML = names.map(v => `<button type="button" class="ov-vp" data-v="${esc(v.key)}"><span class="ov-vh"><span class="ov-vn">${esc(v.label)}${v.pref !== v.eff ? "*" : ""}</span><b class="ov-vc"></b></span><span class="ov-vr"></span><span class="ov-vb"><i style="background:${IC}"></i></span></button>`).join("") || '<span class="ov-none">no VLANs use this path</span>';
      if (OV.cnt[k] !== names.length){ OV.cnt[k] = names.length; relayout = true; }
    }
    const mxv = Math.max(1, ...names.map(v => v.dl.hyp + v.dl.ind));
    names.forEach(v => {
      const b = $(`#ov-cl-${k}-p .ov-vp[data-v="${v.key}"]`); if (!b) return;
      const r = v.dl.hyp + v.dl.ind;
      b.querySelector(".ov-vc").textContent = nf0.format(v.clients || 0);
      b.querySelector(".ov-vr").textContent = "↓ " + rate(r);
      b.querySelector(".ov-vb i").style.width = Math.max(2, r / mxv * 100) + "%";
    });
    $(`#ov-cl-${k}-t`).innerHTML = `Via ${esc(x.name)}<em>${has ? nf0.format(names.reduce((t, v) => t + (v.clients || 0), 0)) + " clients" : "no VLANs"}</em>`;
    const note = $(`#ov-cl-${k}-n`);
    const rerouteNote = names.some(v => v.pref !== v.eff) ? "* rerouted from its preferred ISP" : "";
    if (note.textContent !== rerouteNote) { note.textContent = rerouteNote; relayout = true; }

    // pengguna teratas per ISP (dari panel Top bandwidth users)
    const labels = new Set(names.map(v => v.label)), mine = tops.filter(t => labels.has(t.vlan)).slice(0, 3);
    const tmax = Math.max(1, ...mine.map(t => t.dl + t.ul));
    $(`#ov-cl-${k}-u`).innerHTML = `<div class="ov-tuh">Top users</div>` + (mine.length ? mine.map(t => `<div class="ov-tr"><span class="ov-tn">${esc(t.name || t.ip)}</span><span class="ov-trr">${rate(t.dl + t.ul)}</span><span class="ov-vb"><i style="width:${(t.dl + t.ul) / tmax * 100}%;background:${IC}"></i></span></div>`).join("") : '<div class="ov-none">no active traffic</div>');

    // detail saat hover / fokus kartu ISP
    const q = p && p.quality && p.quality.data && p.quality.data[k], hv = $(`#ov-${k}-hv`);
    const hvh = `<div class="ov-hc"><h4>Detail</h4>
      <div>Peak today<b>${x.peak_dl ? rate(x.peak_dl) + (x.peak_t ? " · " + hhmm(x.peak_t) : "") : "–"}</b></div>
      <div>Peak 15 min<b>${stat ? rate(stat.pk) : "–"}</b></div>
      <div>Loss · jitter<b>${q && q.loss != null ? nf1.format(q.loss) + "% · " + nf0.format(q.jitter || 0) + " ms" : "–"}</b></div></div>
      <div class="ov-hc"><h4>Top users</h4>${mine.length ? mine.map(t => `<div><span class="ov-tn">${esc(t.name || t.ip)}</span><b>${rate(t.dl + t.ul)}</b></div>`).join("") : "<div>no active traffic</div>"}</div>`;
    if (hv.dataset.s !== hvh){ hv.dataset.s = hvh; hv.innerHTML = hvh; }

    // jalur: aktif menyala, mati redup, penerima failover ditebalkan
    const fo = on && !!recv[k];
    OV.on[k + "-in"] = on; OV.on[k + "-out"] = on && has;
    OV.dead[k + "-in"] = OV.dead[k + "-out"] = !on;
    OV.fo[k + "-in"] = OV.fo[k + "-out"] = fo;
    $(`#ov-l-${k}-in`).textContent = on ? "↓ " + rate(x.dl) : st.t;
    $(`#ov-l-${k}-out`).textContent = on && has ? "↑ " + rate(x.ul) + (fo ? " · failover" : "") : on ? "idle" : st.t;
    const w = 2.5 + Math.sqrt(Math.min(1, (x.dl || 0) / (x.cap || 100e6))) * 5 + (fo ? 2.5 : 0);
    ["in", "out"].forEach(dir => { const e = $(`#ov-w-${k}-${dir}`); if (e) e.style.strokeWidth = w.toFixed(1); });
  });

  // router
  const s = d.system, cpu = s.cpu || 0, mt = s.mem_total, mf = s.mem_free, mp = mt ? Math.max(0, Math.min(100, (mt - (mf || 0)) / mt * 100)) : 0;
  $("#ov-rt-name").textContent = s.identity; $("#ov-rt-board").textContent = s.board || "";
  $("#ov-rt-cpu").textContent = nf0.format(cpu) + "%";
  $("#ov-rt-mem").textContent = mt ? `${bytes(mt - (mf || 0))} / ${bytes(mt)} · ${nf0.format(mp)}%` : "–";
  $("#ov-rt-up").textContent = s.uptime || "–";
  const ring = $("#ov-rt-ring");
  ring.style.strokeDasharray = `${Math.max(1.5, Math.min(100, cpu))} 100`;
  ring.style.color = cpu >= 80 ? "#FF7B7B" : cpu >= 60 ? "#FF9F43" : "#5EF2FF";
  const mb = $("#ov-rt-memb"); mb.style.width = Math.max(1.5, mp) + "%"; mb.style.background = mp >= 90 ? "#FF7B7B" : mp >= 75 ? "#FF9F43" : "#CDB9EB";
  if (relayout) ovLayout(); else ovApply();
}
