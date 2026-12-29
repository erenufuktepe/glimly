# Glimly

Glimly turns a Raspberry Pi and a screen into a photo frame and family dashboard for the wall. Your own photos fill
the display, with the clock, weather, calendar, birthdays, holidays and headlines on top, and the screen changes
through the day: a fuller Morning view, a clear photo with one slim bar during Day and Evening, a dim clock at
wind-down, and off at night. There is nothing to touch and no account to create: you set it up once with one file.

![The Morning screen, with sample data](docs/screenshots/morning.png)

![The Day screen, with sample data](docs/screenshots/day.png)

## What you need

- A Raspberry Pi 4 or 5 with a power supply and an SD card.
- Any monitor or TV with HDMI.
- Raspberry Pi OS (64-bit) with desktop, trixie or bookworm.
- Your network, and another computer or phone to add photos.

## Install

The full guide, with what setup changes on your Pi, is [docs/install.md](docs/install.md).

1. **Flash the card.** In Raspberry Pi Imager choose Raspberry Pi OS (64-bit) with desktop, and set a hostname,
   Wi-Fi, time zone, username and password. Do not use `glimly` as the username. Boot and wait for the desktop.
2. **Get the code.** In a terminal on the Pi:
   ```bash
   git clone https://github.com/erenufuktepe/glimly.git ~/glimly/app
   cd ~/glimly/app
   ```
3. **Run setup** as yourself, not with `sudo`. It asks you to choose a password for the photos share.
   ```bash
   ./setup.sh
   ```
4. **Reboot** to start the kiosk:
   ```bash
   sudo reboot
   ```
5. **Make it yours:** edit `~/glimly/config/glimly.yaml` and copy some photos over (below).

While the project is private, a refused clone needs git credentials that can read the repository
([Get the code](docs/install.md#2-get-the-code)), and a refused image pull needs a registry login
([While the image is private](docs/install.md#while-the-image-is-private)).

`./setup.sh --help` lists the options. If your Pi already starts another kiosk, setup leaves it alone and warns;
`./setup.sh --replace-kiosk` replaces it.

## Configure

Everything is in `~/glimly/config/glimly.yaml`. Setup writes a starter file set to Chicago and never overwrites
it. Every key is described in [docs/config.md](docs/config.md). Most changes show within a minute; after changing
`schedule`, `display`, `share` or `location.timezone`, run `cd ~/glimly/app && ./setup.sh`.

Set `location` first: the weather, sunrise and sunset come from it.

### Calendars

Each calendar is a private iCal (`.ics`) link with a name and a colour. In `glimly.yaml`, replace the `calendars:`
line and the commented examples under it with your own:

```yaml
calendars:
  - name: Alex
    url: 'webcal://calendar.example.com/alex.ics'
    color: '#e07a5f'
  - name: Sam
    url: 'https://calendar.example.com/sam.ics'
    color: '#81b29a'
```

**Anyone who has one of these links can read that calendar**, so treat it like a password.

- **iCloud:** in the Calendar app on an iPhone or iPad, open the list of calendars, tap the info button next to the
  calendar, turn on **Public Calendar**, then use **Share Link** to copy it.
- **Google:** on a computer, open Google Calendar → Settings, click the calendar under **Settings for my
  calendars**, then **Integrate calendar**, and copy the link under **Secret address in iCal format**. With a work
  or school account, your administrator may not allow it.

### Birthdays

Make a calendar just for birthdays (the ones built from your contacts may not offer a link), add each birthday as
an all-day event that repeats every year, then add it to your `calendars:` list and mark it:

```yaml
- name: Birthdays
  url: 'https://calendar.example.com/birthdays.ics'
  color: '#f2cc8f'
  birthdays: true
  ages: true
```

With `ages: true`, start each event in the birth year and the screen shows the age. If you do not know the year,
start the event before 1900 and no age is shown.

### Photos

Copy JPEG, PNG, WebP or HEIC files into the `photos` network share on the Pi and sign in as `glimly` with the
password you chose. On Windows that is `\\<hostname>\photos`, on a Mac or iPhone `smb://<hostname>.local`, where
`<hostname>` is your Pi's name. [Photos over the network](docs/install.md#photos-over-the-network) has the steps
for each, and `./setup.sh share-user add NAME` adds another login.

### Headlines

Add RSS or Atom feeds, or leave the section out for no headlines:

```yaml
headlines:
  feeds:
    - 'https://news.example.com/rss.xml'
  count: 5
```

### Schedule

When each screen starts, in 24-hour time. Change the times in the `schedule:` section that is already there.
`weekend` changes only the times it names. `off` turns the display off, and the Pi reboots 10 minutes before it
comes back on.

```yaml
schedule:
  morning: '06:30'
  day: '09:00'
  evening: '17:00'
  windDown: '21:30'
  off: '23:00'
  weekend:
    morning: '08:00'
```

## Updates and rollback

Each night at 03:00 the Pi installs the newest release (`version: stable`). If the new one does not come up and
draw the page, the previous one is put back, the failed one is skipped from then on, and the Morning screen says so
for a day. You can pin a version, or set `updates: manual`.

The nightly update replaces the app only. For the setup scripts, run
`cd ~/glimly/app && git pull && ./setup.sh`.

[Updates and rollback](docs/install.md#updates-and-rollback) shows how to see why an update rolled back and how to
try it again.

## Privacy

- Glimly runs on your Pi. There is no Glimly account or cloud service.
- The server listens on `127.0.0.1:8080` only, so other devices cannot open the page. What your network can reach is
  the password-protected photos share (unless you turn on `share.guest`) and, with `share.configShare: true`, a
  `config` share that lets the `glimly` login read and edit `glimly.yaml`.
- Calendar and feed links stay in `glimly.yaml`. The page never receives them.
- Glimly does go online for your data: your calendar links and news feeds; the weather for your location from
  Open-Meteo and, in the US, alerts from the National Weather Service; holidays from date.nager.at; and updates from
  ghcr.io.

To report a security problem, see [SECURITY.md](SECURITY.md).

## Troubleshooting

**The screen is blank or shows only the desktop.** First compare the time with your `schedule`: during `off` hours
the screen is meant to be black, and `~/.local/bin/glimly-screen on` only powers the display, which then shows that
black screen. Outside those hours the same command turns on a display that stayed off. Then check that the server
answers:

```bash
curl -s http://127.0.0.1:8080/api/health
docker compose -f ~/glimly/app/compose.yaml logs glimly
```

If the page never starts after a reboot, run `cd ~/glimly/app && ./setup.sh` again and read its warnings: usually
another kiosk is in the way, or the desktop does not log in by itself.

**The screen says "Config error".** The last save of `glimly.yaml` is not valid. The note names the problem, and the
screen keeps the last good settings. Fix it before rebooting, because a restart has no good settings to fall back
on.

**A note says "Calendar updated 4 h ago" or "Weather unavailable".** That source has failed for at least 3 hours
(shorter drops are not shown, and the screen keeps its last good data meanwhile). For a calendar, check its link
still works; the log names the calendar that fails (`docker compose -f ~/glimly/app/compose.yaml logs glimly`). For
the weather, check the Pi's internet connection.

**Photos do not show.** Use JPEG, PNG, WebP or HEIC, and not hidden files (names starting with a dot). New photos
show within about a minute (a big HEIC batch takes longer: each one is resized first). A file that cannot be read is named in the log
(`docker compose -f ~/glimly/app/compose.yaml logs glimly`).

**HEIC photos take a long time.** The Pi converts them one at a time, several seconds each, so a large first copy
needs a while; they appear as they are ready. On an iPhone, Settings → Camera → Formats → **Most Compatible** takes
new pictures as JPEG.

**The photos share will not connect.** Sign in as `glimly` with the share password (`sudo smbpasswd glimly` on the
Pi sets a new one). Check that both devices are on the same network, and try the Pi's address if its name is not
found. With `share.guest: true`, some computers, Windows 11 among them, still refuse guest logins.

More in [docs/install.md](docs/install.md#when-setup-stops).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) to run Glimly on your own computer and send changes.

## License

[MIT](LICENSE)
