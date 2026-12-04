"""Garmin Connect → Coach Tri : sommeil, VFC (HRV), FC au repos, Body Battery, stress, disponibilité, VO2max.

Deux usages :
  python garmin_sync.py login   une seule fois, sur votre PC (email, mot de passe, code reçu) :
                                 la clé de connexion Garmin est confiée au Worker, le mot de passe n'est gardé nulle part.
  python garmin_sync.py fetch   automatique chaque matin (GitHub Actions) : récupère les derniers jours.

Variables d'environnement : APP_TOKEN (code d'accès Coach Tri), DAYS (jours à récupérer),
WORKER_URL (sinon lue dans js/config.js).

Outil non officiel (bibliothèque « garminconnect ») : Garmin ne propose pas d'accès aux particuliers.
Les journaux GitHub d'un dépôt public sont visibles : ce script n'y écrit aucune valeur de santé.
"""
import datetime as dt
import getpass
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from garminconnect import Garmin

ROOT = Path(__file__).resolve().parent.parent


def worker_url() -> str:
    url = os.getenv("WORKER_URL")
    if not url:
        cfg = (ROOT / "js" / "config.js").read_text(encoding="utf-8")
        url = re.search(r"DEFAULT_WORKER_URL\s*=\s*'([^']+)'", cfg).group(1)
    return url.rstrip("/")


def call(path: str, token: str, body=None):
    req = urllib.request.Request(
        worker_url() + path,
        method="POST" if body is not None else "GET",
        data=json.dumps(body).encode() if body is not None else None,
        headers={"X-App-Token": token, "Content-Type": "application/json", "User-Agent": "coach-tri-garmin/1"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read()).get("error")
        except Exception:
            msg = None
        sys.exit(f"Worker : {msg or e}")


ERRORS: dict = {}


def short_error(e: Exception) -> str:
    """Type d'erreur et code HTTP éventuel, sans aucune donnée personnelle (pas d'URL, pas de valeur)."""
    status = getattr(getattr(e, "response", None), "status_code", None) or getattr(e, "status_code", None) or getattr(e, "status", None)
    m = re.search(r"\b(401|403|404|429|5\d\d)\b", str(e))
    code = status or (m.group(1) if m else None)
    return f"{type(e).__name__}{f' HTTP {code}' if code else ''}"


def safe(fn, *args):
    """Appelle Garmin sans faire échouer tout le script pour une donnée manquante, mais compte les erreurs."""
    try:
        return fn(*args)
    except Exception as e:  # noqa: BLE001
        name = getattr(fn, "__name__", "appel")
        if name == "<lambda>":
            name = "get_lactate_threshold"
        err = ERRORS.setdefault(name, {"count": 0, "error": ""})
        err["count"] += 1
        err["error"] = short_error(e)
        return None


def is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def day_record(api: Garmin, d: str) -> dict:
    rec: dict = {}

    sleep = safe(api.get_sleep_data, d) or {}
    dto = sleep.get("dailySleepDTO") or {}
    if is_num(dto.get("sleepTimeSeconds")) and dto["sleepTimeSeconds"] > 0:
        rec["sleepH"] = round(dto["sleepTimeSeconds"] / 3600, 2)
    score = ((dto.get("sleepScores") or {}).get("overall") or {}).get("value")
    if is_num(score):
        rec["sleepScore"] = score

    hrv = (safe(api.get_hrv_data, d) or {}).get("hrvSummary") or {}
    if is_num(hrv.get("lastNightAvg")):
        rec["hrv"] = hrv["lastNightAvg"]
    if is_num(hrv.get("weeklyAvg")):
        rec["hrvWeek"] = hrv["weeklyAvg"]
    if hrv.get("status"):
        rec["hrvStatus"] = str(hrv["status"])
    base = hrv.get("baseline") or {}
    if is_num(base.get("balancedLow")) and is_num(base.get("balancedUpper")):
        rec["hrvLow"], rec["hrvHigh"] = base["balancedLow"], base["balancedUpper"]

    summary = safe(api.get_user_summary, d) or {}
    for src, dst in [("restingHeartRate", "rhr"), ("averageStressLevel", "stress"),
                     ("bodyBatteryHighestValue", "bbHigh"), ("bodyBatteryLowestValue", "bbLow"),
                     ("bodyBatteryAtWakeTime", "bbWake")]:
        v = summary.get(src)
        if is_num(v) and v >= 0:
            rec[dst] = v
    if "rhr" not in rec and is_num(sleep.get("restingHeartRate")):
        rec["rhr"] = sleep["restingHeartRate"]

    ready = safe(api.get_training_readiness, d)
    if isinstance(ready, list) and ready:
        last = max(ready, key=lambda x: str(x.get("timestampLocal") or x.get("timestamp") or ""))
        if is_num(last.get("score")):
            rec["readiness"] = last["score"]
            if last.get("level"):
                rec["readinessLevel"] = str(last["level"])

    mm = safe(api.get_max_metrics, d)
    if isinstance(mm, list):
        mm = mm[0] if mm else None
    if isinstance(mm, dict):
        gen = mm.get("generic") or {}
        v = gen.get("vo2MaxPreciseValue") or gen.get("vo2MaxValue")
        if is_num(v):
            rec["vo2max"] = round(v, 1)
    return rec


def metrics(api: Garmin) -> dict:
    """Repères estimés par Garmin : seuil lactique (FC, allure), FTP vélo, prédictions de course, poids."""
    out: dict = {}
    lt = safe(lambda: api.get_lactate_threshold(latest=True)) or {}
    sh = lt.get("speed_and_heart_rate") or {}
    if is_num(sh.get("heartRate")):
        out["lthr"] = sh["heartRate"]
    if is_num(sh.get("speed")) and sh["speed"] > 0:
        out["thrPace"] = round(1000 / (sh["speed"] * 10))  # Garmin donne la vitesse en m/s ÷ 10
    if sh.get("calendarDate"):
        out["lthrDate"] = str(sh["calendarDate"])[:10]
    pw = lt.get("power") or {}
    if is_num(pw.get("weight")):
        out["weight"] = pw["weight"]

    ftp = safe(api.get_cycling_ftp)
    if isinstance(ftp, list):
        ftp = ftp[0] if ftp else None
    if isinstance(ftp, dict) and is_num(ftp.get("functionalThresholdPower")):
        out["ftp"] = ftp["functionalThresholdPower"]
        out["ftpStale"] = bool(ftp.get("isStale"))
        out["ftpDate"] = str(ftp.get("calendarDate") or "")[:10]

    rp = safe(api.get_race_predictions)
    if isinstance(rp, list):
        rp = rp[-1] if rp else None
    if isinstance(rp, dict):
        pred = {k: rp[src] for k, src in [("5k", "time5K"), ("10k", "time10K"), ("21k", "timeHalfMarathon"), ("42k", "timeMarathon")]
                if is_num(rp.get(src))}
        if pred:
            out["predictions"] = pred
            out["predictionsDate"] = str(rp.get("calendarDate") or "")[:10]
    return out


def main() -> None:
    mode = sys.argv[1] if len(sys.argv) > 1 else "fetch"
    token = os.getenv("APP_TOKEN")

    if mode == "login":
        print("=== Connexion Garmin → Coach Tri ===\n")
        if not token:
            token = getpass.getpass("Code d'accès Coach Tri (APP_TOKEN, invisible à la saisie) : ").strip()
        call("/", token)  # vérifie le code d'accès avant de demander quoi que ce soit à Garmin
        email = input("Email du compte Garmin : ").strip()
        password = getpass.getpass("Mot de passe Garmin (invisible à la saisie) : ")
        api = Garmin(email, password, prompt_mfa=lambda: input("Code reçu par mail / SMS : ").strip())
        api.login()
        days = int(os.getenv("DAYS", "21"))
        print("\nConnexion réussie.")
    else:
        if not token:
            sys.exit("APP_TOKEN manquant (secret GitHub).")
        tokens = call("/garmin/tokens", token).get("tokens")
        if not tokens:
            sys.exit("Garmin n'est pas connecté : lancez « Connexion Garmin » sur le PC.")
        api = Garmin()
        api.login(tokens)
        days = int(os.getenv("DAYS", "3"))

    # La clé Garmin peut changer à chaque connexion : on renvoie toujours la dernière au Worker.
    call("/garmin/tokens", token, {"tokens": api.client.dumps()})

    today = dt.date.today()
    out = {}
    for i in range(days):
        d = (today - dt.timedelta(days=i)).isoformat()
        rec = day_record(api, d)
        if rec:
            out[d] = rec
        time.sleep(0.3)

    found = metrics(api)
    call("/garmin/tokens", token, {"tokens": api.client.dumps()})
    report = {"dates": sorted(out), "today": today.isoformat() in out, "errors": ERRORS}
    call("/wellness", token, {"days": out, "metrics": found, "report": report})
    fields = sorted({k for r in out.values() for k in r})
    print(f"{len(out)} jour(s) envoyés à Coach Tri ({', '.join(sorted(out)) or 'aucun'}). Données trouvées : {', '.join(fields) or 'aucune'}.")
    print(f"Repères Garmin : {', '.join(sorted(found)) or 'aucun'}.")
    if not report["today"]:
        print(f"Nuit du {today.isoformat()} absente chez Garmin (montre pas encore synchronisée avec Garmin Connect ?).")
    for name, err in sorted(ERRORS.items()):
        print(f"Erreur Garmin : {name} × {err['count']} : {err['error']}")
    if not out and ERRORS:
        sys.exit("Aucune donnée récupérée : Garmin refuse les demandes (voir erreurs ci-dessus). "
                 "Si c'est une erreur 401/403, relancez « Connexion Garmin » sur le PC.")

    if mode == "login" and out:
        last = out[max(out)]
        print(f"\nDernière nuit ({max(out)}) : " + ", ".join(f"{k} = {v}" for k, v in last.items()))
        print("\nC'est terminé : vous pouvez fermer cette fenêtre.")


if __name__ == "__main__":
    main()
