# After Hours: Party Mix Showdown

An R-rated, Jackbox-style adult party game designed for your **TV** and everyone’s **phones** — zero accounts, zero installs, zero setup.

**Play Live Now:** [https://mars212121.github.io/after-hours-tv/](https://mars212121.github.io/after-hours-tv/)

---

## How to Play on Your TV + Phones

1. Open **[After Hours](https://mars212121.github.io/after-hours-tv/)** on your TV browser (or HDMI laptop / Chromecast / AirPlay).
2. Click **Host on TV** to launch a private room with a **4-letter room code** and scannable **QR code**.
3. Every player scans the QR code (or opens the URL on their phone and types the 4-letter code), picks a nickname + avatar, and joins.
4. The **first human player** to join becomes the **VIP Host** and can start the game, skip/advance screens, or replay right from their phone.
5. Tap the emoji reaction bar (`🔥 💀 🍻 🧢 🚩`) on your phone anytime to lob live reactions onto the TV!

### TV Keyboard / Remote Shortcuts
- `Space` or `Enter` — Advance / skip to the next screen
- `M` — Mute / unmute sound effects
- `F` — Toggle fullscreen

---

## The 5 Rotating Modes (240+ Original R-Rated Prompts)

1. **Most Likely To** — Secret roast vote on your phones. Animated bar-chart reveal crowns the target (`+200`), awards consensus voters (`+150`), and calls out drinking penalties.
2. **Hot Takes** — Agree or Call BS on divisive adult takes, plus drop an optional anonymous 70-char zinger. Majority earns `+150`; a sole **Lone Wolf** minority earns a **`+250` Brave Villain** bonus and gets 20 seconds to defend it.
3. **Never Have I Ever** — Confess guilty or claim angel. Suspenseful count-only reveal first, then names get exposed + one random guilty player gets tapped for the story. Guilty earns `+100` (lone guilty earns **`+250` Zero Shame**).
4. **Truth or Dare** — Fair-rotation roulette picks the Hot Seat while the room bets Truth or Dare (`+100`). Prompts auto-insert other players’ names. Complete it and win the crowd vote (`Legend`) for `+300` — or chicken out for `−100`.
5. **Fast Categories (Pass-the-Bomb)** — A hidden 24–38s fuse ticks down while you shout an answer out loud and slam **PASS IT!** (`+75` per pass). Other players can mash **CALL BS!** to veto a weak answer until the holder says another. Caught holding it at zero? **BOOM (`−100`)**, survivors get `+100`.

Every game ends with a **Podium** and **5 Superlative Awards** (*Public Menace*, *Zero Shame*, *Chaos Agent*, *Certified Daredevil*, *Quickest Tongue*).

---

## Networking Modes

- **GitHub Pages Live Mode (Default):** Uses WebRTC peer-to-peer sync via PeerJS (with Google STUN servers) so your TV and phones connect directly from anywhere with zero backend required — plus automatic `BroadcastChannel` support for instant same-browser multi-tab testing.
- **Local Wi-Fi LAN Mode (Optional):** If you want ultra-fast local Wi-Fi play with zero external signaling (great for basement parties or spotty internet), run the included Node.js HTTP + WebSocket relay server:

```bash
npm install
npm run build
npm start
```

The terminal will print both the TV URL (`http://localhost:3000/`) and your local Wi-Fi phone URL (`http://<your-lan-ip>:3000/`). Open the TV URL on your TV/laptop and scan the QR code from any phone on the same Wi-Fi network.

---

## Development & Tests

```bash
npm install
npm test        # Runs game engine unit tests (node --test)
npm run dev     # Starts Vite dev server
npm run build   # Builds production bundle into dist/
```

---

*Built for adults (18+). Optional drinking rules can be toggled ON/OFF in the lobby.*
