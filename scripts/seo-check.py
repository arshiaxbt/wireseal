#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Live Google Search Console + Bing Webmaster telemetry helper.

Reads gitignored credentials from:
  - .env.gsc.json.local (Google Cloud Service Account JSON)
  - .env.seo.local (BING_WEBMASTER_API_KEY)
Never prints secrets.
"""
from __future__ import annotations

import base64
import datetime
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GSC_JSON_PATH = ROOT / ".env.gsc.json.local"
GSC_OAUTH_CLIENT_PATH = ROOT / ".env.gsc-oauth-client.json.local"
GSC_OAUTH_TOKEN_PATH = ROOT / ".env.gsc-oauth-token.json.local"
SEO_ENV_PATH = ROOT / ".env.seo.local"
SITE_URL = "https://wireseal.dev/"
GSC_SCOPE = "https://www.googleapis.com/auth/webmasters"


def load_env_file(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    if not path.exists():
        return out
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        out[k.strip()] = v.strip().strip('"').strip("'")
    return out


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def get_gsc_token(sa: dict) -> str:
    now = int(time.time())
    hdr = b64u(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    claim = b64u(
        json.dumps(
            {
                "iss": sa["client_email"],
                "scope": "https://www.googleapis.com/auth/webmasters",
                "aud": "https://oauth2.googleapis.com/token",
                "iat": now,
                "exp": now + 3600,
            }
        ).encode()
    )
    signing_input = f"{hdr}.{claim}".encode()
    with tempfile.NamedTemporaryFile("w", delete=False) as kf:
        kf.write(sa["private_key"])
        kf_path = kf.name
    try:
        sig = subprocess.check_output(
            ["openssl", "dgst", "-sha256", "-sign", kf_path],
            input=signing_input,
        )
    finally:
        os.unlink(kf_path)
    jwt_tok = f"{hdr}.{claim}.{b64u(sig)}"
    req = urllib.request.Request(
        "https://oauth2.googleapis.com/token",
        data=urllib.parse.urlencode(
            {
                "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                "assertion": jwt_tok,
            }
        ).encode(),
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read())["access_token"]


def gsc_req(token: str, method: str, url: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=25) as r:
        raw = r.read().decode("utf-8", "ignore")
        return json.loads(raw) if raw.strip() else {}


def load_oauth_client() -> dict:
    raw = json.loads(GSC_OAUTH_CLIENT_PATH.read_text(encoding="utf-8"))
    cfg = raw.get("installed") or raw.get("web") or raw
    redirect_uris = cfg.get("redirect_uris") or ["http://localhost"]
    return {
        "client_id": cfg["client_id"],
        "client_secret": cfg["client_secret"],
        "redirect_uri": redirect_uris[0],
        "auth_uri": cfg.get("auth_uri", "https://accounts.google.com/o/oauth2/auth"),
        "token_uri": cfg.get("token_uri", "https://oauth2.googleapis.com/token"),
    }


def build_gsc_oauth_url() -> str:
    cfg = load_oauth_client()
    params = urllib.parse.urlencode(
        {
            "client_id": cfg["client_id"],
            "redirect_uri": cfg["redirect_uri"],
            "response_type": "code",
            "scope": GSC_SCOPE,
            "access_type": "offline",
            "prompt": "consent",
        }
    )
    return f"{cfg['auth_uri']}?{params}"


def exchange_gsc_oauth_code(raw_input: str) -> dict:
    code = raw_input.strip()
    if "code=" in code:
        parsed = urllib.parse.urlparse(code)
        qs = urllib.parse.parse_qs(parsed.query)
        if qs.get("code"):
            code = qs["code"][0]
    cfg = load_oauth_client()
    req = urllib.request.Request(
        cfg["token_uri"],
        data=urllib.parse.urlencode(
            {
                "client_id": cfg["client_id"],
                "client_secret": cfg["client_secret"],
                "code": code,
                "grant_type": "authorization_code",
                "redirect_uri": cfg["redirect_uri"],
            }
        ).encode(),
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        tok = json.loads(r.read())
    if "refresh_token" not in tok and GSC_OAUTH_TOKEN_PATH.exists():
        prev = json.loads(GSC_OAUTH_TOKEN_PATH.read_text(encoding="utf-8"))
        if prev.get("refresh_token"):
            tok["refresh_token"] = prev["refresh_token"]
    tok["obtained_at"] = int(time.time())
    GSC_OAUTH_TOKEN_PATH.write_text(json.dumps(tok, indent=2) + "\n", encoding="utf-8")
    os.chmod(GSC_OAUTH_TOKEN_PATH, 0o600)
    return tok


def get_gsc_oauth_access_token() -> str | None:
    if not GSC_OAUTH_CLIENT_PATH.exists() or not GSC_OAUTH_TOKEN_PATH.exists():
        return None
    cfg = load_oauth_client()
    tok = json.loads(GSC_OAUTH_TOKEN_PATH.read_text(encoding="utf-8"))
    refresh_token = tok.get("refresh_token")
    if not refresh_token:
        return tok.get("access_token")
    req = urllib.request.Request(
        cfg["token_uri"],
        data=urllib.parse.urlencode(
            {
                "client_id": cfg["client_id"],
                "client_secret": cfg["client_secret"],
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            }
        ).encode(),
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        refreshed = json.loads(r.read())
    tok["access_token"] = refreshed["access_token"]
    tok["obtained_at"] = int(time.time())
    GSC_OAUTH_TOKEN_PATH.write_text(json.dumps(tok, indent=2) + "\n", encoding="utf-8")
    os.chmod(GSC_OAUTH_TOKEN_PATH, 0o600)
    return tok["access_token"]


def resolve_gsc_credentials(prefer_oauth: bool = False) -> tuple[str | None, str]:
    """Obtain a GSC access token, defaulting to Service Account with OAuth2 fallback.

    Google OAuth2 refresh tokens in testing-mode projects expire after 7 days with
    `invalid_grant`. Prefer `.env.gsc.json.local` Service Account credentials when
    present, and automatically fall back to Service Account whenever OAuth2 refresh
    fails.
    """
    has_sa = GSC_JSON_PATH.exists()
    has_oauth = GSC_OAUTH_TOKEN_PATH.exists() and GSC_OAUTH_CLIENT_PATH.exists()

    if prefer_oauth and has_oauth:
        try:
            tok = get_gsc_oauth_access_token()
            if tok:
                return tok, "oauth2"
        except (urllib.error.HTTPError, urllib.error.URLError, KeyError, json.JSONDecodeError) as exc:
            if has_sa:
                print(f"OAuth2 token refresh failed ({exc}); falling back to service account.")
            else:
                raise

    if has_sa:
        sa = json.loads(GSC_JSON_PATH.read_text(encoding="utf-8"))
        return get_gsc_token(sa), "service_account"

    if has_oauth:
        return get_gsc_oauth_access_token(), "oauth2"

    return None, ""


def run_gsc(prefer_oauth: bool = False) -> None:
    print("=== GOOGLE SEARCH CONSOLE ===")
    token, auth_mode = resolve_gsc_credentials(prefer_oauth=prefer_oauth)
    if not token:
        print("GSC credentials missing.")
        return
    print(f"Auth mode: {auth_mode}")
    sites = gsc_req(token, "GET", "https://www.googleapis.com/webmasters/v3/sites")
    entries = sites.get("siteEntry", [])
    print("Properties:", [(e.get("siteUrl"), e.get("permissionLevel")) for e in entries])
    if not entries:
        print("No GSC properties visible to current credential!")
        return

    site_url = next((e["siteUrl"] for e in entries if "wireseal.dev" in e.get("siteUrl", "")), entries[0]["siteUrl"])
    enc = urllib.parse.quote(site_url, safe="")

    sitemaps = gsc_req(token, "GET", f"https://www.googleapis.com/webmasters/v3/sites/{enc}/sitemaps")
    for sm in sitemaps.get("sitemap", []):
        print(
            "Sitemap:",
            sm.get("path"),
            "lastSubmitted=", sm.get("lastSubmitted"),
            "lastDownloaded=", sm.get("lastDownloaded"),
            "warnings=", sm.get("warnings"),
            "errors=", sm.get("errors"),
            "contents=", sm.get("contents"),
        )

    today = datetime.date.today()
    start = (today - datetime.timedelta(days=28)).isoformat()
    end = today.isoformat()
    analytics = gsc_req(
        token,
        "POST",
        f"https://www.googleapis.com/webmasters/v3/sites/{enc}/searchAnalytics/query",
        {
            "startDate": start,
            "endDate": end,
            "dimensions": ["query", "page"],
            "rowLimit": 25,
        },
    )
    rows = analytics.get("rows", [])
    print(f"Search Analytics ({start}..{end}): {len(rows)} rows")
    for row in rows[:15]:
        print("  ", row.get("keys"), f"clicks={row.get('clicks')} imp={row.get('impressions')} pos={row.get('position'):.1f}")

    inspect_urls = [
        "https://wireseal.dev/",
        "https://wireseal.dev/developers",
        "https://wireseal.dev/free-ai-api",
        "https://wireseal.dev/models",
        "https://wireseal.dev/compare/openrouter-vs-wireseal",
        "https://wireseal.dev/guides/free-claude-code-api",
        "https://wireseal.dev/about",
    ]
    for u in inspect_urls:
        try:
            insp = gsc_req(
                token,
                "POST",
                "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
                {"inspectionUrl": u, "siteUrl": site_url},
            )
            idx = insp.get("inspectionResult", {}).get("indexStatusResult", {})
            print(
                f"Inspect {u}: verdict={idx.get('verdict')} | coverage={idx.get('coverageState')} | "
                f"crawl={idx.get('lastCrawlTime')} | fetch={idx.get('pageFetchState')} | "
                f"robots={idx.get('robotsTxtState')} | indexing={idx.get('indexingState')} | canonical={idx.get('googleCanonical')}"
            )
        except urllib.error.HTTPError as e:
            print(f"Inspect {u}: HTTP {e.code} {e.read().decode('utf-8', 'ignore')[:200]}")


def run_bing(submit_batch: bool = False) -> None:
    print("\n=== BING WEBMASTER ===")
    env = load_env_file(SEO_ENV_PATH)
    key = env.get("BING_WEBMASTER_API_KEY", "")
    if not key:
        print("BING_WEBMASTER_API_KEY missing.")
        return

    site_q = urllib.parse.quote(SITE_URL, safe="")
    key_q = urllib.parse.quote(key, safe="")
    for ep in ["GetCrawlStats", "GetRankAndTrafficStats", "GetQueryStats", "GetPageStats", "GetUrlSubmissionQuota"]:
        url = f"https://ssl.bing.com/webmaster/api.svc/json/{ep}?apikey={key_q}&siteUrl={site_q}"
        try:
            with urllib.request.urlopen(url, timeout=15) as r:
                val = json.loads(r.read()).get("d")
                if isinstance(val, list):
                    print(f"{ep}: {len(val)} entries", val[:3] if val else "")
                else:
                    print(f"{ep}:", val)
        except Exception as e:
            print(f"{ep} ERR:", e)

    if submit_batch:
        sm_req = urllib.request.Request(
            "https://wireseal.dev/sitemap.xml",
            headers={"User-Agent": "WiresealSEO/1.0 (+https://wireseal.dev)"},
        )
        sm_xml = urllib.request.urlopen(sm_req, timeout=15).read().decode("utf-8", "ignore")
        urls = re.findall(r"<loc>(https://wireseal\.dev[^<]*)</loc>", sm_xml)
        # Prioritize hub, guide, comparison, provider pages first (up to 50 URLs cleanly within 100/day quota)
        priority = [u for u in urls if "/models/" not in u]
        model_pages = [u for u in urls if "/models/" in u]
        batch = (priority + model_pages)[:50]
        payload = json.dumps({"siteUrl": SITE_URL, "urlList": batch}).encode()
        req = urllib.request.Request(
            f"https://ssl.bing.com/webmaster/api.svc/json/SubmitUrlBatch?apikey={key_q}",
            data=payload,
            method="POST",
            headers={"Content-Type": "application/json; charset=utf-8"},
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                print(f"SubmitUrlBatch ({len(batch)} URLs): HTTP {r.status} {r.read().decode('utf-8','ignore')[:200]}")
        except urllib.error.HTTPError as e:
            print(f"SubmitUrlBatch ERR: HTTP {e.code} {e.read().decode('utf-8','ignore')[:300]}")


if __name__ == "__main__":
    if "--gsc-auth-url" in sys.argv:
        print(build_gsc_oauth_url())
        sys.exit(0)
    if "--gsc-exchange" in sys.argv:
        idx = sys.argv.index("--gsc-exchange")
        if idx + 1 >= len(sys.argv):
            print("Usage: seo-check.py --gsc-exchange <code_or_redirect_url>")
            sys.exit(1)
        tok = exchange_gsc_oauth_code(sys.argv[idx + 1])
        print("Saved OAuth2 refresh token:", bool(tok.get("refresh_token")))
        run_gsc()
        sys.exit(0)
    submit = "--submit-bing" in sys.argv
    prefer_oauth = "--gsc-prefer-oauth" in sys.argv
    run_gsc(prefer_oauth=prefer_oauth)
    run_bing(submit_batch=submit)
