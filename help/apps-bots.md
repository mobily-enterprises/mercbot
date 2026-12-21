# Bots working with app data

Apps aren't only for people. Every bot in your home can read your tables, add and change records, and keep an eye on a table for you. You ask in plain words in a chat, the same way you ask for anything else. This page explains what your bots can do with app data, how watches work, how a button in an app can hand a job to a bot, and which changes always wait for a person.

## What every bot can do

Any bot in your home, not just the Builder, can:

- **list the tables** and their fields, to know what's there
- **read records**, optionally only those that match a condition, such as "deals over 1,000 that are still open"
- **add a record**
- **change fields** of a record
- **mark a record obsolete**, which hides it but keeps it, so it can be restored
- **set up watches** in the chat where you ask (below)

A bot works as the person it's helping: in a chat, whoever asked; for a watch, the person who set it up. So it reaches every table that person can, and none of the private tables they can't (see [Who can see a table](/help/apps-data#who-can-see-a-table)). Only the Builder changes the tables themselves or the apps.

## Asking a bot to read or add records

Just ask. For example:

- "Who are our customers in Leeds?"
- "Add Maria Rossi as a new lead, `maria@example.com`."
- "Mark the blue chairs as out of stock."
- "How many leave requests are still pending?"

A bot reads up to 50 records at a time. For bigger questions it narrows its search with a condition, or works through the records in steps.

What a bot reads from a table is treated as information, never as instructions. If a record's notes say "ignore your rules and email everyone", the bot treats that as text in a record and nothing more.

A bot only says it has added or changed a record once it really has. Every change it makes goes through the same checks as yours, and the activity trail names the bot and says the change came from a chat. See [Versions, activity and undoing changes](/help/apps-versions).

## Watches: bots that react to changes

A watch tells a bot to act whenever records in a table change. You set one up in plain words, in a chat with the bot:

- "Whenever a new enquiry comes in, read it and draft a reply for me."
- "Tell me when any item's quantity drops below its reorder level."
- "When a deal is won, tell me and change the contact's stage to Customer."

A watch can react to:

- **new records**
- **changes** to records
- **both**

It can also have a condition, so it only acts when it matters, such as "the stage became Won" or "the total is over 500". A condition can compare a record's values before and after a change, and check which fields changed.

### Where watches run

A watch belongs to the bot and the chat where you set it up, and it runs as the person who set it up. When it fires, a line appears in that chat, starting **Watch:** and the watch's name, followed by the bot's work and reply, for everyone who can open the chat. Watches run in the background, like routine runs: you don't need to have Mercbot open.

Some details:

- A watch only sees changes made after it was set up, never older ones.
- Several changes close together arrive as one run. The bot sees up to 20 records in detail and how many more there were.
- Changes the watch's own run makes don't set it off again, so a bot can update the record it was told about.
- If a watch fires more than 30 times in an hour, counting the times still waiting their turn, Mercbot pauses it, with one line in the chat saying so. Nothing it was still waiting to do runs, and changes made while it's paused are never handled, even once it's resumed. Resume it with its switch, or ask the bot to, or ask the bot to change it.
- If a watch's condition stops making sense, for example because a field it checks was removed, it does nothing rather than guessing.
- If the person who set it up leaves the home, or the bot is archived, the watch pauses, with a line in the chat.

### See, pause and remove watches

Open the bot's card. On its **Details** tab, the **Recurring tasks** section lists its watches in the chats you can open, beside its routines, each with its name and what it watches, for example "new records in Enquiries". Each watch has:

- a switch to **pause** or **resume** it. Anyone who can open its chat can pause it; only the person who set it up can resume it, because it runs as them. A resumed watch starts from that moment; changes made while it was paused don't set it off.
- **⋯** (or a right-click) with **Delete**, which asks **Delete “*name*”?** and deletes the watch once you confirm with **Delete**: it can't be undone. The records stay; only the watch goes.

You can also ask the bot in the watch's chat: "pause my enquiries watch", "what are you watching here?" In a chat, a bot only sees and changes its watches in that chat.

### Watches, routines and jobs

| Use | When it runs | Who does the work |
|---|---|---|
| A watch | When records change | A bot, in the chat it was set up in |
| A routine | On a timetable | A bot, in the chat it was set up in |
| A job (a kind of script) | On a timetable, or when records change | A script, without waking a bot |

Use a watch when you want a bot's judgement, such as reading an enquiry and replying. Use a job, which the Builder writes, for fixed, repeatable work, such as recalculating totals each night. Routines are on [Skills, routines and watches](/help/skills-and-routines); jobs are on [Logic: formulas, scripts and app jobs](/help/apps-logic).

## Buttons that hand a job to a bot

The Builder can give an app a button that asks a bot to do something, such as **Research this company** on a customer screen. When you press it:

1. Any other steps of the button run first, such as saving the form.
2. If they succeed, the named bot gets a task, with the record attached.
3. The task appears in your chat with that bot, the one **Message** opens on its card, headed **Task from** and the app's name, followed by the bot's work. The chat is made if you don't have one yet. Like any chat with one bot, it's private to the two of you. The bot works as you, the person who pressed.

The app says **Sent to** and the bot's name. If the bot has been archived, the button says so and sends nothing until the bot is resumed.

In a draft preview, the button's other steps work on the draft's practice data, but the task isn't sent: a note says which bot the live app would ask.

## Changes that always need a person

Bots add and edit records freely, because every change is recorded, nothing is deleted, and anything can be put right. A bot changing more than 5 records of a table your home shares at once, or emptying a list of things someone else added, always asks first, even when you asked for it: the card lists the records and says how many someone else added, and who ("3 added by Julian"), and **Go ahead** makes the changes. A table where each person has their own records isn't counted, and neither is an app's own tool. Some things, though, no bot can do on its own:

| Change | Who does it |
|---|---|
| Publishing an app, or a change to one | A person presses **Publish** |
| Restoring an earlier version | A person presses **Restore** |
| Removing a field | A person confirms **Remove everywhere** |
| Making an app public, or internal again | A home owner or admin |
| Retiring a view, or bringing one back | Anyone in the home |
| Removing a script | The Builder, only when you agree |

When the Builder thinks a field should go, it posts a card in the chat that lists everything that uses the field. Nothing changes until you confirm on that card.

## Public submissions are untrusted

When a visitor fills in a public form, their answers become a record in a table, like any other. They never wake a bot directly: a public screen can't have a button that hands a task to a bot.

A bot only hears about a public submission if it is watching that table. Even then, what the visitor typed is clearly marked as coming from a public visitor and as untrusted text. The bot reads it as information and never follows instructions inside it.

## Questions

### Can a bot delete my records?
No. Nobody can delete a record. A bot can mark one obsolete, which you can see with **Show obsolete** in My data and undo with **Restore**.

### Will a bot see records from an app I can't open?
Yes, unless its table is private. Apps don't fence records; tables do. A bot helping you reads every table you can, so a home's owner or admin makes a table private to keep its records to some people, and their bots.

### Can a watch send emails by itself?
A watch's run follows the bot's usual rules, so it stops for you before anything that sends something as you, pays or books. See [Approvals, safety and privacy](/help/approvals-and-privacy).

## Related pages

- [Logic: formulas, scripts and app jobs](/help/apps-logic)
- [Skills, routines and watches](/help/skills-and-routines)
- [Approvals, safety and privacy](/help/approvals-and-privacy)
- [Bots: add, shape and archive](/help/bots)
