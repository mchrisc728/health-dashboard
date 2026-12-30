"""Runs the connector against a pretend Oura on this machine, with made-up answers. python3 -m unittest"""
import base64, contextlib, hashlib, io, json, tempfile, threading, time, unittest, urllib.parse, urllib.request
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock
import oura_connector as oc

SECRET = "made-up-secret"
D = date.today().isoformat()


class Fake(BaseHTTPRequestHandler):
    s = {}

    def reply(self, code, body, headers=()):
        self.send_response(code)
        for k, v in headers: self.send_header(k, v)
        self.end_headers(); self.wfile.write(json.dumps(body).encode())

    def do_POST(self):
        s, f = Fake.s, dict(urllib.parse.parse_qsl(self.rfile.read(int(self.headers["Content-Length"])).decode()))
        if f.get("client_secret") != SECRET: return self.reply(401, {"error": "invalid_client"})
        if f["grant_type"] == "authorization_code":
            want = base64.urlsafe_b64encode(hashlib.sha256(f["code_verifier"].encode()).digest()).rstrip(b"=").decode()
            if f["code"] != "made-up-code" or want != s["challenge"]: return self.reply(400, {"error": "invalid_grant"})
        elif f["refresh_token"] != s["refresh"]: return self.reply(400, {"error": "invalid_grant"})   # single use
        s["n"] += 1; s["refresh"], s["access"] = f"refresh-{s['n']}", f"access-{s['n']}"
        self.reply(200, {"access_token": s["access"], "refresh_token": s["refresh"], "expires_in": 3600})

    def do_GET(self):
        s, u = Fake.s, urllib.parse.urlsplit(self.path); q = dict(urllib.parse.parse_qsl(u.query))
        if u.path == "/revoke": s["revoked"] = q["access_token"]; return self.reply(200, {})
        if self.headers["Authorization"] != "Bearer " + s["access"]: return self.reply(401, {})
        if s.get("fail"): return self.reply(s["fail"], {})
        if s.get("busy"): s["busy"] -= 1; return self.reply(429, {}, [("Retry-After", "0")])
        kind = u.path.rsplit("/", 1)[1]; s["asked"][kind] = q
        rows = {"sleep": [{"id": "s", "day": D, "type": "long_sleep", "bedtime_start": D + "T00:00:00-05:00", "bedtime_end": D + "T07:00:00-05:00", "total_sleep_duration": 23400,
                           "deep_sleep_duration": 3600, "rem_sleep_duration": 5400, "light_sleep_duration": 14400, "awake_time": 1800, "average_hrv": 44, "lowest_heart_rate": 51, "movement_30_sec": "111"}],
                "daily_sleep": [{"id": "d", "day": D, "score": 81, "contributors": {}}], "daily_readiness": [{"id": "r1", "day": D, "score": 77}],
                "daily_activity": [{"id": "a", "day": D, "steps": 7000, "active_calories": 300, "met": {}}], "workout": []}[kind]
        if kind == "daily_readiness" and "next_token" not in q: return self.reply(200, {"data": rows, "next_token": "p2"})
        if kind == "daily_readiness": rows = rows + [{"id": "r0", "day": "2026-01-01", "score": 70}]   # r1 again on page two
        self.reply(200, {"data": rows, "next_token": None})

    def log_message(self, *a): pass


class Connector(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Fake); threading.Thread(target=self.server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{self.server.server_port}"
        Fake.s = {"n": 0, "refresh": "refresh-0", "access": "access-0", "asked": {}}
        self.dir = tempfile.TemporaryDirectory()
        self.p = [mock.patch.multiple(oc, TOKEN=base + "/token", API=base + "/v2/usercollection/", REVOKE=base + "/revoke", FOLDER=Path(self.dir.name))]
        for p in self.p: p.start()

    def tearDown(self):
        for p in self.p: p.stop()
        self.server.shutdown(); self.server.server_close(); self.dir.cleanup()

    def signed_in(self, **over):
        oc.save_signin({"client_id": "id", "client_secret": SECRET, "access_token": "access-0", "refresh_token": "refresh-0", "expires_at": time.time() + 999, **over})

    def run_it(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out): code = oc.main(["x", *args])
        return code, out.getvalue()

    def data(self): return json.loads((Path(self.dir.name) / "oura-data.json").read_text())

    def browser(self, tamper=False, deny=False):
        def go(url):
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query)); Fake.s["challenge"] = q["code_challenge"]; self.auth = q
            back = {"error": "access_denied", "state": q["state"]} if deny else {"code": "made-up-code", "state": "wrong" if tamper else q["state"]}
            def later():
                time.sleep(0.3); urllib.request.urlopen(q["redirect_uri"] + "?" + urllib.parse.urlencode(back)).read()
            threading.Thread(target=later, daemon=True).start(); return True
        return go

    def do_setup(self, redirect="http://127.0.0.1:18765/callback", **kw):
        with mock.patch("builtins.input", side_effect=["id", redirect]), mock.patch.object(oc.getpass, "getpass", return_value=SECRET), mock.patch.object(oc.webbrowser, "open", self.browser(**kw)):
            return self.run_it("setup")

    def test_setup_signs_in_and_saves(self):
        code, out = self.do_setup(); self.assertEqual(code, 0, out)
        self.assertEqual(self.data()["daily_sleep"]["data"][0]["score"], 81); self.assertEqual(self.auth["scope"], "daily workout")
        for hidden in (SECRET, "access-1", "refresh-1", "made-up-code"):
            self.assertNotIn(hidden, out); self.assertNotIn(hidden, json.dumps(self.data()))

    def test_setup_with_an_https_redirect_uses_the_pasted_address(self):
        def paste(prompt): return SECRET if "secret" in prompt else "https://example.com/cb?" + urllib.parse.urlencode({"code": "made-up-code", "state": self.auth["state"]})
        def go(url): self.auth = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query)); Fake.s["challenge"] = self.auth["code_challenge"]; return True
        with mock.patch("builtins.input", side_effect=["id", "https://example.com/cb"]), mock.patch.object(oc.getpass, "getpass", paste), mock.patch.object(oc.webbrowser, "open", go):
            code, out = self.run_it("setup")
        self.assertEqual(code, 0, out)

    def test_an_answer_from_another_sign_in_is_ignored(self):
        code, out = self.do_setup(tamper=True); self.assertEqual(code, 1); self.assertFalse(oc.vault().exists())

    def test_saying_no_at_oura_stops(self):
        code, out = self.do_setup(deny=True); self.assertEqual(code, 1); self.assertIn("not approved", out)

    def test_expired_sign_in_refreshes_and_keeps_the_new_single_use_token(self):
        self.signed_in(expires_at=0)
        self.assertEqual(self.run_it()[0], 0); self.assertEqual(oc.load_signin()["refresh_token"], "refresh-1")
        s = oc.load_signin(); s["expires_at"] = 0; oc.save_signin(s)
        self.assertEqual(self.run_it()[0], 0); self.assertEqual(oc.load_signin()["refresh_token"], "refresh-2")

    def test_early_401_refreshes_once(self):
        self.signed_in(access_token="stale"); self.assertEqual(self.run_it()[0], 0)

    def test_dead_sign_in_says_to_set_up_again(self):
        self.signed_in(expires_at=0, refresh_token="used"); code, out = self.run_it(); self.assertEqual(code, 1); self.assertIn("setup again", out)

    def test_pages_join_without_repeats_and_last_night_is_asked_for(self):
        self.signed_in(); self.run_it()
        self.assertEqual([r["id"] for r in self.data()["daily_readiness"]["data"]], ["r1", "r0"])
        self.assertEqual(Fake.s["asked"]["sleep"]["end_date"], (date.today() + timedelta(days=1)).isoformat())

    def test_only_needed_fields_are_kept(self):
        self.signed_in(); self.run_it(); self.assertNotIn("movement_30_sec", self.data()["sleep"]["data"][0]); self.assertNotIn("met", self.data()["daily_activity"]["data"][0])

    def test_lapsed_membership_is_explained_and_the_old_file_stays(self):
        self.signed_in(); self.run_it(); before = self.data(); Fake.s["fail"] = 403
        code, out = self.run_it(); self.assertEqual(code, 1); self.assertIn("membership", out); self.assertEqual(self.data(), before)

    def test_busy_waits_and_goes_on(self):
        self.signed_in(); Fake.s["busy"] = 2; self.assertEqual(self.run_it()[0], 0)

    def test_disconnect_signs_out_and_deletes(self):
        self.signed_in(); self.run_it(); self.run_it("disconnect")
        self.assertEqual(Fake.s["revoked"], "access-0"); self.assertEqual(list(Path(self.dir.name).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
