# Apps: what they are and when to use them

Apps are small working programs that your bots build for you, on your home's own data. You describe what you need in plain words, such as a customer list, a stock count, leave requests or a contact form for your website. Your home's Builder bot then makes the tables to hold the information and the screens to work with it. You don't write code or design anything yourself. This page explains what an app is, how apps fit into Mercbot, and what people usually build first.

## What an app is

An app is a set of screens on top of one or more tables of records. A stock app might have an **Items** screen that lists everything you keep, a screen for one item with a form to change it, and a chart of items by location. Behind it sits a table of items, with fields such as name, quantity and location.

Every app has:

- its own name, icon and colour
- its own navigation, drawn the same way in every app: a rail down the left on a computer, and a bar along the bottom of a phone's main screens, with the screen you're on marked
- its own **Settings** page for what you set up once, when it has any: the last item of the rail, or **⋮** then **Settings** on a phone
- real addresses, so you can bookmark a screen or a single record
- a details panel that shows how it's put together, its versions and what has changed through it

Apps can show lists and tables, forms for adding and editing, single records, totals and charts (bar, line or pie). Buttons can save changes, move between screens, or hand a job to one of your bots.

## Who builds them

One bot in each home holds the **Builder** role. It's an ordinary bot that you give the extra job of building apps. Only the Builder changes how apps and tables are put together. Your other bots work with the records inside them, and so do you.

When you ask for a change, the Builder saves it as a draft and tries it out. You preview the draft on practice data, a copy of your records where you can save and change things freely, and press **Publish** when you're happy. Nothing the Builder does reaches people until a person publishes it. See [Build an app with the Builder](/help/apps-builder).

## Internal and public apps

Every app is internal: everyone in your home uses it, such as a customer list, stock or leave requests. An app can also mark screens as public, such as a contact form or a booking page, with a visitor access list saying which records and fields visitors may reach. A copy of Mercbot that serves visitors without an account shows those screens, and only what that list allows. Everything else stays inside your home.

## One shared set of data

All the apps in a home share one set of tables. If your customer list and your invoices app both need customers, they use the same customers table, so a change in one shows in the other at once. BotApp Center's **My data** lists every table, how many records it holds and which apps use it.

Three rules hold everywhere:

- **Every change is recorded.** Whether a person, a bot, a script or a public visitor made it, the activity trail shows who changed what, where and when, with each field's old and new value.
- **Nothing is truly deleted.** Records are marked obsolete instead. They disappear from screens but stay in the table, and you can show them and bring them back.
- **Removed fields keep their data.** A field is only removed after a person sees what uses it and confirms. Its values are kept, and every app that used it is updated in one step, as a new version.

See [Your data: tables, fields and records](/help/apps-data) and [Versions, activity and undoing changes](/help/apps-versions).

## Where to find BotApp Center

**BotApp Center** is the first row of the sidebar, under your home's name and **Search**, with **Home files** below it. The sidebar's own **Apps** section, above **People**, lists your home's apps for everyone in it, each with its picture and name, so you can open them in one click: first the apps pinned for the home, then its other published apps and the apps whose bot you've talked to, in BotApp Center's order. Past seven, the rest are under **N more**, which opens BotApp Center. Pins belong to the home, so everyone sees the same ones: the home's owners and admins pin up to eight. Selecting an app opens it (see below). For owners and admins, the **+** beside the **Apps** heading opens **Get BotApps**, where more apps come from. When someone adds, publishes, renames or removes an app, or changes the pins, the section changes by itself, without reloading the page.

Opening BotApp Center shows these tabs:

- **My BotApps**: first a **Create an app** tile, then a tile for each app, with its icon, name, an Internal or Public badge and when it last changed. A tile also shows **Draft** when there's a change waiting, and **Not published** for a new app that isn't live yet. Select a tile to open the app. The **⋮** menu on a tile previews its draft or changes its picture, and for owners and admins pins it to the sidebar and has **Rename** and **Remove app**. Owners and admins can also pin an app from inside it: **App details**, then **Pin to sidebar**; everyone else sees there whether it's pinned.
- **Get BotApps**: ready-made apps to start from.
- **My data**: every table in the home.
- **Activity**: every change to the home's data and apps.
- **Scripts**: every script in the home, grouped by its app, each app showing how many scripts it has; open an app to see what each script does, its kind and when it last ran. Below them, the web addresses scripts may call.
- **Look**: the colours, font and logo your apps use.

You make an app by talking to your Builder: there's nothing to set up in BotApp Center. The **Create an app** tile explains this, with examples, and its **Talk to** button opens your chat with the Builder for making apps, with "I'd like an app for" ready for you to finish: your **Making apps** chat with it when your main bot is also your Builder, otherwise your private chat with the Builder, the one **Message** opens on its card. Once you've read it on a device, the tile goes; while your home has no apps, it stays. After that, a smaller **Create an app** button above your apps opens the same chat straight away.

### Closing an app

The **X** at the top left of an app goes back to your chats in one click, whichever of its screens and records you're on, and keeps the app open in the bar at the bottom of the page, where you left it. To close it for good, use **Close app** in the bar (see below). Moving between an app's screens doesn't add to your browser's history, so your browser's Back button never steps through them.

BotApp Center has its own **X**, which takes you back to where you were before you opened BotApp Center. Point at it to see where it goes: **Back to** and the chat's title (**Back to chat** when the chat has no title), **Back to Home files**, or **Back to Mercbot**. **Ctrl+[** does the same.

An app's own address opened in a new tab or from a bookmark shows the app on its own page; its **X** goes to your chats. Your phone's or browser's **Back** button asks first when it would take you out of the app: **Exit** and the app's name leaves, **Cancel** keeps you where you are.

## Keep apps open while you chat

An app opens the same way wherever you open it from: the sidebar's **Apps** section, a BotApp Center tile, a draft's **Preview** in a chat, or a link. It gets its own screen, where you left it last time, and its icon joins the bar at the bottom of the page, after **Chats**. Your chats are one tap away, and the app stays open while you carry on chatting.

**The bar** shows **Chats** and each open app. Select one to jump straight there: each app is still where you left it, and a dot on Chats means another chat has news. The app's **X** goes back to your chats and keeps the app open. To close an app, press and hold it in the bar on a touch screen, or right-click it on a computer, and choose **Close app**; on a computer you can also point at it and select its small **×**, or press **Delete** on it after moving there with the keyboard (**Shift+F10** opens its menu). Your open apps are remembered on each device, up to eight; an app removed from your home leaves the bar. When someone publishes a new version of an app you have open, it updates by itself, on the screen you were on; if you were typing in it, it keeps what you typed and says **<App> was updated**, with **Reload** for when you've finished. Links an app opens to Mercbot itself, such as **Ask the Builder**, open in your chats.

**Beside your chats, on a computer.** Drag an app's icon from the bar towards the right of the window: a box appears saying **Drop here to keep it beside the chats**. Let go there, and the app sits to the right of your chats, so you can use both at once. One app at a time sits there: dragging another one there swaps them. Its icon in the bar shows a small panel mark while it's beside your chats. You can also right-click an app in the bar (or press **Shift+F10** on it) and choose **Keep beside the chats**. Press **Escape** while dragging to leave the app where it was.

To put it back in the bar, select **Back to the bar** at the top of its panel, or drag the panel's top strip down onto the bar, which says **Drop here to put it back in the bar**. The app stays open in the bar. Drag the panel's left edge to make it wider or narrower. In a narrow window it slides over the chat instead; select outside it to put it back in the bar. If there isn't room for both the app beside your chats and a chat's details, the one you opened last shows.

**On a phone**, the bar is the same, at the bottom of the screen: an app fills the screen above it.

If an app is removed, your chat with its bot isn't lost: it moves to **Archived chats** in the sidebar, where you can still read it.

## Ask the app's bot

Every app has a bot you can talk to from inside it: the bot the app came with (Study's **Learner**, Learn to program's **Coach**, Bills and subscriptions' **Billfold**), or else your home's main bot. **Ask** and the bot's name, in the app's top bar, opens your private chat with it beside the app, or over the whole screen on a phone. It's Private, and no other person is ever in it: everyone in the home has their own. The **+** in its header brings in up to 2 more of the home's bots, and each one's **×** takes it out.

- **It knows the app.** Mercbot writes each app's guide by itself whenever the app is saved and published: its screens, buttons, tables, fields and scripts. The app can also give its bot a few plain sentences about how to help (a course's bot gives hints before answers).
- **It sees what you see.** Each message you send from the chat takes what's on your screen with it: the screen, the record open, and what's typed in each box, saved or not, such as the code in a lesson's answer box. A quiet line over the message box says what it will see, by name, never the text itself. A field an app marks as private is left out.
- **It works as you.** It reads and changes the app's records as you can, and sees only your own records in tables that are each person's own.
- **Questions to start with.** The screen's suggested questions show as chips while the message box is empty.
- **It can ask for your help.** Its cards work there as in any chat: on a **Your turn** card select **Take over** to use the chat's computer, then **I'm done**; a secure form takes a login or a code straight to the computer, never to the bot; a card to connect an app opens **Connect**, and after you sign in you come back to the app with its chat open; and when it asks another bot for something, that card's **Cancel** stops the request. See [Take over and hand back](/help/computer-and-apps#take-over-and-hand-back).

The app can also message you there, such as when your course is ready, and the chat's dot says when there's something new. Your app chats are also in the sidebar's **Apps** section: selecting one with something new opens the app with its chat.

## Removing an app

Owners and admins can rename an app: **Rename** in its tile's **⋮** menu, or beside its name in its details. The new name shows everywhere the app does; its address, shown in its details under **Address** (such as `/w/your-home/apps/study-2`), stays the same, so links to it keep working.

Owners and admins can remove an app they no longer use: **Remove app** in its tile's **⋮** menu, or at the end of its details. Mercbot asks first. A removed app leaves BotApp Center and the sidebar, its jobs and rules stop, its public page goes offline, and its chats, everyone's chat with its bot and its Builder chat, are put away. Its tables and records stay exactly where they are, since other apps may use them too.

To bring it back, open **BotApp Center**, choose **Removed** and press **Bring back**. It comes back as it was: in BotApp Center and in the home's pins, its public page and chats back, and its jobs running again from then on, without catching up on what they missed. If another app has its name by then, it comes back as "Notes (2)". Retired views are listed under **Removed** too, and anyone in the home can bring a view back.

## Apps and Connect accounts

Mercbot uses the word "apps" for two different things:

- **Apps** (this section) are the apps your Builder makes, on data that lives in Mercbot.
- **Connect accounts** is where you connect outside services, such as your email, calendar or file storage, so your bots can use them for you. See [The bots' computer and connected accounts](/help/computer-and-apps).

A built app can use your home's connected accounts too, once an owner or admin allows it in the app's **Logic** tab: its scripts read your mail, calendars and files, and its buttons can change them, with your approval rules applying as they do for bots. It can also hand records to a bot and make pictures. Such an app stays inside the home and is never public. A script can also call an outside web service, but only at addresses your home's owners and admins have listed. See [Logic: formulas, scripts and app jobs](/help/apps-logic).

## When an app is the right tool

An app is a good fit when:

- the same kind of information keeps coming back: people, orders, items, requests
- several people, or several bots, need to see and change it
- you want a form for people to fill in, inside your home or on the web
- you want a bot to react when something changes, such as a new enquiry

For a one-off question, just ask a bot in chat. For a task that repeats on a timetable, a routine may be simpler (see [Skills, routines and watches](/help/skills-and-routines)).

## Typical first apps

**Families**

- a household list of what's in the cupboard or freezer, with what to buy next
- chores, with who does what and when it was last done
- birthdays and addresses of family and friends

**Small businesses**

- a contact form for the website, with a list of what came in
- a simple customer list with deals and a chart by stage
- stock, showing when it's time to reorder
- bookings that customers make and change themselves

**Companies**

- leave requests that someone approves or declines
- a hiring pipeline with candidates by stage
- an internal requests or equipment list

Several of these exist as [ready-made apps](/help/apps-templates), so you can start from one and ask the Builder to adapt it.

## Questions

### Do I need to know how to program?
No. You describe what you want and the Builder makes it. You can read how an app is put together, but you never edit it by hand.

### Can my other bots use the data?
Yes. Every bot in the home can read and add records, and can watch a table for changes. See [Bots working with app data](/help/apps-bots).

### Are apps shared between homes?
No. Each home has its own apps and its own data. See [Homes: Mercbot for families and businesses](/help/homes).

## Related pages

- [The apps tour](/help/apps-tour): a one-minute walk over your own screens, which you can take again from **Help and support** → **Take the apps tour** in the account menu
- [Views: live figures from your home's data](/help/views)
- [Build an app with the Builder](/help/apps-builder)
- [Your data: tables, fields and records](/help/apps-data)
- [Ready-made apps](/help/apps-templates)
- [Homes: Mercbot for families and businesses](/help/homes)
