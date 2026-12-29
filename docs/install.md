# Install Glimly on a Raspberry Pi

You need a Raspberry Pi with a screen on HDMI, an SD card, your network, and another computer.

## 1. Flash the card

In Raspberry Pi Imager choose **Raspberry Pi OS (64-bit)** with desktop (trixie or bookworm). In its settings set a
hostname, your Wi-Fi, your time zone, SSH if you want it, and a username and password.

Do not use `glimly` as the username: that name is the network share's login, and setup stops if the account
already exists.

Boot the Pi and wait for the desktop.

## 2. Get the code

Open a terminal as the desktop user:

```bash
git clone https://github.com/erenufuktepe/glimly.git ~/glimly/app
cd ~/glimly/app
```

While the repository is private, git needs credentials that can read it.

## 3. Run setup

```bash
./setup.sh
```

Run it as yourself, not with `sudo`; it asks for your password when it needs it. It asks you to choose a password
for the network share, so run it from an interactive terminal.

### While the image is private

On a new card the first run installs Docker and then stops because it cannot pull the image. This is expected:

1. Log out and back in (or reboot), so your user is in the `docker` group.
2. Create a GitHub token that can only read packages (`read:packages`).
3. Log in once, and paste the token when asked for a password:
   ```bash
   docker login ghcr.io -u <your GitHub name>
   ```
4. Run `./setup.sh` again.

The nightly update uses the same login. Docker keeps the token in `~/.docker/config.json`, readable by anyone who
can read your files, so give it nothing but read access. No Glimly script reads or stores it. When the token
expires, updates stop (the log says the pull failed) until you log in again.

### What setup does

- Installs Chromium, Samba, `wlr-randr` and `curl`, and Docker with its compose plugin if Docker is not there.
- Adds you to the `docker` group.
- Creates `~/glimly/config`, `photos` and `cache`, a starter `glimly.yaml`, and `~/glimly/app/.env`.
- Pulls the image and starts the container. The page is served on `http://127.0.0.1:8080`, reachable only from
  the Pi itself. Setup stops if something else already uses port 8080, and warns if the server does not answer
  within a minute.
- Sets the Pi's time zone to `location.timezone`.
- Adds Chromium in kiosk mode to labwc's autostart, hides the pointer, turns on desktop autologin on labwc and
  turns screen blanking off. The kiosk browser keeps its profile and cache in `~/.cache/glimly-kiosk`, emptied at
  each start.
- Shares `photos` (and, if you ask, `config`) over the network.
- Adds timers that turn the screen off and on and run the nightly update at 03:00, plus a daily reboot
  10 minutes before the screen turns on.

It is safe to run again. Then reboot:

```bash
sudo reboot
```

## 4. Make it yours

Edit `~/glimly/config/glimly.yaml` (every key is in [config.md](config.md)): your location, calendars and
schedule. The starter file is set to Chicago. Most changes show within a minute. After changing `schedule`,
`display`, `share` or `location.timezone`, run `./setup.sh` again.

## Photos over the network

Copy JPEG, PNG, WebP or HEIC files into the `photos` share. Folders are fine; hidden files are skipped. New photos
appear on the screen within about 15 minutes. Log in as `glimly` with the share password you chose.
Replace `<hostname>` with the
name you gave the Pi.

- **Windows:** in File Explorer's address bar enter `\\<hostname>\photos`.
- **macOS:** in Finder choose Go → Connect to Server and enter `smb://<hostname>.local/photos`.
- **iPhone or iPad:** in Files, open the ⋯ menu → Connect to Server, enter `smb://<hostname>.local`, sign in, and
  open `photos`. Save pictures from the Photos app into that folder.

More logins (for the `photos` share only):

```bash
./setup.sh share-user add NAME
```

The name must be new on this Pi. Change a password with `sudo smbpasswd NAME`.

With `share.guest: true` anyone on your network can open, change and delete the photos without a password. Some
computers, Windows 11 among them, refuse guest logins by default.

With `share.configShare: true` a second share, `config`, lets the `glimly` login edit `glimly.yaml` from another
computer.

## Updates and rollback

At 03:00 the Pi pulls the release that `version` names. If it differs from what is running, the Pi restarts the
container and the kiosk browser and waits up to 10 minutes for the server to answer and the page to draw. If that
does not happen, it puts the previous image back and remembers the failed one, so it is not tried again. A newer
release is tried as usual. For a day after a rollback the Morning screen says so.

The previous image stays tagged `glimly:last-good`. After an update that worked, older Glimly images are removed
so the card does not fill; other images, and any a container uses, are left alone.

The page has to draw on the Pi, so updates need the kiosk running: with no kiosk (autologin off, another kiosk in
its place) every update is rolled back.

Run an update now (this can take more than 10 minutes):

```bash
systemctl --user start glimly-update.service
```

### Why did it roll back?

```bash
tail -n 30 ~/glimly/cache/update/update.log
journalctl --user -u glimly-update.service
```

The log says which step failed. `<release>` below is the image followed by what `version` names (usually `:stable`,
not a version number), and `<id>` is an image id:

| Log line | Meaning |
|---|---|
| `pull of <release> failed (exit …); nothing changed` | Nothing was touched. |
| `update-plan failed … glimly:current is missing` | The local image is gone. Run `./setup.sh` again. |
| `could not remove old image <id>` | Harmless; the update worked. |
| `could not tag <id> as glimly:current; rolling back` | Rolled back, and tried again the next night. |
| `restart on <id> failed; rolling back` | Rolled back, and tried again the next night. |
| `<release> (<id>) did not come up within 600s; rolling back` | Rolled back, and the id is added to `bad`. |
| `<release> (<id>) failed before; skipping until a newer release` | The release is in `bad`. |

The failed container is replaced during the rollback, so its own log is gone. For the running one:

```bash
docker compose -f ~/glimly/app/compose.yaml logs glimly
```

`ROLLBACK FAILED` means the previous image could not be restored; the next night tries again. Check
`docker compose -f ~/glimly/app/compose.yaml ps` and that the SD card is not full (`df -h`).

The files in `~/glimly/cache/update/`:

| File | Holds |
|---|---|
| `update.log` | What each run did. |
| `last-good` | The image to roll back to (also tagged `glimly:last-good`). |
| `unproven` | An image that never started and could not be rolled back; it is not treated as running. |
| `bad` | Images that failed and are skipped, one id per line. |
| `status.json` | The last rollback, for the note on screen. |
| `rollback-pending` | A rollback whose restart still has to happen. |

### Try a failed release again

`bad` holds image ids (`sha256:…`), not version numbers. In `update.log`, take the id from the
`… did not come up within 600s` line for the day of the rollback. To see which release an id is (the number the note
on screen shows):

```bash
docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.version"}}' <id>
```

Then remove that id's line from `bad` and run the update:

```bash
nano ~/glimly/cache/update/bad
systemctl --user start glimly-update.service
```

Deleting the whole file (`rm ~/glimly/cache/update/bad`) forgets every failed release.

### Pin a version

In `glimly.yaml`:

```yaml
version: 1.2.0   # or stable (the default)
```

The next update installs it, newer or older; run the update now if you do not want to wait. With
`updates: manual` nothing is installed, whatever `version` says: set `updates: auto`, run the update, then set
`manual` again.

### Update the host scripts

The nightly update replaces the image only. `setup.sh`, the updater and `compose.yaml` come from the checkout:

```bash
cd ~/glimly/app && git pull && ./setup.sh
```

## When setup stops

Whole files that setup.sh writes are headed `managed by glimly setup.sh`, and it stops or warns rather than
overwrite one that is not. The exceptions are its own cursor theme in `~/.local/share/icons/glimly-blank`, and
Docker's key `/etc/apt/keyrings/docker.asc`, written only when missing. It also changes things that are not its
own:

- sets the system time zone;
- adds you to the `docker` and `autologin` groups;
- turns on lingering for your user, so timers run without a login;
- makes `graphical.target` the default boot target;
- asks `raspi-config` for desktop autologin on labwc, if lightdm would not otherwise do that;
- asks `raspi-config` to turn screen blanking off;
- rewrites labwc's `autostart` (adds the kiosk line) and `environment` (cursor theme), keeping the old file as
  `.bak`;
- adds one include line to `smb.conf`, turns Samba on, and creates the `glimly` system user and `glimly-share`
  group;
- sets `glimly.yaml` to be readable by you only.

When it stops, fix the cause and run it again.

| It says | What to do |
|---|---|
| `glimly.yaml is invalid` | Fix the field named above the message. Timers, shares and kiosk are unchanged. |
| `could not pull …` | Log in (see above), or check the network and `version`. |
| `cannot reach Docker` | Log out and back in, or reboot. |
| `run as the desktop user, not root` | Run it without `sudo`. |
| `run setup.sh from the checkout at …` | Move the checkout to `~/glimly/app`. |
| `… is not supported` | Use Raspberry Pi OS trixie or bookworm, 64-bit. |
| `docker is installed … but docker compose is not` | setup never replaces your Docker. Install its compose plugin. |
| `Debian's containerd package is installed` (or `runc`) | Docker's packages would replace it. Install Docker and compose yourself. |
| `… exists and was not written by setup.sh` | Move that file aside, after checking you do not need it. |
| `something else already listens on port 8080` | Stop that service; Glimly needs the port. |
| `smb.conf already defines a share named …` | Rename your `[photos]` or `[config]` share. |
| `… is already an account on this Pi` | setup never gives an existing account a share password. For `share-user add` pick another name. For `glimly` itself, rename or remove that account. |
| `the share password … is asked on the terminal` | Run setup from an interactive terminal. |

Warnings, which leave things as they are:

- **Another kiosk starts on login.** Glimly's is not added. To replace it:
  `./setup.sh --replace-kiosk`. The old line is commented out and the old file kept as
  `~/.config/labwc/autostart.bak`. The same option replaces another cursor theme.
- **The screen may blank.** There is no `raspi-config`, it failed, or `~/.config/labwc/autostart` still has an
  idle or blanking line (such as `swayidle`). Remove that line, or turn blanking off in your desktop's settings.
- **Autologin.** If another user logs in automatically, setup leaves that alone and installs no autologin file;
  the kiosk only starts when you are the user logged in. Otherwise turn on Desktop Autologin and labwc in `sudo raspi-config`.
- **`map to guest = bad user` is missing.** Add it under `[global]` in `/etc/samba/smb.conf`, or guests are
  refused.

## Checking a running frame

```bash
curl -s http://127.0.0.1:8080/api/health               # the server answers
curl -s http://127.0.0.1:8080/api/rendered             # when the page last drew
docker compose -f ~/glimly/app/compose.yaml ps         # the container
systemctl --user list-timers 'glimly-*'                # screen and update timers
~/.local/bin/glimly-screen on                          # turn the screen on now
```

`./setup.sh --help` lists the options. To keep the Glimly folder somewhere else, set `GLIMLY_DIR` to an absolute
path, clone into its `app/` folder, and set it every time you run setup.
