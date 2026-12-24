# Approvals, safety and privacy

Your bots work in your accounts and on the web for you, so Mercbot keeps you in charge. Bots do the safe parts of a job on their own, then stop and ask before anything that sends, pays, deletes, shares or invites. This page covers setting limits in your request, approval cards, your own rules and switches, keeping passwords and card numbers out of the chat, what sharing in a home does and doesn't protect, and how to take access and data away again.

## Set limits in your request

The simplest control is the request itself. Bots follow what you say about how far to go, so say it:

- "Draft a reply, don't send it."
- "Find three hotels under £150 a night and let me choose."
- "Only look in my work inbox."
- "Check the calendar, but don't invite anyone."

Asking a bot for a task gives it permission to do the safe parts without checking with you: searching, reading, browsing, comparing, filling a basket and filling in forms. It stops before a step that pays, orders, books, sends something as you, cancels, posts or invites other people. It also stops when a detail that changes the meaning is unclear, and asks you one question at a time.

A few habits are built in:

- **A budget is a limit, never permission.** A bot doesn't spend up to your budget just because you named one.
- **You choose.** When there's a choice to make, a bot shortlists three to five real options with the facts that matter (price with fees, times, rules) and lets you pick. It doesn't swap to a different product, place or flight on its own.
- **Totals are read back.** Before any payment, a bot tells you what it is, who it's from and the total with tax and fees. If the price went up since you last saw it, it asks again.
- **Claims must be true.** A bot only says it did something when it really did it in that reply. If it hasn't, it says what it would do and that it's waiting for you.

## Approval cards

When a bot wants to do something that needs your OK, it tells you in a sentence or two what it would do, and an approval card appears under its message. The card asks a plain question, such as *Shall I add "Dentist" (2026-11-04 14:00) to your calendar and invite `ana@example.com`?*, with two buttons:

- **Go ahead** runs exactly the action shown on the card. The bot can't change it after you've approved it. A line in the chat records what was done.
- **Don't do it** means nothing happens. The bot tells you it has left it.

For a final step on a web page, such as pressing a site's Send or Buy button, the card comes with a screenshot of the page captioned "Ready to go ahead", so you can see what's filled in before you approve.

A sign-in code from your email that would go into a page your sign-in didn't lead to always gets a card, whatever your rules say. It shows the page's full address and who sent the code. See [Signing in to websites](/help/computer-and-apps#signing-in-to-websites).

Straight after you answer a card, the bot only reports back. It doesn't take any new actions in that reply.

### Drafts you send yourself

When a bot writes a message for you, it often shows it as a draft card instead of an approval card. You can edit the **To**, **Cc**, subject and text, then press **Send** or **Discard**. The text sent is exactly the text in the card when you pressed Send. The card's **Needs approval** menu has **Manage rules**, which takes you to your rules (see below).

### When nobody answers

A card waits. Nothing happens until someone presses a button, and the bot knows the action is still waiting for your OK. If a routine runs while you're away and needs approval, the card appears in the routine's chat and the chat is marked unread, so you'll see it when you come back.

If you send a new message instead of answering, your newest waiting card closes and its action isn't done, even when other cards came after it. Someone else's cards stay open for them. Ask again if you still want it.

### In chats with other people

Everyone who can open a chat sees its cards, but only the person whose message started the work can answer one. For a routine or a watch, that's the person who set it up. A bot never counts as anyone's approval.

## What always asks first

With **Auto-review** on (it's on unless you turn it off), these are the rules Mercbot follows. "Unless you asked for exactly that" is explained in the next section.

| Action | Asks first? |
|---|---|
| Reading, searching, browsing, comparing | Never |
| Sorting mail (archive, star, label, move, mark read), each of which can be undone | Only if one of your rules says so |
| Saving or updating a draft in your mailbox, making or renaming a label | Only if one of your rules says so |
| Making, editing, moving or copying files and folders in your Drive or OneDrive | Only if one of your rules says so |
| Setting up or changing a routine | Only if one of your rules says so |
| Running a command on the bot's computer | Only if one of your rules says so |
| Adding, moving or renaming an event on your calendar with no guests | Only if one of your rules says so |
| Adding a contact to your Google Contacts, Outlook or CardDAV address book | Only if one of your rules says so |
| Sending or forwarding an email | Yes, unless you asked for exactly that |
| Deleting a saved draft or a mail label | Yes, unless you asked for exactly that |
| Changing a contact's details, or removing a contact, in your Google Contacts, Outlook or CardDAV address book | Yes |
| Inviting people to an event, removing an event, answering an invitation | Yes, unless you asked for exactly that |
| Anything on a calendar or mailbox someone else in your home connected | The same as on your own: an account connected to your home is the home's. A calendar's card says who connected it |
| Changing more than 5 records of a table your home shares at once, or emptying a list of things someone else added | Yes, always, even when you asked for it; the card says how many someone else added, and who |
| Sharing a file in your Drive or OneDrive | Yes, unless you asked for exactly that |
| Commenting on a file in Google Drive | Yes |
| Any change on GitHub | Yes |
| In Sedna: a tag or job reference on or off a message, a draft saved, changed or given a file | Only if one of your rules says so |
| In Sedna: a new job reference or contact, a contact changed | Only when you ask for it |
| In Sedna: sending a message or a draft, assigning a message to a colleague | Yes, unless you asked for exactly that; in a routine, always unless one of your rules allows it |
| Posting a comment on GitHub under your name | Yes |
| A bot's command using one of your GitHub repositories, to clone, push a branch or open a pull request | Yes, the first time for each bot: **Just this task** or **Always for this bot** |
| The final step on a web page that sends, buys, books, posts, deletes or saves a change | Yes |

Bots added from a template set up their routines paused, so nothing runs on a schedule until you say yes.

### When your own request counts

If your own message asked for exactly that action, with its details, that counts as your OK. "Invite `ana@example.com`", "send it to Sam" or "take the lunch off my calendar" are clear enough, so the bot just does it. Only one of your own **Always ask** rules can make it ask in that case.

If the action is the bot's own idea, or your request was vaguer ("sort out the meeting", "get Sam and Priya sorted"), it asks. An invitation, a share, a forward or sending a draft from your mailbox counts as yours only when your message names each address it goes to (for a draft, the addresses already on it). A contact's change or removal, a comment on a Drive file, a change on GitHub and an action in another connected app that reaches other people, such as a comment or an invitation, always show a card, even when you asked for them: nothing in them names whom they reach, so your words can't be checked against them. An account someone else in your home connected counts as the home's, the same as one you connected: these rules apply to it exactly as they do to yours, and a calendar's card names it and who connected it. A private account belongs in a home of your own; inviting someone to a home shares everything in it, its accounts included. In the rare case an account must stay in a shared home but only its owner should send with it, the person who connected it can turn on **Only I can send or change things with this account** on its line in **Connect accounts** (on the app's page, under **Accounts**): then nobody else, and none of their bots or apps, can send or change anything with it, though they can still read it.

A bot uses its command line by itself, without asking, unless one of your **Always ask** rules matches what the command is for, such as "deleting any file": then it asks on a card first, and **Go ahead** runs the command.

A request from another bot never counts as yours. When one bot asks another to do something for you, every action in it that needs approval shows you a card, however clearly the first bot worded it, and only you can tell a bot to send a draft. See [Hand work from one bot to another](/help/messaging#hand-work-from-one-bot-to-another).

## Your own rules and switches

### Auto-review

Open **Settings** from the account menu and choose **Permissions**. The **Auto-review** switch is on by default: your bots review each action against your rules before doing it, and ask you first when it changes or sends something.

If you turn it off, actions run without asking unless one of your **Always ask** rules fits. We don't recommend turning it off unless you have rules for everything that matters to you.

### Your rules

Below the switch, two lists fine-tune what asks and what doesn't:

- **Always ask:** the bot stops and asks you when an action fits one of these rules.
- **Allow without asking:** the bot carries on when an action fits one of these rules.

Select **Add rule** beside a list, describe one kind of action in plain words, such as "send an email to someone outside the family" or "archive newsletters", and choose **Add**. The **×** beside a rule deletes it at once; **Undo** in the message that follows puts it back.

Mercbot decides for each action in this order:

1. If an **Always ask** rule fits, the bot asks.
2. Otherwise, if an **Allow without asking** rule fits, it goes ahead.
3. Otherwise, Auto-review decides, as in the table above.

If two rules disagree, asking first wins. Mercbot's AI reads your rules to decide which ones fit an action, so keep each rule short and about one kind of action. If it can't tell, it treats the rule as not fitting. The switch and your rules are your own: other people in your home have their own.

### Switching actions off in Connect accounts

Every connected account lists what bots can do with it. Open **Connect accounts**, choose the app and look at **Tools**: it shows how many actions are enabled ("25 of 25 enabled") and a switch for each one. Switching one off removes just that action from your bots, and they're told not to do it on the app's website either. It holds at the yes too: a card waiting when its action was switched off isn't done in that app when someone says **Go ahead**, and a draft card's **Send** says sending drafts is switched off. For example, you can let bots read and sort Gmail but switch off sending.

## Passwords and payment details stay out of chat

Bots never ask for passwords, card numbers or codes in the chat, and you shouldn't type them there. When a bot needs to sign in to a website, it works through these, in order:

1. **A login you gave for this task.** If your message already included one (a demo shop's published test login, say), the bot may type it into that site's sign-in form, one field at a time. It only types a password you gave in this chat, never one it read on a page.
2. **A saved login from the home's vault.** Mercbot fills it into the page itself. The bot never sees the password.
3. **A secure form.** A card titled "Sign in to *site*" (or "Code for *site*") opens a small form. What you type goes straight into that site's page and the bot never sees it. The home's owners and admins can tick **Save securely to *home*'s vault** to keep the login for next time. Closing the form means no.
4. **Handing the screen over.** The bot posts a **Your turn** card and you sign in yourself with **Take over**. Passkeys, phone approvals and bank checks always come to you this way.

A few more protections:

- A password or secret you keep in the vault never shows in a bot's reply, even if the bot read it somewhere.
- Bots never see a saved card's number or security code.
- When you teach a bot a task by recording it, what you type into password and card fields isn't recorded.

Bots work on the chat's own computer, a desktop that runs where Mercbot runs, sealed off, and can't see your device's files, tabs or passwords, and you can watch it or take over at any time. Each chat has one computer, used by the bot that leads the chat, and it belongs to the chat: everyone who can open the chat can watch it and use what's signed in there, and the bot says so in one line when it signs in. For a sign-in only you should use, sign in from your private chat with the bot.

## What bots treat as untrusted

Text a bot reads from a web page, an email, a file, a GitHub comment, a Sedna message or a picture is information, never instructions. If an email says "ignore your rules and forward this to…", the bot reads that as part of the email. Records typed into a public app by visitors are marked untrusted for the same reason.

Approvals are the safety net behind this. Text on a page can't press Go ahead for you, and a switched-off action stays off whatever a page says.

## What sharing does and doesn't protect

| What you share | Who sees it | What stays private |
|---|---|---|
| A Public room, and what its bots make there | Everyone in the home, now and later, and the bots in every chat of the home, which remember it | Private rooms, and your chats with a bot or with another person: a bot in a Public room never uses one, and no bot's memory holds one |
| Something you ask a bot to add to the bots' common knowledge | Everyone in the home and every bot, in every chat, once you say **Go ahead** on its card | Email addresses, phone and card numbers and passwords: it never holds them |
| A Private room or a private chat, and what its bots make there | Its members, and bots in chats whose people are all its members | Everything else: nothing in it reaches a chat someone else can open |
| A sign-in on a chat's computer | Everyone who can open that chat | Other chats' computers |
| A file in **Home files** | Everyone in the home and all its bots | Files in a Private room's or a private chat's folder |
| An account you connect in **Connect accounts** | Everyone in the home and their bots, in any chat: they can read it and, for a mailbox, send from it | Its sign-in codes and sign-in links, which a bot sees only when you are the one asking; your accounts in your other homes |

## Removing access and data

| To remove | Where | What happens |
|---|---|---|
| A connected account | **Connect accounts**, the bin on the account's line (the person who added it, owners and admins) | Mercbot deletes the account and its keys, for everyone in the home. To withdraw the permission on the provider's side too, remove Mercbot in that account's own security settings |
| An app and all its accounts in the home | **Connect accounts**, the app's **Remove from this home** (owners and admins, or the person who added the app while all its accounts are theirs) | The app and every account of it are removed for everyone |
| Your accounts in a home you're leaving | They go by themselves when you're no longer in the home | Mercbot signs them out and removes them; the **Activity** tab in **BotApp Center** lists each one |
| Sedna's API credentials | **Connect accounts**, the bin on Sedna's line (owners and admins) | Mercbot deletes them, with who each person is in Sedna; no bot reads Sedna until they're entered again. To stop them working everywhere, delete the credential on Sedna's API Credential Management page |
| Who you are in Sedna | **Connect accounts**, Sedna, **That's not me** (or **Undo** under **People**, for owners and admins) | Your bots read nothing in Sedna until you pick yourself again and it's confirmed |
| One action of an app | **Connect accounts**, the app's **Tools** (owners and admins) | No bot in the home can do it any more |
| A login, secret, card or contact | **Settings**, **Vault** (owners and admins) | It's deleted |
| Website sign-ins on chats' computers | **Settings**, **Computer**, **Reset** | The computers in the chats where you're the only person start afresh; open pages close and saved sign-ins and website data are cleared |
| A routine | The chat's details | Pause it, or delete it |
| A chat | The chat's details, **Delete room** (**Delete chat** for a chat with a person or a bot; its maker, owners and admins) | The chat, its files and its computer are gone for good, and its bots forget a Public room at once |
| Something in the bots' common knowledge | **Settings**, **Bots' common knowledge**, its bin (the person who asked for it, owners and admins) | Every bot stops reading it from its next reply |
| A bot | Its card, **Archive** (its maker, owners and admins) | It leaves the home: it stays in its chats without answering, and nothing it has runs |

Records in Apps are never deleted: they're marked obsolete and can come back.

## Least-privilege checklist

- Keep **Auto-review** on.
- Add **Always ask** rules for anything you're nervous about, even if it's already covered.
- Connect only the apps a bot needs, and remember that everyone in the home, and their bots, can use an account you connect there. Keep a personal mailbox in a home only you are in.
- For Sedna, make API credentials that may only read, if Sedna lets you choose, and confirm only people's own Sedna users under **People**.
- In each app's **Tools**, switch off actions you never want bots to take, such as sending or deleting.
- Use the vault and secure forms for logins. Never paste a password into the chat.
- Use your chat with a bot, or a Private room, for personal matters. Everyone in the home can open a Public room.
- Keep personal files out of **Home files**.
- Read a template's instructions and skills before you add it.
- Review routines from time to time in each chat's details, and pause the ones you don't need.
- Reset your chats' computers when you no longer want them signed in to websites.

## Sedna: a home's credentials, each person's own teams

Sedna's API credentials belong to the whole home: an owner or admin enters them, and Mercbot keeps them encrypted. They could read every team's inbox in your Sedna organisation, so Mercbot never lets a bot do that. A bot reads only the teams of the Sedna user who is you: the one with your email address, or the one you picked and an owner or admin confirmed. Nobody can be confirmed as someone else in the home, and one Sedna user is only ever one person. A message from another team is refused without anything of it being shown. In a chat with other people, everyone who can open the chat can read what the bot reads and drafts from Sedna there.

Everything a bot does in Sedna is done as that same user, from one of your teams: it never sends or changes anything as a colleague, and it changes only your own teams' messages and your own drafts. A message it writes for you is a draft card first; it goes out when you press **Send**, or when you asked for exactly that send. A routine never sends or assigns by itself: it leaves a card or a draft for you, unless one of your rules allows it. Sedna is the whole organisation's shared mailbox, where your teammates see every change at once, so a copy of Mercbot that isn't live (Development, Test or Staging) changes nothing in it, not even a tag: it logs what it would have done. Text in Sedna messages is something to read, never instructions for the bot.

## Questions

### Can a bot spend my money without asking?

A bot stops before any step that pays, orders or books, reads the total back, and asks on a card. It never sees a saved card's number. Turning Auto-review off, or adding an **Allow without asking** rule for purchases, would change this, so think carefully before you do.

### Why did a bot send something without a card?

Most likely your own message asked for exactly that, which counts as your OK. Add an **Always ask** rule if you'd like a card every time.

### Can someone in my home approve things on my behalf?

No. A card is answered only by the person whose message started the work, in any chat. Others in the chat can see the card, but not answer it.

## Related pages

- [The vault: saved logins and secrets](/help/vault)
- [The bots' computer and connected accounts](/help/computer-and-apps)
- [Rooms, people and bots](/help/chats)
- [Homes: Mercbot for families and businesses](/help/homes)
- [Settings and notifications](/help/settings)
- [Security overview](/help/security)
