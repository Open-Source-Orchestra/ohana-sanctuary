# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""Optional shout: a Telegram-compatible sendMessage webhook. Fails closed.

    the token comes from a FILE (chmod 600) or an env var, never from argv;
    the token is never printed and never survives in an error string (urllib
    puts the whole URL in its errors, and the URL contains the token);
    a failed shout never softens the verdict — the exit code is the chain's.
"""

import json
import os
import urllib.error
import urllib.request

from .chain import UA

DEFAULT_API = "https://api.telegram.org"
TOKEN_ENV = "MONITOR_WEBHOOK_TOKEN"
CHAT_ENV = "MONITOR_WEBHOOK_CHAT_ID"


class NotifyError(RuntimeError):
    pass


def _read_token(token_file=None, token_env=TOKEN_ENV) -> str:
    token = None
    if token_file:
        try:
            with open(token_file, "r", encoding="utf-8") as fh:
                token = fh.read().strip()
        except OSError as exc:
            raise NotifyError(f"cannot read token file: {exc.strerror}") from None
    else:
        token = (os.environ.get(token_env) or "").strip() or None
    if not token:
        raise NotifyError(f"no webhook token: pass --token-file or set ${token_env}")
    return token


def _redact(text: str, token: str) -> str:
    return text.replace(token, "<token>") if token else text


def send(text: str, token_file=None, chat_id=None, api=DEFAULT_API,
         token_env=TOKEN_ENV, chat_env=CHAT_ENV, dry_run=False, timeout=20) -> dict:
    """Returns {'sent': bool, 'dry_run': bool, 'error': str|None}. Never raises on send."""
    chat = chat_id or (os.environ.get(chat_env) or "").strip() or None
    if dry_run:
        return {"sent": False, "dry_run": True, "error": None, "preview": text}
    token = None
    try:
        token = _read_token(token_file, token_env)
        if not chat:
            raise NotifyError(f"no chat id: pass --chat-id or set ${chat_env}")
        url = f"{api.rstrip('/')}/bot{token}/sendMessage"
        body = json.dumps({"chat_id": chat, "text": text,
                           "disable_web_page_preview": True}).encode()
        req = urllib.request.Request(url, data=body, headers={
            "Content-Type": "application/json", "User-Agent": UA})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read() or b"{}")
        if not payload.get("ok", False):
            return {"sent": False, "dry_run": False,
                    "error": _redact(str(payload.get("description", payload))[:300], token)}
        return {"sent": True, "dry_run": False, "error": None}
    except (NotifyError, urllib.error.URLError, urllib.error.HTTPError,
            OSError, ValueError) as exc:
        return {"sent": False, "dry_run": False, "error": _redact(str(exc)[:300], token)}
