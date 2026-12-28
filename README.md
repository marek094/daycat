# Daycat 🐈

A daily timeline for the GNOME Shell top bar.

![Daycat’s timeline in the GNOME top panel](docs/preview.png)

## Features

- A cat tracks your chosen hours (default 07:00–22:00).
- Click in 15-minute steps or type exact times (`09:07` or `0907`).
- Place five-minute ticks at the top or bottom under **⚙ → Tick position**.
- GNOME Calendar events sync live and stack when they overlap.
- Match colors by calendar category or title prefix (`Sport: Tennis`, `Sport: Run`).
- Press **Super** and use **🐈** beside Search to pick a context or **Follow calendar**. The background matches its gradient.
- Hover a window and click **🐈** beside **×** to mark it. Use **▾** for multiple tags from the last 30 days.
- With WindowKeep enabled, use **🐈 → Save marked windows** to save the selected context across workspaces.
- Choose Neon, Pastel, Monochrome or Adwaita under **⚙ → Interval colors**.
- Check off events without changing your calendar.
- Show live and recorded sessions from **GNOME Pomodoro**, **Focus Timer**, or both behind calendar events.

## Install

Daycat supports GNOME Shell 46 and 50. Check your version with `gnome-shell --version`.

### GNOME Calendar and Daycat

On **Ubuntu 24.04 LTS (GNOME 46)** or **Ubuntu 26.04 LTS (GNOME 50)**, install [GNOME Calendar](https://packages.ubuntu.com/gnome-calendar), Evolution Data Server and the tools needed to build Daycat.

```sh
sudo apt update
sudo apt install gnome-calendar evolution-data-server git make gjs unzip python3-gi
```

Open **Calendar** and select the calendars you want to see. Daycat reads events from those calendars through Evolution Data Server.

Then install Daycat.

```sh
git clone https://github.com/marek094/daycat.git
cd daycat
./restart.sh
```

Follow any first-run instructions. Rerun `./restart.sh` after updating.

With Dash to Panel, set **Center box → Monitor Center** and move **Date menu** to the right.

### WindowKeep (optional)

[WindowKeep](https://github.com/rithakith/windowkeep) saves each selection as a new layout named after the context. Collapse and resume keep marks. Closing a window or reloading Daycat clears its marks. Reopening documents depends on the app.

Try both in a temporary desktop on GNOME 50 Wayland with Dash to Panel and Node.js.

```sh
git submodule update --init external/windowkeep
./symulate.sh --windowkeep
```

Open **WindowKeep Test** from the panel. Create a tagged event like `Work: Review` to try marking windows. Closing the preview discards its layouts. Use fixed workspaces on GNOME 50.1.

### GNOME Pomodoro and Focus Timer (optional)

In **⚙ → Focus sessions**, switch **GNOME Pomodoro** and **Focus Timer** on or off independently. Both are on by default. Daycat works with either app alone, both together, or no timer.

When both are on, Daycat combines their histories and live sessions on the ruler. Overlapping time appears once, with the live color wherever a session is active. Breaks are excluded. Daycat reads the databases in place, so you can switch apps without copying or changing your history.

#### GNOME Pomodoro

On **Ubuntu 24.04 LTS**, install [GNOME Pomodoro from Ubuntu’s Universe repository](https://packages.ubuntu.com/noble/gnome-shell-pomodoro).

```sh
sudo apt install gnome-shell-pomodoro
```

Log out and back in, then open **Pomodoro** and start a session. If you already use GNOME Pomodoro, you can keep using it without installing Focus Timer.

#### Focus Timer

Install [Focus Timer](https://github.com/focustimerhq/FocusTimer) from Flathub or use a native installation.

```sh
flatpak install --user flathub io.github.focustimerhq.FocusTimer
```

Open **Focus Timer** and start a session. Daycat detects both Flatpak and native installations.

### Microsoft 365 and Outlook.com calendars (optional)

**Ubuntu 26.04 LTS (GNOME 50)** provides the [Microsoft 365 calendar backend](https://packages.ubuntu.com/resolute/amd64/evolution-ews-core/filelist) in a separate package. Install it if you use a Microsoft calendar, including when **Calendar** is already enabled but events are missing.

```sh
sudo apt install evolution-ews-core
```

1. Log out of GNOME and back in to restart the calendar services.
2. Open **Settings → Online Accounts → Microsoft 365**. Sign in or select your existing account and enable **Calendar**.
3. Open **GNOME Calendar** and select your Microsoft calendar. Once events appear there, they’ll also appear in Daycat.

**Ubuntu 24.04 LTS (GNOME 46)** does not provide `evolution-ews-core`. Microsoft 365 calendar sync in Online Accounts arrived in [GNOME 47](https://release.gnome.org/47/). Skip the command above on 24.04. Daycat can still display calendars already visible in GNOME Calendar.
