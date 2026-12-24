# Daycat 🐈

A daily timeline for the GNOME Shell top bar.

![Daycat showing calendar events, Pomodoro sessions, and a daily checklist](docs/preview.png)

## Features

- A cat tracks the time from 07:00 to 22:00.
- Read five-minute ticks and click to schedule in 15-minute steps.
- GNOME Calendar events sync live and stack when they overlap.
- Check off events without changing your calendar.
- GNOME Pomodoro sessions appear purple while active and red afterward.

## Install

Requires GNOME Shell 50, GNOME Calendar, Evolution Data Server, Make, GJS, unzip, and Python 3 with PyGObject.

```sh
git clone https://github.com/marek094/daycat.git
cd daycat
./restart.sh
```

Follow any first-run instructions. Rerun `./restart.sh` after updating.

With Dash to Panel, set **Center box → Monitor Center** and move **Date menu** to the right.
