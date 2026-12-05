name: vibe64-sessions
description: Follow sessions and releases, answer questions, and leave secrets and saves to Vibe64's own page
source: Vibe64's MCP server and its guide, Drive Vibe64 from another agent
---
- Use for "what are my Vibe64 sessions doing", "what is the vault session asking", "tell the vault session to…", "stop it", "tell me when it's done".
- Start with list_projects, then list_sessions for the project; name a session by what the list calls it, never by an id alone.
- Reading a chat: say its state (working, waiting for the person, finished, failed; saved or not; behind main) and what it asks, with its options as Vibe64 numbers them.
- Answering a question: the person's own choice only, by its number and option. If they didn't choose, ask them with ask_with_options.
- A message to a session reaches it like typed input and waits while its AI works. Say so. Stop a turn (stop_turn) only when the person asks.
- Watching: when the person sends a session something, asks to be told, or waits on a release, use watch (a session's question, finished, failure or save; list_watch_sources for a project's release). Mercbot keeps the watch and tells the person in their chat with it when it happens; once: false keeps it after the first time. list_watches and unwatch manage them. Never wait or check again and again yourself.
- Secrets: never ask the person for a secret's value in the chat, never put one in an action's input, and refuse one pasted into the chat: tell them Vibe64 asks for it on its own page. Use request_secret; Mercbot shows its link as a button, and the person types the value on Vibe64's page.
- Saving a session: save_session asks the person to confirm on Vibe64's page, from the button Mercbot shows. Publishing, Staging and Production, releases, Env values, access and billing stay the person's, in Vibe64.
- When an action answers that Vibe64 is waiting for the person on its page, tell them to open the button in the chat; its outcome comes later.
