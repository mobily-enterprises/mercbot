# Settings and notifications

Settings is where you choose how Mercbot looks and behaves for you, manage your home's files, reset your chats' computers, and keep the home's vault. What's yours rather than the home's (your profile, your homes, your notifications) is on **Your account**. This page goes through Settings section by section, then Your account and each bot's own options. It ends with how Mercbot shows that a bot needs you, its notifications, and how errors appear.

## Open and close Settings

- Open the account menu and choose **Settings**, or press **Ctrl+,**. Settings opens on **All settings**, the list of its sections, for you to choose one.
- In the search palette (**Ctrl+K**), type "Settings" to jump straight to a section, such as **Settings: Vault**, or what you're looking for, such as "passwords". "Notifications" finds **Your account**, where they are.
- **See spending** in the account menu opens **Spending**. Any other link to a section opens that section.

Settings opens over the app. Its sections are the home's: **General**, **Computer**, **Permissions**, **File storage**, **Website**, **Templates**, **Main bot and Builder**, **Bots' common knowledge**, **Recurring tasks**, **Vault**, **Spending**, **Mercbot account** and **About**. Members of the home see only the sections they use: **General**, **Computer**, **Permissions**, **Templates**, **Bots' common knowledge**, **Recurring tasks**, **Vault**, **Spending**, **Mercbot account** and **About**; the others (**File storage**, **Website** and **Main bot and Builder**) are for owners and admins, and a link to one of them opens **All settings** for a member. On a computer they're listed on the left, beside the section you choose. On a phone, Settings fills the screen and shows the list or one section; **All settings** at the top of a section returns to the list. Close Settings with **×** (**Close settings**), on the list or in any section, with **Escape**, or with a click outside. The section open is in the page's address, so reloading or going back to it opens the same section. **Help** beside each section's title (on a phone, its **?** icon) opens its part of this page in a new tab.

Most controls apply as soon as you change them. The exceptions say so: forms in **File storage** and the **Vault** have their own **Save** button.

## General

### Account

Your name and email address, with a button to copy the email. **Your account** opens your account page (see [Your account](#your-account)). There's no **Sign out**: Mercbot opens with `mercbot open` (see [Running your own copy of Mercbot](/help/own-copy)).

### Appearance

- **How you use Mercbot:** **Amazing!** (just talk to Mercbot; it takes you wherever the work is) or **Classic** (rooms, bots, apps and settings in the sidebar, everything in view). It's kept on this device. In Classic, the account menu's **Amazing! mode** switches to Amazing! too.
- **Theme:** **Follow system**, **Light** or **Dark**. It's saved to your account, so it follows you to other devices.
- **Accent:** the colour of your messages and the send button: **Bot colour** or **Black**.
- **Language:** your bots reply in this language. The list can be searched, and shows each language in its own words with the English name beside it.
- **Spell check while typing:** for the message box.

### System

**Microphone:** the microphone used for dictation and voice conversations.

### Home

The home you're in:

- **Home name:** owners and admins type a new name and select **Save**; **Escape** puts back the name it has. Everyone in the home sees the new name at once, in the sidebar and the list of homes. Members see the name, and that owners and admins change it. A name can't be empty, and has at most 160 characters. See [Homes](/help/homes).
- **Tone:** how your bots talk: **Serious**, **Serious but balanced**, **Neutral** (the default), **Slightly playful** or **Very playful**. The home's owners pick one and it's kept at once; everyone else sees it, and that only owners change it. A bot an owner gave its own tone on its card keeps that one. Chats inside apps stay calm: never more playful than Neutral. See [A bot's tone](/help/bots#a-bot-s-tone).

### Bots

- **Time zone:** used for routines and the times your bots mention. The list can be searched and shows the time now in each zone.

Language, accent, time zone, spell check, microphone and how you use Mercbot are kept on the device you're using: set them on each computer or phone you use. The home's name and tone are kept for the whole home.

## Permissions

- **Auto-review:** when it's on, your bots review each action against your rules before doing it, and ask you first when it changes or sends something.
- **Always ask:** actions that fit one of these rules always stop for your yes.
- **Allow without asking:** actions that fit one of these rules go ahead without a card.

Select **Add rule** beside a list, describe one kind of action in plain words (for example "set up a weekly reminder") and choose **Add**. The **×** beside a rule deletes it. If two rules disagree, asking wins. Your rules are yours alone, and Mercbot's own safety checks always apply on top. See [Approvals, safety and privacy](/help/approvals-and-privacy).

## File storage and Website

### File storage

Where the home keeps its bots' files:

- **On Mercbot:** Mercbot keeps the files for you.
- **In Google Drive:** choose one of the Google Drive accounts connected in the home in Connect accounts, and select **Save and move the files**. Mercbot makes a folder named after the home (“Mercbot – Rossi family” for a home called Rossi family) at the top of that Drive and moves this home's files into it; the Home files page shows only that folder, and the rest of the Drive stays as it is. With no account connected yet, **Connect Google Drive** opens Connect accounts. If the account needs signing in again, this section says so and, for whoever can (the person who connected it, and owners and admins), shows **Sign in again**. It also shows the Drive's free space and warns when less than 1 GB is free. If Mercbot's folder is in Drive's bin (or was deleted), it says so: what the bots save goes to the bin with it, and Google deletes the bin's files after 30 days. Take the folder out of the bin in Google Drive, or select **Choose again** to have Mercbot make a new folder in the same Drive and move the files into it.
- **In the home's own storage:** Nextcloud or any storage with a WebDAV address. Fill in the **Address**, **Username** and **Password**, tick **It's Nextcloud** if it is, and select **Save and move the files** (just **Save** when the files are there already). Mercbot checks the storage before saving the choice, and the files live there in a Mercbot folder.

Saving another place moves all the home's files there (its button says **Save and move the files**), every time, and the new place becomes an exact copy of them: whatever was there before is replaced. This section shows the move as it goes, with **Cancel** until it's done. Meanwhile the files can be read but not changed, and the chats' computers sleep; a command a bot started before the move is waited for (at most 30 minutes), as it may still save files. Once it's done, a Google Drive folder left behind goes to that Drive's bin, where Google keeps it for 30 days, and Mercbot's own copy is deleted; a copy in the home's own storage stays. A move that's cancelled or fails leaves the files where they were and says why. If the files can't be read where they are, for example in a Google Drive that needs signing in again, Mercbot says so and offers **Switch without the files**, which leaves them there.

Only owners and admins can change this. See [Files, documents and pictures](/help/files).

### Website

Where the home's pages are published, if you have a website of your own:

- **A folder on this computer:** a folder a web server already serves. Enter its whole **Folder** path, such as `/var/www/html/pages`. Only the people who run this copy of Mercbot are offered it, as Mercbot writes there with the computer's own rights; on Mercbot on your own computer, that's you.
- **S3-compatible storage:** Amazon S3, Cloudflare R2, Backblaze B2, MinIO and the like. Enter the **Endpoint** (empty for Amazon S3), the **Bucket**, its **Region**, an optional **Folder in the bucket**, and an **Access key** and its **Secret** that may list, read, write and delete in the bucket. Unless you run this copy of Mercbot, the storage and the website's address must be on the internet: an address on a private network, such as `localhost`, `192.168.…` or `10.…`, is refused.

Then enter **Its address on the web**: where the web server serves that folder, such as `https://example.com/pages/`. Select **Save**: Mercbot checks the folder or the bucket before saving, and says what's wrong if it can't use it. The access key and secret are kept locked with the vault's key and never shown again; leave them empty to keep the saved ones.

Each page you publish goes in a folder of its own there, at the address followed by the page's name. Mercbot only ever replaces or removes folders it put there itself. While pages are published, the folder or bucket can't be changed and **Remove website** doesn't ask anything: it says which pages are published and that each is unpublished from the page's **Share**. With none published, it asks first, then forgets the website. A new address or place asks for confirmation again at its next first publish. Only owners and admins set this up. See [Publish a page to your website](/help/files#publish-a-page-to-your-website).

## Computer, Templates and Vault

### Computer

**Your chats' computers.** Each chat has one computer, which belongs to that chat and is used by the bot that leads it.

- **Update** shows **Up to date**. Their browsers are kept up to date for you, all at once, and updating keeps their saved sign-ins.
- **Reset** starts afresh the computers of the chats only you are in. Open pages close, and saved sign-ins and website data are cleared. A chat with other people in it keeps its computer, as it's theirs too. Your chats, routines and skills stay. Mercbot asks first, then says how many computers it reset.

See [The bots' computer and connected accounts](/help/computer-and-apps).

### Templates

**Your home's templates:** the templates your home made, each with its tag, its description and how many bots use it, such as **Used by 2 bots**. Everyone in the home sees the list; Mercbot's templates are in **Add bots** and at [/templates](/templates). Owners and admins can change and delete them:

- **Edit** opens the template on the same screen it was made on: change any part by typing, or under **Ask for changes** ask the bot to change it, with **Undo**. See [Make your home's own template](/help/bots#make-your-home-s-own-template).
- **Save** first says what it reaches, such as **Changes reach 2 bots from their next reply**, then saves. Each of those bots' **Instructions** then shows what changed and who changed it, for example "Instructions and getting started changed by Ada".
- If someone else saved the template after you opened it, your save is refused with "Someone saved *tag* since you opened it. Open it again to see their changes." Close it and open it again.
- **Delete** works only for a template no bot uses, and asks first. For one in use, change those bots' template first, with **Change template** on each bot's card.

### Main bot and Builder

- **Main bot:** the bot your home starts with. It can't be archived, so you always have someone to talk to.
- **Builder:** the bot that makes and changes your home's apps. See [Apps: the Builder](/help/apps-builder).

Owners and admins pick each from the home's bots; everyone else sees which bots they are. A bot's card shows a **Main bot** or **Builder** chip when it is one, and owners and admins have **Change in Settings →** there.

### Bots' common knowledge

What people asked a bot to tell every bot, such as a date or an allergy. Every bot reads it in every chat. It's listed newest first, each with who asked for it, through which bot, and when; **Show older** reads further back. The person who asked for it, and the home's owners and admins, remove it with its bin, and every bot stops reading it from its next reply. Each bot's card links here: "*Bot* also knows the home's common knowledge (3) →". See [What bots remember](/help/memory#bots-common-knowledge).

### Recurring tasks

Everything your home does by itself, in one list: each routine and watch in the chats you can open, and each app's job. They're grouped by bot, with apps' jobs last. Each shows:

- its name and kind (**Routine**, **Watch** or **App job**), and the chat or app it runs in, which opens it when you select it;
- when it runs, in words, with its next and last run;
- whether it's on, **Paused**, or needs attention, with why (for example "Paused after 5 failed runs in a row", or for a watch "Paused after firing more than 30 times in an hour");
- what its runs cost in the last 30 days, and how many times it ran.

Use the switch to pause or resume a task, and **⋯** for **Open chat** (or **Open app**), **Edit** and **Delete**. The same rules apply as everywhere else: anyone who can open a chat can pause its routines and watches, only the person who set one up can resume or edit it, because it runs as them, only they or the home's owners and admins can delete a routine, and only owners and admins switch an app's jobs.

The chips at the top show only routines, watches, app jobs, paused tasks or the ones that need attention, and **By bot** changes to **By cost** to put the costliest first. Owners and admins see what every task cost, and a line for the tasks in chats they can't open, without their names; members see what their own tasks cost. Apps' jobs run without AI. Costs are counted from when this list began, so older runs show **No cost yet**. A bot's card links here from its **Recurring tasks** ("All of *Chef*'s recurring tasks, with what they cost →"), showing just that bot's tasks under the chip **Only Chef**, and a chat's **Chat details** does the same for that chat's with **See all, with what they cost →**. Clear the chip to see everything.

### Vault

The home's saved logins, cards, secrets and contact info, with tabs and search. Everyone in the home shares it and can show an item's hidden values with the eye button on its row. Only the home's owners and admins add, change and delete items: they have **New item** and the pencil and bin buttons. See [The vault: saved logins and secrets](/help/vault).

## Spending

**Spending** shows what your bots' work cost at the AI providers, on the keys this copy of Mercbot uses. It only reports: nothing is ever paused or refused because of what was spent.

- **This month:** the whole home's spending so far for owners and admins, and your own use for members (what the home's bots did for you).
- **Spending:** a report of a **Day**, a **Week** (Monday to Sunday), a **Month** or a **Custom range** of up to a year, with arrows to step back and forward: the total, a chart by day, and the totals by kind (**AI**, all the bots' AI work in one line with what it cost and its AI calls; **Pictures and photo reading**, the pictures made and the photos read for the Vault, with how many of each; **Computer time**, the chats' computers; and **Commands**), by bot and, for owners and admins, by person, where **Bots' own work** is what nobody asked for at the time, such as the chats' computers and bots tidying their memory. Days and months are UTC's, the same for everyone. Day-by-day totals are kept 13 months, so for an older month choose **Month**: it shows the month's totals, without the chart. **Download CSV** saves the same period as a spreadsheet file, one line per day (per month, for those older months), bot, person and kind; when an AI provider didn't say what some uses cost, **Uses of unknown cost** counts them beside what was spent, and a line whose cost is all unknown leaves **Spent** empty rather than $0. Members see and download their own use.
- **Internet today:** how much the home's bot commands have downloaded and uploaded today (UTC), of the most they may in a day, and when it starts again; and what one command and one bot may use. Everyone in the home sees it, as the day's limit is the home's.
- **How spending is counted:** what the figures are, as below.

The account menu's first row, **Spending**, shows this month's figure; on a computer, hover over it for whose figure it is and **See spending**, which opens this section; on a phone they're right under it.

### How spending is worked out

Each piece of work is counted once it's done, for the home, bot and person it was for:

- **An AI call** counts what the AI provider says it cost. When the provider doesn't say, its cost is unknown: it's counted apart, shown as "+ unknown" beside what was spent (or "Unknown"), never as $0. A call that fails costs nothing. One cut off before it finishes, or that comes back without its own figures, is counted from its size, as an estimate, at a cost that's unknown.
- **A picture**, or a photo read for the Vault, counts what the call to the pictures AI cost.
- **A chat's computer** counts the time it's awake, paused while unused included, for the bot that leads the chat, every ten minutes while it's awake and the rest when it sleeps. It costs nothing.
- **Commands** count the time they ran. They cost nothing.

What your AI accounts have left is on each provider's own website.

## Mercbot account and About

### Mercbot account

Linking a copy of Mercbot to your account on another Mercbot that connects accounts for it (its hub) lets the copy connect Google, Microsoft and GitHub without registering any apps of its own. Your mail, calendar and files still travel straight between the copy and those services.

- **Not linked:** type a **Name for this copy** and select **Link**. Approve the link in the tab that opens, signed in to your account on the hub, and check it shows the same code.
- **Linked:** shows the hub and the copy's name, with **Unlink**. The person who linked the copy can unlink it, and so can the owners and admins of a home they're in (or of any home, once that person's account is gone). **Unlink** asks first, because it signs out every account connected through the hub, in every home. The home's **Activity** records who unlinked it.

If no hub is set up for a copy (`MERCBOT_HUB_URL`), the section says so. See [Running your own copy of Mercbot](/help/own-copy).

### About

The version, with a button to copy it. Mercbot on your own computer is updated with `mercbot upgrade` there; any other copy is updated by whoever runs it.

## Your account

**Your account** in the account menu (your picture or initials at the bottom of the sidebar), or **Settings** → **General** → **Your account**, opens your account page. It has what's yours rather than a home's:

- **Profile:** your picture (upload or **Remove avatar**) and **Display name**. Your email is shown but can't be changed here. Your picture also shows on the account button at the bottom of the sidebar; without one, the button shows your initials.
- **Your homes:** every home you're in, each with your role in it (**Owner**, **Admin** or **Member**; a home you own says **You own this home**) and **Open**, which goes to it. **Make a new home** makes another, as the home switcher's **Create a home** does. If you're in no home yet, it says so.
- **Preferences:** your language, time zone, date and number formats, currency and avatar size, saved with **Save preferences**. An account whose time zone is still UTC takes the device's the first time you open a home on it (the one chosen in **Settings** → **General**, or your browser's). Each device does this only once, so if you want UTC, choose it again here.
- **Notifications:** this device's notifications and which news notifies you (see [Notifications](#notifications)).

The theme and accent colour, your bots' rules and this month's spending are in **Settings** itself (**General**, **Permissions** and **Spending**), so they aren't repeated here.

Mercbot doesn't send product, activity or security emails yet, so there are no email switches.

The bar at the top says **Your account**. Its back arrow returns to your home (on a wide window, where the list of sections shows beside the open one, the **×** in its place does). On a phone the list comes first, and each section opens on its own page, with the back arrow returning to the list.

## Notifications

**Your account** → **Notifications**: notifications on this device when a bot has news, while Mercbot is closed (see [Install Mercbot as an app](/help/install)). They're yours, the same in every home you're in. Each change applies at once.

- **Notifications on this device:** allows them here; the browser asks first. Each phone, tablet or browser is turned on separately. On an iPhone or iPad, notifications work once Mercbot is on your Home Screen, and **Show me how** shows the steps. If the browser blocks them, it says so, and **Show me how** gives the steps to allow them again in the browser's own settings, since a website can't ask again. Inside another page's frame, such as a preview, Mercbot doesn't remind you: browsers never allow notifications there.
- **Do not remind me about notifications being off:** shown while this device's notifications are off. Mercbot then stops asking when it opens and stops showing the reminder bar at the top, on this device.
- **Send a test notification:** shows one here now, once this device is on.
- **Routine and watch results:** when a routine or a watch your bot runs for you has something.
- **A bot is waiting for you:** a question, an approval, a draft to check or an account to connect.
- **Messages and mentions:** messages in your chats with a bot and your private chats with a person, and in rooms when someone mentions you.
- **Show message text:** off, a notification says only who it's from and which chat, not what it says.
- **Quiet hours:** no notifications between two times, in your bots' time zone. Nothing is lost: it's all in the chat.
- **Your devices:** each device that gets them, with **Remove**.

A notification waits about 15 seconds and goes only if you haven't read the chat in Mercbot by then. A chat's notifications show as one, and opening it goes straight to the chat. A muted chat never notifies. Your settings are the same on every device; which devices get them is up to each one.

## Each bot's own settings

A bot's own options are on its card: select the bot under **Bots** in the sidebar, then the chat's name at the top (your chat with a bot shows its card as its **Chat details**), or select it under **Bots** in a room's **Chat details**.

- **Name:** its maker and the home's owners and admins edit it in place. The tag under it is the bot's template; select it to go to **Instructions**.
- **Details** tab:
  - **Instructions:** the template the bot follows, read-only, with **Change template**, and its own **Additions**, which its maker and the home's owners and admins edit. See [Bots](/help/bots).
  - **Knowledge:** what the bot knows in every chat it's in. See [What a bot knows](/help/bots#what-a-bot-knows).
  - **Tone:** **Same as the home** or a level of its own, which the home's owners choose. See [A bot's tone](/help/bots#a-bot-s-tone).
  - **Rooms memory:** what the bot remembers of the Public rooms it's in, and a link to the home's **Bots' common knowledge** in Settings. See [What bots remember](/help/memory).
  - **Recurring tasks:** the bot's routines and its watches on the home's apps, in one list, each with when it runs, its chat and a switch, when it has some, and a link to all of them in **Settings** → **Recurring tasks** with what they cost.
  - "Uses this chat's computer" with **Open**, when the bot leads the chat you opened its card beside.
  - A **Main bot** or **Builder** chip when the bot is one, and for owners and admins a link to **Settings** → **Main bot and Builder**.
  - **Archive**, for the bot's maker and the home's owners and admins.
- **Files** (the file browser, open at the bot's own files, with every other place you can open beside them) and **Library** (what it made in the chats you can open) tabs.

A room's own options are in its **Chat details**: its people and bots, whether it's Public or Private, its files, its computer, which of its bots leads it, and its recurring tasks, and **Leave room**, **Archive** (a Public room) or **Hide from sidebar** (a Private one), and **Delete room**. See [Rooms, people and bots](/help/chats).

The outside services you connect, their accounts and their tool switches are in **Connect accounts**, in the sidebar.

## Signs that a bot needs you, and notifications

Mercbot shows news inside the app:

| Sign | Where | Meaning |
| --- | --- | --- |
| A dot on the chat's row | Sidebar | Something new arrived since you last looked. |
| An amber dot and **Waiting for you:** with a task | Sidebar | A bot in the chat has handed you its screen and is waiting. |
| **Draft:** in the preview | Sidebar | You started a message in this chat and didn't send it. |
| The bot's face changing | Sidebar (a chat of you and one bot) and chat | The bot is working, for example on a routine. |
| A status line | Chat | What the bot is doing right now. |
| A "new" divider | Chat | Where the messages you haven't seen start. |
| A card with buttons | Chat | The bot is waiting for an answer: an approval, a draft to send, a sign-in form or a question. |
| A dot on the menu button | Phone | Another chat has something new. |
| **Needs sign-in** or **Needs more access** | Connect accounts | An account needs signing in. |

Right-click a chat and choose **Mark as unread** to keep it in view for later.

Mercbot can also tell you on your phone or computer, with notifications you turn on in **Your account** → [Notifications](#notifications): a routine's or a watch's result, a bot waiting for you, and messages and mentions. It doesn't send emails when a bot replies or a routine runs. Everything waits in the chat, marked unread, whether or not a notification went.

## How errors appear

- **Something you did didn't work:** a short message appears briefly, such as "Your message didn't send." or "That didn't work. Try again."
- **In a form:** the problem shows beside it, such as a vault item or a storage address that couldn't be saved.
- **A bot's job went wrong:** the bot says so in the chat. A reply that fails or runs out of time ends with the bot's own account of what it did and what's left. A routine that couldn't finish says it'll try again at the next scheduled time.
- **A dropped connection:** Mercbot retries sending and waiting for replies by itself, so a brief drop usually goes unnoticed.
- **The screen:** if a chat's computer can't be shown, the live view says **Couldn't reach the screen**, with **Try again**.
- **Mercbot doesn't start:** the page explains, with a **Reload page** link.

For fixes, see [Fixing common problems](/help/troubleshooting).

## Questions

### My language or time zone changed on another device. Why?

Language and time zone are kept per device. Set them in **Settings** → **General** on each device you use.

### Who can change where the home's files are kept?

The home's owners and admins, in **Settings** → **File storage**, which members don't see.

### Does Reset delete my files or vault?

No. It clears the computers' browsers only, in the chats only you are in: open pages, sign-ins and website data.

## Related pages

- [Rooms, people and bots](/help/chats)
- [Approvals, safety and privacy](/help/approvals-and-privacy)
- [The vault: saved logins and secrets](/help/vault)
- [The bots' computer and connected accounts](/help/computer-and-apps)
- [Homes: Mercbot for families and businesses](/help/homes)
- [Bots: add, shape and archive](/help/bots)
- [Fixing common problems](/help/troubleshooting)
