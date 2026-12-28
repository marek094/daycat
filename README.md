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

Requires GNOME Shell 46 or 50, GNOME Calendar, Evolution Data Server, Make, GJS, unzip, and Python 3 with PyGObject.

```sh
git clone https://github.com/marek094/daycat.git
cd daycat
./restart.sh
```

Follow any first-run instructions. Rerun `./restart.sh` after updating.

With Dash to Panel, set **Center box → Monitor Center** and move **Date menu** to the right.

### Outlook.com calendars on Ubuntu 26.04

If your Outlook.com calendar is missing from GNOME Calendar even with **Calendar** enabled under **Settings → Online Accounts → Microsoft 365**, install the Microsoft 365 backend for Evolution Data Server.

```sh
sudo apt install evolution-ews-core
```

Log out of GNOME and back in, then open GNOME Calendar. Once your events sync, they’ll also appear in Daycat.
