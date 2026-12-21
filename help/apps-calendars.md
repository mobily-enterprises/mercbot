# Calendars in your apps

Your home's calendars are shared by every app that uses them: the **Calendar** BotApp, and any app you or the Builder make with a **Calendars** part. Link a Google or Outlook calendar once, by picking it, and its events come into the home, kept in step both ways.

## Before you start

Connect the account the calendar is in, from **Connect accounts**: **Google Calendar** for a Google calendar, **Outlook** for an Outlook one, **CalDAV calendar** for one on iCloud, Fastmail, Nextcloud or another CalDAV server. The app must also be allowed to use it: an owner or admin turns it on in the app's **Logic** tab, under **Connected accounts its scripts may use**. If either is missing, the Calendars list says so; when the account is what's missing, its button opens **Connect accounts** on it, where you add it. A CalDAV calendar shows in an app once its owner or admin turns on **CalDAV calendar** there, and a calendar feed once **Calendar feed** is turned on; a feed's events are read only, and change where the feed is published. A CalDAV calendar's changes come in every 15 minutes, and a repeating event's dates are changed in your calendar app, where its repeats are.

## Link a calendar

1. Open the Calendar app and go to **Calendars**. In another app, open the screen with its Calendars part.
2. Each connected account is a card with its address. Each of its calendars is a row in its own colour.
3. Switch on the calendar you want. Its events come in at once, a first share now and the rest within minutes.

Until a calendar is linked, the Calendar app's **Month** offers **Link calendars**, which opens the same list.

You can also ask a bot, for example Planner: "Link my Family calendar". It lists your connected calendars and asks you on a card before linking the one you pick.

## Everyone in the home sees it

A linked calendar belongs to the home, not to you: everyone in the home sees its events, in every app that uses the home's calendars. The list says so before you link anything. Link only the calendars you want to share.

## Changes go both ways

- **From Google or Outlook:** a change there shows here within a minute or so, as Google and Outlook tell your Mercbot. If they won't, the change still comes within 15 minutes, and the calendar's row says so. Your Mercbot does this itself, so a linked calendar stays current even with no app open, or with the app that linked it removed.
- **From here:** change a linked event anywhere: **Change** on its page, a form, the Data tab, another app, or a bot. The change is made in Google or Outlook first, as the person who linked the calendar, and here once it took it. If it's refused, or waits for a yes, nothing changes here and you're told why.
- **New events:** on the Calendars list, **Put new events here** on one linked calendar, and every new event made in the home's apps goes there first. Without one, new events stay in the home.
- Removing a linked event removes it in Google or Outlook too. Its title, times and notes can never be removed or renamed as fields, so every app can rely on them.

## What each calendar's row tells you

- **Synced 2 min ago:** when it last brought its events in; after an hour it says hours, after a day days.
- **Live** or **Every 15 minutes:** whether Google or Outlook sends its changes as they happen.
- **A problem in red:** why it couldn't sync, for example an account that was signed out, or an app's rule that won't take one of its events. It's tried again every 15 minutes.

An event's title and notes come in whole up to what the home's fields hold (10,000 and 20,000 characters); anything past that stays in the calendar.

## Unlink a calendar

Switch it off. Nothing more comes from Google or Outlook, and its events stay in the home as the home's own, to change freely.

Only the person who linked a calendar, or the home's owners and admins, can switch it off or choose it for new events. Anyone in the home can sync it. A calendar someone else linked says **Linked by** and their name; if it isn't yours to change, its switch can't be used and the row says who can.

If Google or Outlook stops answering for an account (it was signed out, say), its linked calendars are still listed under that account's problem, with how their sync stands, so you can still see them and switch them off.

## Related pages

- [Ready-made apps](/help/apps-templates)
- [Logic: formulas, scripts and app jobs](/help/apps-logic)
