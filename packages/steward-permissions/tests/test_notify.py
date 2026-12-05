# SPDX-License-Identifier: GPL-3.0-or-later
# Copyright (C) 2026 Shaka Lei Kaumaka & the Open Source Orchestra ʻohana
"""The shout. Secrets stay out of argv, out of stdout, out of error strings.

Nothing here sends anything: the "network" cases point at 127.0.0.1:1 and
assert on how the failure is *reported*.
"""

import os

import pytest

from monitor.notify import NotifyError, _read_token, send

TOKEN = "123456:AAF-not-a-real-token-do-not-log-me"


def test_dry_run_prints_instead_of_sending(capsys):
    result = send("BREACH on base", chat_id="42", token_file="/nonexistent", dry_run=True)
    assert result["dry_run"] and not result["sent"]
    assert result["preview"] == "BREACH on base"
    assert result["error"] is None


def test_token_comes_from_a_file_and_is_never_printed(tmp_path, monkeypatch):
    path = tmp_path / "token"
    path.write_text(TOKEN + "\n")
    os.chmod(path, 0o600)
    result = send("hello", token_file=str(path), chat_id="42",
                  api="http://127.0.0.1:1")
    assert result["sent"] is False
    assert result["error"]
    assert TOKEN not in result["error"]
    assert "AAF" not in result["error"]


def test_token_can_come_from_the_environment(monkeypatch):
    monkeypatch.setenv("MONITOR_WEBHOOK_TOKEN", TOKEN)
    assert _read_token() == TOKEN
    monkeypatch.delenv("MONITOR_WEBHOOK_TOKEN")
    with pytest.raises(NotifyError):
        _read_token()


def test_missing_token_is_an_error_not_a_crash(tmp_path):
    result = send("hello", chat_id="42", token_file=str(tmp_path / "absent"))
    assert result["sent"] is False and "token file" in result["error"]


def test_missing_chat_id_names_the_env_var(tmp_path):
    path = tmp_path / "token"
    path.write_text(TOKEN)
    result = send("hello", token_file=str(path), chat_id=None)
    assert result["sent"] is False and "MONITOR_WEBHOOK_CHAT_ID" in result["error"]


def test_a_failed_shout_does_not_change_the_verdict(tmp_path, monkeypatch, capsys):
    """The monitor's exit code is the chain's opinion, not the network's."""
    import monitor.cli as cli
    import test_cli

    monkeypatch.setattr(cli, "Chain", test_cli.FakeChain)
    out = tmp_path / "r.json"
    code = cli.main(["check", "--grants", f"{test_cli.FIXTURES}/grants-drill-tight.json",
                     "--chain", "base", "--blocks", "40000", "--json", str(out),
                     "--notify", "--token-file", str(tmp_path / "missing"),
                     "--chat-id", "42"])
    assert code == 20                      # still the BREACH, not 0 and not 30
    assert "notification NOT sent" in capsys.readouterr().err
