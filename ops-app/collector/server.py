#!/usr/bin/env python3
"""
Orins IT local collector (RouterOS 7, REST API).

- Hanya memakai library standar Python 3.8+ (tanpa pip install).
- Satu thread poller menarik data dari router tiap POLL_SECONDS, sehingga
  banyak browser yang membuka dashboard tidak menambah beban ke router.
- Pengaturan lewat environment variable (lihat README.md).
"""
import base64
import collections
import concurrent.futures
import http.client
import ipaddress
import json
import os
import random
import re
import socket
import ssl
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"

CFG = {
    "host": os.environ["ROUTER_HOST"],
    "port": int(os.getenv("ROUTER_PORT", "80")),
    "scheme": os.getenv("ROUTER_SCHEME", "http"),  # http | https
    "user": os.environ["ROUTER_USER"],
    "password": os.environ["ROUTER_PASS"],
    "verify_tls": os.getenv("ROUTER_VERIFY_TLS", "0") == "1",
    "poll": float(os.getenv("POLL_SECONDS", "5")),
    "history": int(os.getenv("HISTORY_POINTS", "180")),  # 180 x 5 dtk = 15 menit
    "listen_host": "127.0.0.1",
    "listen_port": int(os.getenv("LISTEN_PORT", "8080")),
}

# (kunci queue, label, subnet, nama DHCP server)
VLANS = [
    ("BOD", "BOD", "10.10.50.0/24", "BOD"),
    ("Office", "Office", "10.10.10.0/24", "Office"),
    ("Meeting", "Meeting Room", "10.10.40.0/24", "Meeting Room"),
    ("Gym", "Gym", "10.10.30.0/24", "Gym"),
    ("IT", "IT", "10.10.60.0/24", "IT"),
    ("CCTV", "CCTV", "10.10.20.0/24", "CCTV"),
    ("Mess", "Mess", "10.10.70.0/24", "Mess"),
]
# Dipakai hanya jika /routing/rule gagal dibaca
DEFAULT_PREFER_IND = {"10.10.60.0/24", "10.10.20.0/24", "10.10.70.0/24"}
SEC_LISTS = ("ssh_blacklist", "winbox_blacklist", "blocked", "blacklist")
QUEUE_RE = re.compile(r"^(DL|UL) (BOD|Office|Meeting|Gym|IT|CCTV|Mess) (Hyp|Ind)$")
DUR_RE = re.compile(r"(\d+)(ms|w|d|h|m|s)")


class AuthError(Exception):
    pass


def truthy(x):
    return str(x).lower() == "true"


def num(x, default=0):
    try:
        return int(x)
    except (TypeError, ValueError):
        try:
            return float(x)
        except (TypeError, ValueError):
            return default


def seconds(s):
    """'1w2d3h4m5s' -> detik; None jika kosong/never."""
    if not s or s == "never":
        return None
    mult = {"w": 604800, "d": 86400, "h": 3600, "m": 60, "s": 1, "ms": 0.001}
    return sum(int(v) * mult[u] for v, u in DUR_RE.findall(s))


class Router:
    # Several pollers share one account. Back off together after a rejected login.
    _auth_retry_at = {}
    _auth_retry_lock = threading.Lock()

    def __init__(self, cfg=None):
        self.cfg = cfg or CFG
        self._auth_key = (self.cfg["host"], self.cfg["port"], self.cfg["scheme"], self.cfg["user"])
        token = base64.b64encode(f"{self.cfg['user']}:{self.cfg['password']}".encode()).decode()
        self.headers = {"Authorization": "Basic " + token, "Accept": "application/json"}
        self.conn = None

    def _connect(self):
        if self.cfg["scheme"] == "https":
            ctx = ssl.create_default_context() if self.cfg["verify_tls"] else ssl._create_unverified_context()
            self.conn = http.client.HTTPSConnection(self.cfg["host"], self.cfg["port"], timeout=6, context=ctx)
        else:
            self.conn = http.client.HTTPConnection(self.cfg["host"], self.cfg["port"], timeout=6)

    def close(self):
        try:
            if self.conn:
                self.conn.close()
        finally:
            self.conn = None

    def _check_auth_backoff(self):
        with self._auth_retry_lock:
            retry_at = self._auth_retry_at.get(self._auth_key, 0)
        if time.monotonic() < retry_at:
            raise AuthError("Login rejected (401). Waiting before retrying.")

    def _reject_auth(self):
        with self._auth_retry_lock:
            self._auth_retry_at[self._auth_key] = time.monotonic() + 300
        raise AuthError("Login rejected (401).")

    def get(self, path):
        for attempt in (1, 2):
            try:
                self._check_auth_backoff()
                if self.conn is None:
                    self._connect()
                self.conn.request("GET", "/rest" + path, headers=self.headers)
                resp = self.conn.getresponse()
                body = resp.read()
                if resp.status == 401:
                    self._reject_auth()
                if resp.status >= 400:
                    detail = ""
                    try:
                        err = json.loads(body)
                        detail = " - " + str(err.get("detail") or err.get("message") or "")
                    except (ValueError, AttributeError):
                        pass
                    raise RuntimeError(f"HTTP {resp.status} for {path}{detail}")
                return json.loads(body or b"null")
            except (http.client.HTTPException, OSError):
                self.close()
                if attempt == 2:
                    raise


def _router_post(self, path, body):
    for attempt in (1, 2):
        try:
            self._check_auth_backoff()
            if self.conn is None:
                self._connect()
            self.conn.request("POST", "/rest" + path, json.dumps(body), {**self.headers, "Content-Type": "application/json"})
            resp = self.conn.getresponse()
            data = resp.read()
            if resp.status == 401:
                self._reject_auth()
            if resp.status >= 400:
                detail = ""
                try:
                    detail = " - " + str(json.loads(data).get("detail") or "")
                except (ValueError, AttributeError):
                    pass
                raise RuntimeError(f"HTTP {resp.status} for {path}{detail}")
            return json.loads(data or b"null")
        except (http.client.HTTPException, OSError):
            self.close()
            if attempt == 2:
                raise


Router.post = _router_post


def pick_temperature(health):
    if isinstance(health, list):
        items = [(x.get("name"), x.get("value")) for x in health if isinstance(x, dict)]
    elif isinstance(health, dict):
        items = list(health.items())
    else:
        return None
    for name, val in items:
        if name and "temperature" in name:
            v = num(val, None)
            if v is not None:
                return v
    return None



# ---------------------------------------------------------------- Pola jam sibuk per VLAN (disimpan ke file)
class VlanProfile:
    FILE = DATA / "vlan_profile.json"

    def __init__(self):
        self.sum, self.cnt, self.saved = {}, {}, time.time()
        try:
            d = json.loads(self.FILE.read_text())
            self.sum, self.cnt = d["sum"], d["cnt"]
        except Exception:  # noqa: BLE001 - belum ada file / rusak: mulai dari nol
            pass

    def add(self, now, rates):
        h = time.localtime(now).tm_hour
        for k, bps in rates.items():
            s, c = self.sum.setdefault(k, [0.0] * 24), self.cnt.setdefault(k, [0.0] * 24)
            s[h] += bps
            c[h] += 1
            if c[h] > 50000:
                s[h], c[h] = s[h] / 2, c[h] / 2
        if now - self.saved > 600:
            self.saved = now
            try:
                self.FILE.write_text(json.dumps({"sum": self.sum, "cnt": self.cnt}))
            except Exception:  # noqa: BLE001
                pass

    def view(self):
        return {k: {"avg": [(self.sum[k][h] / self.cnt[k][h]) if self.cnt[k][h] else None for h in range(24)],
                    "samples": int(sum(self.cnt[k]))} for k in self.sum}


vprofile = VlanProfile()


def pool_size(ranges):
    """Jumlah alamat dari teks ranges RouterOS, mis. '10.10.10.10-10.10.10.250,10.10.10.252'."""
    n = 0
    for part in str(ranges or "").split(","):
        part = part.strip()
        if not part:
            continue
        try:
            if "-" in part:
                a, b = part.split("-", 1)
                n += int(ipaddress.ip_address(b.strip())) - int(ipaddress.ip_address(a.strip())) + 1
            else:
                n += 1
        except ValueError:
            pass
    return n


# ---------------------------------------------------------------- Tes DNS (resolver yang dipakai client)
DNSP = {
    "hosts": [h.strip() for h in os.getenv("DNS_PROBE_HOSTS", "").split(",") if h.strip()],   # tambahan selain router
    "domains": [d.strip() for d in os.getenv("DNS_PROBE_DOMAINS", "google.com,cloudflare.com").split(",") if d.strip()],
    "every": float(os.getenv("DNS_PROBE_SECONDS", "15")),
}


def dns_query(server, name, timeout=2.0):
    """Kirim satu query A lewat UDP; kembalikan (ms, rcode). Melempar OSError saat timeout."""
    qid = random.randint(0, 65535)
    q = qid.to_bytes(2, "big") + b"\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00"
    for label in name.split("."):
        q += bytes([len(label)]) + label.encode()
    q += b"\x00\x00\x01\x00\x01"
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.settimeout(timeout)
    try:
        t0 = time.perf_counter()
        sock.sendto(q, (server, 53))
        while True:
            data, _ = sock.recvfrom(2048)
            if len(data) >= 12 and int.from_bytes(data[:2], "big") == qid:
                return (time.perf_counter() - t0) * 1000, data[3] & 0x0F
    finally:
        sock.close()


class DnsProbe:
    """Mengukur waktu resolve DNS ke router (resolver yang dipakai client). Nama acak dipakai supaya jawabannya
    tidak datang dari cache, jadi yang terukur adalah perjalanan ke DNS upstream."""

    def __init__(self):
        self.data, self.hist = None, collections.deque(maxlen=60)

    def run(self):
        while True:
            try:
                self.data = self.collect()
            except Exception as exc:  # noqa: BLE001
                self.data = {"error": f"{type(exc).__name__}: {exc}"}
            time.sleep(DNSP["every"])

    def collect(self):
        targets, now = {}, time.time()
        for host in [CFG["host"]] + DNSP["hosts"]:
            oks, fails = [], 0
            for dom in DNSP["domains"]:
                try:
                    ms, rc = dns_query(host, f"dash{random.randint(0, 10**8)}.{dom}")
                    if rc in (0, 3):   # NOERROR / NXDOMAIN = resolver menjawab
                        oks.append(ms)
                    else:
                        fails += 1
                except OSError:
                    fails += 1
            targets[host] = {"ms": sum(oks) / len(oks) if oks else None, "ok": len(oks), "fail": fails}
        main = targets[CFG["host"]]
        status = "fail" if not main["ok"] else "slow" if main["fail"] or (main["ms"] or 0) >= 300 else "ok"
        self.hist.append([now, main["ms"]])
        return {"status": status, "host": CFG["host"], "targets": targets, "hist": list(self.hist), "ts": now}

    def view(self):
        return self.data


dnsprobe = DnsProbe()


class Collector:
    def __init__(self):
        self.router = Router()
        self.lock = threading.Lock()
        self.prev = {}
        self.history = collections.deque(maxlen=CFG["history"])
        self.snapshot = None
        self.error = None
        self.events = collections.deque(maxlen=50)
        self.prev_state = {}
        self.fo_since, self.fo_bad = {}, 0
        self.peak = {}

    # ------------------------------------------------------------------
    def run(self):
        while True:
            t0 = time.time()
            try:
                snap = self.collect()
                with self.lock:
                    self.snapshot, self.error = snap, None
            except Exception as exc:  # noqa: BLE001 - tampilkan apa pun ke dashboard
                self.router.close()
                with self.lock:
                    self.error = f"{type(exc).__name__}: {exc}"
            time.sleep(max(0.5, CFG["poll"] - (time.time() - t0)))

    def view(self):
        with self.lock:
            return {
                "error": self.error,
                "data": self.snapshot,
                "history": list(self.history),
                "events": list(self.events),
                "notify": [],
                "poll": CFG["poll"],
                "server_time": time.time(),
            }

    # ------------------------------------------------------------------
    def collect(self):
        get = self.router.get
        now = time.time()
        errors = {}

        res = get("/system/resource")  # wajib: kalau gagal, berarti router tidak terjangkau

        def safe(key, path, default):
            try:
                return get(path)
            except AuthError:
                raise
            except Exception as exc:  # noqa: BLE001
                errors[key] = str(exc)
                return default

        ident = safe("identity", "/system/identity", {}) or {}
        health = safe("health", "/system/health", [])
        ifaces = safe("interface", "/interface", []) or []
        queues = safe("queue", "/queue/tree", []) or []
        routes = safe("route", "/ip/route", []) or []
        netwatch = safe("netwatch", "/tool/netwatch", []) or []
        rules = safe("rule", "/routing/rule", None)
        peers = safe("vpn", "/interface/wireguard/peers", []) or []
        leases = safe("dhcp", "/ip/dhcp-server/lease?status=bound", []) or []
        arp = safe("arp", "/ip/arp?.proplist=mac-address,address,disabled,invalid,status", []) or []
        devices = [{"mac": r.get("mac-address"), "ip": r.get("address")} for r in arp
                   if not truthy(r.get("disabled")) and not truthy(r.get("invalid")) and r.get("status") not in ("failed","incomplete")]
        devices.extend({"mac": r.get("active-mac-address") or r.get("mac-address"), "ip": r.get("active-address") or r.get("address")} for r in leases if r.get("status") == "bound")
        dhcp_servers = safe("dhcp-server", "/ip/dhcp-server", []) or []
        ip_pools = safe("pool", "/ip/pool", []) or []
        addr = safe("addresslist", "/ip/firewall/address-list", []) or []
        track = safe("tracking", "/ip/firewall/connection/tracking", {}) or {}
        logs = safe("log", "/log", []) or []

        # ---- WAN: laju dari selisih counter interface -------------------
        wan = {}
        for key, name in (("hypernet", "Hypernet"), ("indibiz", "IndiBiz")):
            it = next((i for i in ifaces if i.get("name") == name), None)
            if not it:
                wan[key] = None
                continue
            rx, tx = num(it.get("rx-byte")), num(it.get("tx-byte"))
            prev = self.prev.get(name)
            dl = ul = None
            if prev and now > prev[0] and rx >= prev[1] and tx >= prev[2]:
                dt = now - prev[0]
                dl, ul = (rx - prev[1]) * 8 / dt, (tx - prev[2]) * 8 / dt
            self.prev[name] = (now, rx, tx)
            wan[key] = {"running": truthy(it.get("running")), "dl": dl, "ul": ul}

        caps = {}
        for item in queues:
            nm = str(item.get("name", ""))
            if nm == "TOTAL_DL_HYPERNET":
                caps["hypernet"] = num(item.get("max-limit"))
            elif nm == "TOTAL_DL_INDIBIZ":
                caps["indibiz"] = num(item.get("max-limit"))

        # ---- Status tiap ISP -------------------------------------------
        def_routes = [
            {"name": r.get("comment", ""), "disabled": truthy(r.get("disabled")),
             "active": truthy(r.get("active")), "gateway": r.get("gateway", "")}
            for r in routes if str(r.get("comment", "")).startswith("DEF-")
        ]

        def isp(prefix, key, label):
            probes = [x for x in netwatch if str(x.get("comment", "")).startswith("NW-" + prefix)]
            up = sum(1 for x in probes if x.get("status") == "up")
            down = sum(1 for x in probes if x.get("status") == "down")
            unknown = len(probes) - up - down   # netwatch baru boot / belum sempat mengecek
            disabled = any(r["disabled"] for r in def_routes if r["name"].startswith("DEF-" + prefix))
            w = wan.get(key)
            if w is not None and not w["running"]:
                state = "putus"
            elif disabled:
                state = "failover"
            elif probes and up == 0 and down > 0:   # semua "unknown" = belum dicek, bukan gangguan
                state = "gangguan"
            else:
                state = "aktif"
            return {
                "name": label, "state": state, "probe_up": up, "probe_down": down, "probe_unknown": unknown,
                "dl": (w or {}).get("dl"), "ul": (w or {}).get("ul"), "cap": caps.get(key, 0),
            }

        isps = {"hypernet": isp("HYP", "hypernet", "Hypernet"),
                "indibiz": isp("IND", "indibiz", "IndiBiz")}

        day = time.strftime("%Y-%m-%d", time.localtime(now))
        for k, x in isps.items():
            pk = self.peak.get(k)
            if not pk or pk["day"] != day:
                pk = self.peak[k] = {"day": day, "dl": 0.0, "t": now}
            if (x["dl"] or 0) > pk["dl"]:
                pk["dl"], pk["t"] = x["dl"], now
            x["peak_dl"], x["peak_t"] = pk["dl"], pk["t"]

        gateways = [
            {"name": x.get("comment", ""), "status": x.get("status")}
            for x in netwatch if str(x.get("comment", "")).startswith("DIAG-")
        ]

        infra = [{"key": str(x.get("comment"))[6:], "status": x.get("status"), "host": x.get("host")}
                 for x in netwatch if str(x.get("comment", "")).startswith("INFRA-")]

        # ---- Per VLAN ---------------------------------------------------
        q = collections.defaultdict(dict)
        for item in queues:
            m = QUEUE_RE.match(str(item.get("name", "")))
            if m and not truthy(item.get("disabled")):
                direction, vlan, isp_key = m.group(1).lower(), m.group(2), m.group(3).lower()
                q[vlan][(direction, isp_key)] = (num(item.get("rate")), num(item.get("max-limit")))

        if rules is None:
            prefer_ind = set(DEFAULT_PREFER_IND)
        else:
            prefer_ind = {
                r.get("src-address") for r in rules
                if r.get("table") == "to_IndiBiz" and not truthy(r.get("disabled"))
            }

        clients = collections.Counter(l.get("server") for l in leases)
        hyp_ok = isps["hypernet"]["state"] == "aktif"
        ind_ok = isps["indibiz"]["state"] == "aktif"

        vlans = []
        for key, label, subnet, server in VLANS:
            pref = "indibiz" if subnet in prefer_ind else "hypernet"
            eff = pref
            if pref == "indibiz" and not ind_ok and hyp_ok:
                eff = "hypernet"
            elif pref == "hypernet" and not hyp_ok and ind_ok:
                eff = "indibiz"
            row = {"key": key, "label": label, "subnet": subnet,
                   "clients": clients.get(server, 0), "pref": pref, "eff": eff, "pool": None}
            pname = next((x.get("address-pool") for x in dhcp_servers if x.get("name") == server), None)
            pool = next((x for x in ip_pools if x.get("name") == pname), None)
            if pool:
                total = int(num(pool.get("total"))) if pool.get("total") not in (None, "") else pool_size(pool.get("ranges"))
                used = int(num(pool.get("used"))) if pool.get("used") not in (None, "") else clients.get(server, 0)
                if total > 0:
                    row["pool"] = {"name": pname, "total": total, "used": used, "pct": round(100.0 * used / total, 1)}
            for d in ("dl", "ul"):
                row[d] = {
                    "hyp": q[key].get((d, "hyp"), (0, 0))[0],
                    "ind": q[key].get((d, "ind"), (0, 0))[0],
                    "limit_hyp": q[key].get((d, "hyp"), (0, 0))[1],
                    "limit_ind": q[key].get((d, "ind"), (0, 0))[1],
                }
            vlans.append(row)

        # ---- Verifikasi failover: apakah VLAN yang dialihkan benar-benar lewat ISP cadangan? ----
        failover = {"status": "none"}
        down = [k for k in ("hypernet", "indibiz") if isps[k]["state"] != "aktif"]
        if len(down) == 1:
            f_isp = down[0]
            to = "indibiz" if f_isp == "hypernet" else "hypernet"
            moved = [r for r in vlans if r["pref"] == f_isp and r["eff"] == to]
            if moved:
                sh = "hyp" if to == "hypernet" else "ind"
                seen = sum(r[d][sh] for r in moved for d in ("dl", "ul"))
                cl = sum(r["clients"] for r in moved)
                since = self.fo_since.setdefault(f_isp, now)
                if seen >= 50e3:
                    st, self.fo_bad = "ok", 0
                elif now - since < 30 or not cl:
                    st = "pending" if cl else "idle"
                else:
                    self.fo_bad += 1
                    st = "fail" if self.fo_bad >= 3 else "pending"
                failover = {"status": st, "from": f_isp, "to": to, "since": since, "seen": seen,
                            "vlans": [r["label"] for r in moved], "clients": cl}
        else:
            self.fo_since, self.fo_bad = {}, 0

        # DNS per ISP: entri netwatch bertipe dns di router dengan comment DNS-HYP / DNS-IND
        dns_isp = {}
        for x in netwatch:
            c = str(x.get("comment", ""))
            for k, tag in (("hypernet", "DNS-HYP"), ("indibiz", "DNS-IND")):
                if c.startswith(tag):
                    dns_isp[k] = {"status": x.get("status"), "since": x.get("since"), "host": x.get("host"), "server": x.get("dns-server")}

        # ---- Sistem -----------------------------------------------------
        mem_total, mem_free = num(res.get("total-memory")), num(res.get("free-memory"))
        hdd_total, hdd_free = num(res.get("total-hdd-space")), num(res.get("free-hdd-space"))
        system = {
            "identity": ident.get("name", "Router"),
            "board": res.get("board-name"), "version": res.get("version"),
            "uptime": res.get("uptime"), "cpu": num(res.get("cpu-load")),
            "mem_total": mem_total, "mem_free": mem_free,
            "hdd_total": hdd_total, "hdd_free": hdd_free,
            "temperature": pick_temperature(health),
            "conn_total": num(track.get("total-entries"), None) if isinstance(track, dict) else None,
            "conn_max": num(track.get("max-entries"), None) if isinstance(track, dict) else None,
        }

        # ---- VPN --------------------------------------------------------
        vpn = []
        for p in peers:
            hs = seconds(p.get("last-handshake"))
            vpn.append({
                "name": p.get("comment") or p.get("name") or "peer",
                "endpoint": p.get("current-endpoint-address") or "",
                "handshake": hs, "connected": hs is not None and hs < 180,
                "rx": num(p.get("rx")), "tx": num(p.get("tx")),
            })

        # ---- Keamanan ---------------------------------------------------
        counts = {name: 0 for name in SEC_LISTS}
        recent = []
        for a in addr:
            lst = a.get("list")
            if lst in counts:
                counts[lst] += 1
                recent.append({"address": a.get("address"), "list": lst, "timeout": a.get("timeout", "")})
        security = {"counts": counts, "recent": recent[-8:][::-1]}

        # ---- Log (tanpa topik firewall) ---------------------------------
        keep = []
        for e in logs[-500:]:
            topics = str(e.get("topics", ""))
            msg = str(e.get("message", ""))
            if "firewall" in topics:
                continue
            if any(t in topics for t in ("warning", "error", "critical")) or re.search(
                    r"Hypernet|IndiBiz|failover|login|logged", msg, re.I):
                keep.append({"time": e.get("time", ""), "topics": topics, "message": msg})
        log = keep[-20:][::-1]

        # ---- Peringatan -------------------------------------------------
        alerts = []
        labels = {"failover": "failed over (default route disabled)",
                  "gangguan": "fault (probes not responding)",
                  "putus": "down (interface not running)"}
        for k in ("hypernet", "indibiz"):
            st = isps[k]["state"]
            if st != "aktif":
                alerts.append({"level": "warn" if st == "failover" else "crit",
                               "text": f"{isps[k]['name']} {labels[st]}"})
        for k in ("hypernet", "indibiz"):
            x = isps[k]
            old = self.prev_state.get(k)
            if old is not None and old != x["state"]:
                self.events.append({"t": now, "key": k, "name": x["name"], "from": old, "to": x["state"]})
            self.prev_state[k] = x["state"]
            cap = x["cap"] or 0
            util = max(x["dl"] or 0, x["ul"] or 0) / cap if cap else 0
            hot = x["state"] == "aktif" and util >= 0.85
            x["util"] = util
            if hot:
                alerts.append({"level": "warn", "text": f"{x['name']} is at {util * 100:.0f}% of its capacity"})
        if system["cpu"] >= 80:
            alerts.append({"level": "warn", "text": f"High CPU: {system['cpu']}%"})
        if system["temperature"] is not None and system["temperature"] >= 70:
            alerts.append({"level": "warn", "text": f"High temperature: {system['temperature']} °C"})
        low_mem = bool(mem_total and mem_free / mem_total < 0.10)
        if low_mem:
            alerts.append({"level": "warn", "text": "Free memory below 10%"})
        for r in vlans:
            pl = r.get("pool")
            if pl and pl["pct"] >= 85:
                alerts.append({"level": "crit" if pl["pct"] >= 95 else "warn",
                               "text": f"DHCP pool of {r['label']} is {pl['pct']:.0f}% used ({pl['used']}/{pl['total']})"})
        if failover["status"] == "fail":
            alerts.append({"level": "crit", "text": "Failover is not carrying traffic: rerouted VLANs show almost no traffic on the backup ISP."})

        # ---- Riwayat ----------------------------------------------------
        def v(k, f):
            return (wan.get(k) or {}).get(f) or 0
        self.history.append([now, v("hypernet", "dl"), v("hypernet", "ul"),
                             v("indibiz", "dl"), v("indibiz", "ul"), system["cpu"]])

        vprofile.add(now, {r["key"]: sum((r[d]["hyp"] or 0) + (r[d]["ind"] or 0) for d in ("dl", "ul")) for r in vlans})
        return {"ts": now, "devices": devices, "system": system, "isp": isps, "gateways": gateways,
                "vlan_profile": vprofile.view(), "failover": failover, "dns_isp": dns_isp, "vlans": vlans, "vpn": vpn, "security": security, "log": log,
                "alerts": alerts, "errors": errors, "infra": infra}


# ---------------------------------------------------------------- Omada
OM = {"url": os.getenv("OMADA_URL", "").rstrip("/"), "id": os.getenv("OMADA_ID", ""),
      "cid": os.getenv("OMADA_CLIENT_ID", ""), "sec": os.getenv("OMADA_CLIENT_SECRET", ""),
      "poll": float(os.getenv("OMADA_POLL_SECONDS", "15"))}


class Omada:
    def __init__(self):
        self.token, self.exp, self.oid = None, 0, OM["id"]

    def _req(self, method, path, body=None, auth=True):
        u = urllib.parse.urlparse(OM["url"])
        if u.scheme == "https":
            conn = http.client.HTTPSConnection(u.hostname, u.port or 443, timeout=10, context=ssl._create_unverified_context())
        else:
            conn = http.client.HTTPConnection(u.hostname, u.port or 80, timeout=10)
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["Authorization"] = "AccessToken=" + self.token
        try:
            conn.request(method, path, json.dumps(body) if body is not None else None, headers)
            return json.loads(conn.getresponse().read() or b"{}")
        finally:
            conn.close()

    def login(self):
        if not self.oid:
            self.oid = self._req("GET", "/api/info", auth=False)["result"]["omadacId"]
        d = self._req("POST", "/openapi/authorize/token?grant_type=client_credentials",
                      {"omadacId": self.oid, "client_id": OM["cid"], "client_secret": OM["sec"]}, auth=False)
        if d.get("errorCode") != 0:
            raise RuntimeError(f"Omada login failed: {d.get('msg')} ({d.get('errorCode')})")
        self.token = d["result"]["accessToken"]
        self.exp = time.time() + num(d["result"].get("expiresIn"), 7200) - 300

    def get(self, path):
        if not self.token or time.time() > self.exp:
            self.login()
        d = self._req("GET", f"/openapi/v1/{self.oid}{path}")
        if d.get("errorCode") != 0:
            self.token = None
            raise RuntimeError(f"{d.get('msg')} ({d.get('errorCode')}) {path}")
        return d.get("result")

    def pages(self, path):
        out, page = [], 1
        while page <= 20:
            r = self.get(f"{path}{'&' if '?' in path else '?'}page={page}&pageSize=200")
            rows = r if isinstance(r, list) else (r or {}).get("data", [])
            out += rows
            if isinstance(r, list) or len(out) >= num((r or {}).get("totalRows")) or not rows:
                break
            page += 1
        return out

def _mac(s):
    return re.sub(r"[^0-9a-f]", "", str(s or "").lower())
def collect_wifi(om):
    aps, others, clients = [], collections.Counter(), []
    for site in om.pages("/sites"):
        sid = site.get("siteId") or site.get("id")
        for d in om.pages(f"/sites/{sid}/devices"):
            on = str(d.get("status")) in ("1", "Connected", "connected") or d.get("statusCategory") == 1
            kind = str(d.get("type", "")).lower()
            if kind == "ap":
                aps.append({"name": d.get("name") or d.get("mac"), "mac": d.get("mac"), "model": d.get("model"),
                            "ip": d.get("ip"), "online": on, "clients": num(d.get("clientNum"))})
            else:
                others[kind or "lain"] += 1
        clients += om.pages(f"/sites/{sid}/clients")
    wifi = [c for c in clients if c.get("wireless") in (True, "true", 1)] or clients
    by_ap = collections.Counter(c.get("apName") for c in wifi)
    for a in aps:
        if not a["clients"]:
            a["clients"] = by_ap.get(a["name"], 0)
    ssids = collections.Counter(c.get("ssid") for c in wifi if c.get("ssid"))
    top = sorted(wifi, key=lambda c: num(c.get("trafficDown")) + num(c.get("trafficUp")), reverse=True)[:6]
    for a in aps:
        amac = _mac(a["mac"])
        rows = [c for c in wifi if (amac and _mac(c.get("apMac")) == amac) or c.get("apName") == a["name"]]
        rows.sort(key=lambda c: num(c.get("trafficDown")) + num(c.get("trafficUp")), reverse=True)
        a["list"] = [{"name": c.get("name") or c.get("hostName") or c.get("mac"), "ip": c.get("ip"), "mac": c.get("mac"),
                      "ssid": c.get("ssid"), "band": {0: "2.4G", 1: "5G", 2: "5G", 3: "6G"}.get(c.get("radioId")),
                      "sig": c.get("signalLevel"), "rssi": c.get("rssi"),
                      "bytes": num(c.get("trafficDown")) + num(c.get("trafficUp"))} for c in rows[:200]]
    return {"observed": time.time(), "client_ips": [{"mac": c.get("mac"), "ip": c.get("ip")} for c in clients if c.get("mac") and c.get("ip")],
            "aps": aps, "other": dict(others), "clients_all": len(clients), "clients_wifi": len(wifi),
            "ssids": [{"name": k, "count": v} for k, v in ssids.most_common()],
            "top": [{"name": c.get("name") or c.get("hostName") or c.get("mac"), "ip": c.get("ip"), "ssid": c.get("ssid"),
                     "ap": c.get("apName"), "bytes": num(c.get("trafficDown")) + num(c.get("trafficUp"))} for c in top]}


class OmadaCollector:
    enabled = bool(OM["url"] and OM["cid"] and OM["sec"])

    def __init__(self):
        self.om, self.data, self.error = Omada(), None, None

    def run(self):
        while True:
            try:
                self.data, self.error = collect_wifi(self.om), None
            except Exception as exc:  # noqa: BLE001
                self.error = f"{type(exc).__name__}: {exc}"
            time.sleep(OM["poll"])

    def view(self):
        return {"enabled": self.enabled, "error": self.error, "data": self.data}


# ---------------------------------------------------------------- Switch MikroTik
SW = {"host": os.getenv("SWITCH_HOST", ""), "port": int(os.getenv("SWITCH_PORT", "80")),
      "scheme": os.getenv("SWITCH_SCHEME", "http"), "user": os.getenv("SWITCH_USER", "dashboard"),
      "password": os.getenv("SWITCH_PASS", ""), "verify_tls": os.getenv("SWITCH_VERIFY_TLS", "0") == "1"}


class SwitchReadError(RuntimeError):
    pass


class SwitchCollector:
    enabled = bool(SW["host"] and SW["password"])

    def __init__(self):
        self.r, self.prev, self.base, self.data, self.error = Router(SW), {}, {}, None, None
        self.primary_host = SW["host"]
        self.last_ld, self.flap_log = {}, {}   # port -> link-downs terakhir, port -> waktu flap

    def run(self):
        while True:
            try:
                self.data, self.error = self.collect_with_fallback(), None
            except Exception as exc:  # noqa: BLE001
                self.r.close()
                self.error = str(exc) if isinstance(exc, SwitchReadError) else f"{type(exc).__name__}: {exc}"
            time.sleep(CFG["poll"])

    def collect_with_fallback(self):
        try:
            return self.collect()
        except SwitchReadError:
            # The Orins CRS326 has static VLAN IT management and DHCP on VLAN Server.
            # Only use the documented server address when the router confirms it.
            peer = next((item for item in (collector.snapshot or {}).get("infra", [])
                         if item["key"] == "SWITCH" and item["status"] == "up"
                         and item["host"] == "10.10.1.2"), None)
            if self.primary_host != "10.10.60.2" or not peer:
                raise
            current = self.r.cfg["host"]
            alternate = peer["host"] if current == self.primary_host else self.primary_host
            self.r.close()
            candidate = Router({**self.r.cfg, "host": alternate})
            try:
                identity = candidate.get("/system/identity") or {}
                if identity.get("name") != "OrinsCorp-CoreSwitch":
                    raise SwitchReadError("The alternate address did not identify as OrinsCorp-CoreSwitch.")
            except Exception as exc:
                candidate.close()
                raise SwitchReadError(f"REST unavailable on VLAN IT and VLAN Server: {type(exc).__name__}") from exc
            self.r = candidate
            return self.collect()

    def optional(self, path, default):
        try:
            return self.r.get(path)
        except AuthError:
            raise
        except Exception:  # noqa: BLE001
            return default

    def collect(self):
        now = time.time()
        try:
            interfaces = self.r.get("/interface?.proplist=name,type,comment,running,disabled,rx-byte,tx-byte,link-downs,rx-error,tx-error")
        except AuthError:
            raise
        except Exception as exc:
            self.r.close()
            try:
                interfaces = self.r.get("/interface/ethernet")
            except AuthError:
                raise
            except Exception as fallback:
                raise SwitchReadError(f"Port inventory via RouterOS REST: {type(fallback).__name__}: {fallback}") from exc
        res = self.optional("/system/resource", {}) or {}
        ident = self.optional("/system/identity", {}) or {}
        temp = pick_temperature(self.optional("/system/health", []))
        eth = {e.get("name"): e for e in (self.optional("/interface/ethernet", []) or [])}
        # Link speed AKTIF (hasil negosiasi) per port, dari /interface/ethernet/monitor.
        # Field "speed" di /interface/ethernet bisa berupa nilai konfigurasi, jadi "rate" dari monitor lebih akurat.
        link, note = {}, None
        try:
            names = ",".join(n for n in eth if n)
            if names:
                mon = self.r.post("/interface/ethernet/monitor", {"numbers": names, "once": ""}) or []
                for m in mon:
                    if m.get("name") and m.get("rate"):
                        link[m["name"]] = m["rate"]
        except AuthError:
            raise
        except Exception as exc:  # noqa: BLE001 - fitur tambahan; jatuh kembali ke field speed
            link, note = {}, f"{type(exc).__name__}: {exc}"
        if not link and eth and not note:
            note = "the switch returned no 'rate' (older RouterOS or the user lacks the 'test' policy)"
        ports = []
        for i in interfaces or []:
            n = i.get("name", "")
            if n not in eth and i.get("type") not in ("ether", "ethernet") and not re.match(r"^(ether|sfp)", n):
                continue
            rx, tx, ld = num(i.get("rx-byte")), num(i.get("tx-byte")), num(i.get("link-downs"))
            p, rr, tr = self.prev.get(n), None, None
            if p and now > p[0] and rx >= p[1] and tx >= p[2]:
                rr, tr = (rx - p[1]) * 8 / (now - p[0]), (tx - p[2]) * 8 / (now - p[0])
            self.prev[n] = (now, rx, tx)
            base = self.base.setdefault(n, ld)
            last = self.last_ld.get(n)
            if last is not None and ld > last:
                self.flap_log.setdefault(n, collections.deque(maxlen=50)).extend([now] * min(ld - last, 10))
            self.last_ld[n] = ld
            log = self.flap_log.get(n) or ()
            ports.append({"name": n, "comment": i.get("comment", ""), "running": truthy(i.get("running")),
                          "disabled": truthy(i.get("disabled")),
                          "speed": link.get(n) or (eth.get(n) or {}).get("speed"),
                          "rx": rr, "tx": tr, "link_downs": ld, "flaps": max(0, ld - base),
                          "flaps_recent": sum(1 for t in log if now - t <= 900),   # 15 menit terakhir
                          "last_flap": max(log) if log else None,
                          "errors": num(i.get("rx-error")) + num(i.get("tx-error"))})
        learned = self.optional("/interface/bridge/host?.proplist=mac-address,on-interface,local,invalid", []) or []
        bridge = [{"port": r.get("on-interface"), "mac": r.get("mac-address")} for r in learned
                  if not truthy(r.get("local")) and not truthy(r.get("invalid")) and r.get("on-interface") in eth]
        addresses = self.optional("/ip/address?.proplist=address,interface,invalid,disabled", []) or []
        ips = [r["address"].split("/")[0] for r in addresses if r.get("address") and not truthy(r.get("disabled")) and not truthy(r.get("invalid"))]
        return {"bridge": bridge, "ips": ips, "management_ip": self.r.cfg["host"], "observed": now, "identity": ident.get("name", "Switch"), "board": res.get("board-name"), "version": res.get("version"),
                "uptime": res.get("uptime"), "cpu": num(res.get("cpu-load")), "mem_total": num(res.get("total-memory")),
                "mem_free": num(res.get("free-memory")), "temperature": temp, "ports": ports,
                "speed_source": "monitor" if link else "config", "speed_note": note}

    def view(self):
        return {"enabled": self.enabled, "error": self.error, "data": self.data}


# ---------------------------------------------------------------- SNMP v2c (Synology NAS)
NAS = {"host": os.getenv("NAS_HOST", ""), "port": int(os.getenv("NAS_PORT", "161")), "community": os.getenv("NAS_COMMUNITY", "")}


def _tlv(t, v):
    n = len(v)
    ln = bytes([n]) if n < 128 else (b"\x81" + bytes([n]) if n < 256 else b"\x82" + n.to_bytes(2, "big"))
    return bytes([t]) + ln + v


def _int(n):
    return _tlv(2, n.to_bytes(max(1, (n.bit_length() + 8) // 8), "big", signed=True))


def _oid_enc(o):
    out = bytes([o[0] * 40 + o[1]])
    for x in o[2:]:
        chunk = [x & 0x7F]
        x >>= 7
        while x:
            chunk.append(0x80 | (x & 0x7F))
            x >>= 7
        out += bytes(reversed(chunk))
    return _tlv(6, out)


def _tlv_read(b, i):
    t, ln = b[i], b[i + 1]
    i += 2
    if ln & 0x80:
        k = ln & 0x7F
        ln = int.from_bytes(b[i:i + k], "big")
        i += k
    return t, b[i:i + ln], i + ln


def _seq(b):
    out, i = [], 0
    while i < len(b):
        t, v, i = _tlv_read(b, i)
        out.append((t, v))
    return out


def _oid_dec(v):
    o, n = [v[0] // 40, v[0] % 40], 0
    for byte in v[1:]:
        n = (n << 7) | (byte & 0x7F)
        if not byte & 0x80:
            o.append(n)
            n = 0
    return tuple(o)


def _val(t, v):
    if t == 2:
        return int.from_bytes(v, "big", signed=True) if v else 0
    if t in (0x41, 0x42, 0x43, 0x46):
        return int.from_bytes(v, "big")
    if t == 4:
        return v.decode("utf-8", "replace")
    return None


def _parse_resp(data):
    parts = _seq(_tlv_read(data, 0)[1])
    f = _seq(parts[2][1])
    if _val(*f[1]) != 0:
        raise RuntimeError(f"SNMP error {_val(*f[1])}")
    out = []
    for _, vb in _seq(f[3][1]):
        o, val = _seq(vb)[:2]
        out.append((_oid_dec(o[1]), val[0], _val(*val)))
    return out


def snmp_walk(host, port, community, prefix, timeout=3):
    out, cur = {}, prefix
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.settimeout(timeout)
    try:
        for _ in range(300):
            pdu = _tlv(0xA5, _int(random.randint(1, 2 ** 30)) + _int(0) + _int(25) +
                       _tlv(0x30, _tlv(0x30, _oid_enc(cur) + b"\x05\x00")))
            sock.sendto(_tlv(0x30, _int(1) + _tlv(4, community.encode()) + pdu), (host, port))
            vbs = _parse_resp(sock.recv(65535))
            if not vbs:
                break
            for oid, t, val in vbs:
                if t in (0x80, 0x81, 0x82) or oid[:len(prefix)] != prefix:
                    return out
                out[oid], cur = val, oid
    finally:
        sock.close()
    return out


def _o(s):
    return tuple(int(x) for x in s.split("."))


def _table(w, base):
    t, n = collections.defaultdict(dict), len(base)
    for o, v in w.items():
        if len(o) > n + 1 and o[:n] == base:
            t[o[n + 1:]][o[n]] = v
    return t


class NasCollector:
    enabled = bool(NAS["host"] and NAS["community"])

    def __init__(self):
        self.data, self.error, self.prev = None, None, {}

    def run(self):
        while True:
            try:
                self.data, self.error = self.collect(), None
            except Exception as exc:  # noqa: BLE001
                self.error = f"{type(exc).__name__}: {exc}"
            time.sleep(10)

    def collect(self):
        now = time.time()
        walk = lambda p: snmp_walk(NAS["host"], NAS["port"], NAS["community"], _o(p))  # noqa: E731
        system, syn, ucd4, ucd11 = walk("1.3.6.1.2.1.1"), walk("1.3.6.1.4.1.6574"), walk("1.3.6.1.4.1.2021.4"), walk("1.3.6.1.4.1.2021.11")
        if not system:
            raise RuntimeError("No SNMP answer (check NAS_HOST, community and the DSM firewall)")
        hr = walk("1.3.6.1.2.1.25.1")
        storage = _table(walk("1.3.6.1.2.1.25.2.3.1"), _o("1.3.6.1.2.1.25.2.3.1"))
        ifx = _table(walk("1.3.6.1.2.1.31.1.1.1"), _o("1.3.6.1.2.1.31.1.1.1"))
        ift = _table(walk("1.3.6.1.2.1.2.2.1"), _o("1.3.6.1.2.1.2.2.1"))
        g = lambda d, s: d.get(_o(s))  # noqa: E731
        sb = "1.3.6.1.4.1.6574."
        idle = g(ucd11, "1.3.6.1.4.1.2021.11.11.0")
        cpu = None if idle is None else 100 - idle
        if cpu is None:   # cadangan: rata-rata hrProcessorLoad
            loads = [v for v in walk("1.3.6.1.2.1.25.3.3.1.2").values() if v is not None]
            cpu = sum(loads) / len(loads) if loads else None
        mt, ma = g(ucd4, "1.3.6.1.4.1.2021.4.5.0"), g(ucd4, "1.3.6.1.4.1.2021.4.6.0")
        used = (mt - ma - (g(ucd4, "1.3.6.1.4.1.2021.4.14.0") or 0) - (g(ucd4, "1.3.6.1.4.1.2021.4.15.0") or 0)) if mt and ma is not None else None
        vols = []
        for r in storage.values():
            if str(r.get(3, "")).startswith("/volume"):
                u = num(r.get(4), 1)
                vols.append({"name": r[3], "used": num(r.get(6)) * u, "total": num(r.get(5)) * u})
        disks = [{"name": str(r.get(2, "")), "model": str(r.get(3) or "").strip(), "status": r.get(5), "temp": r.get(6)}
                 for _, r in sorted(_table(syn, _o(sb + "2.1.1")).items())]
        raids = [{"name": str(r.get(2, "")), "status": r.get(3)} for _, r in sorted(_table(syn, _o(sb + "3.1.1")).items())]
        nics = []
        for idx, r in sorted(ifx.items()):
            name = str(r.get(1, ""))
            if not re.match(r"^(eth|bond|lan)", name):
                continue
            rx, tx = num(r.get(6)), num(r.get(10))
            p, rr, tr = self.prev.get(name), None, None
            if p and now > p[0] and rx >= p[1] and tx >= p[2]:
                rr, tr = (rx - p[1]) * 8 / (now - p[0]), (tx - p[2]) * 8 / (now - p[0])
            self.prev[name] = (now, rx, tx)
            nics.append({"name": name, "up": (ift.get(idx) or {}).get(8) == 1, "rx": rr, "tx": tr})
        return {"model": g(syn, sb + "1.5.1.0"), "version": g(syn, sb + "1.5.3.0"),
                "uptime_s": (g(hr, "1.3.6.1.2.1.25.1.1.0") or g(system, "1.3.6.1.2.1.1.3.0") or 0) / 100,
                "cpu": cpu,
                "mem_pct": None if used is None else used / mt * 100, "mem_total": (mt or 0) * 1024,
                "temp": g(syn, sb + "1.2.0"), "system": g(syn, sb + "1.1.0"), "power": g(syn, sb + "1.3.0"),
                "volumes": vols, "disks": disks, "raids": raids, "nics": nics}

    def view(self):
        return {"enabled": self.enabled, "error": self.error, "data": self.data}


# ---------------------------------------------------------------- Kualitas koneksi per ISP (ping dari router)
def _ms(v):
    return sum(float(a) * {"s": 1000, "ms": 1, "us": .001}[u] for a, u in re.findall(r"([\d.]+)(ms|us|s)", str(v)))


def ping_probe(host, count=4):
    r = Router()   # koneksi sendiri supaya poller utama tidak terblokir
    try:
        res = r.post("/tool/ping", {"address": host, "count": str(count), "interval": "250ms"}) or []
    finally:
        r.close()
    times = [_ms(x["time"]) for x in res if x.get("time")]
    last = res[-1] if res else {}
    sent, recv = num(last.get("sent"), count), num(last.get("received"), len(times))
    return {"loss": 100.0 * (sent - recv) / sent if sent else 100.0,
            "avg": sum(times) / len(times) if times else None,
            "jitter": sum(abs(a - b) for a, b in zip(times, times[1:])) / (len(times) - 1) if len(times) > 1 else 0.0}


class QualityCollector:
    def __init__(self):
        self.data, self.error = None, None
        self.hist = {"hypernet": collections.deque(maxlen=60), "indibiz": collections.deque(maxlen=60)}

    def run(self):
        r = Router()
        while True:
            try:
                self.data, self.error = self.collect(r), None
            except Exception as exc:  # noqa: BLE001
                r.close()
                self.error = f"{type(exc).__name__}: {exc}"
            time.sleep(15)

    def collect(self, r):
        nw = r.get("/tool/netwatch") or []
        hosts = {k: [x.get("host") for x in sorted(nw, key=lambda x: x.get("comment", ""))
                     if str(x.get("comment", "")).startswith(tag) and x.get("host")][:2]
                 for k, tag in (("hypernet", "NW-HYP"), ("indibiz", "NW-IND"))}
        results, errs = {k: [] for k in hosts}, []
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            futs = [(k, pool.submit(ping_probe, h)) for k, hs in hosts.items() for h in hs]
            for k, f in futs:
                try:
                    results[k].append(f.result(timeout=15))
                except Exception as exc:  # noqa: BLE001
                    errs.append(str(exc))
        if errs and not any(results.values()):
            raise RuntimeError(errs[0] + " (the dashboard user needs the 'test' policy)")
        out, now = {}, time.time()
        for k, rs in results.items():
            ok = [x["avg"] for x in rs if x["avg"] is not None]
            lat = sum(ok) / len(ok) if ok else None
            loss = sum(x["loss"] for x in rs) / len(rs) if rs else None
            self.hist[k].append([now, lat, loss])
            out[k] = {"latency": lat, "loss": loss, "jitter": sum(x["jitter"] for x in rs) / len(rs) if rs else None,
                      "hosts": hosts[k], "hist": list(self.hist[k])}
        return out

    def view(self):
        return {"error": self.error, "data": self.data}


# ---------------------------------------------------------------- Pengguna bandwidth teratas (connection tracking)
# Potongan nama domain -> nama aplikasi. Urutan penting: yang spesifik di atas yang umum.
APP_HINTS = (
    ("googlevideo", "YouTube"), ("youtube", "YouTube"), ("ytimg", "YouTube"),
    ("nflxvideo", "Netflix"), ("netflix", "Netflix"),
    ("tiktok", "TikTok"), ("byteoversea", "TikTok"), ("ibytedtos", "TikTok"), ("musical.ly", "TikTok"),
    ("whatsapp", "WhatsApp"), ("cdninstagram", "Instagram"), ("instagram", "Instagram"),
    ("fbcdn", "Facebook"), ("facebook", "Facebook"), ("fbsbx", "Facebook"),
    ("zoom.us", "Zoom"), ("zoom.com", "Zoom"), ("teams.microsoft", "MS Teams"), ("skype", "Skype"),
    ("windowsupdate", "Windows Update"), ("delivery.mp.microsoft", "Windows Update"),
    ("sharepoint", "OneDrive/SharePoint"), ("onedrive", "OneDrive/SharePoint"), ("office", "Microsoft 365"),
    ("microsoft", "Microsoft"), ("icloud", "Apple/iCloud"), ("mzstatic", "Apple"), ("apple.com", "Apple"),
    ("spotify", "Spotify"), ("scdn.co", "Spotify"), ("steamcontent", "Steam"), ("steampowered", "Steam"),
    ("telegram", "Telegram"), ("twitch", "Twitch"), ("hotstar", "Disney+ Hotstar"), ("disneyplus", "Disney+"),
    ("vidio", "Vidio"), ("shopee", "Shopee"), ("tokopedia", "Tokopedia"), ("line-scdn", "LINE"), ("line.me", "LINE"),
    ("anydesk", "AnyDesk"), ("teamviewer", "TeamViewer"), ("dropbox", "Dropbox"),
    ("gvt1", "Google (update)"), ("1e100", "Google"), ("googleusercontent", "Google"), ("googleapis", "Google"),
    ("gstatic", "Google"), ("google", "Google"),
    ("cloudfront", "CloudFront (CDN)"), ("akamai", "Akamai (CDN)"), ("cloudflare", "Cloudflare"),
    ("amazonaws", "AWS"),
)
PORT_NAMES = {443: "HTTPS", 80: "HTTP", 53: "DNS", 853: "DNS-over-TLS", 123: "NTP", 22: "SSH", 3389: "RDP",
              445: "SMB", 993: "IMAP", 995: "POP3", 587: "SMTP", 465: "SMTP", 5228: "Google push",
              3478: "STUN/VoIP", 1935: "RTMP/live", 51820: "WireGuard", 5223: "Apple push", 8801: "Zoom"}
SLD = {"co", "com", "net", "org", "or", "go", "ac", "web", "sch", "my", "mil"}


def reg_domain(name):
    """a.b.example.co.id -> example.co.id"""
    p = name.strip(".").split(".")
    if len(p) <= 2:
        return ".".join(p)
    if len(p[-1]) == 2 and p[-2] in SLD:
        return ".".join(p[-3:])
    return ".".join(p[-2:])


class TalkersCollector:
    def __init__(self):
        self.data, self.error = None, None
        self.dns, self.dns_t = {}, 0.0                 # IP -> nama (dari DNS cache router)
        self.rcache, self.pending = {}, set()          # cadangan: reverse DNS
        self.pool = concurrent.futures.ThreadPoolExecutor(max_workers=3)

    def run(self):
        r = Router()
        while True:
            try:
                self.data, self.error = self.collect(r), None
            except Exception as exc:  # noqa: BLE001
                r.close()
                self.error = f"{type(exc).__name__}: {exc}"
            time.sleep(10)

    # --- IP -> nama situs -------------------------------------------------
    def _refresh_dns(self, r):
        """Baca DNS cache router tiap 30 dtk. Hanya berisi domain yang di-resolve lewat router."""
        if time.time() - self.dns_t < 30:
            return
        try:
            rows = r.get("/ip/dns/cache?.proplist=name,type,data") or []
        except AuthError:
            raise
        except Exception:  # noqa: BLE001 - fitur tambahan, jangan ganggu daftar utama
            return
        alias, a_rec = {}, {}
        for x in rows:
            t, name, data = x.get("type"), str(x.get("name", "")).rstrip(".").lower(), str(x.get("data", "")).rstrip(".")
            if t == "CNAME":
                alias[data.lower()] = name
            elif t == "A":
                a_rec[data] = name
        out = {}
        for ip, name in a_rec.items():
            for _ in range(6):                          # ikuti rantai CNAME ke nama aslinya
                nxt = alias.get(name)
                if not nxt or nxt == name:
                    break
                name = nxt
            out[ip] = name
        self.dns, self.dns_t = out, time.time()

    def _rdns_job(self, ip):
        try:
            name = socket.gethostbyaddr(ip)[0]
        except (OSError, UnicodeError):
            name = ""
        self.rcache[ip] = (time.time(), name)
        self.pending.discard(ip)

    def _rdns(self, ip):
        hit = self.rcache.get(ip)
        if hit and time.time() - hit[0] < 3600:
            return hit[1]
        if ip not in self.pending and len(self.pending) < 20:   # tidak memblokir; hasil dipakai siklus berikutnya
            self.pending.add(ip)
            self.pool.submit(self._rdns_job, ip)
        return ""

    def label(self, dst, port, proto):
        name = self.dns.get(dst) or self._rdns(dst)
        if name:
            low = name.lower()
            for key, app in APP_HINTS:
                if key in low:
                    return app, name
            return reg_domain(low), name
        if proto == "udp" and port == "443":
            svc = "QUIC/HTTP3"
        else:
            svc = PORT_NAMES.get(num(port, 0))
        return f"{dst}:{port}" + (f" ({svc})" if svc else ""), ""

    def apps_for(self, dests):
        top = sorted(dests.items(), key=lambda kv: kv[1][0], reverse=True)[:6]
        merged = {}
        for dst, (rate, port, proto, _best) in top:
            lab, host = self.label(dst, port, proto)
            m = merged.setdefault(lab, [0.0, host])
            m[0] += rate
        best = sorted(merged.items(), key=lambda kv: kv[1][0], reverse=True)[:3]
        return [{"l": k, "h": v[1], "r": v[0]} for k, v in best]

    # --- utama --------------------------------------------------------------
    def collect(self, r):
        conns = r.get("/ip/firewall/connection?.proplist=src-address,dst-address,protocol,orig-rate,repl-rate") or []
        leases = r.get("/ip/dhcp-server/lease?.proplist=address,host-name,comment") or []
        self._refresh_dns(r)
        names = {l.get("address"): l.get("host-name") or l.get("comment") or "" for l in leases}
        vlan = {v[2].rsplit(".", 1)[0]: v[1] for v in VLANS}
        agg = collections.defaultdict(lambda: [0.0, 0.0, 0])
        dests = collections.defaultdict(dict)      # src -> dst -> [total, port, proto, rate koneksi terbesar]
        for c in conns:
            src = str(c.get("src-address", "")).split(":")[0]
            dst, _, port = str(c.get("dst-address", "")).partition(":")
            if not src.startswith("10.10.") or dst.startswith("10.10.") or dst.startswith("10.90."):
                continue
            rd, ru = num(c.get("repl-rate")), num(c.get("orig-rate"))
            a = agg[src]
            a[0] += rd
            a[1] += ru
            a[2] += 1
            if rd + ru > 0:
                e = dests[src].setdefault(dst, [0.0, port, str(c.get("protocol", "")).lower(), 0.0])
                e[0] += rd + ru
                if rd + ru > e[3]:
                    e[1], e[2], e[3] = port, str(c.get("protocol", "")).lower(), rd + ru
        rows = [{"ip": ip, "name": names.get(ip, ""), "vlan": vlan.get(ip.rsplit(".", 1)[0], ""),
                 "dl": a[0], "ul": a[1], "conns": a[2]} for ip, a in agg.items() if a[0] + a[1] > 0]
        rows.sort(key=lambda x: x["dl"] + x["ul"], reverse=True)
        top = rows[:10]
        for row in top:
            row["apps"] = self.apps_for(dests.get(row["ip"], {}))
        return {"top": top, "total_dl": sum(x["dl"] for x in rows), "total_ul": sum(x["ul"] for x in rows), "clients": len(rows)}

    def view(self):
        return {"error": self.error, "data": self.data}


# ---------------------------------------------------------------- Switch HPE (SNMP v2c, IF-MIB)
HPE = {"host": os.getenv("HPE_HOST", ""), "port": int(os.getenv("HPE_PORT", "161")), "community": os.getenv("HPE_COMMUNITY", "")}


class HpeCollector:
    enabled = bool(HPE["host"] and HPE["community"])

    def __init__(self):
        self.data, self.error, self.prev, self.base = None, None, {}, {}

    def run(self):
        while True:
            try:
                self.data, self.error = self.collect(), None
            except Exception as exc:  # noqa: BLE001
                self.error = f"{type(exc).__name__}: {exc}"
            time.sleep(10)

    def collect(self):
        now = time.time()
        walk = lambda p: snmp_walk(HPE["host"], HPE["port"], HPE["community"], _o(p))  # noqa: E731
        system = walk("1.3.6.1.2.1.1")
        if not system:
            raise RuntimeError("No SNMP answer (check HPE_HOST, community, and that SNMP is enabled on the switch)")
        ifx = _table(walk("1.3.6.1.2.1.31.1.1.1"), _o("1.3.6.1.2.1.31.1.1.1"))
        ift = _table(walk("1.3.6.1.2.1.2.2.1"), _o("1.3.6.1.2.1.2.2.1"))
        ports = []
        for idx, r in sorted(ift.items()):
            if r.get(3) != 6:   # hanya port ethernet fisik (ifType 6)
                continue
            x = ifx.get(idx, {})
            name = str(x.get(1) or r.get(2) or idx[-1])
            rx, tx = num(x.get(6)), num(x.get(10))
            p, rr, tr = self.prev.get(name), None, None
            if p and now > p[0] and rx >= p[1] and tx >= p[2]:
                rr, tr = (rx - p[1]) * 8 / (now - p[0]), (tx - p[2]) * 8 / (now - p[0])
            self.prev[name] = (now, rx, tx)
            errs = num(r.get(14)) + num(r.get(20))
            base = self.base.setdefault(name, errs)
            ports.append({"name": name, "up": r.get(8) == 1, "speed": num(x.get(15)) or None, "rx": rr, "tx": tr,
                          "errors": errs, "new_errors": max(0, errs - base)})
        return {"name": system.get((1, 3, 6, 1, 2, 1, 1, 5, 0)), "descr": str(system.get((1, 3, 6, 1, 2, 1, 1, 1, 0)) or "")[:80],
                "uptime_s": (system.get((1, 3, 6, 1, 2, 1, 1, 3, 0)) or 0) / 100, "ports": ports}

    def view(self):
        return {"enabled": self.enabled, "error": self.error, "data": self.data}


# ---------------------------------------------------------------- DSM Web API: ukuran tiap shared folder
DSM = {"url": os.getenv("DSM_URL", "") or (f"https://{NAS['host']}:5001" if NAS["host"] else ""),
       "user": os.getenv("DSM_USER", ""), "pass": os.getenv("DSM_PASS", "")}
DSM_LOGIN_ERRORS = {400: "wrong username or password", 401: "account is disabled", 402: "permission denied",
                    403: "2-step verification is on for this account (turn it off for the dashboard account)",
                    404: "2-step verification failed"}


def _find(o, key):
    if isinstance(o, dict):
        if key in o:
            return o[key]
        for v in o.values():
            r = _find(v, key)
            if r is not None:
                return r
    elif isinstance(o, list):
        for v in o:
            r = _find(v, key)
            if r is not None:
                return r
    return None


class DsmCollector:
    enabled = bool(DSM["url"] and DSM["user"] and DSM["pass"])

    def __init__(self):
        self.sid, self.data, self.error = None, None, None

    def _call(self, path, params, post=False):
        u = urllib.parse.urlparse(DSM["url"])
        if u.scheme == "https":
            conn = http.client.HTTPSConnection(u.hostname, u.port or 443, timeout=30, context=ssl._create_unverified_context())
        else:
            conn = http.client.HTTPConnection(u.hostname, u.port or 80, timeout=30)
        body = urllib.parse.urlencode(params)
        try:
            if post:
                conn.request("POST", path, body, {"Content-Type": "application/x-www-form-urlencoded"})
            else:
                conn.request("GET", path + "?" + body)
            return json.loads(conn.getresponse().read() or b"{}")
        finally:
            conn.close()

    def login(self):
        d = self._call("/webapi/auth.cgi", {"api": "SYNO.API.Auth", "version": "6", "method": "login", "account": DSM["user"],
                                            "passwd": DSM["pass"], "session": "DashboardSession", "format": "sid"}, post=True)
        if not d.get("success"):
            code = (d.get("error") or {}).get("code")
            raise RuntimeError("DSM login failed: " + DSM_LOGIN_ERRORS.get(code, f"error code {code}"))
        self.sid = d["data"]["sid"]

    def collect(self):
        for attempt in (1, 2):
            if not self.sid:
                self.login()
            d = self._call("/webapi/entry.cgi", {"api": "SYNO.Core.Share", "version": "1", "method": "list",
                                                 "additional": json.dumps(["share_quota", "volume_status"]), "_sid": self.sid})
            if d.get("success"):
                break
            code = (d.get("error") or {}).get("code")
            if code in (106, 107, 119) and attempt == 1:
                self.sid = None
                continue
            raise RuntimeError(f"DSM API error {code}" + (" (the account must be in the administrators group)" if code == 105 else ""))
        shares = []
        for sh in (d.get("data") or {}).get("shares", []):
            used = _find(sh, "share_quota_used")
            shares.append({"name": sh.get("name"), "path": sh.get("vol_path"),
                           "used": None if used is None else num(used) * 1024 * 1024})
        shares.sort(key=lambda x: x["used"] or 0, reverse=True)
        return {"shares": shares}

    def run(self):
        while True:
            try:
                self.data, self.error = self.collect(), None
            except Exception as exc:  # noqa: BLE001
                self.sid = None
                self.error = f"{type(exc).__name__}: {exc}"
            time.sleep(300)

    def view(self):
        return {"enabled": self.enabled, "error": self.error, "data": self.data}


collector = Collector()
dsm = DsmCollector()
quality = QualityCollector()
talkers = TalkersCollector()
hpe = HpeCollector()
nas = NasCollector()
swc = SwitchCollector()
wifi = OmadaCollector()


class Handler(BaseHTTPRequestHandler):

    def _send(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path == "/api/data":
            snapshot = {
                **collector.view(), "wifi": wifi.view(), "switch": swc.view(),
                "nas": nas.view(), "hpe": hpe.view(), "quality": quality.view(),
                "dns": dnsprobe.view(), "talkers": talkers.view(), "dsm": dsm.view(),
            }
            self._send(200, json.dumps(snapshot).encode(), "application/json; charset=utf-8")
        else:
            self._send(404, b"Not found", "text/plain; charset=utf-8")

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    srv = ThreadingHTTPServer((CFG["listen_host"], CFG["listen_port"]), Handler)
    DATA.mkdir(exist_ok=True)
    threading.Thread(target=collector.run, daemon=True).start()
    if wifi.enabled:
        threading.Thread(target=wifi.run, daemon=True).start()
    if swc.enabled:
        threading.Thread(target=swc.run, daemon=True).start()
    if nas.enabled:
        threading.Thread(target=nas.run, daemon=True).start()
    if hpe.enabled:
        threading.Thread(target=hpe.run, daemon=True).start()
    if dsm.enabled:
        threading.Thread(target=dsm.run, daemon=True).start()
    threading.Thread(target=quality.run, daemon=True).start()
    threading.Thread(target=dnsprobe.run, daemon=True).start()
    threading.Thread(target=talkers.run, daemon=True).start()
    print(f"Collector: http://{CFG['listen_host']}:{srv.server_port}  "
          f"(router {CFG['scheme']}://{CFG['host']}:{CFG['port']})")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
