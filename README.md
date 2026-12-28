# SideQuest Multiplayer v2

A cooperative 1–4 player browser-based dungeon crawler and color-state puzzle game built with HTML5 Canvas, vanilla JavaScript, and Firebase Realtime Database.

---

## 🎮 How to Play

### Lobby & Setup
1. Open the game link in a desktop browser.
2. Select one of the four available characters (**Bayul**, **Fenix**, **Furn**, or **SixBit**).
3. Click **CONFIRM** to lock in your character choice.
4. Once all party members have confirmed, the **Host** (indicated by the crown icon 👑) clicks **START GAME**.
   *(If a session is already in progress, late joiners can pick an unclaimed character and click **JOIN GAME**.)*

---

### Controls

| Action | Input |
| :--- | :--- |
| **Move** | `W` `A` `S` `D` or **Arrow Keys** |
| **Aim** | **Mouse Cursor** |
| **Standard Shot** | **Tap Left-Click** |
| **Deploy Directional Shield** | **Hold Left-Click (1.0s)**, then release *(blocks incoming shots for 10s)* |
| **Charged Shot** | **Hold Left-Click (2.0s)**, then release *(heavy damage + knockback)* |
| **Global Pause / Resume** | `P` or `Esc` |

---

### Gameplay Phases

* **Phase 1 — Exploration:** Navigate a zero-dead-end labyrinth with your party. Locate and hold down the **4 wall switches** simultaneously to unlock the next phase, and uncover hidden floor grates to claim the **Dungeon Automap**.
* **Phase 2 — State Puzzle:** Doors and locks are bound to **Blue (State 1)**, **Red (State 2)**, and **Neutral (State 3)** energy states. Passing through colored gates shifts your state and disguises opposing-state teammates as *Boollusions*. Find the **4 hidden keys** (concealed inside crates and monsters), unlock their matching glyphs, and open the Boss Portal.
* **Phase 3 — The Boss (BBEG):** Defeat the **Blue Knights** in the outer rooms to claim **Magic Wands**, coordinate on the arena corner switches to disable sectors of the **BBEG's rotating shield**, and take down the boss together.
* **Phase 4 — The Gallery:** Explore the post-victory portrait gallery, read the credits, and step through the golden north exit portal when you're ready to return to the lobby.

---

## 🛠️ Hosting & Local Setup

### Running on GitHub Pages
1. Ensure the `Images/` and `Sounds/` asset folders are located inside the root of this repository and that `imgBase` / `sndBase` in `HTMLObjs.js` point to `./Images/` and `./Sounds/`.
2. Set `const DEBUG_MODE = false;` in `globals.js`.
3. In your Firebase Console, add your GitHub Pages domain (`<your-username>.github.io`) under **Authentication → Settings → Authorized domains**.
4. Enable **GitHub Pages** in your repository settings (**Settings → Pages → Deploy from branch `main`**).

### Running Locally
Because the game loads images, audio, and ES modules/scripts over HTTP, serve the root folder with any local static web server (e.g., VS Code **Live Server** or `python -m http.server 8000`) rather than opening `index.html` via `file://`.

---

## 📜 Credits & Asset Licensing

### Original Art & Code
* **Game Design, Programming, UI & Original Sprites:** Copyright © 2026 **S.H.D.** All Rights Reserved.
* Original sprite sheets (`SpriteSheetGeneral7.png`, `LocksAndKeys2ReSize.png`) are the exclusive property of **S.H.D.** and may **not** be copied, redistributed, modified, or used for AI training without written permission.

### Gallery Artwork
* **Contributor Portraits (`GallerySmall.png`):** All Rights Reserved by their respective anonymous contributing artists. These images may **not** be copied, redistributed, modified, or used for AI training.

### Third-Party Textures, Audio & Music
* **Stone & Marble Textures:** PamNawi (Pamela de Assis Beltrani) — [OpenGameArt](https://opengameart.org)
* **Music:** *"Crystal Cavern"* by Joseph Gilbert / Kistol — [CC BY 3.0](https://creativecommons.org)
* **Sound Effects:** Mobeyee Sounds ([CC BY 4.0](https://creativecommons.org)), Vinrax ([CC BY 3.0](https://creativecommons.org)), Michel Baradari ([CC BY 3.0](https://creativecommons.org)), bonebrah (CC0), themightyglider (CC0), RandomUser (CC0), rubberduck (CC0), Fupi (CC0), qubodup (CC0), artisticdude (CC0), and laleksic (CC0).
