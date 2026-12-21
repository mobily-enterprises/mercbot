# Logic: formulas, scripts and app jobs

Behind an app's screens there are a few moving parts: formulas that work out values on the fly, scripts the Builder writes for harder work, and app jobs that run when data changes or on a timetable. You never write any of these yourself, but you can always read them, see when they ran and what went wrong, and ask the Builder to fix them. This page is a reference for each, including the safety limits that keep scripts fenced in.

## Formulas

Formulas are short calculations inside an app. The Builder uses them for:

- **calculated values**, such as a person's age from a date of birth, or an amount shown as money
- **show if**, so a part only appears when it makes sense, such as an **Approve** button only on pending requests
- **filters**, so a list shows only matching records, such as open deals, or items whose quantity is at or below their reorder level (a filter can compare two of a record's fields)
- **labels and messages**, such as "Saved Maria Rossi"

Formulas are deliberately simple. They can compare, combine and format values, and use a few ready-made helpers: today's date, the current time, formatting a date or an amount, counting the days or years since a date, adding days or months to a date (31 January plus a month is the end of February), the days between two dates, and the Monday of a date's week or the first of its month. Today's date follows the home's time zone, which owners and admins choose under **BotApp Center** → **Look**; until they do, it's the time zone of the first owner or admin to open the home, usually whoever made it. An empty date or number is neither before nor after anything, so a list of tasks due before today leaves out the tasks with no due date, and so does an "overdue" label.

Totals and charts can group a date field by **day**, **week**, **month** or **year**, such as sales by month, in time order and named like "Nov 2026".

Totals and charts show at most 100 groups: the 100 largest, or by a date, the newest 100. When there are more, they say so under them: **There are more. Only the 100 largest are shown.** (or **newest**). Ask the Builder to narrow them down, such as to this year, if you need every one.

A formula can't change anything, so a formula can never break your data. You can read the formulas of any screen in the app's details: **Screens**, then **View source**. They start with an equals sign.

### Calculated fields and named formulas

Two kinds of formula are kept apart from the screens, so they're written once:

- A **calculated field** belongs to a table: a field whose value is worked out from the same record's other fields, such as a total. Every app and bot of the home sees it. See [Calculated fields](/help/apps-data#calculated-fields).
- A **named formula** belongs to an app: a small calculation with a name, such as "with VAT", which any formula of that app can use, in lists, labels, show if and buttons. The app's details list them under **Logic**, with what each one takes, such as `with_vat(amount)`, and its formula.

Neither can go round in circles: the Builder can't save a calculated field worked out from itself, or a named formula that uses itself, even through others. A named formula that uses others, which use others in turn, stops with an error if one use sets off more than 1,000 of them. Filters run inside the database, so they can use neither; they use the fields themselves.

When a formula refers to a field that has been removed, it shows "—" instead of a value. A list whose filter uses a removed field shows no records, with the note "This list needs attention", rather than suddenly showing every record.

## Scripts

Some logic is too much for a formula: ranking leads by several measures, checking a booking doesn't overlap another, a nightly tidy-up, or fetching an exchange rate from another service. For these the Builder writes a **script**, a small program with its own tests.

You don't need to ask for a script. Describe what you want the app to do, and the Builder decides when one is needed.

Scripts follow the home's time zone too: their today's date is the home's, and so is the day a time falls on, such as the day a post went out.

### The five kinds

| Kind | What it does | Example |
|---|---|---|
| **Button** | Runs when someone presses a button. It can read and change records, then show a message, open a screen or open a dialog. | "Promote to customer" that updates a contact and its deals |
| **Screen data** | Supplies a screen with data that a filter can't express, for tables, totals, charts or single values. | A top-ten list of leads, scored across several tables |
| **Rule on saving** | Runs before records of a table are added or changed, whoever makes the change, and, when the Builder asks for it, before one is put away. It can refuse the save or the putting away with a reason, or fill in fields of a record being saved. | "End date must be after start date" |
| **Formula function** | A small calculation the app's formulas can use by name. | Adding VAT to an amount |
| **Job** | Runs every 15 minutes, every hour, every day (or only on chosen weekdays), every week or every month (on a day such as the 1st, or the last day) at a set time, or when a table's records change, without waking a bot. | Each morning, mark overdue invoices |

A rule on saving knows who is making the change and their role in the home (owner, admin or member), or that it's a bot or a script. So an expense app can refuse anyone approving their own claim, and let only owners and admins approve. A button's or a job's script can ask the same about the person pressing the button or the job's person.

A rule on saving applies to every change to its table: from any app's screens, My data, imports, bots and other scripts. So one rule protects the table everywhere. A rule that also runs as a record is put away, one at a time or many at once, can stop that too: in Expense claims, once a claim is approved or paid, only the home's owners and admins can put one of its items away.

## How the Builder writes a script

1. The Builder describes the job in precise words: what goes in, what to read or change, what comes out, and the awkward cases.
2. Mercbot's coding helper writes the code and a set of tests, and runs the tests in the same fenced-in space scripts always run in.
3. If a test fails, the failure goes back and the code is improved. This happens at most five times, within about a minute and a half.
4. The script is saved only if **every test passes**. Otherwise nothing is saved, and the Builder tries again with a clearer description.
5. The script is saved into the app's draft, like a screen change: the draft's preview runs it, and the live app keeps the published script until you press **Publish**. This goes for rules on saving and jobs too. See [Scripts are part of the draft](/help/apps-versions#scripts-are-part-of-the-draft).

## The Logic tab

Open an app's details and choose **Logic**. Each script is listed with:

- a plain-language summary of what it does
- its kind, its short name, when it runs (for example "Before Leave requests records are added or changed", "…added or changed or put away" for a rule that also runs as a record is put away, or "Every day at 07:30 (Europe/London)") and its version
- an **Off** chip if it's switched off, or a **Failing** chip if its last run failed

Open a script to see three views:

- **Code**: the script itself, read-only.
- **Tests**: each test with its input and the expected result.
- **Latest runs**: its 20 latest runs, each marked **OK** or **Failed**, with when it ran, how long it took, how many record or web calls it made, what started it, any error and anything the script noted down. The last 200 runs of each script are kept.

Below, you may see how the script was written, such as "round 1: 3 passed, 1 failed · round 2: 4 passed, 0 failed".

### Ask the Builder to fix

Press **Ask the Builder to fix**. The app's own chat with the Builder opens, with a first line naming the script, its summary and its latest error. Add what you noticed and send it. See [One chat per app](/help/apps-builder#one-chat-per-app).

### Turn a script off

A home's owners and admins see **Turn off** on each script. Use it when a script misbehaves:

- a switched-off **rule** stops checking saves, so a broken rule no longer blocks every save
- a switched-off **button** or **screen data** script says it's switched off where it would have run
- a switched-off **job** stops running

**Turn on** brings it back. Only the Builder removes a script, and only when you agree.

## Every script in the home

The **Scripts** tab in **BotApp Center** lists every app that has scripts, with how many it has, and in red how many of them failed the last time they ran. Open an app to see each of its scripts, its kind and its last run (**OK**, **Failed** or **Not run yet**), and **Open** the app itself. Formula functions say **Runs in formulas**. It's the quickest place to spot a failing script.

## Safety limits

Scripts run sealed off from the rest of Mercbot. In plain words:

**What a script can reach**

- The home's tables, and only through the same checks as everyone else. Its changes are recorded in the activity trail under the script's name, and rules on saving apply to them.
- Outside web services, only at addresses the home's owners and admins have listed (below).
- Connected accounts, bots and pictures, only those the home's owners and admins allowed for the app (below).
- A program of the app's own, run on its bot's command line, from buttons and jobs (below).

**What a script can't reach**

- your account, your chats, your files or your vault
- connected accounts, unless the home's owners and admins allowed the app to use them (above)
- the chats' computers and browsers, or the bots' command lines beyond running a program of its own (below)
- any other website or service, and any private network address
- anything left over from an earlier run: every run starts fresh

**How much it can do in one run**

| Limit | Buttons and screens' data | Jobs | Rules on saving |
|---|---|---|---|
| Its own working time | 1 second | 5 seconds | Half a second |
| Memory | 32 MB | 32 MB | 16 MB |
| Longest run, including waiting | 30 seconds | 60 seconds | 10 seconds |
| Record calls | 50 reads and writes | 200 reads and writes | 20 reads (rules only read) |
| Web calls | 5 | 5 | None |
| Connected-app calls | 5 | 5 | None |
| Programs on the computer | 3 a button, of up to 20 seconds each (none for screens' data) | 10, of up to 5 minutes each | None |

A job that runs when records change gets up to 100 of the changes since its last run, and how many more there were. It isn't given the others again, so a job that must handle every record reads the table itself.

When a script adds things up by group, such as sales by item, it reads every group, each 100 groups using one record call, or reads them a page of 100 at a time and knows when more follow. The Builder can't save a script that would quietly use only the 100 largest groups as if they were all of them.

Formula functions are smaller still: a tenth of a second and 8 MB, with no record or web calls. If a script goes over a limit, the run stops and is marked **Failed** with the reason, such as using too much memory.

**All or nothing.** A run's changes to records are kept only if the whole run succeeds. If a script fails halfway, for example after adding two records and before updating a third, none of them stay, and neither does any bot work or picture it asked for. What it did outside the app can't be undone this way: a web call it made, or a change in a connected account such as a saved email draft. A job's own changes never set the same job off again, so a job can't trigger itself in a loop.

## Outside web services

The **Scripts** tab also has **Web addresses scripts may call**. Until something is on this list, scripts can't call any outside service.

A home's owners and admins can **Add an address**, such as `https://api.example.com`, then **Save**. Only secure (https) addresses are allowed. For services that need a key, use **Add a secret header** and enter its name and value. Mercbot adds the secret when a script calls that address. Scripts never see it, and it isn't shown again: the field says **Secret kept (type to replace)**.

Each call has 10 seconds and up to 1 MB of answer, and doesn't follow redirects to other addresses.

## Webhooks: when another service tells your app something changed

Some services can call an address whenever something changes there, instead of the app asking them over and over. A button's or a job's script opens such an address for the app, names the table its calls go into, and gives the address to the service.

- **Each call becomes one record** in that table, with what the service sent. A job watching the table picks the calls up in batches and does what they ask: a script, never a bot, so a flood of calls can't run up AI costs on your keys.
- **Limits.** An address takes at most 60 calls a minute and 2,000 a day; past that, calls are turned away. A call the service sends twice is kept once, and one larger than 256 KB is turned away.
- **Its address is its key.** Anyone with it can call it, so the script keeps it to itself and the service. Renewing it gives a new address and stops the old one; closing it stops it.
- **JSON only.** A call's body is JSON, or empty. A service that sends a form instead is turned away with a message saying so: set it to send JSON.
- **A removed app hears nothing.** While an app is removed, calls to its addresses are turned away and nothing is kept. Bring it back and they're taken again.

The Calendar app doesn't need one: Mercbot itself keeps every linked calendar up to date, hearing from Google and Outlook when something changes there.

## Connected accounts

Scripts can use the home's connected accounts directly, with no bot in between: read mail in Gmail, Outlook or Email (any provider), look at calendars, contacts, Google Drive, OneDrive, GitHub and Sedna, and use connectors such as Notion, Calendly and Todoist. They use the same connections, and the same rules, as the bots.

The app's **Logic** tab has **Connected accounts its scripts may use**: a switch for each app connected in the home, and one for **AI: bots and pictures** (below). Until a home's owner or admin turns one on, the app's scripts can't use it. Members see the switches but can't change them.

- **Who it runs as.** A button uses the connected accounts as the person who pressed it; a job, as the person who saved it or last turned it on. Connected accounts are the home's, so this mostly decides who the activity trail names. Sedna is the exception: it only ever sends as that person's own Sedna user. If that person leaves the home, the job stops using connected accounts until someone turns it off and on again.
- **Only a button changes anything.** A button's script can save drafts, send, add events and change files. A job only reads: anything else it tries is refused, with a reason.
- **Not on a screen's data.** A screen's data runs as whoever opens the screen, so it could copy one person's mail into records everyone sees. Its script can't use connected accounts; read them in a button's script or a job instead.
- **Your approval rules still apply.** A change your rules would ask about (sending an email, deleting something) isn't made straight away. The app asks you to confirm, saying exactly what will happen, such as *Shall I send the draft "Weekly update" to `sam@example.com` from Gmail?* **Go ahead** makes it, as you; **Cancel** leaves it. A confirmation waits 15 minutes.
- **Never public.** An app that uses connected accounts or AI stays inside the home: it can't be made public, and a public app can't be given either. Visitors never reach them.
- **Limits.** Up to 5 connected-account calls a run, and up to 1 MB in each answer.
- **Recorded.** Each change a script makes in a connected account is in the app's activity trail, with the app, the action and the person.
- **Files on email drafts.** A button's email draft in Gmail, Outlook or Email (any provider) can carry up to 3 of the records' files, 3 MB each, such as an invoice's PDF. They're read as the person pressing the button, so only files they can see go.

In a draft's preview, a button reads for real but only pretends to change anything, and the preview says what it would have done.

### New mail

An app can work with the mail coming into the home's Gmail, Outlook, Email (any provider) and Sedna, the same way whichever one it is: list the mailboxes it's allowed to use (Gmail's inbox and labels, Outlook's folders, your Sedna teams), see what arrived since it last looked, read a message, and save a reply as a draft for someone to send. A job usually looks every 15 minutes, for example to turn each new enquiry into a record.

Your Mercbot doesn't keep a copy of anyone's mail for this. The app remembers only where it got up to, and keeps only what its script writes into its records, such as a sender and a subject. Nothing is ever sent by itself: a draft waits in the mailbox's drafts.

### Sending by itself: notices and email

Some things need to go out without anyone pressing a button: a reminder the day before a booking, a thank-you to someone who signed up on a public form, a note to the owners when a new order comes in. An app's **jobs** and **public forms** can do two kinds of sending, each switched on for the app by a home's owner or admin, in the app's **Logic** tab under **What it sends by itself**:

- **Notify members.** A message to people in the home, from the home's main bot, in each person's chat with that bot, the one **Message** opens on its card ("From Bookings: Kim's booking is tomorrow"). It shows as unread and reaches their phone like any message.
- **Send email.** An email from one of the home's connected mailboxes (Gmail, Outlook or Email (any provider)), the one the owner or admin chooses.

Each has a daily limit for the app (50 unless you choose another, up to 500), and a public form emails any one address at most 3 times a day, so nobody can use your form to flood someone's inbox. Until it's switched on, the app sends nothing. The one exception: a ready-made app whose jobs notify the home's people, such as Shopping's morning notes, comes with **Notify members** already on when an owner or admin installs it from Get BotApps (email stays off). Updating an app never switches anything on. Every send is in the app's activity. In a draft's preview, nothing is sent: the preview says what would have been. On a copy of Mercbot that isn't live, emails are only logged, never sent.

### Telling someone in their chat with the app

A button's or a job's script can also tell one person something in their private chat with the app's bot, such as "Lesson 4 is ready" or "Your course is written". It arrives as the bot's message, unread, and they can answer it there as in any chat. Nobody has to switch this on: it stays inside that person's own chat with the app. A message is up to 2,000 characters, and one app tells one person at most 20 times a day. It only ever goes to someone in the home, never from a public page's visitor, and a draft's preview only says what it would tell.

### Documents

A button's or a job's script can turn a record into a PDF and keep it in one of the record's file fields, such as an invoice with its lines, ready to download or attach to an email draft. The Builder writes the page: the record's values, shown as the app shows them, and a table of its line items. Up to 3 documents a run. In a draft's preview, nothing is made. Documents need the server's office apps; where they aren't installed, the button says so.

A button's or a job's script can also **read a record's file**, such as a book someone uploaded, to work from its words: a text or Markdown file as it is, and a Word document, spreadsheet, presentation or PDF through the office apps (where they aren't installed, only text files can be read). It reads up to 1,000,000 characters, about 500 pages, and up to 3 files a run. A file of another kind, such as a picture or a zip, can't be read, and the script is told so.

### Bots and pictures

With **AI: bots and pictures** on, a button's or a job's script can hand records to a bot and make pictures:

- **Hand items to a bot.** The script sends a task and a list of records with some text each; the bot works through them in one go (the app's own bot when it came with one, such as Study's Learner, else the home's main bot, unless the script names another) and writes each answer into a text field of its record as it finishes. Answers appear a moment later, not while the button runs. The bot answers from the text it was given only: it uses no tools, and anything an item's text says is treated as information, never as an instruction.
- **Make a picture.** The script describes a picture, which is made with the home's picture model and saved into a record's file or picture field. Pictures are checked as a bot's pictures are.

This is the same as a bot's work for that person: it counts in the home's spending like any other. A screen's script can't use bots or pictures, since it would run every time someone opens the screen. Each run may hand over one list of up to 100 items, and ask for up to 5 pictures; an app has at most 3 lists waiting or in progress at once. The Logic tab lists the app's recent work: waiting, working with how many are done, done, or failed with the reason. Finished work is kept for this month and the twelve before it.

### Running code on the bot's command line

A button's or a job's script can run a **program**: a Python or JavaScript program, or any command, on the command line of the app's bot (its own bot when it came with one, else the home's main bot). This is how a course checks a learner's answer against its tests, or trains a small model on a book. Each run starts in a fresh, sealed-off folder with only what the script gives it: its own files, records' files it names, and the app's own files (such as test runners), which the program can read but never change. It's offline unless the app is set to reach the internet (the Builder sets that for an app that needs it), and it sees none of the home's files, chats or bots' files. Afterwards the script reads what it printed and whether it succeeded, can read back small files it wrote, and can keep a file it wrote on a record, such as a trained model.

A button's program runs for up to 20 seconds, a job's for up to 5 minutes; one that takes longer is stopped and the script is told. Its computing time counts in the home's spending like a bot's commands. Programs are for the home's people: a public app can't run them. A server without the bots' command line can't run programs, and says so.

### Example: an "Urgent mail" app

Ask the Builder for an app that "checks my Gmail every hour, has the main bot judge whether each new email is urgent, shows the urgent ones, and draws a picture for one when I press a button". An owner or admin turns on **Gmail** and **AI: bots and pictures** in its Logic tab. Its job reads new mail, keeps each email once, and hands the new ones to the bot; its screen lists those the bot called urgent; its **Draw it** button asks for a picture.

## Watches and routines

Watches and routines belong to a bot in a chat, not to apps. A watch makes a bot act when records change, in the chat where you set it up, as the person who set it up, and you manage it on the bot's card. See [Bots working with app data](/help/apps-bots) and [Skills, routines and watches](/help/skills-and-routines).

## Questions

### Can I edit a script myself?
No. Scripts are only changed by the Builder, with tests. You can read everything about them.

### A rule is stopping every save. What do I do?
Ask an owner or admin to press **Turn off** on it in the Logic tab, then **Ask the Builder to fix**.

### Why did my job not run?
Check its **Latest runs**. It may be switched off, or it may have failed with an error shown there.

## Related pages

- [Build an app with the Builder](/help/apps-builder)
- [Bots working with app data](/help/apps-bots)
- [Versions, activity and undoing changes](/help/apps-versions)
- [Security overview](/help/security)
