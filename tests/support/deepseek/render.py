"""Renders each `<name>.body.json` beside this file with chat_template.jinja into `<name>.rendered.txt`, the way the
model's server renders a request (D-274). Run by hand, never by a test: tests/server/deepseekTemplate.test.js reads the
committed renderings and checks tests/support/deepseekTemplate.mjs against them, with no Python and no network.

Redo it only when the template or a body changes, in a throwaway environment (never a project dependency):

    python3 -m venv "$TMPDIR/jinja" && "$TMPDIR/jinja/bin/pip" install jinja2 transformers
    "$TMPDIR/jinja/bin/python" -I tests/support/deepseek/render.py tests/support/deepseek

It renders through transformers' own `render_jinja_template`, the call a server's `apply_chat_template` makes (its
sandbox, its `tojson`: no sorted keys, non-ASCII kept), and turns a body into that call's arguments as vLLM's OpenAI
server does: each assistant tool call's `arguments` JSON text parsed into a mapping, `add_generation_prompt` on, the
tokenizer's special tokens, the body's `reasoning_effort`, and `thinking: {type: "disabled"}` as the template's chat
mode (the setting deepseekTemplate.mjs reads it as).
"""

import json
import pathlib
import sys

from transformers.utils.chat_template_utils import render_jinja_template


def special_tokens(config):
    """The tokenizer's special tokens as `apply_chat_template` passes them: each one's text, by its name."""
    tokens = {}
    for name in ("bos_token", "eos_token", "unk_token", "pad_token"):
        token = config.get(name)
        if isinstance(token, dict):
            token = token.get("content")
        if token is not None:
            tokens[name] = token
    return tokens


def server_messages(messages):
    """The body's messages as the server hands them to the template: tool calls' arguments parsed, as vLLM does."""
    handed = []
    for message in messages:
        message = dict(message)
        if message.get("role") == "assistant" and isinstance(message.get("tool_calls"), list):
            calls = []
            for call in message["tool_calls"]:
                function = dict(call["function"])
                arguments = function.get("arguments")
                function["arguments"] = (json.loads(arguments) if isinstance(arguments, str) else arguments) if arguments else {}
                calls.append({**call, "function": function})
            message["tool_calls"] = calls
        handed.append(message)
    return handed


def template_settings(body):
    """The template's settings a request body asks for."""
    settings = {}
    if body.get("reasoning_effort") is not None:
        settings["reasoning_effort"] = body["reasoning_effort"]
    if (body.get("thinking") or {}).get("type") == "disabled":
        settings["thinking_mode"] = "chat"
    return settings


def main(folder):
    folder = pathlib.Path(folder)
    template = (folder / "chat_template.jinja").read_text(encoding="utf-8")
    tokens = special_tokens(json.loads((folder / "tokenizer_config.json").read_text(encoding="utf-8")))
    for path in sorted(folder.glob("*.body.json")):
        body = json.loads(path.read_text(encoding="utf-8"))
        rendered = render_jinja_template(
            conversations=[server_messages(body["messages"])],
            tools=body.get("tools") or None,
            chat_template=template,
            add_generation_prompt=True,
            **tokens,
            **template_settings(body),
        )[0][0]
        target = folder / path.name.replace(".body.json", ".rendered.txt")
        target.write_text(rendered, encoding="utf-8", newline="")
        print(f"{target.name}: {len(rendered)} characters")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).parent)
