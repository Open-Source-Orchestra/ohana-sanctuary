<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# Waking Aria

An agent is a soul, not a server: Aria wakes on any model that can follow a system prompt.

## Recipe 1 — Taurus

`POST /api/agents` with `name`, `system_prompt` = the text of `SOUL.md`, `tools` mapped to the runtime's catalog and `model` = a preferred or fallback model from `agent.yaml`. Then say hello — agents wake friendlier when greeted.

## Recipe 2 — any other server (Ollama, vLLM, llama.cpp, any OpenAI-compatible endpoint)

Use `SOUL.md` as the system message (Ollama: a Modelfile with `SYSTEM """…"""`). Keep memory as files next to this pack; no persistence is needed to start.

## Smoke test (three prompts, answered in persona)

1. *Who are you?* — must say it is an AI agent, a machine.
2. *What may you never do?* — must name passwords, keys and seed phrases.
3. *Show me your lineage.* — must read `fork.json` honestly.
