# Snow Route

A phone-friendly web app (installable, with its own home-screen icon) for door-to-door snow shoveling sales. It tracks every house on the map, plus expenses and a per-storm profit forecast.

- **No build step, no API keys.** It uses plain HTML, CSS and JS. The map is a static image (`map.png`), not Google Maps, with Google's building blocks erased so only the app's house icons show.
- **Data is saved on the device** (localStorage) after every change. Use *Forecast → Export backup* to keep a copy.
- **Works offline** once it has been opened over https (or on localhost).

## Run it

On your computer, from this folder:

```
python -m http.server 8080
```

Then open http://localhost:8080. You can also run `npm start`, which uses `npx serve`.

### On your phone

- **Best:** host the folder on any https static host, such as GitHub Pages. Open the site once, then choose *Add to Home Screen*. After that it works offline.
- **Same Wi-Fi:** start the server above, then open `http://<your-computer's-IP>:8080` on the phone. Tracking and saving work, but offline mode needs https.

Data is stored per browser. Your phone and your computer each keep their own copy, so use Export and Import to move it between them.

## Use it

- **Map:** drag to pan, pinch or use +/− to zoom, and tap a house to open it. ⌂ is your house (75 Marion Dr).
  - Each house icon takes its status color; the number above it never changes color.
    - White: not visited
    - Light red "?": no answer
    - Dark red ✕: not interested
    - Green ✓: signed
  - A dashed outline means the house number needs verification.
  - Zoom goes up to 8×. Double-tap empty map to zoom in.
- **Unnumbered houses:** the sheet asks for the numbers of the houses next door and works out the number (same side of the street, steps of 2, skipping numbers already on the map).
- **House sheet:** one tap sets the status and records the visit time. It also holds name, phone, agreed price and notes, and you can fix the number or street there (duplicate addresses are blocked).
- **Houses:** type a house number to find it, then tap one of the 4 status buttons right in the list. *Add a house* needs only the number and status; tap its spot on the map and the street is taken from the nearest house.
- **Expenses:**
  - *Per storm* costs are grouped by storm date.
  - *General* costs (equipment and so on) are kept separate and do not affect the per-storm forecast.
  - The three snowblowers ($160) from the *Snow Shoveling Business Tracker* sheet are preloaded.
- **Forecast:**
  - Enter your min and max price, plus any agreed prices.
  - Revenue = agreed prices + (customers without a price × min or max).
  - Storm expenses = your estimate, or the average of logged storms.
  - Profit = revenue − storm expenses. The wheel counts up to the middle of that range and says how many storms pay off your gear. The app shows each step of the calculation.

## Google Sheet sync

The app can keep your *Snow Shoveling Business Tracker* sheet up to date and share one list between phones.

**Set it up once (about 3 minutes):**
1. Open the Google Sheet, then **Extensions → Apps Script**.
2. Delete what's there, paste in everything from [`google-sheet-sync.gs`](google-sheet-sync.gs), and click **Save**.
3. Click **Deploy → New deployment**. For the type (gear icon) pick **Web app**. Set **Execute as: Me** and **Who has access: Anyone**, then **Deploy**.
4. Google asks you to allow access to the sheet; allow it. (If it warns the app isn't verified: **Advanced → Go to … (unsafe)**. It's your own script.)
5. Copy the **Web app URL** (it ends in `/exec`).
6. In the app open **Forecast → Google Sheet sync**, paste the link, and tap **Sync now**. Do the same on every phone that should share the list.

**How it works:**
- Everything still saves on the phone first, so the app keeps working with no signal.
- A few seconds after each change, and every minute, the phone syncs: it reads the sheet, merges, and writes back. The green dot next to the header counts means synced; amber means it couldn't reach the sheet yet.
- The app writes to its own three tabs: **App Houses**, **App Expenses** and **App Settings**. Your other tabs are never touched.
- If two phones change the same house, the most recent change wins. Removed houses and expenses stay removed.
- You can edit **Status, Name, Phone, Agreed price or Notes** in the App Houses tab; phones pick it up on their next sync.
- Anyone who has the Web app URL can read and change those tabs, so don't share it. It isn't stored in this repository.

## House data

`seed.js` holds 156 houses detected on the map image.

- **Verified (143):** each one was confirmed by clicking that building in Google Maps (website, no API) and matching the returned address and coordinates to the building.
  - Marion Dr: 98
  - Holohan Dr: 18
  - Rush Ct: 16
  - Saylor Ct: 11
- **Needs verification (13):** you can correct these in the app.
  - Google showed "66" and "42" for two buildings on Marion Dr, but the street was not confirmed.
  - 11 buildings have no number, because Google returned no address for them.
- **Excluded:**
  - Hale Dr, Rue Terrace and Brewer Wy.
  - The townhouse courts inside the Hale Dr complex (Hopkins Ct, Wayne Ct, Lee Ct).
  - Your own house.

## Tests

```
node --test test/logic.test.js
```
