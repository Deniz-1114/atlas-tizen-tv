# Atlas TV for Samsung Tizen

A Samsung Smart TV client for the Atlas Android app. The TV talks to the Go server embedded in the phone APK over the home network; it does not run the Android APK itself.

## Highlights

- Turkish on-screen UI, with local use of the Atlas logo from the Android repository.
- Automatic discovery on the TV's local IPv4 subnet (port `8085`) and remembered servers, plus manual phone-address entry.
- Atlas home catalogue, title search/details, seasons and episodes, My List, Live TV channels and EPG.
- Live TV via `/live/stream` and movies/episodes via `/stream/resolve`.
- Samsung AVPlay when available, with an HTML5 video fallback.
- A **Kaynak** control in the player, similar to the Android app: choose automatic or a specific VOD provider/audio variant, or switch the Live TV source while playback is open. VOD switching resumes near the current position when the TV player allows seeking.
- Remote-friendly navigation and text entry: Enter submits search/connect, Back exits a text field first, and directional keys can move focus out of a field.

## Phone setup

1. Install and open Atlas on the Android phone.
2. In Atlas **Settings**, enable **Local Network Sharing** (`0.0.0.0:8085`). The default on-device server bound to `127.0.0.1` is private to the phone and cannot be reached by the TV.
3. Keep the phone and Samsung TV on the same Wi-Fi/LAN. If automatic discovery is blocked, enter the IP shown in Atlas Settings or Android Wi-Fi details, usually as `PHONE-IP:8085`.
4. Keep Atlas open with its server running while watching. Android may stop a background server if the app/service is force-stopped or the phone is in an aggressive battery-saving mode.

The client checks `GET /api/status` to confirm a discovered address is an Atlas server and does not scan outside the TV's local subnet.

## Package and install

### Apps2Samsung (unsigned WGT)

From this project folder, run:

```sh
bash ./package-unsigned.sh
```

If this folder is inside the Atlas Android repository, the equivalent command from the Android repository root is `bash ./tizen-tv/package-unsigned.sh`. The script writes `atlas-tizen-tv-unsigned.wgt` next to the standalone project or next to the Android repository, depending on where the project lives. To choose another output path, pass it as the first argument:

```sh
bash ./package-unsigned.sh /path/to/atlas-tizen-tv-unsigned.wgt
```

The package is intentionally **unsigned** for the Apps2Samsung workflow. It contains the Tizen web-app files at the WGT root and has no author/distributor signature metadata. Do not use `build-wgt.sh` for this workflow; that helper invokes Tizen Studio's signing step.

### Optional Tizen Studio signed build

For a regular Tizen Developer Mode installation instead, install Tizen Studio with the TV Extensions, create/select a Samsung TV certificate profile, and use `./tizen-tv/build-wgt.sh <your-security-profile>`. That produces a signed WGT and is a separate path from the unsigned Apps2Samsung package.

`config.xml` targets Tizen 4.0 or newer. Playback/container support differs between Samsung TV models; test on the actual TV. The Tizen CLI and a physical Samsung TV were not available in the development environment, so device playback and remote behavior still require on-device testing.

## Remote controls

- **D-pad**: move focus through the UI; at the beginning/end of a text field, Left/Right can move focus to another control. In the player, Left/Right moves across controls; focus **Kaynak** to open the provider picker.
- **Enter/Center**: activate a control; from the phone-address field it connects, from search it submits the query, and in the source picker it selects the highlighted provider. The 15-second buttons seek during VOD playback; the center button toggles play/pause.
- **Back**: first exits a text field, otherwise closes the source picker/player/modal or returns to the prior screen.
- **Live TV**: Up/Down changes channel where the TV sends those keys; channel-up/down buttons are also handled.

## Project layout

```text
.
├── README.md              # Project setup and GitHub build/install instructions
├── config.xml             # TV Web App manifest, network permissions, Samsung profile
├── index.html             # Turkish app shell
├── css/app.css            # Remote-first 10-foot UI
├── js/app.js              # Discovery, Atlas API, navigation, AVPlay/HTML5 player
├── icon.png               # Atlas logo
├── package-unsigned.sh    # WGT package for Apps2Samsung (no signing)
└── build-wgt.sh           # Optional Tizen Studio signed build
```

In the Atlas Android repository these files live under `tizen-tv/`; they can also be used as a standalone GitHub repository root.

## API paths used

- `GET /api/status`
- `GET /api/tmdb/home`, `/api/search`, `/api/tmdb/details`, `/api/tmdb/season`
- `GET /api/live/channels`, `/api/live/epg`
- `GET /api/library`; `POST /api/library/add`, `/api/library/remove`
- `GET /api/sources` and `GET /api/live/sources` for the in-player provider picker
- `/live/stream` and `/stream/resolve` for playback (optional `source`, `provider`, and `audio` selection parameters)

The client is plain HTML/CSS/JavaScript and has no npm or CDN runtime dependency.
