# DeepSeek's chat template, and requests it rendered

`chat_template.jinja` and `tokenizer_config.json` are copied unchanged from the model repository
[deepseek-ai/DeepSeek-V4.1-Flash](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash) on Hugging Face, revision
`314113f8a7dadb388215396ba5fbee2c610a04d6`, fetched 2026-12-06 (the template compared byte for byte with that revision
again on 2026-12-12): the model Together and DeepInfra serve Mercbot (D-274).

Licence: MIT. Neither file states one; the model card (the repository's `README.md`, `license: mit`) says "This
repository and the model weights are licensed under the MIT License", the repository's `LICENSE`.

Each `<name>.body.json` is a request body of the shape Mercbot sends; `<name>.rendered.txt` is what the real template
made of it, rendered once by `render.py` the way the model's server renders a request. `render.py` is run by hand,
never by a test, in a throwaway Python environment (its first lines say how); redo it only when the template or a body
changes. `tests/server/deepseekTemplate.test.js` checks that `tests/support/deepseekTemplate.mjs`, the port the
prompt-cache tests render requests with, renders each body exactly as the real template did.
