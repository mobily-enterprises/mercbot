# Security questions and answers

Short answers to the questions security reviewers ask most, in three groups: isolation and what bots can reach; network and outside services; and approvals, logging and data. Each answer describes Mercbot as it is today. For the full picture, read the [Security overview](/help/security).

## Isolation and what bots can reach

### Can people in one home see another home's bots or data?

No. Chats, bots, files, computers, Apps and usage all belong to a home, and a request for something in a home the person doesn't belong to answers "not found".

### Can owners and admins read members' chats?

They can read Public rooms, as everyone in the home can: every new room is Public unless its maker chooses Private. A Private room is opened only by its members, owners and admins included only if they're in it, and a member's chat with a bot or with another person only by those two. A bot in a chat uses only what everyone who can open that chat can also open, so nothing in a Private room or a private chat reaches a chat someone else can open.

### Does a bot ever work on my own computer?

Only inside a chat's computer. Each chat has one, used by the bot that leads the chat: a small desktop that runs where Mercbot runs (on your own copy, that's your computer), sealed off in a sandbox and reaching the internet only through Mercbot's gateway. It never sees your own files, browser or passwords, and nothing runs on the device you're reading Mercbot on. You can watch its screen and take over.

### What can a bot's browser reach?

The web, its own profile and the chat's file folders: the chat's own and the home's, the home's only to read in a Private room or a private chat, never one bot's own folder. It runs in a sandbox that sees none of Mercbot's own folders and only the parts of the system a browser needs. Each chat has its own computer and browser, so a sign-in stays in the chat it happened in. Everyone who can open that chat can use it, and the bot says so in one line when it signs in. Its only way out is Mercbot's gateway, which connects only to public internet addresses, never to the server itself, its private network or cloud metadata addresses, and never to the ports used to send email.

## Network and outside services

### Which outside services does Mercbot talk to?

- The AI model providers, Together AI and DeepInfra (see [Which AI model is used, and can we choose?](#which-ai-model-is-used-and-can-we-choose)).
- Google, Microsoft, GitHub, Calendly, Notion and Todoist, for accounts people connect.
- Websites and public services, through the chats' computers' browsers and the bots' command lines.
- Optionally, when they are set up: Google's Gemini for pictures and for reading contact details from a photo in the vault, a home's own WebDAV storage, and the hub a copy is linked to.

### Can Apps scripts call the internet?

Only HTTPS addresses on the home's list, which owners and admins choose. Scripts can never call private addresses, don't follow redirects, and are limited to five calls per run, ten seconds and 1 MB per call. Secret headers are added by the server, and scripts never see them.

### Can a bot's command line reach the internet?

Yes, public internet addresses, through Mercbot's gateway, as the computers' browsers do. The gateway never connects to the server itself, its private network or cloud metadata addresses, and never to the ports used to send email. What a command installs lasts only for that command. There are limits too: one command may download 2 GB and upload 200 MB, a bot may open 120 new connections a minute, and a home's commands may use 20 GB a day. A command past one has its connections ended or refused, and its output says why.

### Do the office apps have network access?

No. The apps bots use for documents, spreadsheets, slides and PDFs run in a sandbox with no network.

### Can bots reach our private company network?

Mercbot has no feature for that.

### Does a linked copy send our mail through its hub?

No. A copy linked to a hub only borrows its registered apps. The hub keeps the long-lived permission and hands the copy a short-lived key each hour; the copy then talks to Google, Microsoft or GitHub directly. Calendly, Notion and Todoist don't go through the hub at all: the copy registers itself with each app and keeps its own keys.

### Is there a list of fixed outgoing addresses to allow?

Mercbot doesn't publish one.

## Approvals, logging and data

### What does Auto-review check?

Each action a bot is about to take. Reading never asks. Actions that can be undone run unless one of your rules says otherwise. Sending, deleting, sharing, inviting, commenting and finishing a purchase or booking on a web page ask first on a card, unless your own message asked for exactly that. Your **Always ask** rules always win. If you turn the switch off, actions run unless an **Always ask** rule applies.

### Can an approval be changed after I approve it?

No. **Go ahead** runs exactly the action stored on the card, once.

### Can we see what bots did?

Yes. Every action leaves a line in the chat, and approval cards stay with their answers. In Apps, **Activity** shows every change to a home's records: who made it, where, and each value before and after. Apps scripts keep their last 200 runs.

### Can we plug in our own security tools?

Mercbot has no export of activity to outside security tools, and no policy hooks on model requests.

### Which AI model is used, and can we choose?

Mercbot runs one AI model at two providers: Together AI in the United States for chats, and DeepInfra for the Builder and for work nobody is waiting on, such as routines, watches and summaries of long conversations. Homes can't choose a different model, provider or region.

### Where is data kept?

In PostgreSQL and in your copy's files: a folder on its computer, or an S3 bucket in which every file is sealed before it's sent, wherever you run your copy. Together AI, which receives what a bot needs to answer in chats, runs in the United States. DeepInfra receives the same for the Builder's replies and background work.

### Can we run Mercbot ourselves?

Yes. It's a standard Node application on PostgreSQL that runs on your own Linux computer, for you alone. See [Running your own copy of Mercbot](/help/own-copy).

### Will people have to sign in to their apps again?

Only when a provider stops accepting Mercbot's key, or a sign-in is cancelled or refused. The account then shows as needing sign-in in **Connect accounts**. Google Drive accounts connected before Mercbot asked for full Drive access need to be signed in again to change files Mercbot didn't make.

### What happens to a chat's computer when it shuts down?

When it sleeps or its server stops, the browser profile is sealed with the vault key and saved with the bots' files, so sign-ins survive on any server. **Settings** → **Computer** → **Reset** clears it for the computers of the chats only you are in.

### Does Mercbot hold security certifications?

No. Mercbot doesn't claim any certifications or third-party audits.

## Asking something else

If your question isn't answered here or in the [Security overview](/help/security), ask whoever runs your copy of Mercbot.

## Related pages

- [Security overview](/help/security)
- [Approvals, safety and privacy](/help/approvals-and-privacy)
- [Homes: Mercbot for families and businesses](/help/homes)
- [Running your own copy of Mercbot](/help/own-copy)
- [Apps: what they are and when to use them](/help/apps)
