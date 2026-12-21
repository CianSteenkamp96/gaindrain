# Setting up Google Drive sync

Drive sync is optional. Without it, gain/drain keeps everything in your browser on this device, and you can still move data between devices with Settings → Export / Import.

With sync turned on, the app keeps one file, `gaindrain.json`, in your Google Drive's hidden app data folder. That folder can only be read by this app. The app cannot see any of your other Drive files. Everything happens in the browser: Google sign-in hands the page a short-lived access token, and the page talks to the Drive API directly. There is no server.

To turn it on, you create a free Google Cloud project once and paste its OAuth client ID into the app. It takes about 10 minutes. You need a Google account, and the app must already be on GitHub Pages (see the README).

In the steps below, replace `<github-user>` with your GitHub username. Google changes the console from time to time, so a button may be in a slightly different place, but the names below match Google's documentation as of December 2026.

---

## Part 1: Create a project

1. Go to <https://console.cloud.google.com/> and sign in with your Google account. Accept the terms if Google asks.
2. Click the project picker at the top of the page (it may say "Select a project"), then click **New project**.
3. **Project name**: `gaindrain` (any name works). Leave **Location** as it is. Click **Create**.
4. Wait a few seconds. Then use the project picker again to make sure `gaindrain` is the selected project.

## Part 2: Turn on the Google Drive API

5. Open the menu (☰, top left) → **APIs & Services** → **Library**.
6. Search for `Google Drive API` and click it.
7. Click **Enable**.

## Part 3: Set up the Google Auth Platform (the consent screen)

What used to be called the "OAuth consent screen" now lives under **Google Auth Platform**, which has the pages **Branding**, **Audience**, **Data access** and **Clients**.

8. Open the menu (☰) → **Google Auth Platform** → **Branding**.
9. If you see "Google Auth platform not configured yet", click **Get started**.
10. **App information**:
    - **App name**: `gain/drain`
    - **User support email**: pick your own email address.
    - Click **Next**.
11. **Audience**: choose **External**. Click **Next**.
    (Internal is only for Google Workspace organisations and won't work with a normal Gmail account.)
12. **Contact information**: enter your email address. Google sends notices about the project there. Click **Next**.
13. **Finish**: tick **I agree to the Google API Services: User Data Policy**, click **Continue**, then click **Create**.

## Part 4: Add test users

The app stays in **Testing** mode. You don't have to publish it or get it verified by Google, but only the people you list here can sign in.

14. In the left menu of Google Auth Platform, click **Audience**.
15. Check that **Publishing status** says **Testing**. Leave it like that (don't click **Publish app**).
16. Under **Test users**, click **Add users**.
17. Enter your own Google address and the address of anyone else who will use sync. You can list up to 100 test users. Every person who signs in must be on this list. Click **Save**.

## Part 5: Allow access to the hidden app folder

18. In the left menu, click **Data access**.
19. Click **Add or remove scopes**.
20. In the panel that opens, find the scope
    `https://www.googleapis.com/auth/drive.appdata`
    (its description mentions the app's own configuration data in your Google Drive). Filter the list by typing `drive.appdata`. If it isn't listed, paste the full scope into the box for adding scopes manually. Tick it and confirm the panel.
21. Check that the scope now appears in the table (Google lists it as non-sensitive). Click **Save**.

This is the only scope the app asks for. It does not give access to your other Drive files.

## Part 6: Create the OAuth client

22. In the left menu, click **Clients**, then **Create client**.
23. **Application type**: **Web application**.
24. **Name**: `gain/drain web` (only you see this).
25. Under **Authorized JavaScript origins**, click **Add URI** and enter:
    - `https://<github-user>.github.io`

    Only if you want to test sign-in on your own computer, also add `http://localhost:8000`, and remove it again when you're done, so the live site is the only place sign-in works.

    Enter only the origin: scheme, host, and port if there is one. Don't add `/gaindrain/`, a trailing slash, or any other path. Google rejects origins that include a path.
26. Leave **Authorized redirect URIs** empty. The app uses Google's token popup flow, which doesn't need them.
27. Click **Create**.
28. A dialog shows your **Client ID**. It looks like `1234567890-abc123def456.apps.googleusercontent.com`. Copy it. You can see it again later on the **Clients** page.

    Google may also show a client secret, or offer a `client_secret….json` download. The app doesn't use it: don't download it, and never commit it (the repo's `.gitignore` blocks it as a safety net).

Google says changes to client settings can take from 5 minutes to a few hours to take effect. If sign-in fails right away with an origin error, wait a bit and try again.

Google automatically deletes OAuth clients that haven't been used for six months, and emails you 30 days beforehand. Using sync now and then keeps the client active.

## Part 7: Put the Client ID into the app

29. Open `js/config.js` and paste the ID between the quotes:

    ```js
    export const GOOGLE_CLIENT_ID = '1234567890-abc123def456.apps.googleusercontent.com';
    ```

30. Open `sw.js` and change the `CACHE` name (it looks like `const CACHE = 'gaindrain-v1';`), for example by bumping the number at the end. This makes installed copies of the app download the new files.
31. Commit and push:

    ```sh
    git add js/config.js sw.js
    git commit -m "Enable Google Drive sync"
    git push
    ```

32. Wait a minute or two for GitHub Pages to update. Phones that already have the app installed get the update on the next-but-one open: the first open downloads it, the second uses it.

---

## Signing in

1. Open the app at `https://<github-user>.github.io/gaindrain/`, go to **Settings** (the gear, top right) and tap **Sign in with Google**.
2. A Google popup opens. Choose your account. That account must be on the test user list from step 17.
3. Google shows a warning screen. See the next section.
4. Google then asks you to allow access to the app's own data in Drive. Allow it.
5. The app shows the account you're signed in with. Your local entries and any entries already in Drive are merged entry by entry, so nothing is lost on either side.

Do the same on each device you want to keep in sync.

Signing out (in Settings) forgets the Google account on that device. You choose whether the entries stay on the device or are erased from it; your Drive copy and your other devices are not affected. To cut off **every** device at once, revoke the app at <https://myaccount.google.com/permissions>.

If someone signs in on a device that holds another account's entries, the app asks first whether to start fresh or merge, so two people's entries never mix by accident.

Besides its own file, the app reads only your Google account's email address and name, to show who is signed in.

### The "Google hasn't verified this app" screen

Apps in Testing mode haven't been reviewed by Google, so Google shows test users a warning before they grant access. Here the app is your own, running from your own GitHub Pages site with your own client ID, so it's safe to go on: click **Continue**. If the screen offers **Advanced** instead, click that and then the link to go to gain/drain.

Friends you've added as test users see the same screen. Tell them it's expected.

Google says authorizations given by test users expire seven days after consent. If Google asks you to approve access again after a while, that's why.

### "Sync paused · tap"

Google's access tokens are short-lived (normally about an hour), and the app doesn't keep any long-lived credential. When the token runs out, the app shows a **Sync paused · tap** chip. Tap it once. Google gives the app a new token, usually without asking anything, though sometimes a popup opens briefly. Sync then carries on. Entries you add while sync is paused are saved on the device as usual and are uploaded at the next sync.

## Where your data is in Drive, and how to remove it

The file is in Drive's hidden app data folder. It doesn't appear in your Drive file list, and other apps can't read it.

To see or delete it:

1. Open <https://drive.google.com/> on a computer.
2. Click the gear icon (top right) → **Settings** → **Manage apps**.
3. Find **gain/drain** in the list. Drive shows how much hidden data the app stores.
4. Click **Options** → **Delete hidden app data**. You can also choose **Disconnect from Drive** there.

Deleting the Drive data doesn't touch the entries on your devices. If a device is still signed in, it creates a new Drive file from its local entries at the next sync. To stop syncing completely, sign out in Settings on each device first.

To revoke the app's access to your Google account, go to <https://myaccount.google.com/permissions>.

## Why the Client ID isn't a secret

The client ID only tells Google which app is asking. It's sent to Google in plain view every time anyone signs in, and every client-side web app that uses Google sign-in ships one in its code. It doesn't give access to anyone's data. A user still has to sign in and approve access, and Google only accepts requests from the origins you listed in step 25, so another site can't use your ID to show your app's sign-in. It's fine to commit it to a public repository.

The client secret is different, but this app doesn't use one.

## Troubleshooting

**"Error 400: origin_mismatch" (or a message saying the origin isn't allowed).**
The page's origin doesn't exactly match an entry under **Authorized JavaScript origins**. Check that:
- You entered `https://<github-user>.github.io` with no path and no trailing slash.
- The scheme and host match exactly. `http` vs `https` matters, and so does `localhost` vs `127.0.0.1`. For local testing, open `http://localhost:8000`, not `http://127.0.0.1:8000`.
- The port matches (`:8000`).
- You've waited a few minutes after saving, because changes take time to take effect.

**"Access blocked: gain/drain has not completed the Google verification process" (Error 403: access_denied).**
The account you chose isn't on the test user list. Add it under **Google Auth Platform → Audience → Test users** (step 16), then try again. Also check that you picked the right account in the popup if you're signed in to several.

**Nothing happens when tapping sign-in, or the app says "Popup blocked".**
The browser blocked Google's popup. Allow popups for `<github-user>.github.io` in the browser's site settings and tap again. The popup only opens straight from a tap, so tap the button again rather than reloading. In-app browsers (for example, links opened inside a chat app) often block popups. Open the app in the normal browser instead.

**"Could not load Google sign-in. Are you offline?"**
The app couldn't download Google's sign-in script. Check your connection. Content or tracker blockers can also block `accounts.google.com`.

**Settings says "Drive sync is not set up for this copy of the app".**
`GOOGLE_CLIENT_ID` in `js/config.js` is empty, or the phone is still running the old version of the app. Check that the change is pushed, that the `CACHE` name in `sw.js` was changed, and open the app twice.

**"Drive error 403".**
Check that the Google Drive API is enabled for the project (Part 2) and that the `drive.appdata` scope was added (Part 5).
