const { animate, stagger } = window.Motion;

if (!window.gsap || !window.ScrollTrigger || !window.Lenis) {
  console.warn("GSAP/Lenis gagal dimuat (cek koneksi internet). Menu melayang tidak aktif.");
} else {
  gsap.registerPlugin(ScrollTrigger);

  const $ = s => document.querySelector(s);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const quiet = () => reduce || document.body.classList.contains("calm");
  const mobile = matchMedia("(max-width: 900px)");

  /* ---------- daftar menu: m = teks awal <h2> pada section ---------- */
  const NAV = [
    {id: "top",      label: "Overview",  el: () => $(".hero")},
    {id: "topology", label: "Topology",  m: "Device topology"},
    {id: "traffic",  label: "Traffic",   m: "Internet traffic"},
    {id: "quality",  label: "Quality",   m: "Connection quality"},
    {id: "vlan",     label: "VLAN",      m: "Usage per VLAN"},
    {id: "users",    label: "Top users", m: "Top bandwidth users"},
    {id: "router",   label: "Router",    m: "Router"},
    {id: "wifi",     label: "WiFi",      m: "WiFi (Omada)"},
    {id: "switch",   label: "Switch",    m: "Switch MikroTik"},
    {id: "hpe",      label: "HPE",       m: "HPE Switch"},
    {id: "nas",      label: "NAS",       m: "Synology NAS"},
    {id: "security", label: "Security",  m: "Security"},
  ];
  const secs = [...document.querySelectorAll("main section")];
  const h2txt = s => (s.querySelector("h2")?.childNodes[0]?.textContent || "").trim();
  NAV.forEach(n => {
  n.id = "sec-" + n.id;
  n.node = document.getElementById(n.id) || (n.el ? n.el() : secs.find(s => h2txt(s) === n.m));
  if (n.node) n.node.id = n.id;
});
  const items = NAV.filter(n => n.node);

  const list = $("#fnavList"), ind = $("#fnavInd");
  items.forEach(n => {
    const li = document.createElement("li");
    li.innerHTML = `<a href="#${n.id}"><span>${n.label}</span></a>`;
    list.appendChild(li); n.li = li; n.a = li.firstChild;
  });

  /* ---------- Lenis + sinkron ke ScrollTrigger ---------- */
  let lenis = null;
  if (!reduce) {
    lenis = new Lenis({lerp: 0.1, smoothWheel: true});
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add(t => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
  }
  const goTo = (el, done) => {
    const offset = mobile.matches ? 12 : 72;
    // Section reveals apply a temporary Y transform. Scroll to the layout position.
    const top = el.getBoundingClientRect().top + scrollY - Number(gsap.getProperty(el, "y")) - offset;
    if (lenis) {
      lenis.resize();
      lenis.scrollTo(top, {duration: 0.95, immediate: quiet(), onComplete: done});
    } else {
      window.scrollTo({top, behavior: reduce ? "instant" : "smooth"});
      setTimeout(done, reduce ? 0 : 600);
    }
  };

  /* ---------- menu aktif + indikator geser (Motion) ---------- */
  let current = null, lock = false, firstPlace = true;
  function place(n, instant) {
    const li = n.li;
    ind.style.height = li.offsetHeight + "px";
    const still = instant || quiet();
    animate(ind, {x: li.offsetLeft, width: li.offsetWidth},
      still ? {duration: 0} : {type: "spring", stiffness: 380, damping: 34});
    list.scrollTo({left: li.offsetLeft - (list.clientWidth - li.offsetWidth) / 2, behavior: still ? "instant" : "smooth"});
  }
  function setActive(n) {
    if (!n || n === current) return;
    current = n;
    items.forEach(x => { x.a.classList.toggle("on", x === n); if (x === n) x.a.setAttribute("aria-current", "true"); else x.a.removeAttribute("aria-current"); });
    place(n, firstPlace); firstPlace = false;
  }
  list.addEventListener("click", e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest("a"); if (!a) return;
    e.preventDefault();
    const n = items.find(x => x.a === a); if (!n) return;
    if (!quiet()) animate(a.firstElementChild, {scale: [1, 0.87, 1.06, 1]}, {duration: 0.46, ease: "easeOut"});
    lock = true; setActive(n);
    goTo(n.node, () => { lock = false; });
  });
  addEventListener("resize", () => current && place(current, true));

  /* ---------- scroll-spy: pindah otomatis saat scroll ---------- */
  items.forEach(n => ScrollTrigger.create({
    trigger: n.node, start: "top 55%", end: "bottom 55%",
    onToggle: self => { if (self.isActive && !lock) setActive(n); }
  }));
  setActive(items[0]);
  const focus = new URLSearchParams(location.search);
  const destination = items.find(item => item.id === "sec-" + focus.get("section"));
  if (destination) {
    setActive(destination);
    destination.node.classList.add("attention-target");
    if (destination !== items[0]) {
      addEventListener("load", () => {
        lock = true;
        goTo(destination.node, () => { lock = false; });
      }, { once: true });
    }
    const link = focus.get("link");
    if (link && /^[a-z]+$/i.test(link)) {
      const highlight = () => {
        const card = document.getElementById("ov-" + link);
        if (card) card.classList.add("attention-target");
        return Boolean(card);
      };
      if (!highlight() && $("#ov")) {
        const observer = new MutationObserver(() => { if (highlight()) observer.disconnect(); });
        observer.observe($("#ov"), { childList: true, subtree: true });
        setTimeout(() => observer.disconnect(), 12000);
      }
    }
  }

  /* ---------- progress bar di bawah menu ---------- */
  gsap.to(".fnav-bar", {scaleX: 1, ease: "none", scrollTrigger: {start: 0, end: "max", scrub: reduce ? true : 0.2}});

  /* ---------- animasi masuk ---------- */
  const CARD = ".qcard,.ap,.kpi,.mcard,.gauge,.port,.vol,.chip";
  function cardsIn(sec) {
    const els = [...sec.querySelectorAll(CARD)];
    if (!els.length || reduce) return;
    animate(els, {opacity: [0, 1], y: [18, 0], scale: [0.97, 1]},
      {delay: stagger(0.04, {startDelay: 0.15}), duration: 0.5, ease: [0.22, 1, 0.36, 1]});
  }
  if (!reduce) {
    gsap.from(".fnav", {y: mobile.matches ? 70 : -70, opacity: 0, duration: 0.8, ease: "power3.out", delay: 0.2});
    const show = s => {
      if (quiet()) return;
      gsap.fromTo(s, {opacity: 0.65, y: 18},
        {opacity: 1, y: 0, duration: 0.8, ease: "power3.out", overwrite: true, clearProps: "transform,opacity"});
      cardsIn(s);
    };
    secs.forEach(s => {
      ScrollTrigger.create({
        trigger: s, start: "top 90%", end: "bottom 10%",
        onEnter: () => show(s),
        onEnterBack: () => show(s)
      });
    });
  }

  /* ---------- hover & press (Motion, delegasi karena isi card dirender ulang) ---------- */
  if (matchMedia("(hover: hover)").matches && !reduce) {
    const HOV = ".qcard,.ap,.kpi,.mcard,.port";
    const spring = {type: "spring", stiffness: 420, damping: 26};
    const small = el => el.matches(".port");
    document.addEventListener("mouseover", e => {
      const el = e.target.closest?.(HOV);
      if (!el || el.contains(e.relatedTarget)) return;
      animate(el, {y: small(el) ? -3 : -5, scale: small(el) ? 1.07 : 1.025}, spring);
    });
    document.addEventListener("mouseout", e => {
      const el = e.target.closest?.(HOV);
      if (!el || el.contains(e.relatedTarget)) return;
      animate(el, {y: 0, scale: 1}, spring);
    });
    document.addEventListener("pointerdown", e => { const el = e.target.closest?.(".ap,.qcard"); if (el) animate(el, {scale: 0.97}, {duration: 0.12}); });
    document.addEventListener("pointerup", e => { const el = e.target.closest?.(".ap,.qcard"); if (el) animate(el, {scale: 1.025}, spring); });
  }

  /* ---------- tinggi halaman berubah saat data masuk / TV mode: hitung ulang trigger ---------- */
  let lastH = 0, t;
  new ResizeObserver(() => {
    clearTimeout(t);
    t = setTimeout(() => {
      const h = document.documentElement.scrollHeight;
      if (Math.abs(h - lastH) > 4) { lastH = h; ScrollTrigger.refresh(); }
    }, 300);
  }).observe($("main"));
}
