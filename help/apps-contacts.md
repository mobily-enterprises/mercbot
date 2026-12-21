# Contacts in your apps

Your home's contacts are shared by every app that uses them: the **Contacts** and **CRM** BotApps, and any app you or the Builder make with an **Address books** part. Link a Google or Outlook address book once, by picking it, and its contacts come into the home, kept in step both ways.

## Before you start

Connect the account the address book is in, from **Connect accounts**: **Google Contacts** for Google, **Outlook** for Outlook, **CardDAV contacts** for iCloud, Fastmail, Nextcloud or another CardDAV server. The app must also be allowed to use it: an owner or admin turns it on in the app's **Logic** tab, under **Connected accounts its scripts may use**. If either is missing, the Address books list says so; when the account is what's missing, its button opens **Connect accounts** on it, where you add it. A CardDAV address book shows in an app once **CardDAV contacts** is turned on there.

## Link an address book

1. Open the Contacts app and go to **Address books**. In another app, open the screen with its Address books part.
2. Each connected account is a card. **All contacts** is the whole account; each group you made there, such as **Work**, is its own row.
3. Switch one on. Its contacts come in a page at a time while the list is open, with a bar showing how far it has got.

To share fewer people, link one group instead of the whole account.

## Everyone in the home sees them

A linked address book belongs to the home: everyone in it sees its contacts, in every app that uses the home's contacts. The list says so before you link anything.

## Where each contact comes from

Every contact says where it comes from: **Google** or **Outlook** beside it in the list, and on its page the account and address book, such as `Google Contacts: pat@example.com · Work`. Someone you added here says **Added here**. The same person in Google and in Outlook shows as two contacts, one from each.

## Changes go both ways

- **From Google or Outlook:** a change there shows here within 15 minutes; your Mercbot does this itself, even with no app open.
- **From here:** change a linked contact anywhere (a form, the Data tab, another app, or a bot), and the change is made in Google or Outlook first, then here. Only the first email, phone, organisation and address are changed there; anything else you keep there stays.
- **New contacts:** on the Address books list, **Put new contacts here** on one linked address book, and new contacts made in the home's apps go there first.
- **Removing** a linked contact removes it there too.

A contact whose email in Google or Outlook isn't an address (a name typed in its place, say) comes in with its next one that is, or with none; a birthday that isn't a real day comes in empty. If the home won't take one of a book's contacts (an app's rule on saving), the book's row says so in red, and it's tried again every 15 minutes.

An account connected before contacts could be changed from here needs signing in again in **Connect accounts** first: until then it keeps reading, and a change made here is refused, saying why.

## Unlink an address book

Switch it off. Nothing more comes from it, and its contacts stay in the home as the home's own.

Only the person who linked an address book, or the home's owners and admins, can switch it off or choose it for new contacts. Anyone in the home can sync it. An address book someone else linked says **Linked by** and their name; if it isn't yours to change, its switch can't be used and the row says who can.

If Google or Outlook stops answering for an account (it was signed out, say), its linked address books are still listed under that account's problem, with how their sync stands, so you can still see them and switch them off.

## Related pages

- [Calendars in your apps](/help/apps-calendars)
- [Ready-made apps](/help/apps-templates)
