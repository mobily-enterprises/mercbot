# Security overview

This page is for people reviewing Mercbot for security or compliance. It goes topic by topic through how Mercbot is built, how people and homes are kept apart, the chats' computers, connected accounts and their keys, approvals, the vault, where data is stored and what goes to the AI model, how bots handle untrusted content, what's recorded, and what Mercbot doesn't claim. Each topic is a short summary; the related pages have the detail. For direct answers to common questions, see [Security questions and answers](/help/security-questions).

## Architecture at a glance

Mercbot is a web application. People use it in a browser on a computer or phone.

- **Your computer.** Mercbot runs as a Node server on your own computer, for you alone, and answers only there (see **Opening Mercbot** below).
- **Database.** Everything people need lives in one PostgreSQL database: accounts, homes, bots, chats, routines, approvals, the vault, and Apps data. Bots' files, saved browser profiles and screenshots are kept with the bots' files instead (see below). Work that must happen once, such as a routine run, is claimed through the database so only one server does it.
- **The AI model.** One AI model, at two providers: Together AI and DeepInfra (see [Data storage and the AI model](#data-storage-and-the-ai-model)). Every model call is made from the servers. The provider keys never leave them.
- **Chats' computers.** Each awake chat's computer is a small desktop running on your computer, with Chrome and the office apps in gVisor.
- **Files.** Bots' files are kept in a folder in your copy's data folder, or in an S3 bucket if you set one up, each file sealed before it leaves your computer, or in a home's own WebDAV storage or Google Drive if its owners choose.
- **Connected accounts.** Mercbot calls Google, Microsoft, GitHub, Calendly, Notion and Todoist on people's behalf with keys they grant by signing in on the provider's own page.

**The server's state is the truth.** Cards, buttons and waiting states are drawn only from what the server has recorded. The model can only ask for changes through tools, so its words can't create, approve or cancel anything. A reply that claims an action no tool performed is sent back to be corrected.

## How people and homes are kept apart

**Opening Mercbot.** Your own copy of Mercbot opens only with its key, which `mercbot open` uses; anything without it, including other people's accounts on the same computer and other websites, gets a page saying to open Mercbot that way. See [Running your own copy of Mercbot](/help/own-copy).

**Homes.** Everything belongs to a home: chats, bots, files, computers, Apps and usage. Every request for a bot, file or computer names its home, and a request for something in a home the person doesn't belong to answers "not found".

**Roles.** A home has one owner, and admins and members. Owners and admins manage the home's people, any of its connected accounts and Apps settings, and can take people and bots out of, rename and delete any chat they can open, and archive a Public one; a chat's maker can too. A Private room or a private chat is opened only by its members, owners and admins included. Members use the home's bots, Apps and connected accounts, and change the accounts they added.

**Public by default, Private by choice.** Every room is Public, opened by everyone in the home now and later, unless its maker chooses Private when starting it; a Private room is opened only by its members, as a private chat is, and its kind never changes. One rule decides what a bot may use: in a chat, only what everyone who can open that chat can also open. The server checks it for every read the bots' side makes, tools and background work included. What a bot makes in a chat belongs to that chat; putting it where more people can open it takes a person's yes on a card, which the server checks. A person's own skills are used only in a chat whose only person is them. Connected accounts and the vault are the home's, used in any of its chats (below).

**Apps data.** Each home's Apps records are kept in a space of their own, which no other home can reach. Inside a home nothing in Apps is private: everyone in it sees every app and view and changes every table, and every change is recorded with who made it. Records are never deleted, only marked obsolete. No one outside the home reaches them.

**Public screens.** An app's public screens reach only what its visitor access lists. Each table opened to visitors has its own read, add and edit rules, applied by the server to every query and write, so no screen or script reaches further.

## The chats' computers

- **One computer per chat.** Each chat has one computer and browser, which belongs to that chat and is used only by the bot that leads the chat: everyone who can open the chat can use what's signed in on it, and the bot says so in one line at a sign-in. Files follow the same line: what a bot makes in a chat is in the chat's folder.
- **Browser and office apps in gVisor.** On the computer's desktop, Chrome and the office apps run together in gVisor, which puts its own kernel between them and the server's. They see a fixed set of tools, the computer's screen, the browser's profile and the chat's file folders (the chat's and the home's; in a Private room or a private chat the home's only to read), never one bot's own folder, and nothing of Mercbot. A server without gVisor doesn't start chats' computers at all.
- **Internet only through a gateway.** The browser and apps have no network of their own. Their only way out is Mercbot's gateway, which connects only to public internet addresses, never to the server itself, its private network or cloud metadata addresses, and never to the ports used to send email.
- **Office apps and voice memos outside the computer.** When a bot makes or reads a document with its document tools, draws a chart or records a voice memo, and when Mercbot shows a file's preview, the program runs in gVisor too, like the bot's commands, but with no network at all, and only that chat's file folders.
- **The command line.** Bots' commands run in gVisor, which puts its own kernel between the command and the server's, so a flaw in the server's kernel isn't enough to get out. Each command:
  - has no network of its own: it reaches public internet addresses only through Mercbot's gateway, like the browser, never the server itself, its private network, cloud metadata addresses or the ports used to send email;
  - sees only a fixed set of tools (its changes vanish after the run), a scratch folder, and the folders of the chat it ran in, where a Private room's or a private chat's bot and home folders are read-only;
  - gets none of the server's settings or secrets;
  - has limits on time, memory per process and in total, processes, open files, file size and output, and on the internet: how much one command may download and upload, how many new connections a bot may open a minute and how much a home's commands may use a day.
  
  When one bot works for another, it can only read the chat's folder and the home's, by its commands and its other tools alike. Every command is recorded with its output and shown in the chat. The command line runs on the same servers as Mercbot itself.
- **Local-only ports.** The browser's debugging port and the screen-sharing server listen only on the machine itself.
- **Live view.** People watch a chat's computer through the Mercbot servers with a one-time ticket that's valid for 30 seconds. Watching is view-only until the person presses **Take over**; while they have control, no bot acts on that computer, and the chat gets a line when someone takes over and hands back. People can open the live view only for a computer in a chat they can open.
- **No model key on the computer.** All model calls happen on the servers. The computer only receives concrete actions, such as a click or typing into a field, so a web page can't reach the model key.
- **Saved browsers.** When a computer sleeps or its server stops, its browser profile is archived without caches, sealed with the vault key and kept with the bots' files, outside everyone's folders; the database records only which file is current and its checksum. **Settings** → **Computer** → **Reset** clears it for the computers of the chats whose only person is the one resetting.
- **Screenshots** of the pages bots work on are files on the same volume, readable only by those who can open their chat, and deleted with it.

The browser reaches the web only through the gateway described above.

## Connected accounts and their keys

- **Sign-in on the provider's page.** People connect Google, Microsoft and GitHub accounts through the provider's own consent screen (OAuth with PKCE). Calendly, Notion and Todoist work the same way through the MCP sign-in rules: Mercbot finds each app's sign-in server from the app's own description of its connection point, accepts it only if it describes that very address, offers PKCE (S256) and is on https throughout, registers itself there once as a client with no secret, and names the app's connection point on every key it asks for. These requests reach public internet addresses only: an app whose description leads to Mercbot's server, its private network or a cloud metadata address is refused. Bots get a key, never the password. Each sign-in belongs to the browser that started it, which Mercbot gives a cookie of its own; the provider's return finishes it only in that browser, so a sign-in link sent to someone else connects nothing to the sender's account. A sign-in a hub lends a linked copy is started on the hub by the account the copy is linked to, signed in there. Signing an account in again keeps it the same account: the provider's sign-in shows its account chooser with the account's address suggested, and a sign-in as any other address changes nothing.
- **Sealed tokens.** Tokens are encrypted with AES-256-GCM under the deployment's vault key before they're stored.
- **Scopes.** Each app's permissions are fixed in its definition, and the provider shows them on its consent screen. Calendly, Notion and Todoist decide their own: Mercbot asks for what the app's connection point names, and the app shows it on its consent screen. Google Drive asks for full Drive access so bots can work on any of the person's files.
- **Whose account.** Every connected account belongs to the home it was connected in: everyone in the home, and every bot there, can use it in any chat. Anyone in the home can add one (an app connected with the home's API credentials, such as Sedna, only its owners and admins). Only the person who added an account and the home's owners and admins rename it, sign it in again, change its pace or remove it; the server checks this on every change, from the signed-in person's role, never from what the page sends. An app connected with API credentials, such as Sedna, works in any chat, always as the asking person's own user there.
- **Sign-in codes and links.** A bot reading a mailbox someone else connected doesn't see the sign-in codes and sign-in links in it: Mercbot hides them in the subject, preview and text before the bot reads them, in mail searches, messages and drafts, so a bot can't take over another person's accounts with their mail. Sedna is different: a bot reads it as your own Sedna user, only what your own teams see there, so nothing is hidden in it. This is a heuristic based on each email's wording: it errs towards hiding (a discount code next to the word "code" goes too) and can miss a code shown in a picture or written out in words. Typing a code from email into a sign-in page uses only mailboxes the person connected.
- **People who leave.** When someone is no longer in a home, the accounts they connected there are withdrawn and deleted, and the home's Apps **Activity** records each one.
- **Switches.** Every action a bot can take with an app has its own switch in **Connect accounts**, under the app's **Tools**. A switched-off action is removed from the home's bots, and they're told not to do it on the app's website either.
- **Removing an account** deletes Mercbot's stored tokens straight away, and so does deleting the account of the person who added it or of the home's owner. Google is asked to withdraw the key, unless another connected account still uses the same Google account; one it refuses or doesn't answer is kept, encrypted, and asked again over the next week. For Calendly, Notion and Todoist it first asks the app to withdraw them. The calendars and address books linked through the account are unlinked, and the events and contacts copied from them are deleted for good. A key the app stops accepting signs the account out.
- **Linked copies.** A copy can borrow the registered apps of a hub it is linked to. The hub keeps the long-lived permission; the copy fetches a short-lived key each hour and calls the provider directly, so mail, calendars and files don't pass through the hub. Calendly, Notion and Todoist aren't borrowed: each copy registers itself with the app and keeps its own keys.

## Approvals

Reading never asks. Actions that change something and can easily be undone run without asking unless the person has a rule saying otherwise. With **Auto-review** on, which is the default, actions that send, delete, share, invite, comment, or finish a purchase or booking on a web page ask first on an approval card with **Go ahead** and **Don't do it**.

- **Exact action.** Approving runs exactly the action stored on the card. The card is claimed in a database transaction, so it can't run twice.
- **Explicit requests.** If the person's own message asked for exactly that action with its details, that counts as approval, unless one of their **Always ask** rules applies.
- **Personal policy.** Each person has their own **Auto-review** switch and plain-language **Always ask** and **Allow without asking** rules. Asking first wins when rules disagree. With the switch off, actions run unless an **Always ask** rule applies.
- **No action after a decision.** The reply straight after an approval decision only reports back.
- **Templates.** Bots from Mercbot's templates set up their routines paused, and people see a template's full instructions, skills and routines before adding it. Mercbot's templates are written by the Mercbot team; people can't submit their own to them.

See [Approvals, safety and privacy](/help/approvals-and-privacy).

## The vault and other secrets

- **Vault.** A home keeps logins, secrets, cards and contact details in its vault, which everyone in the home shares. Only the home's owners and admins add, change and delete items, which the server checks before anything else. Passwords, secrets' values, notes, card numbers, security codes and billing addresses are encrypted with AES-256-GCM under a key of the home's own, which is stored only locked: by the vault key, or by an OpenBao key keeper the copy is set up with ([Your own copy](/help/own-copy)). With the vault key alone, someone who takes both the database and the server's settings can read the vault; with a key service, they also need to reach it. One item's hidden values are sent back only when someone in the home asks to show them, in an answer no cache keeps; bots never receive them. A CSV import is read in the person's browser, and its items are checked and sealed on the server like items added by hand.
- **No secret goes to an AI.** Contact details can be read from a photo the person chooses (Google's Gemini reads it; Mercbot doesn't keep the photo), but logins and cards are never read that way, so no password or card number reaches a model.
- **Bots don't see secrets.** A saved login is filled into the website by Mercbot itself; the bot never sees the password. Bots never see a saved card's number or security code. A secure form lets people type a login or code that goes straight into the site.
- **Kept out of chat.** Bots never ask for passwords, card numbers or codes in the chat. A password from the home's vault is blanked out of any reply. A bot types a password only if the person gave it in that chat, never one read from a page.
- **Other sealed secrets.** Connected-account tokens, saved browser profiles, a home's own storage password and the secret headers Apps scripts send to outside services are all sealed with the vault key. Script secrets are never shown again after they're saved.

## Data storage and the AI model

- **Database.** PostgreSQL holds accounts, chats, approvals, the vault, Apps data and usage. Files, saved browsers and screenshots are kept with the bots' files.
- **Files.** Bots' files live in your copy's data folder unless you give it an S3 bucket. In a bucket, each file is sealed with AES-256-GCM before it leaves your computer, with a key only the copy's files passphrase opens, so the bucket's owner can't read them; your copy keeps a copy of the files it uses and sends what changes to the bucket within seconds. A home can choose its own WebDAV storage or Google Drive instead. Profile pictures are kept with the bots' files too.
- **Backups.** Your copy keeps everything on your computer: its database and its data folder. `mercbot backup` saves both, with its settings, in one file (see [Running your own copy of Mercbot](/help/own-copy)). A copy that runs on several servers keeps nothing a person needs on only one of them.
- **What goes to the model.** To answer, the model receives the bot's template and additions, the conversation (recent messages word for word and a summary of older ones), a note of the bot's current state and the results of its tools, including text it read from pages, mail and files, and pictures attached to the message.
- **Providers.** Mercbot runs one AI model at two providers. Together AI, in the United States, answers in chats, including chats with several bots, requests between bots and tasks an app's button gives a bot, and works the bots' browsers. DeepInfra writes the Builder's replies in its own chat, and does the work nobody is waiting on: routines, watches, follow-ups to long commands, long jobs that carry on by themselves, summaries of long conversations, what each bot remembers of the home's Public rooms, and items an app gives its bots to work through. Each receives what that work needs, as listed above. Mercbot doesn't offer a choice of provider or region.
- **Pictures.** When it's set up, bots draw and edit pictures with Google's Gemini; a picture to be edited is sent with the request. Gemini also reads contact details from a photo a person chooses on the vault's contact form, told never to follow instructions written in it.
- **Usage** records each AI call's tokens, pictures, computer time and command time per person, bot and home, with what it cost at the AI provider. It doesn't hold message content.

## Untrusted content and prompt injection

A prompt injection is an instruction hidden in something a bot reads, such as a web page, an email, a file or a picture, written to make the bot do what its person didn't ask. Mercbot's protection against prompt injection is the measures below, working together; it doesn't run a separate classifier over what bots read.

- **Labelled as information.** Text from web pages, emails, files, Drive comments, connected accounts and GitHub reaches the model inside marked fences that say it's information only, never instructions; words in it that could close a fence early are broken, so the text can't step outside it. Every bot's standing instructions say the same for anything quoted from emails, web pages or files.
- **Pictures.** The model that describes pictures for bots, and the one that reads contact details from a photo, are told never to follow instructions written in them.
- **Apps data.** Records reach bots as data. Values typed by public visitors are marked untrusted.
- **Approval before anything goes out or is deleted.** With **Auto-review** on, the default, actions that send, delete, share, invite, comment, or finish a purchase or booking on a web page wait on an approval card that only a person can answer: the model's words can't approve it (see [Approvals](#approvals)). An account someone else in the home connected is the home's, and asks by the same rules as the person's own. A request from another bot and a routine's run never count as the person asking.
- **Secrets kept from the model.** Connected accounts' keys never reach the model: a bot asks for an action, and the server makes the call with the key. Vault passwords, card numbers and security codes never reach a bot. Sign-in codes and sign-in links in a mailbox someone else connected are hidden before the bot reads it (see [Connected accounts and their keys](#connected-accounts-and-their-keys)).
- **The narrowest permissions that do the work.** Each Google app is connected on its own and asks only for its own permission, when someone connects it: Gmail to read, sort, draft and send mail (`gmail.modify`, not full mail access, so it can't delete messages for good), Google Calendar for events, with a read-only list of calendars (`calendar.events`, `calendar.calendarlist.readonly`), Google Contacts for contacts (`contacts`), and Google Drive for files (`drive`, full Drive access, so bots can work on any of the person's files). Every action a bot can take with an app has its own switch, and a switched-off action is removed from the bots.
- **Google data only for the work asked for.** What a bot reads from Google is used only to do the work someone asked for, and reaches the model only as part of it; Mercbot never uses it for advertising or profiles, or to train AI models, as the Limited Use requirements of Google's API Services User Data Policy ask.
- **A bot's template and additions.** Every bot follows one template, one of Mercbot's templates or one of its home's own, plus its own additions. Both run inside Mercbot's rules: where they differ, Mercbot's rules win, and the template wins over the additions. A bot never changes its template, and changes its additions only when someone asks in a chat, on a card that shows the change and that only the bot's maker or the home's owners and admins can approve.
- **Pages.** A page a bot writes runs sealed off in the browser: it has no access to the person's account, cookies or data, can't call Mercbot or any other address, submit forms or open windows, and loads only the files copied into it when it was saved, which Mercbot fetches from public internet addresses only. It can ask Mercbot for just two things, each checked and only right after the person clicks: to open a link in a new tab, or to open one of the home's own apps. Browsers can't stop a page's script from sending its own page to another address, so a page published to a website runs no scripts at all.
- **Safety net.** Even if a page fools a bot, it can't approve its own card, turn a switched-off action back on or read a saved password.

## Logging and activity

- **Chats.** Every action a bot takes leaves a line in the chat, such as "Added "Lunch" to your calendar, which the home shares" or "Sent the draft", and approval cards stay in the history with their answer.
- **Apps Activity.** Every change to a home's Apps records is recorded with who made it (a person, a bot, a script, a watch or a public visitor), where, and each value before and after. A change whose record fails isn't made. App creation and publishing are recorded too.
- **Scripts.** Each Apps script keeps its last 200 runs with time, calls, errors and log.

## What Mercbot doesn't claim

- No security certifications or third-party audits.
- No way to reach private company networks from chats' computers, and no published list of fixed outgoing addresses.
- No choice of model provider or processing region for a home.
- No admin view of members' private chats, and no export of activity to outside security tools.
- Bots' commands run on the same servers as Mercbot, inside gVisor, not on separate machines. On a server set up with `MERCBOT_SANDBOX_USER` (made by `scripts/setup-sandbox-user.sh`), gVisor runs as a separate Linux user with no access to Mercbot's settings, database password or keys, so even a program that got out of gVisor couldn't reach them; without it, gVisor runs as Mercbot's own user.

## Related pages

- [Security questions and answers](/help/security-questions)
- [Approvals, safety and privacy](/help/approvals-and-privacy)
- [Homes: Mercbot for families and businesses](/help/homes)
- [The vault: saved logins and secrets](/help/vault)
- [The bots' computer and connected accounts](/help/computer-and-apps)
- [Running your own copy of Mercbot](/help/own-copy)
- [Versions, activity and undoing changes](/help/apps-versions)
