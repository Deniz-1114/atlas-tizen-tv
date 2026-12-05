# Atlas TV for Samsung Tizen

A Samsung Smart TV client for the Atlas Android app. The TV talks to the Go server embedded in the phone APK over the home network; it does not run the Android APK itself.

## Highlights

- Turkish on-screen UI, with local use of the Atlas logo from the Android repository.
- Automatic discovery on the TV's local IPv4 subnet (port `8085`) and remembered servers, plus manual phone-address entry.
- Atlas home catalogue with genre discovery and paged category/person filmographies, title search/details, cast, recommendations, seasons and episodes, My List, Live TV channels and an EPG guide.
- TV-local continue-watching, playback position, viewing history, and favourite live channels (stored on the TV browser profile).
- Live TV via `/live/stream` and movies/episodes via `/stream/resolve`.
- Samsung AVPlay when available, with an HTML5 video fallback.
- A **Kaynak** control in the player, similar to the Android app: choose automatic or a specific VOD provider/audio variant, or switch the Live TV source while playback is open. VOD switching resumes near the current position when the TV player allows seeking.
- Remote-friendly navigation and text entry: Enter submits search/connect, Back exits a text field first, and directional keys can move focus out of a field.

## Install

### 1. Install Atlas on your Android phone

Download the latest universal release APK (not the debug APK) from the [Atlas Android Releases page](https://github.com/Deniz-1114/atlas-android/releases/latest). Install and open Atlas, then enable **Local Network Sharing** in **Settings**. LAN sharing exposes the phone server on `0.0.0.0:8085`; the default loopback address `127.0.0.1` cannot be reached by the TV.

### 2. Download and install Atlas TV with Apps2Samsung

From this project's [latest GitHub Release](../../releases/latest), download the release asset named exactly **`atlas-tizen-tv-unsigned.wgt`**. Open **Apps2Samsung**, select the downloaded WGT, choose your Samsung TV, and install/flash it using the app's prompts. The WGT is intentionally **unsigned** for this workflow—do not sign it.

> **Release maintainers:** attach `atlas-tizen-tv-unsigned.wgt` to each Tizen TV GitHub Release using that exact filename so users can find it on the Releases page.

### 3. Connect the TV to the phone

Keep the phone and TV on the same Wi-Fi/LAN and leave Atlas running on the phone. Launch **Atlas TV** on the Samsung TV and let it discover the server, or enter the phone's IP address from Atlas Settings or Android Wi-Fi details (usually `PHONE-IP:8085`). Android may stop the server if Atlas is force-stopped or restricted by battery-saving settings.

For a LAN-protected phone server, enter the **LAN username and password** configured in Atlas Settings → Server → LAN Access Credentials. These are not the parental/profile PIN. The TV sends HTTP Basic credentials to Atlas API requests and embeds them in AVPlay/HTML playback URLs. Credential saving is opt-in; saved credentials are stored in the TV app's local storage. Basic Auth does not encrypt HTTP traffic, so use it only on a trusted network. Protected servers must be entered manually; subnet discovery cannot authenticate until credentials are supplied.

The TV client checks `GET /api/status` and limits automatic discovery to the TV's local subnet.

### Build the unsigned release asset

If you are maintaining this project and need to regenerate the release package, run from this project folder:

```sh
bash ./package-unsigned.sh
```

When this project is nested inside the Atlas Android repository, you can instead run `bash ./tizen-tv/package-unsigned.sh` from that repository's root. The script creates `atlas-tizen-tv-unsigned.wgt` and adds no signing metadata. Attach that file to the GitHub Release as described above. The separate `build-wgt.sh` helper invokes Tizen Studio signing and is **not** used for the Apps2Samsung installation path.

`config.xml` targets Tizen 4.0 or newer. Playback/container support differs across Samsung TV models. Remote input and playback still need verification on the actual TV.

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
└── build-wgt.sh           # Separate Tizen Studio signing path; not used by Apps2Samsung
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
