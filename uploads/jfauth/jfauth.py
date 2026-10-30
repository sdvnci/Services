"""Log in to the upload site with Jellyfin accounts.

nginx asks GET /_jfauth/check before every request (auth_request). This
service answers 200 with X-Auth-User / X-Auth-Group for a valid session, or
401, which nginx turns into a redirect to /_jfauth/login. Passwords are only
ever sent to Jellyfin; the Jellyfin token stays here and the browser gets a
random session id. Sessions live in memory, so a restart logs everyone out.
"""

import html
import json
import os
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

JELLYFIN_URL = os.environ.get("JELLYFIN_URL", "http://host.docker.internal:8096").rstrip("/")
SITE_NAME = os.environ.get("SITE_NAME", "Jellyfin Uploads")
SESSION_DAYS = float(os.environ.get("SESSION_DAYS", "7"))
RECHECK_SECS = int(os.environ.get("RECHECK_SECS", "300"))  # how often to ask Jellyfin whether a session is still valid
MAX_FAILS, FAIL_WINDOW = 10, 600  # per client IP

COOKIE = "jfauth"
DEVICE = "Uploads"

sessions = {}  # sid -> {"user", "admin", "token", "device", "expires", "checked"}
fails = {}  # ip -> [timestamps]
lock = threading.Lock()


def jf_auth_header(device_id, token=None):
    h = f'MediaBrowser Client="{SITE_NAME}", Device="{DEVICE}", DeviceId="{device_id}", Version="1.0"'
    return h + (f', Token="{token}"' if token else "")


def jf_request(path, device_id, token=None, body=None):
    """Returns (status, parsed json or None). Network errors count as 503."""
    req = urllib.request.Request(
        JELLYFIN_URL + path,
        data=json.dumps(body).encode() if body is not None else None,
        method="POST" if body is not None else "GET",
        headers={"Authorization": jf_auth_header(device_id, token), "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            raw = r.read()
            return r.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        return e.code, None
    except (urllib.error.URLError, OSError, ValueError):
        return 503, None


def jf_login(username, password):
    device_id = "jfauth-" + secrets.token_hex(8)
    status, data = jf_request("/Users/AuthenticateByName", device_id, body={"Username": username, "Pw": password})
    if status != 200 or not data or not data.get("AccessToken"):
        return None
    user = data.get("User") or {}
    policy = user.get("Policy") or {}
    if policy.get("IsDisabled"):
        return None
    return {
        "user": user.get("Name") or username,
        "admin": bool(policy.get("IsAdministrator")),
        "token": data["AccessToken"],
        "device": device_id,
    }


def jf_still_valid(s):
    status, data = jf_request("/Users/Me", s["device"], token=s["token"])
    if status != 200 or not data:
        return False
    policy = data.get("Policy") or {}
    if policy.get("IsDisabled"):
        return False
    s["admin"] = bool(policy.get("IsAdministrator"))
    return True


def jf_logout(s):
    jf_request("/Sessions/Logout", s["device"], token=s["token"], body={})


def safe_next(target):
    # only same-site paths; "//evil.com" and "/\evil.com" would leave the site
    if not target or not target.startswith("/") or target.startswith("//") or target.startswith("/\\"):
        return "/"
    return target


def too_many_fails(ip):
    now = time.time()
    with lock:
        recent = [t for t in fails.get(ip, []) if now - t < FAIL_WINDOW]
        fails[ip] = recent
        return len(recent) >= MAX_FAILS


def record_fail(ip):
    with lock:
        fails.setdefault(ip, []).append(time.time())


LOGIN_PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{site}</title>
<style>
  :root {{ color-scheme: light dark; --bg:#f4f4f6; --card:#fff; --fg:#1b1b1f; --muted:#666; --accent:#7b4ff0; --err:#c0392b; }}
  @media (prefers-color-scheme: dark) {{ :root {{ --bg:#101014; --card:#1b1b22; --fg:#eee; --muted:#999; --accent:#a283ff; --err:#ff7a6b; }} }}
  * {{ box-sizing: border-box; }}
  body {{ margin:0; min-height:100vh; display:grid; place-items:center; background:var(--bg); color:var(--fg);
         font:16px/1.4 system-ui, sans-serif; padding:16px; }}
  form {{ background:var(--card); padding:28px; border-radius:12px; width:100%; max-width:340px;
          box-shadow:0 4px 24px rgb(0 0 0 / .12); }}
  h1 {{ font-size:1.25rem; margin:0 0 4px; }}
  p {{ margin:0 0 20px; color:var(--muted); font-size:.9rem; }}
  label {{ display:block; font-size:.85rem; margin:12px 0 4px; }}
  input {{ width:100%; padding:10px; border:1px solid #8884; border-radius:8px; background:transparent; color:inherit; font:inherit; }}
  button {{ margin-top:20px; width:100%; padding:10px; border:0; border-radius:8px; background:var(--accent); color:#fff; font:inherit; cursor:pointer; }}
  .err {{ color:var(--err); margin:12px 0 0; font-size:.9rem; }}
</style></head>
<body><form method="post" action="/_jfauth/login">
  <h1>{site}</h1>
  <p>Sign in with your Jellyfin account.</p>
  <input type="hidden" name="next" value="{next}">
  <label for="u">Username</label><input id="u" name="username" autocomplete="username" required autofocus value="{username}">
  <label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password">
  <button type="submit">Sign in</button>
  {error}
</form></body></html>
"""


class Handler(BaseHTTPRequestHandler):
    server_version = "jfauth"

    def log_message(self, fmt, *args):
        print(f"{self.client_ip()} {fmt % args}", flush=True)

    def client_ip(self):
        return self.headers.get("X-Real-IP") or self.client_address[0]

    def https(self):
        return self.headers.get("X-Forwarded-Proto") == "https"

    def session_id(self):
        c = SimpleCookie(self.headers.get("Cookie", ""))
        return c[COOKIE].value if COOKIE in c else None

    def send(self, code, body=b"", headers=()):
        self.send_response(code)
        for k, v in headers:
            self.send_header(k, v)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def set_cookie_header(self, value, max_age):
        attrs = f"{COOKIE}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}"
        return ("Set-Cookie", attrs + ("; Secure" if self.https() else ""))

    def login_page(self, next_url="/", username="", error="", code=200):
        page = LOGIN_PAGE.format(
            site=html.escape(SITE_NAME),
            next=html.escape(next_url),
            username=html.escape(username),
            error=f'<p class="err">{html.escape(error)}</p>' if error else "",
        )
        self.send(code, page.encode(), [("Content-Type", "text/html; charset=utf-8")])

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if path == "/_jfauth/check":
            return self.check()
        if path == "/_jfauth/login":
            # nginx appends the original URI unescaped, so take everything after next=
            nxt = urllib.parse.unquote(query.split("next=", 1)[1]) if "next=" in query else "/"
            return self.login_page(safe_next(nxt))
        if path == "/_jfauth/logout":
            return self.logout()
        self.send(404)

    def do_POST(self):
        if self.path.partition("?")[0] != "/_jfauth/login":
            return self.send(404)
        length = min(int(self.headers.get("Content-Length") or 0), 8192)
        form = urllib.parse.parse_qs(self.rfile.read(length).decode(errors="replace"))
        username = (form.get("username") or [""])[0].strip()
        password = (form.get("password") or [""])[0]
        nxt = safe_next((form.get("next") or ["/"])[0])
        ip = self.client_ip()

        if too_many_fails(ip):
            return self.login_page(nxt, username, "Too many failed attempts. Try again in a few minutes.", 429)
        s = jf_login(username, password) if username else None
        if not s:
            record_fail(ip)
            print(f"{ip} login failed for {username!r}", flush=True)
            return self.login_page(nxt, username, "Wrong username or password.", 401)

        now = time.time()
        s.update(expires=now + SESSION_DAYS * 86400, checked=now)
        sid = secrets.token_urlsafe(32)
        with lock:
            sessions[sid] = s
        print(f"{ip} login ok for {s['user']!r}{' (admin)' if s['admin'] else ''}", flush=True)
        self.send(303, headers=[("Location", nxt), self.set_cookie_header(sid, int(SESSION_DAYS * 86400))])

    def check(self):
        sid = self.session_id()
        with lock:
            s = sessions.get(sid) if sid else None
        now = time.time()
        if s and now > s["expires"]:
            s = None
        if s and now - s["checked"] > RECHECK_SECS:
            if jf_still_valid(s):
                s["checked"] = now
            else:
                s = None
        if not s:
            if sid:
                with lock:
                    sessions.pop(sid, None)
            return self.send(401)
        self.send(200, headers=[("X-Auth-User", s["user"]), ("X-Auth-Group", "admins" if s["admin"] else "users")])

    def logout(self):
        sid = self.session_id()
        with lock:
            s = sessions.pop(sid, None) if sid else None
        if s:
            jf_logout(s)
        self.send(303, headers=[("Location", "/_jfauth/login"), self.set_cookie_header("", 0)])


if __name__ == "__main__":
    print(f"jfauth listening on :8080, Jellyfin at {JELLYFIN_URL}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
