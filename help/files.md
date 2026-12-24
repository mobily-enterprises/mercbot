# Files, documents and pictures

Bots don't just talk: they read the files you send and make real ones for you, such as documents, spreadsheets, presentations, PDFs, charts and pictures. This page explains how to give a bot material to work with, where its files are kept and who can see them, what it can make, how to open and download results, and how to move files to and from Google Drive or OneDrive.

## Attach files to a message

1. Select **+** beside the message box, then **Attach files**.
2. Choose one or more files. Each appears above the message box straight away, with its name, its size and how much has uploaded ("Uploading 37%"); select its cross to remove it, which also stops its upload. Choosing the same file again doesn't upload it twice, and **Send** waits until every file is up.
3. Add a note if you like ("Summarise the second section"), or just send.

Select an attached file to look at it before you send it: a picture shows in its card straight away, and opens full size once it has uploaded; a document opens as its pages; any other file shows its kind and size, with **Download**. Close it with **Esc**, a click outside it, or **Close**. Its cross only removes it. Files in messages already sent open the same way.

On a computer you can also drag files from your computer onto a chat: the chat shows **Drop to add to this chat**, and the files you drop are attached exactly as **Attach files** attaches them. If the chat can't be written in (it's archived, or its bot is), it says **You can't add files to this chat** and nothing is added. Dropping a file anywhere else in Mercbot does nothing, so you never lose the page.

On a phone or tablet, select **+** then **Take a photo** to take one with your camera without leaving Mercbot: point the camera, select **Take photo**, and the photo is attached like any file (**Switch camera** turns to the other camera). If the camera can't start, Mercbot says why, with **Try again**. Use it rather than your phone's own camera app from **Attach files**: while that app is open your phone may close Mercbot, and the photo then doesn't arrive; so may a photo that was attached but not yet sent when Mercbot started again. If that happens, Mercbot says so when it opens again, with **Take a photo**.

To attach a file that's already in Mercbot, in another room, a bot's files or Home files, select **+** then **Add from files…**, choose a place, then the file or files, and select **Add**. In a folder with more than 300 files, type part of a file's name in **Find in** *folder* to find an older one. Each is copied into this chat's **Uploads** folder (the original stays where it was) and attached to your message.

Each file you attach is kept in the chat's **Uploads** folder, whoever else is in the chat: other people, bots, or people only. Everyone who can open the chat can open it there, and nobody else. The bots in the chat are told where it is and can open it now, or later in the chat when you ask about it again. If a file with the same name is already there, the new one gets a number added.

### What bots can read

| Kind of file | What the bot does |
| --- | --- |
| Documents (such as .docx, .odt, .rtf) | Reads the text with its office apps. |
| Spreadsheets (such as .xlsx, .xls, .ods, .csv) | Reads the sheets and their contents. |
| Presentations (.pptx) | Reads the slides. |
| PDFs | Reads the text. |
| Text files (such as .txt, .md, .csv, .json) | Reads them as they are. |
| Pictures (PNG, JPEG, GIF, WebP) | Looks at them. A picture sent with your message is seen straight away; for an older one, the bot looks again with your question in mind. |

### Limits

| Limit | Details |
| --- | --- |
| Each attached file | Up to 150 MB. |
| Pictures the bot can look at | Up to 10 MB each. |
| HEIC photos (common on iPhones) | Can't be opened. Send them as JPEG or PNG. |
| "This file can't be used." | A copy built on Mercbot may check every picture and video before it's kept or sent; that one can't be attached or uploaded there. |
| Very long documents | The bot reads a large amount of text, but the very end of an extremely long file may be cut off. Point it to the part you need. |

## Share links

Paste a link into your message and the bot that leads the chat can open it in the browser on the chat's computer and read the page. When a reply used the web, it ends with a screenshot of each page the bot worked on; select one to see it large or download it.

If a page needs you to sign in, the bot uses a login you've saved in the vault, asks you through a secure form, or hands you its screen for that step. It never asks for passwords in the chat. See [The bots' computer and connected accounts](/help/computer-and-apps) and [The vault: saved logins and secrets](/help/vault).

## Where a bot's files live

Every home keeps its bots' files in three kinds of folder.

| Folder | Its name in Files | Who can open it |
| --- | --- | --- |
| **The chat's folder** | **This chat** | Everyone who can open the chat, and the bots in it. Files you attach, and the files, charts and pictures bots make in the chat, go here. |
| **The bot's folder** | The bot's name, such as **Ledger's files** | Everyone in the home, and that bot in every chat it's in. It holds the bot's Knowledge files and its pages, and suits its working material, such as a bookkeeping bot's invoices. |
| **The home's folder** | **Home files** | Everyone in the home, and all the home's bots. |

So a document a bot makes belongs to the chat it was made in. To use a file in other chats, ask: "Put the budget in Home files so Ledger can use it." The bot asks on a card first, such as "Copy budget.xlsx from this chat to Home files?", with **Go ahead** and **Don't do it**, and copies or moves the file only if you select **Go ahead**. You can also do it yourself with **Copy to…** in the file browser (see [Copy or move a file to another place](#copy-or-move-a-file-to-another-place)).

Remember that Home files is seen by everyone in your home.

Inside the chat's folder, a bot keeps things tidy: **Uploads** for what you attached, **Charts** and **Pictures** for what it drew, and clear names for documents.

You can ask a bot "What files do you have?" at any time. It lists the chat's files, its own and the home's, newest first.

### See and manage the files yourself

There's one file browser, wherever you open it:

- **The home's files:** choose **Home files**, the row under **BotApp Center** at the top of the sidebar.
- **A room's files:** select **Chat details** at the top of the room and choose **Files**. It opens at **This room**.
- **A bot's files:** open its card and choose **Files**. It opens at the bot's own files. In your private chat with a bot, Chat details shows the bot's card.

On the left the browser lists every place you can open: **This room** (or **This chat**) when you opened it from one, **Home files**, **Database files**, each bot's files under **Bots**, and your rooms and chats under **Rooms and chats**. Select a place to see its files. On a phone, or in the narrow details panel, the places are a list at the top instead.

On the Home files page the place and folder you're in are in the page's address, so reloading it, going back to it or sharing its link opens the same folder, in an older room or chat too.

Each folder shows its newest 300 files and says how many older ones it leaves out. A folder with more than 5,000 files shows the newest 300 of the first 5,000 it finds, and says so.

You can upload files (**Upload**) and make a folder (**New folder**, then a name and **Make folder**) in the folder you're in. Once the files have gone up, a message says how many and where, such as "Uploaded 2 files to Home files." To find a file in a long folder, type part of its name in **Find in** *folder* above the list: it looks through the whole folder, older files included. Each file you upload shows as a card above the list, with how much has gone up and **Cancel**; several go up one at a time. One that can't go up keeps its card with the reason, **Try again** and **Remove**, and a cancelled one leaves nothing in the folder. Each file and folder has a **⋮** menu with **Open**, **Download**, **Rename**, **Copy to…**, **Move to…** and **Delete**. Deleting asks first and can't be undone; a folder can only be deleted when it's empty.

### Copy or move a file to another place

1. Select **⋮** beside the file or folder, then **Copy to…** or **Move to…**.
2. Choose the place, then open the folder you want it in.
3. Select **Copy here** or **Move here**.

Copying keeps the original; moving takes it away from where it was. If a file with the same name is already there, the new one gets a number added, such as "Report (2).pdf".

A public room you can open but haven't joined is yours to copy out of. To copy or move a file into it, or move one out of it, join it first: otherwise Mercbot says "Join this room to change its files." and nothing changes.

You can also drag a file or folder onto a place in the left column: dragging moves it. Hold **Ctrl** (**⌥** on a Mac) while you drag to copy it instead. The place says **Move to…** or **Copy to…** while you hold the file over it.

If the file comes from a private room or chat and the place you chose can be opened by more people, such as **Home files**, a bot's files or a public room, Mercbot asks first, naming the place, for example "Everyone who can open Home files will see this file." Nothing is copied or moved unless you select **Copy** or **Move** there (adding a file to a chat from your files asks the same, with **Copy**).

### Database files

**Database files** holds the files and pictures your home's records keep, such as a contact's photo or a to-do's attachment, in a folder for each table, record and field. Anyone who may see a record can open, download and copy out its files with **Copy to…**: a private table's only those who may see its records, and a table where each person keeps their own records only that person's. Nothing there is uploaded, renamed, moved or deleted by hand: they belong to their records. Dragging one out copies it. To change a record's file, open the record and choose another one. See [Your data: tables, fields and records](/help/apps-data#files-and-pictures).

Bots can read and copy them too, and put a file on a record when you ask, but they can't change them either.

### The home's own storage

By default, Mercbot keeps the bots' files. A home's owners and admins can choose to keep them elsewhere, in **Settings** → **File storage**:

- **In Google Drive:** a Google Drive account connected in the home in **Connect accounts**. Mercbot makes a folder named after the home (“Mercbot – Rossi family” for a home called Rossi family) at the top of that Drive and moves this home's files into it, and only those: the rest of your Drive stays as it is. The Home files page shows only that folder, and you can open it in Google Drive like any other. Connecting the Drive is what gives the home its reach: everyone in the home, and their bots, can find, read and change files anywhere in that Drive, not just Mercbot's folder (see [Google Drive and OneDrive](#google-drive-and-onedrive)), so a private Drive belongs in a home of your own.
- **In the home's own storage:** Nextcloud or any storage with a WebDAV address, a NAS at home included. The bots' files live there, in a Mercbot folder. A copy of Mercbot can be set to take only an address on the internet, not one on your own network, or not to offer this at all: then it isn't in the list, and a home that already kept its files there sees "This copy of Mercbot no longer offers it": the files stay there, and the bots keep using them, until you choose another place.

Changing where the files are kept moves all of them to the new place, every time, and the new place becomes an exact copy: whatever was there before is replaced. It usually takes a few minutes, and **Settings** → **File storage** shows how far it's got, with **Cancel** for owners and admins. Meanwhile the files can be read but not changed: the bots and the Home files page say "Moving this home's files…", and changes work again once it's done. Once it's done, a Google Drive folder left behind goes to that Drive's bin (Google keeps it for 30 days), and Mercbot's own copy is deleted. A move that's cancelled or fails leaves the files where they were.

Deleting a file kept in Google Drive puts it in Drive's bin, where you can still restore it.

If the Google Drive account needs signing in again (for example after you removed Mercbot's access in your Google account, which Mercbot notices within seconds), the Home files page and **Settings** → **File storage** say so. The files stay safe in Drive; the bots can't use them until it's signed in again. Changes the bots made just before, which hadn't reached Drive yet, wait on Mercbot's server and go up once it's signed in again, if that's within 24 hours of it signing out; after that they're deleted from the server, and those changes are lost. Only the person who connected the account and the home's owners and admins can sign it in again: they see **Sign in again**, and everyone else is told to ask whoever connected it.

Choosing the same Google Drive account again, even after keeping the files somewhere else for a while, uses the same folder, as long as it's still there and not in Drive's bin.

**Settings** → **File storage** shows how much space is free in that Google Drive. When less than 1 GB is free, it warns that the Drive is nearly full, and the Home files page says so too: once it's full, the bots can't save files there until you free some space in Google Drive or get more from Google.

If Mercbot's folder is put in Drive's bin, what the bots save goes to the bin with it, and Google deletes what's in the bin after 30 days. **Settings** → **File storage** and the Home files page say so. Take the folder out of the bin in Google Drive, or, as an owner or admin, select **Choose again** in **Settings** → **File storage**: Mercbot makes a new folder in the same Drive and moves the files into it. A folder deleted for good is shown the same way; choosing again then starts an empty folder.

## Documents, spreadsheets, presentations and PDFs

Each bot has a set of office apps it uses out of sight, without opening a window:

| App | What it's for |
| --- | --- |
| **WordCraft** | Documents: Word documents (.docx), .odt, .rtf, Markdown, text and HTML. It can also save PDFs. |
| **GridCraft** | Spreadsheets: Excel files (.xlsx, .xls), .ods and .csv. |
| **DeckCraft** | Presentations (.pptx). |
| **PdfCraft** | PDFs: editing, filling in forms, combining, splitting, blacking out text and signing. |

Ask for what you need in plain words:

- "Write a one-page letter to the landlord about the leaking tap, as a Word document."
- "Make a spreadsheet of these receipts with a total at the bottom."
- "Turn this report into five slides for Monday's meeting."
- "Combine these two PDFs and fill in the form on the last page."

Bots make real files: real headings in documents, formulas for totals in spreadsheets, and proper slides. They can also change files you send or files they made earlier: "Add a column for VAT to the spreadsheet you made yesterday."

### Ask for something you can check

The best results come from asking for a form you can check quickly:

- a table rather than a long paragraph, when you're comparing options;
- a spreadsheet with formulas, so you can see how a total was worked out;
- a short summary at the top of a long document;
- a chart when you're looking for a trend.

If a result isn't right, say what to change. The bot can change the same file, or make a fresh one if you'd rather.

## Charts

Ask a bot to chart some numbers and it draws the chart as a picture right in the chat, with a sentence saying what it shows, such as the highest or lowest point. Charts can be columns, bars, lines, pies, doughnuts, areas or stacked columns, with up to six series. A single series of columns shows its highest column in a second colour.

Select a chart to open it full-size with its caption and a **Download** button. Each chart is saved in the chat's **Charts** folder and listed in the bot's Library.

Bots chart real numbers only: the ones you give them, or ones they've found or worked out. For a chart inside a spreadsheet or presentation, ask for it in that file instead.

## Pictures

Bots can draw illustrations, invitations, posters and artwork, and restyle photos you send.

- **Make a picture.** "Draw a birthday invitation with balloons and a space theme." The bot posts a short line at once, and the picture follows, usually within 20 to 60 seconds. Pictures are portrait unless you ask for another shape.
- **Make a poster.** "Make an A3 poster for our summer fair with the title 'Summer Fair'." Posters, prints and flyers are drawn large (4K) and portrait (2:3, the closest shape to A sizes), ready to print; put the words you want on it in quotes. Other pictures are 1K. Ask for a size ("in 2K") or a shape ("square", "16:9 for a slide") and the bot uses it.
- **Change it.** "Make the background blue and add a banner that says Happy Birthday." The bot edits that picture, keeping everything you didn't ask to change. The earlier version stays in the chat.
- **Restyle a photo.** Attach a photo and ask: "Turn this into a watercolour." An edited photo keeps its shape.
- **Combine pictures.** Attach several, up to 14, and say what each is for: "Put our logo on this photo of the stage."
- **See options.** Ask for options or other styles and the bot makes two side by side, then talks about "the first" and "the second". Pick one and it carries on from that.

The bot makes one picture, or one pair, per reply.

### What bots won't draw

Bots never make pictures of real, named people or copies of logos. Instead, they say so in one line and make an original alternative straight away: for a person, a picture with no person in it, only objects and symbols that suggest them (for a singer, perhaps a microphone and stage lights); for a logo, an original design in the same spirit.

### Open and save pictures

Pictures show under the bot's reply. Select one to see it full-size with its caption, and to download it. Each is kept in the chat's **Pictures** folder and listed in the bot's Library with a thumbnail.

## Pages

A page is something to keep or come back to that a bot writes for you: a plan for the weekend, a guide, an invitation, a trip tracker or a checklist. Ask for one in plain words, such as "make me a page with two plans for a rainy Sunday and a packing list".

- **Mercbot's look, or its own.** Pages have Mercbot's look by default, with tabs, a numbered timeline, link cards, notes and tick-off checklists. A bot can give a page a look of its own when it fits, so an invitation can look like an invitation, and small scripts such as a countdown, a quiz that checks answers or a calculator.
- **Pictures from the chat.** A bot can put the picture it just made, or one you sent, on the page.
- **Nothing from the internet while it's open.** When a page is saved, the pictures, fonts and scripts it names are copied into it, so it never loads anything while you read it. The bot tells you if something couldn't be copied.

### Open a page

A page arrives as a card under the bot's message, with a look at its top. Select the card, or the page's name in the bot's message, and the page opens in place of the chat. The message box stays at the bottom, so you can keep talking to the bot while you read. **Close** takes you back to the same place in the chat.

- **Tick off** a checklist's items. Ticks are saved in the page, so everyone who opens it sees them; **Reset** clears them at once, and **Undo** in its place for a few seconds ticks them back.
- **Links** open in a new tab.
- **App buttons** open one of your home's apps in its own view, such as a quiz for the lesson you're reading. A page can only open apps in your home.

### Change a page

Ask the bot: "add the café's opening hours to the page". It changes the same page instead of making a new one, and the card shows the new version. Every version is kept: select **…** then **Versions** to see them, newest first (**Older versions** shows more), and **Restore** an earlier one, which asks first. A restored version comes back as it was then, with its ticks.

### Share a page

Pages are kept in the bot's folder, so everyone in the home can open them. Select **Share** at the top of a page to see who can open it: everyone in your home, by its name.

In a Private room or a private chat, a bot can't make a page by itself, because the page would reach more people than the chat's members. It keeps what it wrote as a file in the chat's folder and asks on a card whether to make it a page in the bot's files, with **Share it** and **Keep it in this chat**. **Share it** makes it a page in the bot's folder and posts its page card in the chat, which opens it; **Keep it in this chat** leaves it a file only the chat's members can open. When the bot changes a page that's already there, the card asks whether to update it instead, and **Share it** updates that page, keeping its ticks.

To show a page to someone outside the home, publish it to your website (below), or keep a copy and send them that.

### Publish a page to your website

If you already have a website, a page can go on it too, at an address of its own that anyone can open. Set the website up once in **Settings** → **Website** (see [Settings and notifications](/help/settings)), then open the page, select **Share** and, beside **Your website**, select **Publish**. The first time, Mercbot asks you to confirm, since the page will be on the internet for anyone. The page's address appears with **Copy** and **Open**.

- **What goes up** is the page with its look and pictures, without its scripts (a countdown or quiz won't run there; the text and pictures do). Your website gets a folder named after the page (for example `garden-plan/`) holding the page and its pictures.
- **Mercbot checks the address** after each upload. If the page doesn't answer there, it says so: usually the website's address in Settings doesn't match where your web server serves that folder.
- **Publish again** after the bot changes the page, to replace the copy on your website. **Unpublish** takes it off.
- A page that moves keeps its address; a page that's deleted is taken off your website.

Only the home's owners and admins publish and unpublish; everyone in the home sees where a page is published.

### Keep a copy of a page

Select **…** then **Download a copy**, or ask the bot to keep a copy. You get one web page file with the page's pictures, look and scripts inside it, which opens in any browser, offline too. To get a PDF, open the copy and print it to PDF from your browser.

## File cards and the viewer

When a bot saves a file during its reply, the file arrives as a card under its message, showing the file's name, kind and size. Select a card to open the viewer.

You can also ask a bot for files it made earlier, or any file in its folders, such as "send me the page 2 file again". It attaches each one as a new card. If it can't find a file, it says so and suggests the closest names. Replies name files rather than showing where they're stored; the cards are how you get them.

- **.xlsx and .csv spreadsheets** show as a grid, with a tab for each sheet: at most 10 sheets, 500 rows and 40 columns. Download the file to see the rest. Numbers and dates in an .xlsx show as the spreadsheet formats them, such as $84.60, 1,234, 13% or 20/11/2026.
- **Other spreadsheets, documents, presentations and PDFs** show as pictures of their pages, so they look right on any device, phones included. The viewer shows the first 20 pages; download the file to see the rest.
- **Pictures** show as they are.
- **Text files** show their text.
- **Download** (the arrow at the top) saves the file to your device.
- **Edit on computer** opens a document, spreadsheet, presentation or PDF in its app on the computer of the file's chat, where you can change it yourself. It isn't offered for files in a bot's own folder, which the chat's computer can't see. See [The bots' computer and connected accounts](/help/computer-and-apps).

If a file can't be previewed, the viewer offers to download it instead.

## The Library

What a bot made is gathered in its **Library**. Open its card and choose the **Library** tab. It lists only what was made in chats you can open: the bot's newest 400 things and every one you pinned. When it leaves older ones out, it says so under the list; they're still in the files of the chats they were made in.

- Files, charts, pictures and pages are listed newest first, grouped by day: **Today**, **Yesterday**, then dates. Each shows how long ago it was made, such as **5m**, **3h** or **2d**.
- Each day shows five items; select **Show more** for the rest.
- Hover over an item to see what it is, which bot made it and when, and for a page who can open it.
- Select **…** beside an item, or right-click it, and choose **Pin** to keep it at the top under **Pinned**. **Unpin** puts it back.
- Select an item to open it in the viewer; a page opens in place of the chat.

A page's menu also has **Open**, **Share…** and **Delete**:

- **Share…** is the page's **Share**, saying who can open it (see [Share a page](#share-a-page)).
- **Delete** asks you to confirm, then deletes the page for good, with its versions, and takes it off your website if it was published there. Its cards stay in every chat, marked **Deleted**, and no longer open.

You can also find files by name with the search palette (**Ctrl+K**). Matching files are listed before messages, and a file opens in the chat it was made in.

## Google Drive and OneDrive

A Google Drive or OneDrive account connected in **Connect accounts** is the home's, like every connected account: everyone in the home, and their bots, can find, read and change files anywhere in that drive, not just Mercbot's folders, and bots can copy files between Mercbot and it in any of the home's chats. Connecting one says so first. A private drive belongs in a home of your own: inviting someone to a home shares everything in it, its accounts included.

### Save a copy to a drive

"Save the report to my Drive." The bot puts a copy in a Mercbot folder in the drive and gives you its link. Files up to 25 MB can be copied this way. If you have several drives connected, say which.

### Bring files in from a drive

- **Find files.** "What did I last work on in OneDrive?" or "Find the lease agreement in my Drive."
- **Read one.** The bot can read the text of a document, spreadsheet or presentation in the drive.
- **Keep a copy.** The bot can download a file, or convert one first (for example a Google Doc into a Word document or PDF). The copy arrives as a file card.

### Change things in a drive

Bots can also make folders and documents in the drive, move, rename and copy files, and put files in the bin (they can be restored from there, usually for about 30 days). Sharing a file with someone, or commenting on a Google file under the account's name, only happens when you've asked for exactly that; otherwise the bot asks first. Each change leaves a line in the chat.

For connecting drives and switching individual actions on or off, see [The bots' computer and connected accounts](/help/computer-and-apps).

## Keep a copy of your work

Files stay in the chat they were made in, but it's wise to keep your own copy of anything important.

- **Download it** from the viewer or the full-size picture view.
- **Save it to a drive** by asking the bot.
- **Put it in Home files** if other chats will need it.
- **Pin it in the Library** so it's easy to find.

Deleting a chat deletes its files with it, for everyone in it, and can't be undone, so download anything you want to keep first. Archiving a chat keeps everything, read-only.

## Questions

### Can bots in other chats see files I sent in one chat?

Not unless you ask. Files you attach stay in that chat's folder, for everyone who can open the chat. To make a file available to every bot in the home, ask a bot in the chat to put it in **Home files**: it asks first on a card. Or copy it there yourself with **Copy to…**.

### The bot says it can't open my photo.

It's probably a HEIC photo. Send it as a JPEG or PNG instead. Pictures over 10 MB are too big for the bot to look at; send a smaller copy.

### The bot says it can't make pictures.

Making pictures depends on Mercbot's picture service being set up. If you run your own copy of Mercbot, see [Running your own copy of Mercbot](/help/own-copy).

### Can a page do anything to my account?

No. A page runs sealed off from the rest of Mercbot: it can't read your account, your files or your other chats, loads nothing from the internet, and can't move you to another site. It can open a web page in a new tab, or one of your home's apps, only just after you click or press a key: on a link or button in the page or, for a few seconds, on the card you opened it from. Still, never type a password or other secret into a page: a page's own script can't be stopped from sending its own page somewhere else.

### Can I edit a document myself?

Yes. Open it from its file card and select Edit on computer. It opens in its app on the chat's computer. Or download it and edit it on your own device, then send it back.

## Related pages

- [Messaging and working together](/help/messaging)
- [The bots' computer and connected accounts](/help/computer-and-apps)
- [Rooms, people and bots](/help/chats)
- [Bots: add, shape and archive](/help/bots)
- [Apps: what they are and when to use them](/help/apps)
- [Fixing common problems](/help/troubleshooting)
