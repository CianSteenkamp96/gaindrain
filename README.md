# gain/drain

gain/drain is a small personal web app (PWA) for tracking where your energy goes. During the day, tap **+** when something gives you energy and **−** when something takes it. Add a note if you like. Over time the History and Stats views show which times of day, weekdays and activities are gains and which are drains. It's plain HTML, CSS and JavaScript with no build step and no dependencies, and it works offline.

## Get it

<img src="icons/qr.svg" width="180" alt="QR code for https://ciansteenkamp96.github.io/gaindrain/">

Scan the code with your phone's camera, or open <https://ciansteenkamp96.github.io/gaindrain/>. In Chrome on Android, tap **Install** on the card that appears (or use the browser menu → *Install app*). Installing keeps your data safe from automatic browser clean-up and gives you a home-screen icon that works offline. Settings → *Share gain/drain* shows the same code, so you can pass the app on from your phone.

## Using it

- **Tap** + or − to log ±1.
- **Hold** to log more: the value goes up by 1 every 0.6 seconds you hold, up to ±10, with a short vibration on each step (a double buzz at ±10). A quick tap counts as 1. In Settings → *Holding + / −* you can change the step time (0.4–1 s) and turn on **Accelerate**, which makes each step come sooner the longer you hold.
- **Tap or hold again** while the note box is still open to change that entry instead of adding another: + raises it, − lowers it (there is no 0, so +1 goes straight to −1). Save or close the box, or let it close by itself after 5 seconds, and the next tap is a new entry.
- **Slide your finger off** the button before letting go to cancel.
- After each entry you can add an optional note. Suggestions come from your earlier notes.
- An entry is timed when you logged it, but if you're catching up later you can say when it really happened: pick another time, or just **Morning**, **Afternoon**, **Evening** or **Unspecified**. The same choice is in the editor when you tap an entry. Entries added to an earlier day from History start as Unspecified.

**Today** shows the day's net total, split into gains and drains. The total is coloured by level:

| Net         | Colour     |
| ----------- | ---------- |
| −6 or lower | red-orange |
| −5 to −1    | cyan       |
| 0           | white      |
| +1 to +5    | amber      |
| +6 or more  | lime       |

**History** lets you edit, delete or add entries for past days, and change their day or time. To remove a whole day, open it and tap **Delete this day**.

After deleting an entry or a day, tap **Undo** within 8 seconds to bring it back, notes included. If you delete several in a row, Undo brings them all back. After that it's gone for good.

**Stats** covers the last 7 days, 30 days, 90 days or all time, and shows:
- average net by time of day: morning 05–12, afternoon 12–17, evening 17–05 (entries marked Unspecified count for the day but not here)
- average daily net per week (weeks start on Monday) and per month
- average daily net per weekday
- your top gains and drains, by **keyword** or by whole note. Keywords are the words in your notes, minus filler words in English, Afrikaans and Dutch, so "honde wandelen" and "honde stap" both add up under "honde". Small word endings are ignored (hond = honde, walk = walks). In Settings → *Stats keywords* you can list words that mean the same thing, such as `wandelen = stap`. That list is kept on the device only and isn't synced.

Days with no entries are left out of the averages.

## Privacy

Your entries are stored in your browser (IndexedDB) on your device, and nothing leaves it unless you turn on Google Drive sync in Settings. If you do, the app stores one JSON file in Drive's hidden app data folder. Only this app can see that file; it doesn't appear in your Drive, and the app has no access to your other files. Sync runs entirely in the browser, with no server in between. You can also export and import your data as JSON in Settings.

## Run locally

```sh
npm run serve    # http://localhost:8000, needs Python 3
npm test         # unit tests, needs Node 18+
```

There's nothing to install: both commands use only Python and Node themselves.

## Deploy

The app is hosted on GitHub Pages at <https://ciansteenkamp96.github.io/gaindrain/>. To set it up, go to the repository's **Settings → Pages** and choose **Deploy from a branch**, branch `main`, folder `/ (root)`.

Change the `CACHE` name in `sw.js` every time you deploy. Otherwise the service worker keeps serving the old files. After a deploy, an open or resumed app downloads the new version in the background and reloads into it within a few seconds (or, if you're mid-entry or can still undo a delete, the next time it goes to the background).

To turn on Drive sync, follow [SETUP-GOOGLE.md](SETUP-GOOGLE.md).

If the app moves to another address, change `APP_URL` in `js/config.js` and regenerate the QR code, for example with `npx qrcode -t svg -o icons/qr.svg "<new url>"`.

## Files

```
index.html             app shell
css/app.css            styles
js/app.js              UI: views, gestures, rendering
js/model.js            pure logic: entries, merging, stats
js/store.js            IndexedDB storage
js/sync.js             optional Google Drive sync
js/charts.js           SVG charts
js/config.js           app version, app URL and Google client ID
sw.js                  service worker (offline cache)
manifest.webmanifest   PWA manifest
icons/                 app icons and the QR code (qr.svg)
tests/                 unit tests (node --test)
```
