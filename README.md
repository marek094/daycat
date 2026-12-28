# Daycat 🐈

A daily timeline for the GNOME Shell top bar.

![Daycat’s timeline in the GNOME top panel](docs/preview.png)

## Features

- A cat tracks your chosen hours (default 07:00–22:00).
- Click in 15-minute steps or type exact times (`09:07` or `0907`).
- Place five-minute ticks at the top or bottom under **⚙ → Tick position**.
- GNOME Calendar events sync live and stack when they overlap.
- Match colors by calendar category or title prefix (`Sport: Tennis`, `Sport: Run`).
- Choose Neon, Pastel, Monochrome or Adwaita under **⚙ → Interval colors**.
- Check off events without changing your calendar.
- GNOME Pomodoro sessions appear behind events.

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

### GNOME Pomodoro (optional)

On **Ubuntu 24.04 LTS**, install GNOME Pomodoro from Ubuntu’s Universe repository.

```sh
sudo apt install gnome-shell-pomodoro
```

Log out and back in, open **Pomodoro** and start a focus session. Daycat shows the interval behind your calendar events.

On **Ubuntu 26.04 LTS**, [Ubuntu’s repositories](https://packages.ubuntu.com/en/gnome-shell) no longer include `gnome-shell-pomodoro`. Daycat works without a timer. The successor, [Focus Timer](https://github.com/focustimerhq/FocusTimer), uses a different database location, so Daycat cannot read its history.

### Microsoft 365 and Outlook.com calendars (optional)

**Ubuntu 26.04 LTS (GNOME 50)** provides the [Microsoft 365 calendar backend](https://packages.ubuntu.com/resolute/amd64/evolution-ews-core/filelist) in a separate package. Install it if you use a Microsoft calendar, including when **Calendar** is already enabled but events are missing.

```sh
sudo apt install evolution-ews-core
```

1. Log out of GNOME and back in to restart the calendar services.
2. Open **Settings → Online Accounts → Microsoft 365**. Sign in or select your existing account and enable **Calendar**.
3. Open **GNOME Calendar** and select your Microsoft calendar. Once events appear there, they’ll also appear in Daycat.

**Ubuntu 24.04 LTS (GNOME 46)** does not provide `evolution-ews-core`. Microsoft 365 calendar sync in Online Accounts arrived in [GNOME 47](https://release.gnome.org/47/). Skip the command above on 24.04. Daycat can still display calendars already visible in GNOME Calendar.
