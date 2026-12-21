# The vault: saved logins and secrets

The vault is your home's password and secret manager: website logins, secrets such as an API key or the Wi-Fi password, payment cards and contact details, in one place everyone in the home shares. Its owners and admins add and change items; everyone in the home can look at them. Bots sign in to websites with its logins without ever seeing a password: you save a login once, and when a bot reaches that site's sign-in page, Mercbot types it in for the bot. This page covers what the vault keeps, who changes it, how to add items (one at a time, from a photo or from a CSV file), change and show them, how bots use them, the secure form bots use when nothing is saved, and how payments work.

## What the vault keeps

Open **Settings** → **Vault**. Items come in four kinds, each with its own tab:

| Kind | What you save | What's sealed |
| --- | --- | --- |
| **Logins** | Website, username or email, password, notes | The password and notes |
| **Cards** | Card number, expiry, security code, name on card, nickname, billing address | The number, security code and billing address |
| **Secrets** | Name, value, notes | The value and notes |
| **Contact info** | Label, full name, address, city, region, postal code, country, phone, email | Nothing: it's stored as ordinary details |

"Sealed" means encrypted before it's stored, with a key kept by the server. Only what you need to recognise an item stays readable: a login's website and username, a secret's name, or a card's type, last four digits and expiry.

The vault belongs to the home, like its connected accounts. Everyone in the home sees its items and can show their hidden values, and the home's bots can use its logins in any chat, Public or Private, for whoever asked. Only the home's owners and admins add, change and delete items; everyone else sees "Owners and admins change the Vault." Nobody outside the home can see it. To keep a login to a few people, save it in a home only they are in: making another home is quick.

## Add an item

1. Open **Settings** → **Vault**.
2. Select **New item** at the top, then **Login**, **Card**, **Secret** or **Contact info**. Only the home's owners and admins have **New item**.
3. Fill in the form and select **Save login**, **Save card**, **Save secret** or **Save contact info**. **Cancel** closes the form without saving.

The save button only works once the required details are there:

- **Login:** a website (such as `example.com`) and a password. Username and notes are optional.
- **Card:** a valid card number and an expiry written as MM/YY. The security code, name, nickname and billing address are optional. Select **+ Add a billing address** to add one.
- **Secret:** a name (such as `Office Wi-Fi`) and a value. Notes are optional.
- **Contact info:** at least a name, an address, an email or a phone number.

While you type a card's security code or a secret's value, the eye button shows or hides it.

A card is typed in: the card form has no photo buttons, because reading a card from a photo would send its number to an AI, and a card's number never goes to one.

Owners and admins can also save a login without opening Settings: when a bot shows a secure form to sign in, leave **Save securely to *home*'s vault** ticked (see below). The login goes in the home's vault, like any other item.

## Fill in contact info from a photo

The contact info form can be filled in from a photo of a business card, a letter, an envelope or another document that shows the details.

1. Select **New item** → **Contact info**.
2. Select **Upload a photo** and choose a picture, or select **Scan with camera**, point the camera at the document and select **Take photo**. The camera is only on while its view shows; **Cancel** turns it off.
3. Mercbot fills in the details it could read and says **Filled in from the photo. Check each detail before saving.**
4. Check and correct each detail, add a label if you like, and select **Save contact info**.

Google's Gemini reads the photo; it's sent once, as a smaller copy, and isn't kept by Mercbot. What reading it cost counts in the spending of the home you have open, like any AI call, and shows in **Settings** → **Spending**. Only contact details are read this way, never a login or a card. If a photo can't be read, the form says so and you can type the details in. If whoever runs your copy of Mercbot hasn't set up the picture service, the form says reading photos isn't set up and you type the details in.

## Import from a CSV file

You can add many items at once from a .csv file whose first row names its columns, such as the export of a password manager, a browser's saved passwords or an address book.

1. Select **New item** → **Import from a CSV file**.
2. Choose the file.
3. Check what the rows are: **Logins**, **Cards** or **Contact info**. Mercbot guesses from the column names (a password column means logins, a card number column means cards); select another if it guessed wrong.
4. Under **Which column fills each detail**, check the column chosen for each detail, or pick **Not used**. Common names, such as url, username, password, cvv or zip, are matched for you.
5. Check the preview: how many items will be added, the first five as they'll be saved, and each row that can't be saved, with why (for example, a login with no password). Passwords, notes, security codes and billing addresses show as dots, and card numbers by their last four digits.
6. Select **Import** and the number of items.

Good to know:

- The file is read in your browser. Only the details of the items you import are sent, and they're checked and sealed exactly like items you add by hand.
- A website address such as `https://www.example.com/login` is saved as `example.com`, and an expiry such as 7/2028 or 2028-07 as 07/28.
- A file can have up to 5,000 rows and be up to 10 MB. Items are saved 100 at a time; if a group can't be saved, the import stops there and says how many items were added. Select **Import** again to add the rest; the items already added aren't added twice.
- Importing the same file twice adds its items twice. Delete the copies you don't want.
- A password manager's export holds your passwords in plain text. Delete the file once the import is done.

## Find, change and delete items

- The tabs **All**, **Logins**, **Cards**, **Secrets** and **Contact info** show how many items each has.
- The **Search** box finds items by their name and the details shown in the list.
- Each row shows what identifies the item: a login's username, a card's type, last four digits and expiry, a secret's name, or a contact's name and address.

To see an item's hidden values, select the eye button on its row. Everyone in the home can: a login shows its password and notes, a secret its value and notes, and a card its number, expiry, name, security code and billing address, each with **Copy**. One item shows at a time; select the eye again to hide it. It also hides when you show another item, close Settings or after a minute.

To change an item, for example after you change a password, select the pencil button on its row. The form opens with what you saved; the hidden fields start empty, and leaving one empty keeps what's saved. Select **Save changes**.

To delete an item, select the bin button on its row and confirm. It's removed from the vault, and the home's bots can't use it any more. Only the home's owners and admins change and delete items, so only they have these buttons.

## How bots sign in with a saved login

When a website needs a login, a bot tries these in order:

1. **A login you gave it for this task.** If your message includes a login for the site, such as a demo shop's published test login, the bot types it in.
2. **The vault's login for that site.** Mercbot finds the vault login whose website matches the page (a login for `example.com` also works on its sub-sites, such as `shop.example.com`) and types the username and password into the page itself. The bot learns that the login was filled in and which username was used, but never sees the password. It then presses the site's sign-in button and checks that it worked.
3. **A secure form.** If nothing is saved, the bot asks you through a secure form in the chat.
4. **Handing over the screen.** If that's not possible either, or the site wants something only you can do (a passkey, a phone approval, a bank check), the bot posts a **Your turn** card so you can sign in on the chat's computer yourself. See [The bots' computer and connected accounts](/help/computer-and-apps).

Bots never ask you to type a password, card number or code in the chat. If a bot ever reads one of the vault's passwords or secrets on a page, Mercbot blanks it out of the bot's reply, so it never appears in the chat.

## Ask a bot about the vault

Any bot can tell you what's in the vault: ask "what's in the vault?" and it lists the items by name, with a login's website and username, a card's type and last four digits, or a secret's name. It never sees a password, a secret's value or a card's number.

A bot can also show you one item on a card in the chat. The card shows the item as it is now: everyone can select **Show** to see its hidden values and copy them, and the home's owners and admins can select **Edit** to change it there. When the vault has nothing for what you need, the bot's card asks for it, and owners and admins select **Add** to save it; the bot never sees what they type. Everyone else reads "Only owners and admins can change this." Each card ends with a link to **Settings** → **Vault**. A card whose item was deleted since says "No longer in the Vault."

Each chat has one computer, used by the bot that leads the chat. Once the bot has signed in there, that browser usually stays signed in to the site, even after the computer sleeps. The sign-in belongs to the chat: everyone who can open the chat can use it, and the chat says so in one line that names the site, such as "Signed in to GitHub on this chat's computer. Everyone who can open this chat can use it." In another chat, the bot signs in again, with the vault's login if there is one. **Reset** in **Settings** → **Computer** signs the computers out of every website in the chats only you are in, and leaves the vault untouched.

## The secure form

When a bot needs a login it doesn't have, it opens the sign-in page on the chat's computer and posts a secure form card in the chat. Open it and you'll see **Sign in to** the site's name (or **Code for** the site, when it needs a one-time code).

1. Type your **Username or email** and **Password**, or the **Code**. The eye button shows or hides the password as you type.
2. If you're one of the home's owners or admins, leave **Save securely to *home*'s vault** ticked to keep the login for next time, or untick it to use it just this once. Others don't have the box: their login is used just this once.
3. Select **Sign in** (or **Send code** for a code).

The form says it plainly: your bot never sees what you type, and it's only filled in on that site. Mercbot types the values straight into the sign-in page on the chat's computer. If the browser has moved on in the meantime, Mercbot reopens the sign-in page first. A saved login appears in the vault under the site's name. The chat then gets the line "Signed in to *the site* on this chat's computer. Everyone who can open this chat can use it.", since the sign-in stays on that chat's computer.

Select **Close** if you'd rather not sign in. The bot takes that as a no.

## Who sees saved values

Saved passwords, secrets' values, card numbers and security codes are sealed when they're stored, each home's under a key of its own. That home key is itself stored only locked: by the server's vault key, or by a separate key service when whoever runs your copy of Mercbot has set one up. With a key service, a stolen copy of the database and of the server's files together still reveals no saved value. Mercbot unseals them only on its own servers: to show one item to someone in the home who asks for it with the eye button or **Show**, to type a login into a website for a bot, and to keep them out of bots' replies.

This means:

- Everyone in the home can see the home's saved values, one item at a time. Keep values only some people should see in a home of their own.
- Someone who opens Mercbot on your unlocked device can show the vault's values too, as you can. Lock your device.
- Bots never see a password, a secret's value or a card's number and security code.

If whoever runs your copy of Mercbot hasn't set up the vault's key, the vault won't accept logins, secrets or cards, and you'll see that it isn't set up to keep passwords, cards and secrets on this server. Contact info can still be saved.

## Purchases and payments

Bots can shop for you: search, compare, fill a basket and get to the checkout. They stop before anything that commits you. Every bot follows the same rules:

- **A yes before paying.** A bot pays only at the final total, and only after you've said yes to the item, the shop and the total.
- **Card details at the checkout only.** Card details are only ever entered on the shop's own checkout page, never in the chat. For that step the bot hands you the screen, and you type them in yourself.
- **Budgets are limits.** A budget you give is a ceiling, not permission to spend it. The bot warns you before something would go over.
- **Price changes stop everything.** If the price changes after you said yes, the bot stops and asks again.

The same care applies to ordering, booking, sending, cancelling, posting and inviting. When a step on a website would buy, book, send, post, delete or save a change, the bot asks first with a card: **Go ahead** or **Don't do it**. Nothing happens until you choose. See [Approvals, safety and privacy](/help/approvals-and-privacy).

## Questions

### Can a bot read my saved passwords?

No. Mercbot types a saved password into the website itself. The bot only learns that a login was filled in, and with which username.

### Can other people in my home use the vault?

Yes. The vault is the home's: everyone in the home sees its items and can show their values, and the home's bots can use them in any chat, for whoever asks. Keep logins only some people should use in a home of their own.

### Who can add, change or delete an item?

The home's owners and admins. Everyone else can see the items and show their values.

### Do updates or a computer reset remove vault items?

No. Updates and **Reset** only affect the browsers on the chats' computers. The vault's items stay until someone deletes them.

### I changed a password. What do I do?

Ask an owner or admin to select the pencil button on the login's row, type the new password and select **Save changes**. If a bot is already signed in to the site, it may stay signed in until the site asks again.

### Can I connect a password manager instead?

Bitwarden is listed in Connect accounts, but it can't be connected yet. For now, export your password manager's logins as a CSV file and use **Import from a CSV file**, or save the logins you want bots to use one at a time.

### Why can't I scan a card?

Reading a card from a photo would send its number to an AI, and the vault never lets a card's number reach one. Type the card in; only the person typing it and the shop's checkout ever see its number.

### Is the photo of my business card kept?

No. It's sent once to Google's Gemini to read the details and isn't kept by Mercbot. What was read only fills the form; nothing is saved until you select **Save**.

### Why won't my card save?

Check the number is complete and correct, and that the expiry is written as MM/YY, such as 07/28. **Save** stays unavailable until both are valid.

## Related pages

- [The bots' computer and connected accounts](/help/computer-and-apps)
- [Approvals, safety and privacy](/help/approvals-and-privacy)
- [Settings and notifications](/help/settings)
- [Rooms, people and bots](/help/chats)
- [Security overview](/help/security)
- [Security questions and answers](/help/security-questions)
