# Blueprint

Mercbot is personal AI agents ("bots") that do real work for one person, as that
person's own copy on their own computer (D-81). Its technical direction is in
`docs/architecture.md`, and its decisions, which code cites as D-numbers, are in
`docs/decisions.md`.

The page shows an accessible loading shell before JavaScript initializes, with a
Reload link and an explanation if application initialization fails.

A failure says what didn't happen. A refusal gives the server's own reason; a
failure Mercbot didn't expect says it went wrong on Mercbot's side, with a short
reference (such as Ref A7K2) that the server's log names with the real cause, and
a page's own uncaught errors are sent to the server and logged the same way
(D-312).

## Opening Mercbot

A copy has one person and no sign-in, registration or sign-out. It listens only
on the computer's own loopback address and opens with its secret key
(`mercbot open`), as Jupyter does; anything that comes without the key is
refused. A person's own things (profile, preferences, avatar, their homes and
notification choices) are on Your account; Settings holds the home's.

## First run

The first time the person opens Mercbot, before anything else, they say their name and
where they are (their country, pre-chosen from the browser, with the currency they usually pay in beneath it, ready
to keep or change), and make their first home: its address (the slug in every link to it, said in bold to be for good, since it
can never change) and its name, which they can rename later. Then they see three intro
slides, then a short transition, then their first bot (named Mercbot, Mercbot's own orange cloud) runs a scripted
onboarding conversation: a greeting by first name, a choice of the bot's name,
a rename that shows everywhere at once, the home's general tone (its owner's choice of
five, Neutral by default), an explanation of how it works and a
suggestion to connect an account, with a single later reminder. Onboarding runs once
and its messages stay as ordinary history. Once it has said all it says, the apps
tour walks the person over their real screens, once: what an app is, BotApp
Center and the Builder, opening Calendar and the bar of open apps, asking Planner
inside it, a suggested message they send from a chat that adds an event to
Calendar, and closing it. Each step waits for them to do it, any step can be
skipped, and it can be taken again from Help; people who were here before it
came are asked first whether to take it.

Every bot leans on the person's country: local sources, units, prices, laws, holidays and spelling first, unless they
ask otherwise. Anyone without a country yet (in a copy with invitations, someone who joined a home by one) is
asked where they are before anything else, with no way past but answering. The person changes their country and their
currency in Your account, and Mercbot changes the country when asked, with Undo.

## Homes

Everything in Mercbot lives in a home: its people and bots, their chats, files and
computers. The person makes a first home the first time they open Mercbot, can create
more (each asks its address, which never changes, and its name), and switches between them from the top of the sidebar. A home has one person, its
owner; nobody is invited in. A copy built on Mercbot that serves many people can
add invitations, roles and removals, and the rest of Mercbot already works for a
home with several people; there Settings lists to a member only the sections a member uses. A home's bots are its members exactly as its people are,
listed in the sidebar beside them; a bot differs in what it knows, and it is not a
sign-in account and holds no permission: approvals, settings and membership stay with
people, and a card is answered only by the person whose message started the work.
Everything happens in chats, which hold any of the home's people and bots: rooms, Public
or Private, that start with their maker and that people and bots are invited into, and
each person's private chats with one bot or one other person, which nothing else reads.
Every room made with New room is Public, opened by everyone in the home now and later, and opening
it joins it (D-125); whoever starts a room can choose Private instead, which only its members
open, and a chat never changes kind. A room a bot proposes on a card (D-122) is Private unless it proposes
Public, and the card says which before the person says yes. One rule decides what a bot may use: in a chat, only what everyone who
can open that chat can also open, whether or not they have looked. What a bot makes in
a chat (files, pages, notes, routines, watches) belongs to that chat; putting it where
more people can open it takes a person's yes. Each chat has one computer, run by
the chat's leader bot (the first bot in it, or the one chosen; the next leads when it
goes), and only the leader runs routines there; other bots ask it with a mention.
Everyone who can open the chat can watch the computer, take it over and hand it back,
and use what is signed in on it, which the bot says in one line when it signs in. The person in control can paste
text into it: into its browser exactly, up to 20,000 characters; into another window typed, plain characters only, up
to 5,000; and the chat says how many characters, never what. A person has one computer open at a time, and can shrink it to a small live picture
beside the chat while they carry on. Anyone who can open the chat turns its computer on and off, unless someone else
is using it, and it's always plain whether it's off, starting or on; once a person turns it off, nothing wakes it by
itself until someone turns it on or its bot works on it. Every view of a chat's computer is the same live picture, so
making it big or small never reconnects or goes black. While a computer starts, its live view shows each real step and the time since
it began, says when it's a cold start and about how long that usually takes (measured from recent starts), and when
it's taking longer than usual offers Retry and Report a problem. Every home has one chat that holds everyone in it, its
default room, named after the home, pinned first for each of them, and nobody leaves it. An archived bot is a member
who has left: it stays in its chats, greyed, never answers, its routines and watches
pause, and its maker or an owner or admin can resume it.
Connected accounts belong to the home they are connected in (a family
calendar, a team inbox, a person's Gmail): everyone in it, and their bots, use
them in any chat, and the person who added one and the home's owners and admins
change it. A bot sees sign-in codes and links only in mailboxes the person
asking connected, and someone who leaves a home takes the accounts they added there.
Removing an account, or deleting the account of the person who added it, asks its
provider to withdraw Mercbot's access where the provider offers that, and asks
Google again for up to a week if it doesn't answer.
The AI behind the bots runs on the copy's own provider keys, one for each of
Mercbot's three kinds of AI (D-72). There are no plans: what the bots use (their
AI, pictures, a computer's time awake and commands) is counted for its home,
person and bot, with what each AI call cost as its provider reported it (a computer's time
and commands cost nothing, D-206), and Settings → Spending shows it by kind and
bot (and person, to owners and admins); no bot shows a price beside it (D-73). Mercbot keeps
no price list: a cost no provider reported is shown as unknown, never as nothing (D-272). Spending is only reported:
nothing is ever paused or refused because of it. Every home's bots start their requests
to the AI the same way, so a provider's prompt cache serves one home's bots from
another's; a copy that serves many homes can keep that start warm with a tiny call every
few minutes, its own work rather than any home's, which is off unless the copy turns it on (D-274).

## Mercbot as an app

Mercbot installs from its own address on a phone, a tablet or a computer, with no
app store: it then opens from its own icon in a window of its own, with quick
actions for a new chat, recurring tasks and files, and says so when there's no
connection. On a phone it is offered once; on an iPhone or iPad it shows how to
add it to the Home Screen. It can tell the person on each device they allow, while
Mercbot is closed, when a routine or watch has results, when a bot is waiting for
them, and about their private chats and mentions: only if they haven't read the
chat a few seconds later, never about a muted chat, as kinds, quiet hours and
showing a message's text are set in Your account. While notifications are off on a device,
Mercbot asks for that permission as soon as it opens (once a visit), then a bar reminds
the person until they're on or the person says not to remind them on that device
(D-133, amended 29 November). Installed on Android or a computer, other
apps can share photos, files and links into a chat of the person's choosing.

## Bots and chat

A home has a tone, how its bots sound in chats (D-276): Serious, Serious but balanced, Neutral (the
default), Slightly playful or Very playful, chosen by its owners in the welcome chat or Settings; each bot
follows it unless an owner gives it its own. A tone shapes chat replies only: what a bot writes that is
kept or sent (app records, files, pages, emails, drafts, cards) stays plain unless the person asks for a
style, and a chat inside an app is never more playful than Neutral.

An open home is the Mercbot shell: a dense, resizable sidebar (or compact rail)
with pinned chats, then Rooms (the person's own, grouped into their sections and
sorted by latest activity, then the public rooms they aren't in, faded, which opening joins; a room's header has an
obvious Leave room), People and
Bots, each section folding away and each with its + — with unread and mention marks,
drafts, right-click menus and drag and drop; and the
chat with a header showing its members and whether it is Public or Private, a
composer that says who can read it, and its details. Chats persist. Anything
the person types gets a reply from the chat's bots: a status line
says, on every page of everyone in the chat, the step the bot is on ("Opening
facebook.com…"), then the whole reply arrives as rich text. People can react,
reply to and copy messages, attach files (with + or by dropping them on the chat), quote selected text, and find text in
a chat. Bots make and edit documents, spreadsheets, presentations and PDFs with
office apps that run out of sight; each file they save arrives as a card in the
chat that opens a viewer with a download. Bots draw pictures at the size and shape
they're for: a poster or print large and portrait, an everyday picture smaller, and a
size or shape the person names wins; they edit and combine pictures the person gives,
and write short words, such as a poster's title, readably into them (D-273). Bots also write pages (an invitation,
a plan, a guide) that open in place of the chat; the person can publish a
page to their own website, a folder a web server already serves or
S3-compatible storage, set up once in Settings → Website, which shows the page without its scripts. What a bot saves in a chat is in that
chat's folder; the bot's own folder and the home's folder hold what is meant to reach further. Each bot has its own expressive avatar. People add more bots with Add bots: they describe what they need and check the bots Mercbot suggests, or choose one bot, with a name, shape and colour, or a ready-made set; new
bots appear under Bots, and each greets the person in their chat with it and asks what to help with first. Connect accounts, the sidebar's one entry for outside services and skills, lists the accounts Mercbot
can connect by category, with search;
people can add or remove them and see which still need signing in, and manage
their own skills. A bot's card (the details of a person's chat with it)
lets people rename a
bot, read the template it follows (one of Mercbot's templates or the home's own, shown as a tag beside its
name everywhere) and change it, write its additions, the rules for that bot alone on top of its template
(its maker and the home's owners and admins; a bot also changes its additions when asked, on a card the
person approves), and give it Knowledge. A bot keeps what it learns that lasts (a preference, a setup answer, a
correction) in its own notes, never in a file: a public room's notes are known in all its chats, a private chat's in that
chat and in other private chats whose people were all in it, never in a public room, and a note made from what was said
in other chats is known only where each of those chats could be read too, so taking someone out of a room hides from them
the notes made from it; a bot never hints that something is kept from anyone in a chat. Its card shows the notes of the
chats the person can open, and its maker and the home's owners and admins remove one. A chat's details list its members, its files
and its recurring tasks, which people pause, resume, edit or delete there, the same way as on a bot's card and in
Settings, with a link to the full list.
People ask a bot in plain words to do something on a schedule; it sets up a
routine, says when it will run with the time zone, and then runs it on its own
while they are away, posting the result in the chat and marking it unread. A routine runs as the person
who asked for it. Settings lists everything a home does by itself in one place, every routine and watch in the
chats a person can open and every app's job, with when each runs and what each cost in the last 30 days, as far as
that person may see what was spent. Opening a chat shows a "new" divider above what arrived since the last visit.
People can teach a bot a task by recording themselves doing it on the bot's
computer; the bot saves the steps as the person's own skill, which a bot uses only in a Private
chat whose only person is them.
A chat can hold several bots and people: with one person in it, every bot answers in
turn (or only the ones mentioned with @); with several people, a bot answers when it is
named, mentioned, replied to or asked with @everyone, and every bot answers a message
that says "bots" and calls none of them; when the chat lets bots join
in (on unless its maker or an admin switches it off), every other bot reads each
message too and replies when it has something useful to say, such as an answer to a
question it asked or to a question put to the bots in general, and otherwise stays quiet; and bots can answer each other. In a chat with two
or more bots, a person can have them discuss a question, a round at a time on a card
that says first what it may cost and never spends more (or, where the copy knows no
price, that this isn't known), with each round, the wrap-up
and Stop on the person's press. Bots ask each other for work on a brief, and the answer
comes back to the chat that asked.
However long a chat gets, a bot keeps its thread: in the background it keeps a
summary of the older part (what was asked and decided, facts, what it did and
promised, what's still open) and reads everything since word for word.
A search palette (Ctrl+K) finds chats, bots, apps, settings, routines and
messages. The account menu shows this month's spending and offers Your account,
Settings, help and an About box.
People can dictate into the message box and hold voice conversations with a bot,
which listens, replies aloud and leaves the conversation in the chat.
Mercbot runs as a standard Node application on PostgreSQL and can run as several
servers behind a proxy (D-15). Global keyboard
shortcuts and a shortcuts sheet are available; features not built yet open
placeholders.

Amazing mode is a second, much simpler way to show the same home (D-322), which each person chooses on each device
and can switch away from and back at any time. Mercbot, the home's main bot, stands big above his chat, which is home,
and takes the person to the places they want: each room drawn as a place, with who is in it standing there, and a
chat between two people as a quiet corner he stays out of. Every chat with a bot shows its computer, small, as the
computer's switch, and Mark all seen clears every waiting room at once. Tapping drawn things is the main way to act, and each
thing means the same everywhere; the first tap names it and offers what it does, the second does it. Tapping Mercbot
opens his one menu. Forms and screens open as cards in the chat, and Back always closes the topmost thing first. Left
alone, he falls asleep and closes his eyes, and wakes when touched (D-331, D-333). In either mode, asked in words,
Mercbot changes what the person may change in the app, with Undo, or brings a card for them to press for anything
that can't be undone; takes them somewhere or opens a card, each said in a line only that person sees; finds the help page that answers them; and suggests bots
they can add, which only their own tap adds (D-332).

## Apps

Each home has Apps: small apps its bots build on the home's own data, such as a
contacts list, a stock tracker or a sales pipeline. One bot is the home's
Builder: people ask it for an app or a change, it prepares a draft, and a person
previews it and publishes it. The Builder looks the part: at rest its face is
thinking, eyes up to one side under a raised brow. Apps open from the sidebar's Apps section, which shows
everyone in the home its apps, the ones its owners and admins pinned for the home first, and changes as soon as anyone
adds, publishes, renames or removes one, in their own frame with their own screens, lists, forms, totals and
dialogs, and stay open while people chat: beside the chats on a computer, a tab each, or over them on a phone with a
bar to switch between them; any app can also take a browser window of its own or the whole page. An app's screens look
and work like a well-made phone and computer app: the Builder makes them from ready parts for each job (a switch to
turn something on or off, a box that shows a value and saves it, a choice of a few, a question before something is
put away) and the platform draws each the same good way. Every bot can read and add to the same data from chat. Each
home has one currency its apps' money shows in, its owner's own to start with, which its owners and admins change
beside its time zone; nothing is converted.

Bots keep their records in the home's tables, never in spreadsheets unless a
person asks for one. Every home builds on a small set of shared tables
(organisations, contacts, departments, to-do lists and to-dos, places, events,
graphics and deals). A bot adds one the first time it needs it, saying so in a
line, and asks before adding a field or a one-to-one extension, a table that
holds more about each record of another, such as a contact's sales details.
Nobody makes a second table for what a shared one is for, and bot templates
declare the tables they keep. Every home starts with three apps on them, Contacts,
To-dos and Calendar (with its bot Planner, a working sample of what an app is),
and the CRM template builds on Contacts. Fields can hold a person in
the home, tags, a web address, long notes, a date and time, and files and
pictures. A record's files live in the home's Database files, which anyone can
open and copy from but nobody can move, rename or delete. Each table shows what
it links to, what links to it and what extends it, and each record shows its
related records. The Apps area
also shows the home's tables as spreadsheets, which can be exported to CSV or
Excel and filled from a CSV or Excel file (all rows or none), and an activity
feed of every change: who made it, where, and what each value was before and after. Nothing a
person or bot does deletes a record: records are marked obsolete and can come back. Records go for good only with
their home, and a calendar's or address book's copies with the connected account they came from. Renaming a field
changes it everywhere; removing one shows first what it affects, keeps its data,
and updates every app in one go. Earlier versions of an app can be restored.
An app's screen the person goes Back or Up to comes back as they left it (what they picked, searched or chose), its records read again, so what changed meanwhile shows.
Any bot can also make a view at once, with no publishing: live figures from the
home's tables, such as a list, a total or a chart, that stay up to date while
open. Every view is the whole home's from the moment it's saved, whichever chat
asked for it. An app can show a view two ways: shared, so one change reaches every
app using it, or as its own copy, which asks whether to update when the original
changes. Pages stay for written content.
Apps can show charts, and their buttons can hand a task to a bot, which works on
it in its chat. Any bot can be asked to watch a table and act by itself when
records are added or change. An app can have rules about what people from outside
the home may read, add or edit: Mercbot keeps those rules and holds every
visitor's request to them, and a copy built on Mercbot that serves visitors can
make the app public at its own address.

Everyone in a home sees every app and view and changes every table, unless its
owners or admins keep a table to some people (D-138), and public apps, where they are served, are the only way in from outside. A home picks how its apps look (colour,
light or dark, font, corners, spacing, logo), and each app can change its colour
and spacing. Beyond that, the Builder can give any app a completely different
look of its own, with its own style sheet, without ever touching Mercbot around
it. Ready-made apps (60 of them, such as CRM, Stock, Leave requests, Hiring pipeline,
Contact form and Appointments) install published and ready to use, and offer to be pinned.
Owners and admins can propose one of their apps, new or an improved ready-made one, to
Mercbot's ready-made apps, with what it is or what changed; only its design is sent, never
records, and the person sees the link to their proposal.

When an app needs logic that formulas can't express, the Builder writes a script
with its tests, without being asked to: a button that does a job, data worked out
for a screen (a ranking, a summary across tables), a rule checked before every
save wherever the change comes from, a function the app's formulas use, or a job
that runs every hour, day or week or when records change. Scripts run sealed off
with strict limits, change records only through the same checked, audited path as
everything else, and reach outside web services only at addresses the home's
owners allow, whose secret keys scripts never see. People read each script, its
tests and its recent runs in the app's Logic tab, and every script of the home in
the Apps Scripts tab.

Pages open directly on useful content and actions without introductory title
blocks.
