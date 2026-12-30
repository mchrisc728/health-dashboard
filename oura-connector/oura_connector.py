"""Your own Oura scores, saved to one file on your own computer for the health dashboard.

    py oura_connector.py setup        once: enter your Oura app's ID and secret here, then sign in at Oura
    py oura_connector.py              any time: refresh the file
    py oura_connector.py disconnect   sign out at Oura and delete everything this saved

Needs Python 3.9 or later and nothing else. It is for one person's own data. It talks only to Oura.
The secret and the sign-in are never printed or put in the data file. On Windows they are encrypted
to your Windows login. The data file is for the dashboard only. Never put it in a chat with an AI.
Read Oura's own terms before you use this.
"""
import base64, ctypes, getpass, hashlib, json, os, secrets, sys, time, webbrowser
import urllib.error, urllib.parse, urllib.request
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

AUTHORIZE = "https://cloud.ouraring.com/oauth/authorize"
TOKEN = "https://api.ouraring.com/oauth/token"
REVOKE = "https://api.ouraring.com/oauth/revoke"
API = "https://api.ouraring.com/v2/usercollection/"
REDIRECT = "http://127.0.0.1:8765/callback"
SCOPES = "daily workout"
FOLDER = Path.home() / "HealthDashboard"       # in your home folder, not Documents, which may sync to a cloud
DAYS = 90                                      # a rolling window, so nothing is kept longer than the charts need

# Only what the dashboard shows is kept. Everything else Oura sends is dropped.
KEEP = {
    "sleep": ["id", "day", "type", "bedtime_start", "bedtime_end", "total_sleep_duration", "deep_sleep_duration",
              "rem_sleep_duration", "light_sleep_duration", "awake_time", "average_hrv", "lowest_heart_rate"],
    "daily_sleep": ["id", "day", "score"],
    "daily_readiness": ["id", "day", "score"],
    "daily_activity": ["id", "day", "steps", "active_calories"],
    "workout": ["id", "day", "activity", "start_datetime", "end_datetime", "calories"],
}


class Stop(Exception):
    """A problem worth telling the person about in one plain line."""


# ---- keeping the sign-in safe on this computer ----

def _dpapi(data, protect):
    class Blob(ctypes.Structure):
        _fields_ = [("size", ctypes.c_uint32), ("data", ctypes.POINTER(ctypes.c_char))]
    buf = ctypes.create_string_buffer(data, len(data))
    src, out = Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), Blob()
    crypt32 = ctypes.WinDLL("crypt32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    call = crypt32.CryptProtectData if protect else crypt32.CryptUnprotectData
    if not call(ctypes.byref(src), None, None, None, None, 1, ctypes.byref(out)):
        raise Stop("Windows could not unlock the saved sign-in. Run setup again.")
    try:
        return ctypes.string_at(out.data, out.size)
    finally:
        kernel32.LocalFree(ctypes.cast(out.data, ctypes.c_void_p))


def write_file(path, data):
    """Write beside, then swap in, so a crash never leaves half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".new")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    os.replace(tmp, path)


def vault():
    return FOLDER / "oura-signin.bin"


def save_signin(s):
    raw = json.dumps(s).encode()
    write_file(vault(), _dpapi(raw, True) if os.name == "nt" else raw)


def load_signin():
    if not vault().exists():
        raise Stop("Not signed in yet. Run: py oura_connector.py setup")
    raw = vault().read_bytes()
    return json.loads(_dpapi(raw, False) if os.name == "nt" else raw)


# ---- talking to Oura ----

def http(url, form=None, bearer=None):
    req = urllib.request.Request(url, data=urllib.parse.urlencode(form).encode() if form else None)
    req.add_header("User-Agent", "personal-health-dashboard")
    if bearer:
        req.add_header("Authorization", "Bearer " + bearer)
    with urllib.request.urlopen(req, timeout=30) as r:
        body = r.read()
    return json.loads(body) if body.strip() else {}


def get_token(signin, form):
    try:
        t = http(TOKEN, {**form, "client_id": signin["client_id"], "client_secret": signin["client_secret"]})
    except urllib.error.HTTPError as e:
        if e.code in (400, 401):
            raise Stop("Oura did not accept the sign-in. Run setup again, and check the ID and secret.") from None
        raise Stop(f"Oura's sign-in page answered with error {e.code}. Try again later.") from None
    signin.update(access_token=t["access_token"], expires_at=time.time() + int(t.get("expires_in", 3600)) - 120)
    if t.get("refresh_token"):
        signin["refresh_token"] = t["refresh_token"]
    save_signin(signin)            # at once: each refresh token works only one time
    return signin


def refresh(signin):
    if not signin.get("refresh_token"):
        raise Stop("The sign-in has run out. Run setup again.")
    return get_token(signin, {"grant_type": "refresh_token", "refresh_token": signin["refresh_token"]})


def fetch(kind, start, end, signin):
    rows, page, refreshed, waits = [], None, False, 0
    while True:
        q = {"start_date": start, "end_date": end}
        if page:
            q["next_token"] = page
        try:
            r = http(API + kind + "?" + urllib.parse.urlencode(q), bearer=signin["access_token"])
        except urllib.error.HTTPError as e:
            if e.code == 401 and not refreshed:
                refresh(signin); refreshed = True; continue
            if e.code == 403:
                raise Stop("Oura refused the data. That usually means the membership isn't active, or a box was left unticked at sign-in.") from None
            if e.code == 429 and waits < 3:
                waits += 1; time.sleep(min(60, int(e.headers.get("Retry-After") or 20))); continue
            raise Stop(f"Oura answered with error {e.code} for {kind}. The old file is unchanged.") from None
        rows += r.get("data", [])
        page = r.get("next_token")
        if not page:
            seen = {}
            for row in rows:
                seen[row.get("id") or id(row)] = {k: row.get(k) for k in KEEP[kind]}
            return list(seen.values())


# ---- the three commands ----

def wait_for_redirect(port, path):
    got = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            u = urllib.parse.urlsplit(self.path)
            ok = u.path == path
            if ok:
                got.update(urllib.parse.parse_qsl(u.query))
            self.send_response(200 if ok else 404)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"Done. You can close this tab and go back to the other window." if ok else b"")

        def log_message(self, *a):        # the address holds a sign-in code, so never log it
            pass

    server = HTTPServer(("127.0.0.1", port), Handler)
    server.timeout = 5
    limit = time.time() + 300
    while not got and time.time() < limit:
        server.handle_request()
    server.server_close()
    return got


def setup():
    print("Enter these from your app's page at Oura. They stay on this computer.")
    client_id = input("Client ID: ").strip()
    client_secret = getpass.getpass("Client secret (hidden as you type): ").strip()
    redirect = input(f"Redirect address you registered [{REDIRECT}]: ").strip() or REDIRECT
    verifier, state = secrets.token_urlsafe(64), secrets.token_urlsafe(24)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    url = AUTHORIZE + "?" + urllib.parse.urlencode({
        "response_type": "code", "client_id": client_id, "redirect_uri": redirect, "scope": SCOPES,
        "state": state, "code_challenge": challenge, "code_challenge_method": "S256"})
    where = urllib.parse.urlsplit(redirect)
    print("Opening Oura in your browser. Sign in there and approve.")
    if not webbrowser.open(url):
        print("If no page opened, copy this address into your browser:\n" + url)
    if where.hostname in ("127.0.0.1", "localhost"):
        answer = wait_for_redirect(where.port or 80, where.path or "/")
    else:
        pasted = getpass.getpass("After you approve, copy the whole address from the browser and paste it here (hidden): ")
        answer = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(pasted.strip()).query))
    if answer.get("error"):
        raise Stop("Oura says the sign-in was not approved.")
    if not answer.get("code"):
        raise Stop("No answer came back from Oura. Run setup again.")
    if not secrets.compare_digest(answer.get("state", ""), state):
        raise Stop("The answer did not match this sign-in, so it was ignored. Run setup again.")
    get_token({"client_id": client_id, "client_secret": client_secret},
              {"grant_type": "authorization_code", "code": answer["code"], "redirect_uri": redirect, "code_verifier": verifier})
    print("Signed in.")
    update()


def update():
    signin = load_signin()
    if time.time() >= signin.get("expires_at", 0):
        refresh(signin)
    today = date.today()
    start, end = (today - timedelta(days=DAYS)).isoformat(), (today + timedelta(days=1)).isoformat()
    # end is tomorrow because the sleep list leaves out its last day, which would hide last night
    out = {kind: {"data": fetch(kind, start, end, signin)} for kind in KEEP}
    target = FOLDER / "oura-data.json"
    write_file(target, json.dumps(out).encode())
    print(f"Saved {len(out['daily_readiness']['data'])} days to {target}")


def disconnect():
    try:
        signin = load_signin()
        http(REVOKE + "?" + urllib.parse.urlencode({"access_token": signin["access_token"]}))
        print("Signed out at Oura.")
    except (Stop, OSError, KeyError, ValueError):
        print("Could not sign out at Oura. You can remove the app from your Oura account page.")
    for p in (vault(), FOLDER / "oura-data.json"):
        p.unlink(missing_ok=True)
    print("Deleted the saved sign-in and the data file.")


def main(argv):
    command = argv[1] if len(argv) > 1 else "update"
    run = {"setup": setup, "update": update, "disconnect": disconnect}.get(command)
    if not run:
        print(__doc__); return 2
    try:
        run(); return 0
    except Stop as e:
        print(e); return 1
    except urllib.error.URLError:
        print("Could not reach Oura. Check the internet connection. The old file is unchanged."); return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
