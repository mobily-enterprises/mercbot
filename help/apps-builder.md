# Build an app with the Builder

Every app in Mercbot is made by one bot: your home's Builder. You tell it what you need in ordinary words, it makes the tables and screens, and you try the result before anyone else sees it. This page walks through the whole journey, from choosing a Builder to changing an app months later, and explains what you can change yourself and what you ask the Builder for.

## The Builder role

The Builder is one of your ordinary bots with an extra job. Only the Builder changes how things are put together:

- tables and their fields
- apps, their screens and their navigation
- scripts, the small programs behind an app's harder logic
- an app's own styling

Every other bot, and every person, works with the records inside the tables. Only one bot in a home is the Builder at a time.

### Choose a Builder

There are two ways:

1. In **BotApp Center**, press **Create an app**, then **Talk to** and the Builder's name. Your home's main bot is its Builder unless an owner or admin picks another in **Settings** → **Main bot and Builder**.
2. Open **Settings** → **Main bot and Builder** and pick a bot under **Builder**.

Choosing the Builder is for the home's owners and admins. Anyone else who presses **Talk to** before there's a Builder is asked to get an owner or admin to choose one. An archived bot can't be the Builder.

### Move the role

To give the role to another bot, pick it under **Builder** in **Settings** → **Main bot and Builder**. Every app, table and record stays exactly where it is. Only the bot that makes changes is different. The Builder's card shows a **Builder** chip, with **Change in Settings →** for owners and admins. The Builder can't be archived until another bot takes the role.

## Ask for a new app

1. Open your chat with the Builder for making apps. When your main bot is also your Builder, as it is until an owner or admin picks another, that's your **Making apps** chat with it: a private chat of just you and it, which appears in your chats the first time you need it. When the Builder is a bot of its own, it's your chat with it, the one **Message** opens on its card. In **BotApp Center**, the **Create an app** tile explains this, and its **Talk to** button opens that chat, with "I'd like an app for" ready for you to finish; once you've read the tile, the **Create an app** button above your apps opens it straight away.
2. Describe what you want, in your own words. For example: "I'd like a simple customer list with each customer's name, email, phone and whether they're a lead or a customer, and a screen of deals with a chart by stage."
3. The Builder looks at the tables your home already has and reuses them where it can. If you already have a customers table, a new app uses it rather than making a second one.
4. It makes any new tables and fields, then saves the app as a draft.
5. The Builder tries the draft itself: it opens each screen and uses every button and form that saves, with realistic example values, and checks the record turns up where it should. It fixes anything that fails before telling you.
6. A card appears in the chat, headed **App draft** with the app's name and a one-line summary of the change. It has two buttons: **Preview** and **Publish**. The Builder tells you in a line or two what it tried, and reminds you to press **Publish** to start using the app.

When your main bot is also your Builder, it's your main bot everywhere but your **Making apps** chat and an app's own chat. In your chat with it, rooms and everywhere else it does everything a main bot does, with your email, calendar, contacts, Drive, GitHub, connected accounts, the Vault and the web, and it makes apps only in Making apps. Ask it for an app anywhere else and it starts the app in your Making apps chat, writing there what you asked for, and carries on building it there by itself; a line above its reply says **Started it in Making apps**, with **Open** to go there. If another bot asks it for an app for you, it goes the same way. In your Making apps chat it only makes apps, without your accounts, the Vault, web pages, signing in or coding: for those it asks you to ask it in your chat with it, or in a room with it. In an app's own chat it works on that app, and uses that chat's computer when it leads it, but not your accounts or the Vault.

When the Builder is a bot of its own, not your main bot, it makes apps and leaves your accounts to your main bot: in no chat does it read or send your email, use your calendar, contacts, Drive, GitHub, connected accounts or the Vault. Your private chat with it is for making apps, so what you ask it there it does without opening web pages, signing in or coding (its welcome there, and its routines, still use that chat's computer). In a room, an app's chat or another chat it leads, it uses that chat's computer as any bot that leads does: it opens web pages, signs in and codes.

- **Email, calendar, contacts, Drive, GitHub or a connected account:** the Builder passes the job to your main bot, which answers you in the same chat. An email it drafts waits on a card for you to send, and a change it makes waits on a card for your OK.
- **A web page, signing in or coding in its own chat, or showing a Vault item anywhere:** your main bot can't do these for that chat either, so the Builder asks you to ask your main bot in your private chat with it, or in a room with it.

You can also ask any other bot for an app: "Get the Builder to make a plant watering tracker." That bot asks the Builder and waits. The Builder works from that request alone, its **App draft** card waits for you in the chat where you asked, and the first bot tells you when it's ready. See [Hand work from one bot to another](/help/messaging#hand-work-from-one-bot-to-another).

### Ask any bot for a database

Every bot knows what apps and databases are, and that only the Builder makes them. Ask another bot for "a database of my cats" and it won't quietly make a spreadsheet instead. It says the Builder (by name) makes databases, and offers a card to start a room with you, itself and the Builder. The card shows the room's name, whether it's **Private** (the default) or **Public**, who will be in it, and a short brief the bot wrote from your conversation. Nothing happens until you select **Go ahead**. Then the room is made with exactly those people and bots, the brief is its first message, addressed to the Builder with **@**, and the Builder answers it there by itself. **Open the room** on the card takes you there to carry on with the Builder. **Don't do it** makes nothing, and only you can answer your card. Once the database exists, the bot uses its tables like any other bot.

If you want a spreadsheet, say so ("put it in a spreadsheet"): the bot makes one, with no room. Your home's main bot is the Builder unless an owner or admin chooses another in **Settings** → **Main bot and Builder**.

You don't need to know which parts an app is made of. Say what you want to see and do, and let the Builder decide. If something you want needs more than screens and formulas, such as a rule checked on every save or a nightly job, the Builder writes a script for it by itself.

### Line items

Ask for line items wherever one record holds a list of others: an invoice or a quote and its lines, an order and its items, a trip and its stops. The record's screen then lists its own lines, with **Edit** (a small form in a dialog) and **Remove** on each, and **Add line**, which opens a small form to add one, already linked to the record. **Remove** takes a line away at once and says **Line removed.**, with **Undo** to bring it back.

### Forms that do more

- **Files and pictures when adding a record.** Choose them in the form; they go on as soon as the record is saved. On a phone, a picture field also offers **Take a photo**, which takes the photo without leaving Mercbot. A public form can take up to 3 files of 10 MB each, if its app lets visitors add them.
- **"Are you sure?"** A button can ask first, in its own words, before it does anything, such as marking a record obsolete.
- **Buttons that branch.** A button can do one thing or another depending on what's in the form, such as asking for approval only for large orders.

### Boards, calendars and timelines

An app's screen can show records as cards you move around:

- A **board** has a column for each choice of a field, such as a deal's stage. Drag a card to another column, or use its **⋮** menu, and the record takes that choice.
- A **calendar** shows a month (or a week) with each record on the day of its date, such as visits or due dates. Drag a card to another day, or pick a date in its menu, and its date moves; an end date moves with it.
- A **timeline** shows four weeks, each record a bar from its start to its end, such as jobs or bookings, in lanes if you like (by crew, say). Move a bar and its start and end move together.

A move is an ordinary change of the record: if the table's rules refuse it (say, a deal can't be won without an amount), the card goes back and you're told why. On a phone, a board scrolls sideways, a timeline shows one week that fits the screen, and a month calendar lists only the days with something on them, plus today. Each shows up to 100 records (or as many as you asked the Builder for); when there are more, it says so underneath, such as "The first 100 of 250.", and a board's column counts read "12+", since more of that column may be among the rest. Ask the Builder for one, for example "show deals as a board by stage".

### Screens that keep up

An open app screen updates by itself when its records change, whoever changes them: someone else in the home, a bot, or one of the app's own jobs. After a moment its lists, totals and progress bars show the change, without reloading. If you're editing a record when that happens, what you've typed stays as it is; the fields you haven't touched show the new values.

A form's link field can offer only some records, such as only the books that are ready: ask the Builder for it.

### Progress bars and celebrations

- A **progress bar** shows how far along something is, such as the lessons done of a course or the chores ticked off this week, with its percentage.
- A button can **celebrate**: confetti and a few words over the app for a moment, such as "Lesson done!" when someone finishes something. If your device is set to reduce motion, only the words show.

### Lists with headings, swipe and quick add

- A list can show its rows under **headings**, such as a shopping list by aisle. Rows without a value come last, under **Other**.
- Tapping a row can do the row's main thing, such as ticking an item off. That works on lists an app works out for you too, such as suggestions of what's running low: tapping one runs the app's own logic with that row, as you.
- A row can be **swiped** left on a phone to do something with it, such as removing it from the list. The same action is a button on each row, so it works with a mouse or keyboard too. For a few seconds after, **Undo** puts it back.
- A **quick-add** box adds what you type when you press Enter, then empties, ready for the next one. It can suggest matching records from the app's own data as you type: pick one to fill the box.
- An app can keep the screens you set up once, such as shops or units, on its own **Settings** page, so its everyday screens stay in its navigation. On a computer Settings is the last item of the app's rail; on a phone it's in the **⋮** menu of the app's bar.

Ask the Builder for any of these, for example "group the list by aisle, and let me swipe an item away".

### Screens that make sense

Apps follow Material 3, Google's design for phone and computer screens, so every app works the same way:

- **A tap opens.** Tapping something in a list opens its own page; a **›** at the end of a row says so. Other actions on a row are its own buttons, or a **⋮** menu.
- **Back is always there.** On every page below an app's main screens, the app's bar starts with a **←** back arrow and the page's title, such as the item's name. It goes back to where you came from, else to the app's first screen; on the main screens the same place holds the **×** that leaves the app. Apps don't draw their own Back buttons. When a step returns you to the page you came from, such as a quiz's **Finish the lesson**, the back arrow then goes on from there: from the lesson to its unit, never back into the quiz. Every page below the main ones says which page it sits under, and the Builder can't save one that doesn't.
- **One thing a page.** A record's page shows the record, each value with its name under it. Its **Edit** (✎) is in the app's bar, and **Remove** is in the bar's **⋮** menu, in red: it removes the record at once and says **Removed.**, with **Undo** to bring it back. Edit opens its form in a dialog: on a phone it fills the screen, with **×**, its title and its **Save** at the top; on a computer it's a dialog with **Cancel** and **Save** at its foot. Adding is a button at the bottom right with **+** and its label, such as **Add an item**, or a button beside the list.
- **Wide screens use the room.** On a computer, a record's page opens beside the list it came from, with that item marked, and a screen's extras (such as a shopping list's Running low and Got today) sit in a column on its right. On a phone each is one screen, the extras under the list.
- **Checklists have checkboxes.** Ticking the box does just that; it never opens the item.
- **The main thing comes first.** On a phone, what a screen is for (a question and its answers, a list) is on the first screen; a filter or topic picker above it takes one line.
- **Choosing several** of a few things, such as the shops of a trip, is a row of chips you tap on and off. With more than six to choose from, it's a menu instead: a box such as **Topics: All ▾** that opens a list you tick, several at once where that makes sense.
- **Controls look like controls.** Buttons and menus keep their outline or filled shape, and a menu always shows its **▾**, so you can tell what to tap.
- **Search and add look different.** Finding things is a rounded search bar; adding by typing a line is a plain box with a **+**.
- **Each place has its own icon** in the app's navigation and Settings, so you can tell them apart at a glance.
- **Empty lists say so**, with a small picture and a line about what would be there.
- **Your light or dark choice holds.** Every app takes its colours from its one colour, in light and dark alike.

The Builder keeps to this: when an app breaks one of these rules, saving it says which and why, and the Builder fixes it. That includes a table with one column of things to open (it becomes a list), a page with both a **+** button and another main button, a search icon on an add box, and an app's own style setting the screen's width or margins.

## Preview, then publish

Every change to an app goes through two stages: draft, then publish.

**Preview** opens the draft in the app's own frame, on **practice data**, with a banner saying **Practice data: changes here are thrown away when you publish.** The banner has two buttons, **Reset practice data** and **Publish**.

Practice data is a copy of your home's records, made when the draft is first opened, usually by the Builder as it checks the draft it saved. It holds the newest 1,000 records of each table the draft uses. The draft works on that copy just as the live app works on your records:

- **Save** adds or changes the record, and it shows in the lists, totals and charts at once.
- **Mark obsolete** and buttons that run scripts work too.
- Nothing leaves the app. A button that asks a bot doesn't send the task, and a script's web call that would change something elsewhere is only pretended. A note says what the live app would have done, for example "Practice data: nothing was sent. Once published, this would ask Otto."
- Your real records, the live app and **Activity** never see practice changes.

Press **Reset practice data** to throw away every practice change and start again from a fresh copy of your records as they are now.

The practice data goes when you publish the draft, and when nobody has used it for 7 days. A new copy is made the next time someone opens the preview. Visitors to a public app never see practice data: they only ever see the live app.

When you're happy, press **Publish**, either on the banner or on the chat card. The draft becomes the next numbered version, and everyone who uses the app sees it. The card then says **Published as version 3**, or whichever number it is, with a button that opens the app, such as **Open Pantry**.

An app has at most one draft. If you ask for more changes before publishing, the Builder updates the same draft. A tile in **BotApp Center** shows **Draft** while a change is waiting, and the tile's **⋮** menu has **Preview the draft**.

Publishing checks the app again, as the Builder's save does, so a draft saved before a newer rule still meets today's rules. If something doesn't pass, nothing is published, the live app stays as it was, and the message says each thing to fix, such as a background drawn too strongly behind the app's words: ask the Builder to fix it, then publish again. Restoring an older version is checked the same way.

The Builder never publishes anything itself. Publishing, like restoring an older version, is always a person's choice. Anyone in the home who can use the app can publish it.

## Change an app later

Inside any app, the bar at the top has three tools.

### Ask the Builder

Press **Ask the Builder** on any screen. The app's own chat with the Builder opens (see [One chat per app](/help/apps-builder#one-chat-per-app)) with a first line already written, naming the app and the screen you were on. Finish the sentence, for example "…add a column for the customer's city", and send it.

### Point and ask

Press the pointer button next to **Ask the Builder**. A note says **Click the part of the screen you want to ask the Builder about, or press Esc to stop.** As you move the mouse, the part under it is outlined. Click a table, a form, a chart or a button, and the app's chat opens with that exact part named in the first line. This is the quickest way to say "change this".

### The app's details

The **ⓘ** button opens the app's details panel. It has six tabs: **Overview**, **Screens**, **Data**, **Logic**, **Versions** and **Activity**. Some of the details are covered below; versions and activity are on [Versions, activity and undoing changes](/help/apps-versions).

## One chat per app

If several apps are being built at once, talking about all of them in one chat gets confusing. So each app has its own chat with the Builder: **Ask the Builder** in an app opens it. It's made the first time anyone asks, named after the app, with the Builder and the person who asked in it. It's a Public room, so everyone in the home can read it. If someone else started it, **Ask the Builder** opens it all the same, and opening it joins you.

If the home picks another Builder later, the new one joins every app's chat by itself and leads it, using its computer and running its routines, and each chat shows a line saying so, for example "Chef is the Builder now, and leads this chat: it uses its computer and runs its routines." The old Builder stays in the chat until someone removes it. See [Rooms, people and bots](/help/chats).

## What you can change yourself

You never edit an app's screens, formulas or scripts by hand. You can:

- add, edit and mark records obsolete, on the app's screens and in **My data**
- publish a draft, and restore an earlier version
- remove a field, after seeing what uses it (see [Your data](/help/apps-data))
- change an app's picture and colour (below)
- pause or remove a bot's watches, on that bot's card

Everyone in the home can do all of this in every app and table: apps and their data belong to the whole home. The home's owners and admins also choose its settings:

- choose the Builder
- set an app's own colour and spacing in **Overview**, then **Save look**
- set the look of every app in the home in **BotApp Center** → **Look**: colour, light or dark, font, corners, spacing and a logo. Colours that would make text hard to read are refused.
- install ready-made apps, switch scripts off and on, and choose which web addresses scripts may call
- pin apps to the sidebar for the whole home: everyone sees the same pins

### An app's picture

Every app and view has a picture on its tile, drawn white on its colour: in BotApp Center, in its own bar, in the sidebar and in its details. To change it, open the app's **⋮** menu in BotApp Center and choose **Change picture**, or press **Change** beside **Picture** in the app's details. Pick a colour and a picture (**Search pictures** finds one by name, such as "receipt" or "pets"), then **Save**. Anyone in the home can change it, and the change is in the activity trail.

For a picture of the app's own, press **Ask the Builder to draw one**: the app's chat with the Builder opens with the request ready to send. The Builder draws it and puts it on the tile, where it replaces the set picture until you choose one again. Drawing a picture is a bot's work like any other picture it makes.

For anything about structure or appearance beyond that, ask the Builder. It can restyle an app completely, from layout and fonts to backgrounds and animation, so apps can look nothing like each other or like Mercbot. A pattern or picture behind an app's words stays faint (at most 6% strength), so the words stay easy to read; when you ask for one lighter, the Builder tells you how strong it was and how strong it is now.

## Read how an app works

You can look at everything without changing anything:

- **Overview** shows the app's name, whether it's pinned to the sidebar, its address, its live version, **Preview the draft** when there is a draft, how many screens it has and, for a ready-made app, whether it's still as it came. Anyone can change its picture there; owners and admins also rename it, pin it, set its look and remove it. Whether an app is internal or public is the **Internal** or **Public** badge on its tile in **BotApp Center**.
- **Screens** lists each screen with its number of parts and queries. **View source** shows how the screen is described, in a read-only text form.
- **Data** lists the tables the app uses, with record counts. Each one opens in the Data area.
- **Logic** shows each script in plain words, with its code, tests and recent runs, and **Ask the Builder to fix**. See [Logic: formulas, scripts and app jobs](/help/apps-logic).

## Limits worth knowing

| Limit | Value |
|---|---|
| Builders per home | 1 |
| Drafts per app | 1 |
| Screens per app | 40 |
| Parts per screen | 400 |
| Queries per screen | 12 |
| Records per page in a list (with pages after it) | 100 |
| Pinned apps per home | 8 |

A list of a table's records shows pages when it has more than a page's worth: **Previous page** and **Next page** buttons under it, with which records you're looking at, such as "101–200 of 250". Select a column's heading to sort by it, again to reverse the order, and a third time to go back to the screen's own order; columns worked out by a formula don't sort. A list can also have a search box, which looks in its text fields and keeps to the screen's own filter. Ask the Builder for one.

The Builder checks every draft before saving it. If something is wrong, such as a screen pointing at a field that doesn't exist, the draft isn't saved and the Builder fixes the problem first.

| Practice data | Value |
|---|---|
| Records copied per table | The newest 1,000 |
| Kept while unused | 7 days |

## If it doesn't work

- **"This app hasn't been published yet."**: the app only has a draft. Open it with **Preview the draft** and publish it.
- **"This app has no draft."**: the draft was already published, or there wasn't one. You're looking at the live app.
- **"This practice data was just reset or cleared. Reload the preview to start again."**: someone pressed **Reset practice data**, or the practice data was cleared after a week unused. Reload the page.
- **A record you added in the preview isn't in the live app**: that's expected. Practice changes stay in the practice data. Add the record again in the live app.
- **The card says "This draft has been published or replaced."**: someone published it, or the Builder saved a newer draft. Use the latest card or the app's tile.

## Questions

### Can I build an app without the Builder?
No. Apps and tables are always made by the Builder. You can start from a ready-made app, which the Builder or an owner or admin can install.

### Does the Builder change my records when it changes an app?
No. Changing screens never changes records. Removing a field asks a person first and keeps its data. When the Builder tries a draft, it only adds or changes practice data.

### Where are the example records the Builder made while trying the draft?
They are in the draft's practice data, so they show in the preview but not in the live app. Press **Reset practice data** in the preview to remove them. They never reach your records.

### Can two people ask the Builder for changes at the same time?
Yes, but every change goes into the app's one draft, so check the preview before you publish.

## Related pages

- [Views: live figures from your home's data](/help/views)
- [Apps: what they are and when to use them](/help/apps)
- [Your data: tables, fields and records](/help/apps-data)
- [Versions, activity and undoing changes](/help/apps-versions)
- [Ready-made apps](/help/apps-templates)
- [Bots: add, shape and archive](/help/bots)
- [Rooms, people and bots](/help/chats)
