# Changelog

## 27.1.0

### Added

- Notes at a point in a session recording. Add one while watching and jump back to it from the list or the time bar
- A message an admin can show on the sign in page, set in Settings, Login, under Advanced
- Small thumbnails for pictures in the file manager grid view, made in your browser. Turn them off with Show thumbnails in Settings, Files
- Arabic and Hebrew read right to left. The layout mirrors, while terminals, code, paths and addresses stay left to right
- One date and time setting in Look, under Advanced: 12 or 24 hour, date order and time zone. Automatic follows the language picked in Termix, and alerts from the server use each person's time zone. A 12 or 24 hour choice made in Host metrics moves here
- A Skip to content link as the first stop for the keyboard
- Every screen works with the keyboard alone. Hosts, folders, files, tables, cards, split panes and charts take the arrow keys, and Tab goes on to the next part
- Ctrl+Shift+F6 leaves a terminal or a remote desktop, which keep every other key. Termix says so when you Tab into one. Ctrl+Shift+F7 goes to the newest message
- Everything you can drag also has a menu or a key: hosts and folders in the sidebar (Alt+Up and Alt+Down), pinned pages, tabs, dashboard cards, widths and files
- Windows high contrast mode shows focus, selected rows, switches, checkboxes, meters and status dots
- Type an address like root@10.0.0.5 or a whole ssh command in Find anything to open Quick Connect filled in. Pages are also found by the names other tools use, like port forwarding or keychain
- Find anything lists matching docs pages. The list ships with Termix, so what you type is not sent anywhere
- Snippets keep the last 50 versions. History compares an older one with the current text and can restore it
- Run a snippet on a schedule on picked hosts, a folder or a tag. Results show in Runs, and you get an alert when it fails and when it works again. A schedule on someone else's snippet keeps the version you picked until you take the newer one
- Plugin settings can show editable lists of text values
- Open the bell to read recent alerts or mark them read. The Alerts page has history, rules and channels
- The jobs list shows host imports and exports, backups, restores, the first sync, plugin installs and updates, and desktop update downloads
- Hosts has a searchable table with folder groups, column choices and stats for visible rows
- Select several hosts to add a tag or move them to a folder
- Host Overview shows container state, activity, sharing details and editable notes
- Edit the host Overview like the dashboard: add, remove, move and resize cards. One layout applies to every host, Only this host gives a host its own, and Reset goes back to the default
- Host Overview cards for temperature and SSH logins
- Share several hosts with the same people or roles in one form
- Click the logo to see every page and pin the ones you want at the top of the sidebar, then drag them into order. Drag the line under the pins to set how much room they take. Settings under Layout control where the sidebar, tabs and host tools appear
- The sidebar starts with Dashboard, Hosts and Credentials pinned. Pages you pinned to the old rail stay pinned, and opening a page no longer adds it to the sidebar
- Settings, Layout, Open to picks the page shown after sign in: any page, or the tabs you had open
- Workspaces: save the open tabs, splits, groups and terminal folders under a name and open them again later, from the All tabs menu, Find anything, a shortcut or right after sign in. Workspaces saved with the old Workspaces plugin come over by themselves
- The tab bar can sit at the top or the bottom of the window
- The bottom bar can show always, only while something runs, or never. With it off, running jobs show next to the bell in the sidebar
- Hosts in the sidebar show their system logo (Ubuntu, Debian, Windows and more) once Termix has read their stats, or a server icon
- Find anything searches hosts, settings, snippets and plugin commands from the sidebar or the keyboard
- A menu button at the end of each host row opens the same menu as right click. Layout settings can hide it
- The bottom bar shows the host in front with its delay, file transfers, jobs, tunnels, open connections and when an update is ready. Sessions left running from before a reload show when they started
- The plugin SDK lists everything plugins can rely on, and nothing on that list is removed or changed without 6 months notice
- Admins can require two-step login for everyone, at every login or only on a new device. People without a second factor set one up right after they sign in. Single sign-on logins are included only when second factors run after external logins
- Signing in with OpenID Connect, Google or GitHub shows your profile picture in place of the person icon, in the sidebar, the user list and sharing lists. The server fetches it once at sign in, and Settings, Account can turn it off
- Login rules on every install, in Settings under Login: sign out after idle time, end remembered sessions too, turn off remember me, an alert for a sign-in from a new device, and a second factor before connecting to marked hosts or every host. Rules saved in the Login Security plugin keep applying, and where it had its own session length the shorter one is used
- The second factor check before connecting shows inside the terminal, remote desktop, files or Docker tab, and one answer lets every waiting tab go on
- Settings under Security can make risky admin changes wait, and lists waiting changes to approve or cancel
- Plugins that were on before the update and hold data come back by themselves from the official registry, signed and with the same permissions. Sign in plugins come first, and the login page says when one is still coming back
- Files, Host metrics and Docker have an Open terminal button when a host's key is new or changed and has to be checked first
- After the update from 26.12, admins get one alert that names the wake and shutdown schedules, recording rules and plugin alerts that no longer run
- After an update, After the update on the Plugins page lists what moved into Termix, what came back, what stayed off with a Turn on button, and what could not come back with the reason and Retry
- Servers without internet can bring old plugins back with the termix-old-plugins.tar file from the release, put in the data folder or picked in After the update on the Plugins page
- Before an update, SQLite installs keep one copy of the database named after the old version for 30 days. Postgres and MySQL installs log a reminder to take a dump first
- Make a new sign-in key or encryption key for the server from Settings, Security, under Advanced
- Forget the saved OPKSSH sign-in of a host from its menu, before its 24 hours are over
- Compare a hash of the audit log you saved before with the log as it is now
- Old official plugins show in a No longer maintained group on the Plugins page and still install. A note from the registry, like a known problem, shows on the plugin's page
- When a community developer takes over an old official plugin, its page says New maintainer with a Switch button. Switching installs their version and keeps the plugin's data, settings and permissions, and Switch back returns to the official copy
- Browse has a Turn on button for community plugins while they are off
- Pick an accent color in Look from a few swatches or any color. It colors controls, the sidebar logo and the browser tab icon, and a color picked in 26.12 comes back
- Pick an interface font in Look: the theme font, a common font or any installed font by name. It changes the interface only, not the terminal, syncs with your profile, and a font picked in 26.12 comes back
- 16 new themes: Midnight (Dark, but close to black), Black for OLED screens, Ayu Dark, Everforest, GitHub dark and light, Kanagawa, Monokai, Night Owl, Rosé Pine and Rosé Pine Dawn, Synthwave '84, Catppuccin Latte, Gruvbox light, One Light and Solarized light. Theme lists are sorted into dark, light, and high contrast and colorblind
- Terminal color schemes: Everforest, GitHub Dark and Light, Kanagawa, Rosé Pine, Rosé Pine Dawn, Catppuccin Latte and One Light
- Community themes are in Look: browse themes shared through Termix-Registry, apply one or copy it into your own theme, and import a theme file from a URL
- A page, card or panel of a plugin made for an older Termix says it needs an update, with a button to its page on the Plugins page
- A plugin page that never starts says it is not responding, with a Reload button
- Add and edit host are one form: Save and connect, Save, Test and Cancel on top, connection and authentication at the left, enabled tools and general options at the right, and every other setting under Advanced settings. Paste a command like ssh user@host -p 2222 to fill it in
- The Credentials page lists every credential with its kind, user and how many hosts use it. It can make a new Ed25519, RSA or ECDSA key and put a public key on a host
- The dashboard starts with Fleet numbers (hosts on and off, server facts and active terminals), All hosts, Alerts, Recent activity and Your links. Saved dashboards keep their own cards
- Edit on the dashboard and on Host metrics turns on dragging, resizing, adding and removing cards, with Undo and Redo, until Done. On a phone the dashboard edits as a list with Up, Down and Remove
- Your links show each site's icon and whether it answers
- Host metrics has one time range for every chart, with Live, 1h, 6h, 24h and 7d next to Edit and Refresh
- The desktop app opens where you last closed or quit it, at the same size, on the same screen, and maximized or full screen if it was
- Beta builds ask once, two days in, how the beta is going, with a link to send feedback
- Each split screen pane has its own small tool row, and the main tool row works on the pane you are in
- Quick Connect offers every protocol a saved host can use: SSH, RDP, VNC, RustDesk, Telnet, and files over FTP, WebDAV and SMB, with each protocol's own options like the SMB share
- Host metrics can send a process TERM, KILL, HUP, INT, STOP or CONT from its row menu, after asking first
- Install waiting updates on one or several hosts, from the host menu, Host metrics or the Hosts page. See the list first, take all or only the security updates, and follow each host in a job that goes on when the connection drops. Works with apt, dnf, yum, zypper, pacman, apk, FreeBSD pkg and Windows Update
- Restart or shut down one or several hosts. A restart waits until the host answers again, and planned ones send no offline alert
- A Secret manager choice on hosts and credentials, with sources added under Credentials and items picked from a list
- LDAP and Active Directory sign in on every install, set up in the same list as single sign-on under Server, Login. A test says whether the connection, TLS, the bind or the search failed, and StartTLS and your own CA certificate are supported. Existing directories and linked accounts keep working
- SSH certificate login for HashiCorp Vault, OpenBao and step-ca on every install, with the certificate authority picked by a profile
- Secret managers on every install: a password, key or username can be a reference that 1Password, Bitwarden, Vaultwarden, HashiCorp Vault, OpenBao, Infisical, KeePass, AWS Secrets Manager, Azure Key Vault or Google Cloud Secret Manager answers when you connect
- Audit log forwarding and export on every install, in Settings under Security. Entries go to an HTTP collector as they happen and are kept and sent later when it was down, with a Send test button and the last error in plain words. Export as CSV or NDJSON follows the filters, and Check log looks for changed entries and downloads the newest hash. An existing setup goes on where it stopped
- RustDesk connections are back, now built into the app. Open a device by its ID through the public server or your own, or by direct IP, with clipboard, sound, a monitor picker and a two factor prompt. Hosts saved in 26.12 work again without any edit
- Moonlight streaming is back, now built into the app. Stream a Sunshine PC through your own Moonlight Web server, and pair the PC and pick the app right in the host form. Hosts saved in 26.12 work again without any edit
- Open a web page a host serves, like a router, NAS, iDRAC or Proxmox, in a tab through SSH. Add pages in the host form under Web pages, and open them from the host tools and menu. Pages saved in 26.12 work again without any edit
- The serial console is back, now built into the app. Pick Serial in Quick Connect to reach a router, switch or board plugged into your computer, in the normal terminal with send break, local echo and a choice of line ending. It works in the desktop app and in Chrome, Edge and Firefox 151 or newer over HTTPS
- Host sources: import hosts from a place that lists them and keep them in sync, in the Hosts page under More, Sources. A renamed or moved machine updates its host instead of adding a second one, fields you edit stay yours, and a machine that is gone keeps its host unless you choose to tag or delete it. The host Overview shows where a host came from
- Proxmox VE is built in as the first source, with a Guests tool on the Proxmox host to start, shut down, reboot and stop guests and open their console. Guests imported and synced in 26.12 stay the same hosts
- Cloud accounts are built in as sources: AWS (EC2 and Lightsail), Azure, Google Cloud, DigitalOcean, Hetzner, Linode, Vultr, Oracle Cloud, Scaleway and UpCloud. Each says which rights its key needs, read only where the cloud allows it. Accounts and imported hosts from 26.12 move over on their own
- Tailscale and Headscale devices are sources too. A device with Tailscale SSH on gets that login, phones are only added when you pick them, and an offline device keeps its host. An API key saved in 26.12 becomes a source, and the hosts it added stay the same hosts
- Find on network, in Hosts under More, scans a range for SSH, RDP and VNC, from the server or through a saved SSH host, and adds what you pick. It needs the new network scan permission, which only admins have until a role gets it. Public addresses stay blocked unless allowed under Settings, Security
- Session recording is built into the app. It records terminals, serial, RDP, VNC and RustDesk sessions, encrypted, with a limit on age and total size, and the person in the session always sees it. Admins can require it, and then a session that can't be recorded doesn't open. Typed keys are only kept when you choose it. Recordings and settings from 26.12 are kept
- Recordings opens every recording in one player: play, speed, skip idle time, full window and jumping to any moment, also in long ones. Terminal recordings can be searched, and a link can open one at a time. Find it in the page menu, or for one host under More tools
- Recordings can be exported as text, text with times, asciicast, or a video for remote desktops, several at once
- Every session has a Record control in its tools, with a mark in the bottom bar while it records
- Session sharing is built into the app. Share a live terminal, RDP, VNC, Telnet or RustDesk session by link or with a Termix user, from Share in its tools. They can only watch unless you let them control it. Every share ends after a time you pick, one hour unless you change it, a link can have a password, and End cuts everyone off at once. You see how many are watching, and shares and joins are in the audit log
- Automatic HTTPS certificates are built into the app. Enter your domain under Settings, Security, and Termix gets one from Let's Encrypt or your own ACME server, through port 80 or Cloudflare DNS, renews it in time and swaps it in without a restart. A failed request keeps the certificate you have and says why, and admins get an alert when renewals keep failing. Certificates set up in 26.12 keep renewing, except ones proven through the DNS plugin, which ask for another way
- Automatic certificates renew when the certificate authority says so (ACME Renewal Information), or after two thirds of their life when it doesn't say, so shorter certificates keep working. Admins hear of a failing renewal once a third of the time that was left is gone
- Automatic certificates for a public IP address, through port 80. Let's Encrypt makes these for about six days, and your own ACME server can make them for private addresses too
- Sessions other people shared with you are listed on the Hosts page
- Wake-on-LAN is built into the app. Wake a host that is off from its menu or from its offline view, and a job in the bottom bar says when it is up. The packet goes out from the Termix server or through another SSH host on the same network, which Docker installs usually need. The host form has the MAC address, filled in on its own when you open a terminal, and a switch to wake the host before a terminal or remote desktop connects. MAC addresses and wake settings from 26.12 carry over
- The SBOM on a release also lists the libraries in the web app, the desktop app and the Rust parts, and SDK releases have one too
- Password rules in Settings under Login: the shortest password allowed, and an optional check that refuses passwords known from data leaks. Only the first 5 characters of a hash leave the server, and the check is off until you turn it on
- Password reset codes go to the account's email address when SMTP is set up. Without it they stay in the server log. The reset says first when it has to delete saved data
- Sign in history: time, address, device, method and failed tries, for yourself in Settings under Account and for admins on the user's page
- The Docker image is rebuilt and published again under the same version when Debian, Node or nginx get security fixes
- Known hosts, under Credentials and in Find anything, lists every saved server key with when it was first trusted and last changed, and forgets one or many so the next connection asks again
- Import a known_hosts file, hashed names included, with a preview that never replaces a saved key without a tick, and export the saved keys in the same format
- The connection menu in the bottom bar and the host Overview show the server version, key exchange, cipher, MAC, host key, login method and jump path of each open SSH connection, and say which algorithms are weak
- An API key can be limited to a list of IPv4 and IPv6 addresses or ranges, for requests and live connections
- Settings under Security can limit the whole server, or only admin accounts, to a list of addresses. It warns before a list that would lock you out, and ALLOWED_ADDRESSES_OFF=true or `termix-recover allow-all-addresses` lets you back in
- OpenID Connect and SAML providers have a group roles field in their form. OIDC_ROLE_MAP still wins and shows there as locked
- The audit log records who showed, copied or exported a saved password or key, for which host or credential, never the value
- A Screenshot button in RDP, VNC, Telnet and RustDesk sessions saves the picture as PNG or copies it, at the session's full size. Turning off downloads or copying for a host turns off that part too
- RDP hosts on VMConnect have a VM id field in the host form
- RDP through a Remote Desktop Gateway works out of the box, over HTTPS with the gateway's own login or the host's. A gateway certificate no authority signed is shown to you first and remembered for that host, and a refused login, a policy that says no and a PC the gateway can't reach each say so. Quick Connect has the gateway fields under Advanced
- RDP uses H.264 when the server has it and your browser can play it, so video and scrolling need far less bandwidth and server CPU and run smoother. The Graphics setting under Advanced picks Auto, H.264 or Compatible. Recordings, shared sessions and browsers without H.264 work as before
- RDP sessions can use up to four monitors, each in its own window. Add one from Monitors in the session's toolbar. The windows land on your other screens where the browser can tell where those are, or you drag them over, and closing one takes that monitor away
- Copy and paste pictures and files in RDP sessions. Files copied in the session show as a download in the toolbar, and in the desktop app they go on your clipboard. Files from your computer can be pasted or dropped on the session. The upload, download and copy limits of a host apply
- The sound of an RDP session can play here, play on the server or stay off, for a host, for your own hosts and in Quick Connect. Files and rdp links with an audiomode set it too
- Use this computer's microphone in RDP sessions. It is off until you turn on Microphone for a host, your browser asks once a program on the server listens, and the session's toolbar shows when it is on, with mute. It stops when you share the session, and needs https or localhost
- Import .rdp files. An RD Gateway comes along from them and from mRemoteNG, Royal TS and Remmina
- A CSV file from Remote Desktop Manager and similar tools keeps the Windows domain, the MAC address for Wake-on-LAN and folders split with a backslash
- The import from another app opens from the empty Hosts page, the first run and Find anything, also by the other app's name
- A remote desktop session that needs too much memory is closed with a message, and other sessions keep running
- Import from another app also reads Royal TS, Remmina, Tabby and Asbru Connection Manager, with their folders, protocols, keys and jump hosts
- Import from another app also reads Apache Guacamole (user-mapping.xml, batch import files and database dumps), Nexterm database dumps, XPipe vault folders and an Active Directory computer list made on Windows. It lists what could not come over
- SSH config import turns ProxyJump and the common ProxyCommand forms into jump hosts, adding the ones that are missing, and lists what it could not bring over
- Export SSH hosts as an SSH config with their jump hosts, and with private key files if you ask for them
- Disk cards show how many inodes are used next to the space
- Overview and the System card show how many updates wait on a Linux host, how many are for security and if it needs a restart. The check runs every few hours and never refreshes the package lists
- The View menu on the Hosts page can show only hosts with updates waiting or only hosts that need a restart
- Health checks can watch the space or inodes of a disk and warn or fail at a percent you set
- Shell integration, a new choice in a host's terminal settings and in the host defaults: Set up when connecting marks each command beside the terminal with its exit code and run time, in bash, zsh, fish and PowerShell. It lasts for that session and saves nothing on the server. It starts Off, and shells that already mark their commands just work
- Go to the previous or next command with Ctrl+Shift+Up and Down (Cmd+Up and Down on a Mac), copy the last output from the terminal tools, or click a mark to copy or select what that command printed
- With shell integration on, Files and Duplicate tab open in the folder the terminal is in
- A watch rule for when a command ends: pick a shortest run time and get told, with the exit code, while the terminal is not in front
- Programs in a terminal can send you a notification while its tab is not in front. It is plain text under the host's name, and Messages from programs in the host's terminal settings turns it off
- Check connection in a host's menu and on the screen of a failed connection says in plain words why a host can't be reached: the name, each port, what answers there, ping and, if you ask, the path. It never signs in to the host
- Host templates: save a host's setup as a template from its menu, and start a new host from it in Add host. Passwords and keys are never saved in one. Templates sync with linked desktops and work over the API too
- Smart folders: save a host filter by tag, system, status, protocol, last use, text or a custom field, and it shows in the host list and fills itself. They sync with the desktop app
- Your own login for a shared folder can be set for RDP, VNC, Telnet, FTP and the other protocols too, not only SSH
- Jump hosts can be set and changed on hosts that only use RDP, VNC or Telnet
- Edit many hosts at once: credential, username, port, jump hosts, terminal theme and font size, SSH options and status checks, with a result for each host
- Custom fields on a host, like rack or owner. Search finds them, links are clickable, they show on the Overview and as columns in Hosts, and snippets use them as {{host.field.rack}}
- Mark a host or a whole folder with Be careful. A warning icon shows next to its name in the sidebar, tab, connection bar and split panes, and actions that can do damage ask first: deleting files, stopping containers and stacks, ending processes, updates, restarts, snippets and typing to many terminals. It helps against mistakes and is not a permission
- Share a host as a QR code or link without its password. It opens the add host form filled in, in the browser or the desktop app
- Online history for each host: how much of the last 7, 30 and 90 days it was up, a bar per day and a list of outages, as a card on the host Overview and Host metrics, and as an optional column on the Hosts page. It is kept for 90 days unless an admin changes it
- Download a host's history as CSV, with the range and numbers you pick, or its online and offline changes
- Compare one number across up to 8 hosts in one chart, from a chart's menu or from selected hosts on the Hosts page
- Reopen a closed tab from the tab menu, Find anything or a shortcut (Ctrl+Shift+T in the desktop app, Ctrl+Alt+Shift+T in a browser, both can be changed). A terminal opens in the folder its shell was in
- Color a host from its menu, or a folder in Edit folder, and the color shows on its hosts in the tree, the tab bar and the tool row
- Group tabs from the tab menu and fold a group in the tab bar or the open sessions list
- Move a connected terminal into its own window from the tab menu, and back, without reconnecting
- Git Bash in the desktop local terminal on Windows, the shells from /etc/shells on macOS and Linux, and your own shells by program, arguments and start folder
- Back up the whole server to one file in Settings under Server, Data: database, keys, settings, plugins with their data, certificates, and recordings if you want them. The file is always encrypted with a passphrase you pick, making one asks for your password again, and admins get an alert. Whoever has the file and the passphrase can open every saved password
- Move a whole server between SQLite, Postgres and MySQL with `termix-recover move-database`, in either direction. Termix has to be stopped, every table is compared after the copy, and the old database is not changed. Settings under Data shows the database in use and the command
- Restore a full backup on an empty server from its first screen, on a fresh desktop app from its first start, or with `termix-recover restore`. Everything is checked before anything changes, a backup from an older 27 version is upgraded, everyone signs in again, and the old data comes back if the restored server does not start
- Full backups can run by themselves every day or every Sunday at an hour in your time zone. Each one is opened and checked, the last 7 are kept, and admins get an alert when one fails or is missed
- Copy full backups to Amazon S3 or another S3 compatible bucket, with your own CA and private hosts if needed
- TERMIX_BACKUP_DIR sets the folder backups are kept in
- A password generator in the password fields of credentials and hosts, with characters or words
- Change on hosts, in a credential's menu, changes a password or key on every host that uses it. It signs in with the new login before it takes out the old one, starts with one host, and a host where it fails keeps its old login
- The Credentials page marks DSA and short RSA keys, SHA-1 certificates and passwords used on three or more hosts, with a Needs attention filter
- Credentials show when the secret was last changed, or when the certificate ends, and can remind you to change it
- Warnings before a certificate runs out, for the https pages of your hosts and the SSH certificates in your credentials, with the date of each page on the host overview. Admins can turn them off in the host status settings
- Test a saved credential against one of your hosts from the Credentials page
- Deleted hosts, credentials and folders go to a trash for 30 days. Undo brings one back with its shares, logins and settings, and Delete for good skips the trash. Admins set the days in Settings, 0 turns it off
- When two people edit the same host, credential or snippet, different changes are merged and the same field asks which one to keep. A save no longer overwrites the other one without a word
- Files searches subfolders by name and inside files, shows results as they come and opens them at the matching line
- Follow a growing log file in Files, with pause and a filter. It keeps going when the log is rotated
- Change permissions and owner of a folder and everything in it, with execute only for folders and programs
- Create symbolic links in Files, see and change where one points, and spot broken ones
- SHA-256, SHA-1 and MD5 checksums in file properties, with a box to compare a pasted one
- Mute alerts for a host or folder for 1 hour, 4 hours, until a time or every week, from its menu or the Alerts page. Muted alerts stay in history, the host shows who muted it and why, online history leaves that time out, and problems still there when it ends are sent then
- Quiet hours for each alert channel, in your time zone. Only critical alerts get through, the rest come as one summary after
- A rule can repeat an alert until someone reads it, then send it to another channel, with a link in the message that marks it read without signing in
- An alert a service was too busy or too far out of reach to take is sent again after 1, 5 and 30 minutes
- A daily or weekly summary for a channel in place of single messages, grouped by host with what is still open
- A critical alert when a host's key changes, with the old and new fingerprint
- An alert for many failed logins on a host, off by default, set in the host's metrics settings
- Create a Docker or Podman container from an image with a form, with a preview of the run command and Copy as compose
- Change a container's restart policy from its page
- Details on a container: its command, ports, volumes, networks, labels and environment, with the values hidden until you ask. Duplicate opens the create form filled from a container
- Disk use page for Docker and Podman, showing what each prune would free
- Go back to the previous image after a container or compose service update, kept for 14 days
- Updating a container that did not come from compose can make it again with the same settings
- Saving a compose or env file keeps the version before it, also one changed on the host outside Termix. Compare any version and put it back from History on the stack
- Browse, view, edit, download and upload files inside a container, a volume or an image, also for stopped containers and images without a shell
- Make a stack from a Git repo, with a token or SSH key for private ones, and see what a pull changes before you deploy it
- Git stacks can check for new commits and show Update available. Nothing deploys by itself
- Log in to private registries with a saved credential or a typed password, without the login staying on the host
- Lock the desktop app with a PIN, Touch ID or Windows Hello: after some minutes without input, when the computer sleeps, or by hand. Sessions keep running behind it
- Open ssh://, rdp:// and vnc:// links with the desktop app, off until you turn a kind on in Settings under This device
- Open .rdp files with the desktop app from Open with in the file manager
- Links and .rdp files never connect by themselves. Termix shows the address, user and port and where they came from first, ignores passwords in them, and keeps drive, printer and clipboard sharing and programs off until you turn them on
- Admins are warned when the disk that holds the server's data is nearly full, in alerts and in Settings under Data
- Slow database queries are logged, and the slowest ones are in the diagnostics report. DATABASE_SLOW_QUERY_MS sets how slow
- A second server on the same database is refused, so two never write over each other. TERMIX_ALLOW_MULTIPLE_INSTANCES turns that off
- A /metrics page for Prometheus, off until you set a token or a list of addresses
- Search command history across all your hosts by text, host and time, then insert a command into the open terminal or copy it. Delete everything a search finds
- Pause command history from Settings, Terminal, and delete old commands that look like they hold a password in one go
- Copied passwords, tokens and keys leave the clipboard after 30 seconds if they are still on it. Change the time or turn it off in Settings under Account. The desktop app also keeps them out of the clipboard history
- Termix asks before a server uses your forwarded SSH key, and shows the key and what it is for. Allow once, allow for the session or refuse. New hosts ask, and existing hosts can turn it on next to SSH agent forwarding
- Highlight your own words or patterns in the terminal, in Settings under Terminal, with extra ones per host. Watch rules can color what they match
- Import color schemes from iTerm2, Windows Terminal and Alacritty, with a preview before saving
- A font ligatures setting for the terminal, off by default
- A screen reader mode setting for the terminal. The desktop app offers it when a screen reader is running
- The terminal speaks the Kitty keyboard protocol, so Neovim, Helix and other programs see every key combination. A host setting turns it off
- The editor marks mistakes in YAML and JSON files with their line, in Files and in compose files. Saving with a mistake asks once
- Files opens binary and very large files in a hex view that reads only what is on screen, with go to offset and search. Open as hex is in the file menu
- SSH tunnels can forward Unix sockets, like /var/run/docker.sock or a Postgres socket. Listening on a local socket file needs the desktop app
- A tunnel to a web page opens in the browser with one click, or through Termix when the port cannot be reached
- Big uploads in the browser go on where they stopped after a dropped connection or a restart of Termix. After a reload, pick the same file again. Unfinished uploads can be listed, continued and deleted in the file manager
- Set a speed limit for file transfers in Settings under Files, shared by uploads, downloads and copies between hosts. A running transfer can get its own speed in the jobs list
- Desktop app: sync a folder between your computer and an SSH host, either way, from the transfer view. A preview shows what is new, changed, extra or skipped before anything happens, files are compared by size and time or by checksum, and extra files are only deleted when you turn that on and confirm. Folder pairs can be saved and run again
- Host metrics reads FreeBSD hosts, OPNsense and pfSense included
- Windows hosts show processes, listening ports, firewall profiles, logins, the page file, graphics cards and waiting updates
- macOS hosts show processes, listening ports, firewall, logins, swap, waiting updates and battery
- A card a host cannot fill says why, and Windows hosts leave out the cards that need Unix commands
- The desktop app shows alerts as system notifications while it is in the background, from this computer and from the linked server. A click opens them, quiet hours and the popup level apply, and a locked app says only that there is a new alert
- The desktop app can start at login, in the tray if you like
- Pinned and recent hosts show in the Windows jump list and the macOS Dock menu
- A global shortcut can bring up a terminal from any app and put it away again
- An rpm package for Fedora and RHEL, on x64 and arm64, which updates itself like the deb
- Alerts on this device: push notifications for a browser or the installed web app, turned on in Settings, This device. Quiet hours and summaries apply, a tap opens the alert, and Hide details keeps what happened out of the notification. It needs HTTPS, and on iPhone and iPad the app added to the Home Screen
- The installed web app's icon has shortcuts for Hosts, Quick Connect and Last host
- When the server can't be reached the web app shows its own page with Retry and tries again by itself, in place of the browser's error
- A Keep the screen on setting in Settings, This device, for while a session is open
- A plugin can ask you to change a plugin's settings, also another plugin's. Termix shows each value now and the new one, and saves them as you only after you press Apply
- A plugin can ask to add or remove single items of a list setting, and the settings prompt shows only the items that change, with a Show all toggle for the whole list
- Turn off the SSH login check for one host, for accounts that start something other than a normal shell
- RustDesk hosts can set the name shown on the remote device
- Run a snippet in all open terminal sessions from its menu
- Alert webhook templates can use a color and a firing or resolved status
- The Guests tab of a Proxmox cluster shows this node's guests, or the whole cluster
- Middle click closes a tab in the list of all tabs, open sessions, open hosts in the sidebar, the open connections in the bottom bar and the Connections page. Delete does the same from the keyboard
- Settings, Layout can hide the refresh button and the close button on tabs, so more tabs fit. The tab menu, middle click and shortcuts still do both
- A saved login can hold just a user name. Termix asks for the password when you connect, and the list marks it Asks you
- A command box under the terminal to write a command of one or more lines and send it, from the Tools menu, the right click menu or your own shortcut
- Show times in the terminal look settings puts the local time beside the output. It is not copied or saved with the text
- RDP, and VNC over TLS, show the certificate of a host nobody vouches for and ask once, then remember it. A certificate that changed later is asked about again
- Type the clipboard as keys in RDP and VNC, from the Keys menu, for login screens and consoles that take no paste
- Send a test email from Settings, Alerts and email
- Open this folder in Files, in the menu of a terminal, opens a files tab where the shell is
- The form for an OpenID Connect provider fills in its addresses from the issuer URL

### Changed

- The logins card says when a host has no tool that lists sign ins, like Debian 13 without wtmpdb
- Docker cleanup names what it will remove before it removes it
- A Docker stack's env file is only shown to people who can edit the host
- The container console uses the same copy and paste keys as the SSH terminal
- Docker asks before stopping the container or stack Termix runs in, and does not update or redeploy it from inside
- Import a Termix file is one entry on the Hosts page, with a switch to replace hosts you already have
- Import from another app also takes SSH config, and its summary says how many hosts were already here
- Opening an alert about a host opens the tool on that host, and alerts name their source like the rest of the app
- Right click a folder in the sidebar for the same actions its buttons have
- Sessions opened by a script or another app say so instead of naming an unknown browser
- Settings, Terminal shows the common choices, and the rest sit under Advanced
- Settings, Security starts with the settings, with sessions and the audit log below them
- The host form offers password, key and credential first. SSH agent and none are under Other methods
- On a phone the side list sits under the terminal instead of covering half of it
- Screen readers name every field and icon button, read out jobs that start or end, tie an error to its field, and hear a new heading and window title when the page changes
- A question over a page takes the keyboard focus, and it goes back where it was when the question closes
- Messages stay for 8 seconds, so there is time to read them
- Termix fits a window 320 px wide and a page zoomed to 200 percent without hiding anything
- Host metrics charts follow the date and time setting instead of their own clock setting
- Host backups to S3 connect to the bucket themselves and no longer need the Object Storage plugin. Saved setups move over, and a new one runs at an hour in your time zone
- Upgrading works from 26.10.0 or newer. With an older version, install 26.12.2 first, let it start once, then update. A database that is too old is left as it is, and Docker logs and the desktop app say what to do
- Going back to 26.12 works by starting the 26.12.2 image again on SQLite, with your data from right before the update. Postgres and MySQL need the dump you took before updating, and with DB_FILE_ENCRYPTION=false the copy Termix made goes back in place first. When you update again later, what you did on 26.12 comes with you
- Credential menus copy public keys and deploy commands on HTTP connections
- Docker can update a container from its name and update all available containers, with a quieter update count
- Tunnels show starting or stopping until the server confirms their state
- Host tool menus can open another tab of the same tool
- Hosts can use a custom icon, and more operating systems get their logo by themselves
- Labels, buttons and badges use sentence case everywhere
- Tooltips open when the keyboard reaches a button, not when focus comes back after a click
- Remote desktop groups keyboard and display controls in a compact toolbar with disconnect and reconnect
- Docker container and stack details open in place, with state pills, usage meters and image pulls in the jobs bar
- VNC sessions can copy text from TigerVNC to the local clipboard
- Places closes when opening a file or Trash on a phone
- Moving files between hosts finishes only after the source is removed
- The terminal side list resizes with the same drag line as split panes, and a double click resets its width
- The Connections page groups open and background sessions as plain lists. Each row has a close button and a menu with Show or Reconnect, Rename and Close, also on right click
- X11 apps opens as a page in the Tunnels tab with a Start a program form and a Programs list with state pills
- The History page has a host picker, so any host's command history can be read without an open terminal
- Add and edit credential and tunnel use the same form look as a host, with Save and Cancel on top and problems shown under their field
- Hosts and Credentials tables have a box on each folder to select all its rows, meters that show in the CPU, memory and disk columns, and taller rows with the address or user on a second line on phones
- Moving hosts or credentials to a folder, adding a tag and renaming a folder happen in a line above the table that shows the count and suggests folders. Escape cancels
- Import and export on the Hosts page is in its More menu, with icons, and Export split from the import choices. Delete sits at the end of the Selected menu in red
- Import, Import from another app, Export and Back up open as pages inside the Hosts tab with grouped sections. The JSON import page has the file picker and the sample in one section, and Back closes it
- The host tool row shows every tool the host has turned on, including RDP, VNC and Telnet, as round buttons. A second terminal or an opened file shows there too, with a close button, and right click gives the same menu as a tab
- More tools only lists this host's actions, with no repeated host entries, no opened files and no Open file manager when Files is in the row
- Picking a host tool inside a split pane changes only that pane, and the split stays
- Dragging the line between split panes follows the pointer smoothly, and terminals refit once you let go
- Split panes have one thin line between them, round buttons and a pane menu to split, swap, move or close
- The tab bar has round tabs with an icon on every tab, close buttons that line up and one line under it. The tab list and right click menus look like the other menus
- With the tab bar off, pages close when you leave them unless they have unsaved changes, and local terminals, quick connect sessions, splits and unsaved pages are listed above the host tree with a close button, so no tab stays open out of sight
- Share in the sidebar opens the share form on the Hosts page
- Homepage link, grid and folder widgets use round tiles with a solid accent mark, and their settings use the shared switches and buttons
- A tool tab with a close button closes with the Delete key, and long joined button rows like Auth method scroll inside their card on phones
- The host you are using is marked in the sidebar, apart from other open hosts
- New and edit folder open in a dialog instead of inside the sidebar, and folders use the accent color unless you pick one
- Docker starts with less memory and ships smaller web assets
- A new Docker container answers in a few seconds on its first start instead of about 15
- Busy terminals and simultaneous SFTP downloads use less memory
- The Plugins page is rebuilt with the same table as the rest of the app. Installed, Browse and Registries are plain lists with one row each, updates are a button on the row, and Browse has one list to pick what it shows in place of the filter sidebar, pages and grid
- Plugin pages follow the colors, font and corner size from Look
- The Status bar, Counters bar and Busiest hosts dashboard cards are now one Fleet card, and Host status is the All hosts view of Pinned and recent hosts. Saved dashboards get the new card in the same spot
- Host metrics charts place points by their time and show a gap where samples stopped, and new points no longer slide in
- Files groups New file and New folder in the New menu and keeps Upload beside it. Use the arrow keys to select files or type a name to jump
- Documents open inside Files. Use Back to return to the list or the picker to switch files. Files asks before discarding edits, and asks whether to save anyway when the file changed on the server. The editor supports UTF-8, UTF-16 and Latin-1
- The bottom bar shows file counts, free space and transfer progress. SFTP copies between hosts can pause and resume
- The SFTP page has two sides, each showing a host or this computer with the same file list as Files. Copy or Move with the buttons, the right-click menu or by dragging between sides. Copies run as jobs in the bottom bar and name clashes are asked once with Apply to all. Phones show one side at a time
- Files on a phone, and each SFTP side, show the folder path on its own row
- Settings is one tab with a search box and about 20 places in two groups, You and Server. Rare settings sit under Advanced, and people only see places they can open
- Look has a theme editor: Make your own theme from this one opens every color, line, corner, size and font in groups with a search, a preview and a reset for each, and changes show at once. Save it as your theme, export or import it. Admins can share a theme with everyone and set the server default
- Single sign-on providers under Server, Login have a Test button
- Settings from old plugins each have their own page in the Plugins group
- Users and roles appear in one search list when sharing hosts and folders
- In the host list an open host's name takes the accent color and an offline host fades, with no extra status dots. Host tools sit in the tool row above the page instead of a tray under each host, except on touch screens
- The Docker image and desktop app no longer ship plugins. Old plugins that held no data stay off, and nothing is deleted
- There is one Docker image. The -full and -minimal tags (like latest-full) now point at it, so compose files need no change
- The Docker image uses less disk space. OPKSSH downloads its verified helper on first use
- The first visit downloads about 40% less code, in 8 files where it was over 200, so signing in on a slow phone connection takes less than half the time
- The terminal's Nerd Font downloads at less than half the size
- There is one desktop installer per platform. Full installs update to it by themselves
- The terminal fills its pane with no toolbar or frame
- Terminal, files, host metrics, Docker and remote desktop share one connection screen: the host, where it is (resolving, connecting, signing in, opening), Retry, Edit host, Cancel or Close, and the connection log. Common failures like a refused port read the same in every tool
- Password, two-step, host key and passphrase prompts open inside the terminal pane
- The terminal menu has search, split, snippets, macros, history, broadcast, watch rules, font size, clear, reconnect and file upload. Broadcast marks every terminal that receives your typing
- Terminal settings in Settings show a live preview
- The terminal cursor stops blinking when the system asks for reduced motion
- SSH and local terminals open directly in the app. Snippets, macros and history can open beside the terminal
- Authenticator codes, backup codes and passkeys are available on every install. Existing enrollments keep working
- The host list includes online status on every install
- Files open directly in the app: browse, edit and move files on SSH, FTP, WebDAV and SMB hosts. Saved bookmarks, recent files and transfer history are kept
- Remote desktop opens directly in the app: RDP, VNC and Telnet with clipboard, audio, drives and resize. Saved connections, recording settings and guest links are kept
- The remote desktop picture fills its pane under one thin bar. Keys like Esc, Tab, function keys and sticky Ctrl, Alt and Shift sit in a Keys menu, and full screen hides the bar until the pointer reaches the top edge
- When a jump host does not connect, a remote desktop says why, for example that its key is not trusted yet
- When a jump host fails, the message says which one it was, and the host test tells a jump host or proxy problem from one with the server
- A remote session's picture quality and sound can be changed from the bar, which reconnects the session
- A remote desktop host that asks for a login shows the form inside the pane
- Docker opens directly in the app: containers, images, volumes, networks, stacks, logs, stats and a container shell. Host settings and dashboard cards are kept
- Docker shows every container in one table with state, image, ports, CPU and memory, and Start, Stop, Restart, Logs and Shell on each row. Containers, Stacks, Images, Volumes and Networks sit in one small row of views
- Docker logs follow as they come and can be searched. The stack editor is the same text editor as Files
- Docker stack actions and container updates show in Jobs
- When Docker can't be used on a host, the message says why (not found, no rights, sudo failed, not running) with Check again and a link to the host's Docker settings
- SSH tunnels, desktop forwarding and X11 apps are available on every install. Saved tunnels and presets are kept
- Tunnels shows every tunnel of every host in one table with kind, from, to, state and start at boot, and Start or Stop on each row. On the desktop app, tunnels from this computer are in the same table with a place column
- Adding or editing a tunnel shows a plain sentence of what it does, like "localhost:8080 on this computer goes to db:5432 through web1"
- Saved tunnel sets and X11 apps are under More on the Tunnels page
- Snippets are available on every install, including saved commands, notes and secrets
- The Snippets page has folders on the left and the picked snippet on the right, with Runs and Secrets beside them. Drag a snippet to reorder it or move it to a folder
- Running a snippet on many hosts is one job in the bottom bar, and each host's result and output stay under Runs
- The snippets list beside a terminal shows folders, adds and edits snippets in place, and can send a snippet to several picked terminals
- Creating, editing and sharing a snippet opens beside the list instead of a full page
- Target hosts and Run on hosts use one host picker with search, folders with a box that picks the whole folder, and a count. Run on hosts shows a summary of the command and hosts before it starts
- Macros open in a form with Details and Steps. Add step is a menu of step types with an icon and a short hint each
- The terminal tool row has a Side list button, and Ctrl+Shift+L opens or closes History, Macros and Snippets beside the terminal. The shortcut is in the App Shortcuts list
- Host metrics open directly in the app: live CPU, memory, disk, network and GPU cards, history, health checks and the card grid. Saved layouts and templates are kept
- Alerts are available on every install: email, webhook, Discord, Telegram, ntfy and mobile push channels, rules and history. Saved channels and paired phones are kept
- Host import and export is available on every install: files from Termix, SSH config, Termius, MobaXterm, PuTTY, SecureCRT and mRemoteNG, exports and scheduled S3 backups. Backup settings are kept
- Single sign-on is available on every install: OpenID Connect and SAML providers, GitHub, Google, group to role mapping and linked accounts. Existing providers keep working, and SSO that was turned off stays off
- Sync is available on every install: link the desktop app to one or more servers with an offline copy, and manage other servers as remote sites. Linked devices and sites are kept, and servers that had sync off keep desktop and phone sync off
- Tailscale SSH is a login type on every install, also in Quick Connect. A host in check mode shows a sign in banner in the terminal, and files, Docker and other tools ask you to finish the check in a terminal first. Saved Tailscale hosts keep working
- Warpgate sign in works on every install: Termix shows the link and security key, and the Warpgate bastion switch in a host's advanced login settings sends the saved password for you. Saved switches are kept
- OPKSSH is a login type on every install. The terminal opens the browser sign in, and saved OPKSSH hosts, cached certificates and config.yml keep working
- Vault and Step CA hosts move to the SSH certificate login on their own. Profiles, cached certificates and the Step CA settings are kept, the settings as a shared profile
- Certificate profiles for Vault, OpenBao and step-ca are added, edited and shared from Credentials, and their server settings are under Settings, Connections
- Usage statistics are built in with one switch in Settings and a preview of the exact report. Installs that had them off, or never had them, stay off. The report also says which built-in features were opened
- A plugin package that uses the id of a feature built into Termix is ignored, and its saved data is kept
- Plugin screens run on their own frozen set of parts, so changes to the app's own screens don't change how they look or work
- The app has one built-in layout: the sidebar, tabs, settings and dashboard. People who picked the Original, Host, Terminal, Simple or Wall Display layout get it on their next login. Their saved dashboard, host row settings, open folders and sidebar width come with them
- A new look: Dark and Light themes that follow the system, the system font, GitHub's icons and one clear line wherever two areas meet. The 13 older themes (Catppuccin, Dracula, Gruvbox, Nord, One Dark, Solarized, Tokyo Night, high contrast, colorblind and the original look) are presets on the new look, a saved choice keeps its theme, and the terminal takes the theme's colors unless you picked a scheme
- Menus, dialogs, tabs, tooltips and hover colors show at once, with no animations. Spinners only show when something takes longer than a moment
- New logo colors to match the new look
- The Homepage is part of the dashboard: one page and one grid with the dashboard cards and the Homepage widgets. Saved Homepage widgets show under the saved dashboard cards, and plugin widgets and cards keep working
- Every plugin screen now runs in its own sandboxed frame. Only the built-in features run in the page
- A new login page: one small form, with single sign-on, passkeys, the second factor, sign up, invites and password reset on the same page. It loads much less code, so it shows faster
- A single sign-on login that was refused says why in plain words, like an account that waits for approval
- Adding an authenticator app, a security key or a passkey asks for the second step you already use first
- A window goes back to the login page right away when its account is turned off or signed out from somewhere else
- On a desktop app linked to a server, API keys and sessions say to look on the server instead of listing the app's own
- A new install asks for at most two short screens after making the account: add a first host (or import or link a server), then done. Both can be skipped. Admins see that usage statistics are on, what is sent, and a switch to turn them off
- The desktop first run starts with a choice between adding a first host and linking a remote server
- The account menu on the desktop has Sync, which opens the Sync panel
- Updated installs open straight to the app with no setup steps. A What's new link sits in the account menu
- Edit host opens as a page in the host's tab instead of a large dialog. A setting that comes from host defaults says so and has a Reset
- Host defaults for the server, for you and for a folder open as their own page
- The Host metrics and Docker screens load only when you open them, so the app starts faster
- The hosts page shows about twice as fast after sign in or a reload. Each screen loads its code and English text only when you open it, and the host list loads while the app starts
- With hundreds of hosts, a host going online or offline redraws only its own row, and typing in Find or opening Hosts no longer stalls
- The app sends fewer requests while it starts
- The desktop app takes less space once installed
- The desktop app opens its window while its local server starts, and its first start takes about half as long
- The app says sign in, sign out and folder the same way on every screen
- A stable release comes out when there is something to ship, after about a week of betas. Security fixes come out any day. 27.1.0 itself stays in beta for about 4 weeks
- Send beta feedback opens one short form: version, what happened, what you expected, and a diagnostics report
- Screen readers name every list, tool tab, slider, switch, meter and menu, and rows with their own buttons no longer read as one big button
- Links, open hosts and selected rows use colors that are easier to read
- Every list uses one row style with the same height. Row buttons are always shown and the row menu matches the right click menu, with no rows that open on hover
- Host rows all have one height and show free root disk and failed units on one line. Grouped hosts have a box per folder that selects the whole folder
- Table headers show a line between columns you can resize, and the last row keeps its bottom line
- Pages opened from a screen (import, snippet editor and share, snippet runs, X11 apps, container and stack pages, the user page) open inside the tab with Back, and Escape or the browser back button goes back
- Forms use rounded section cards with a label column and the hint under each field. Advanced settings sit in their own block you click to open
- Dashboard, Overview and Host metrics cards share one card: a rounded box with one header, its buttons at the right and any bottom buttons pinned to the bottom
- Dashboard cards follow Real status colors. Alerts and Your links have their actions in the header, and recent activity shows each tool icon
- Allowed private hosts and the trusted certificate authority for dashboard widgets are under Settings, Security
- The shell opens while community plugins start. Saved tabs wait for their plugins
- Host Overview shows status, address, system, CPU, memory, disk, network, activity, notes and tool buttons by default. Share host moved into the button row
- Host metrics starts with fewer, bigger cards: CPU, memory, disk, system, processes, listening ports and network. Old saved layouts still load
- Processes and listening ports use the shared table with a search row, sort by clicking a column, and long text shows in full on hover
- Waking a host before RDP or VNC uses the host's one MAC address and waits until the host answers instead of a fixed time, so Wait time is gone
- SSH connections use the post-quantum mlkem768x25519-sha256 key exchange when the host has it
- Hosts that only offer the chacha20-poly1305 cipher connect from a server. The desktop app still can't use it
- File uploads and downloads over SFTP are faster
- Logging in with Pageant in the Windows desktop app needs PuTTY 0.77 or newer
- Clicking an image in Files zooms in on that spot inside its pane, and clicking again fits it back
- Logins, two-step codes, uploads and rz and sz transfers use fewer outside libraries. Everyone stays signed in and authenticator apps keep working
- A file from sz can be up to 2 GB, and big ones use much less browser memory
- SMB shares that require signing or encryption open now. Termix speaks SMB 2.1 to 3.1.1, copies several times faster, and shows every share as a folder when the share is left empty
- Each FTP, WebDAV and SMB connection runs by itself with a memory limit, so a problem with one server ends only that connection and says why. A folder with more than 100,000 items is not opened
- The page security policy no longer allows inline styles, on the web and in the desktop app
- New passwords need 8 characters instead of 6, or what the admin sets. Passwords people already have keep working
- Passwords are stored with argon2id. Older ones move over by themselves at the next sign in
- Changing your email address asks for your password, since reset codes go there
- Open in Windows Remote Desktop starts it directly, so Windows no longer warns about an unknown publisher. Only hosts with a gateway, RemoteApp, initial program or load balance info still use a .rdp file
- The RDP, VNC and Telnet options in the host form are only the ones that do something. Touch, caching, GFX, font name and old security modes are gone, and hosts that have them saved connect as before
- Import from SSH config shows a preview before anything is saved, and can read the whole .ssh folder with its keys and included files
- Host stats read a Linux host with one command instead of about 30, and only what an open card, column or plugin uses. Slow facts like hardware, ports, firewall and logins are read every few minutes
- The export of one person's data is now called Your own hosts and settings and is only in Settings under Account. Data has the full server backup
- The Docker image serves the app with brotli, and with HTTPS on also HTTP/2, so it loads faster on slow links
- Command history skips lines that start with a space, lines typed while the terminal hides what you type, and lines that look like they hold a password, token or key
- Host stats read Windows, macOS and FreeBSD hosts with one script instead of one command for each value
- Terminals and X11 apps use one X server setting, in Settings, Connections. A value saved for X11 apps is kept
- A page a plugin answers from its own address opens with an origin of its own, apart from Termix. The plugin guide says how to give it data
- The Vault and OpenBao sign in error names the role and redirect address to check
- Bundled libraries are updated, with security fixes for the HTTP and MySQL ones
- Hosts that go offline at the same time send one alert, and a host that keeps going up and down sends one and then waits until it settles
- When a share or role ends or a host is deleted, the SSH sessions the person still had open there close within 30 seconds
- Bundled libraries are updated, with security fixes for the file matching, YAML and archive ones

### Fixed

- Settings kept on this device, like a rearranged host overview, are no longer lost on reload
- Sorting the host list also sorts the hosts nested under another host
- Cloning a host copies all its settings, such as the connection settings, environment variables and proxy, and says so when some could not be copied
- Saving a change to a host that signs in with a key or a credential no longer removes the password saved on it
- Alt+1 to 9 jumps to a tab on French and Czech keyboards
- Ctrl+K and Ctrl+W work on Dvorak, Russian and Greek keyboard layouts
- A dropped connection while the app loads no longer hides admin and other permitted parts until a reload
- The host editor asks again for the sign-in methods when the first request fails
- Checking for Docker updates no longer says all images are up to date when some could not be checked, and names the tool the host is missing
- Ctrl+V and the Paste button work in Telnet
- A terminal through a jump host asks to accept the key of a new jump host, instead of failing until you opened that host on its own
- A terminal keeps its screen while the connection is gone, keeps trying for 5 minutes instead of 1, and starts a new shell under the old output when the server was restarted
- A big paste into a program no longer fills the command history with thousands of lines
- A link a program names itself in the terminal asks with the same question as other links, and follows the same setting
- A new shell after a dropped connection no longer starts inside the screen of the vim or htop that was open
- A host made on a linked desktop with RDP, VNC, Telnet or a file protocol on keeps it on after syncing to the server
- Switching a saved login from a key to a password no longer keeps signing in with the old key
- A password typed after a saved login fails is now the one used to sign in, in terminals and files
- Docker works on Windows hosts whose SSH shell is PowerShell
- A container shell uses the full window size from the start. A size sent while Docker was still opening the shell got lost, so long lines wrapped in the wrong place
- White, green, yellow and cyan text, like what you type in PowerShell, is readable in terminals with the light look
- A terminal that finishes connecting no longer closes a menu or dialog you have open
- A remote desktop that reconnects on its own no longer keeps a "Could not connect" card over the picture
- Plugins start on a desktop where a folder above the data folder, like the home folder, has its own node_modules
- Live host metrics no longer keep opening a new session every few seconds on hosts that cannot stream them, like Windows
- The app page sends Strict-Transport-Security behind an HTTPS proxy, as the rest of the server does
- Reconnect, its shortcut and the host tools work again in terminals that came back after a page reload
- The page language is set to the language picked in Termix, so screen readers and browser translation read it right
- Uploads that take longer than 5 minutes are no longer cut off
- Comparing two files in the file manager follows the light theme
- A connection the server closes during the login fails right away instead of after 30 seconds
- Host metrics works on Windows servers that have the tools of Git or Cygwin on their path
- Network details in Host metrics show IP addresses on Alpine and other hosts with BusyBox
- A health check script that runs out of time is ended on the host instead of piling up there
- The file list of a remote desktop, the Docker logs and the alert list no longer show an older answer that came in late
- Session length and password length stay empty when they could not be loaded, instead of showing a default as if it was saved
- Cancel on the Windows login prompt of a remote desktop ends the session, instead of saying it is connecting forever
- Opening an Apple Remote Desktop session from the dashboard card opens it as Apple Remote Desktop, not VNC
- The remote desktop file list says downloading while it downloads, and an upload that ends after you went to another folder no longer shows the old folder's files
- Host metrics on a page no longer keep reading the host while the browser tab is hidden
- A Docker tab in the background no longer keeps asking the host for lists and stats, and an open stack whose host went away no longer shows an error every few seconds
- Host stats go on by themselves after the computer slept with their tab open, instead of showing the last numbers
- Closing a host stats tab while it still connects no longer leaves it asking the server for numbers
- Coming back to the browser tab of a remote desktop where nothing moves no longer reconnects the session
- Cancel on the code or passphrase question of host stats closes the tab
- Opening a link in Files works after the connection dropped, instead of saying it could not reconnect
- Opening Files on the same host in two tabs or devices at once no longer fails with "SSH connection not established"
- Two people who share a host can have Files open on it at the same time
- Properties and other floating windows in Files fit on a phone screen
- Undoing a paste in Files offers to delete permanently when the copy cannot go to Trash
- Hosts that hang no longer hold up the stats of every other host
- RustDesk shows the whole screen when its size is not a multiple of 64. The right and bottom edges were cut off and clicks landed beside the pointer
- Saving a host no longer clears its proxy password
- Updating a stopped Docker Compose container no longer starts it
- Docker logs set to All logs show all of them, not only the last 100 lines
- The container console opens on Windows Docker hosts and finds bash in images that have no `which`
- A container console that cannot start no longer keeps its SSH connection open
- The container console fits its pane when the pane changes size, and stays connected after a retry
- Docker connects again on its own after a server restart or a long time in the background
- Docker says why the containers could not be listed instead of showing none
- A Docker stack that cannot be read says why and offers to try again instead of loading for ever
- A Docker host shared to connect or view no longer offers buttons that only fail
- Deleting a folder with its hosts also removes the settings tools kept for those hosts
- Open tabs follow when their host is renamed
- Two tabs of one host no longer get the same number after one of them was closed
- A tab that opens while you drag another in the tab bar no longer disappears
- A new tab order or group is saved even when another tab change follows right away
- The metrics chart widget shows network speed instead of the total bytes since the host started
- OpenBao, step-ca and OPKSSH sign-in links send the browser back to the address Termix was opened on, including a base path and behind more than one proxy
- Two-step login with a security key only turns on once a key works on the address you use, and can always be turned off again
- A security key or passkey that can't be used says why: plain http, an IP address or a key made for another address
- The desktop app opens the browser to add a security key or passkey for a linked server
- Hosts behind a SOCKS or HTTP proxy, a proxy chain or a port knock show online without an open session
- Status checks no longer connect to VNC ports. TigerVNC counted each check as a failed login and blocked the Termix server with "Too many security failures"
- With many hosts offline, a host that goes down or comes back is no longer noticed minutes late
- Ctrl+C, Ctrl+V and other shortcuts work in Windows remote desktops while a Cyrillic, Greek or other non-Latin keyboard layout is on
- With an idle limit on, sessions no longer end up to a minute early
- Layout and Overview changes made just before a reload are no longer lost
- Switching back to a terminal no longer shows old frames or a half drawn line until the window is resized
- GitHub update checks work through an outbound proxy
- The bottom bar no longer says disconnected for a few seconds after a terminal connects
- Reloading no longer piles up old tabs with nothing running under Background on the Connections page
- Credential search works with credentials that have no username
- Windows no longer cancels dragging a file from the file manager to the desktop in the desktop app
- Plugins start when the data folder is reached through a link
- Plugins in the desktop app load their shared packages when a folder above the app has a package.json file
- Cancel in the desktop app's certificate question no longer picks a certificate when there are more than eight
- The Windows or Command key works in VNC sessions to Linux, instead of arriving as Alt and Shift
- Emoji and other rare characters survive copy, paste and file names in remote desktop sessions
- Remote desktop sound that the browser held back no longer plays all at once on the first click
- View only stays on when a remote desktop session reconnects
- Uploads to a remote desktop drive can no longer arrive cut short, and are faster over slow links
- A two finger drag on a touch screen scrolls a VNC, ARD or RustDesk desktop that is not zoomed in
- Choosing an external editor says when the choice could not be saved
- Saving remote files to the desktop keeps empty files and accepts any file extension
- The boot list in a host journal shows when each boot ended
- The tmux session picker uses host settings from the linked server
- Screen readers announce the alert count and the selected host list on the dashboard
- Copy password on a host with SSH off copies the password saved for its other protocol
- Mouse wheel scrolling works in tmux with mouse support off
- Receiving a file with sz in a terminal saves the completed download
- Scrolling a host list with hundreds of hosts no longer stutters
- Plain HTTP pages no longer log a browser warning about the opener policy
- Reloading right after opening several tabs on one host no longer makes one restored tab take over another's session
- SQLite mode writes only the changed parts of the encrypted database instead of the whole file on every save
- The server uses far less memory, and no longer keeps climbing while nothing is open. The built-in tools share one process instead of each running its own
- Plugin frames can send requests to the linked server on desktop
- Plugin views on a linked desktop can upload files picked from disk to the linked server
- Terminals that print many small pieces of output for a long time no longer use more CPU as the scrollback fills
- A terminal tab reopened after a page reload now shows when the SSH connection drops instead of looking connected
- Closing a terminal tab frees its scrollback memory while plugin pages are open
- Two sign-ins started in the same second can each complete their second factor
- termix-recover and npm run recover start again
- Rows in the snippet host and share lists are valid buttons again, so screen readers no longer read their checkbox as a second control
- A phone alert channel shows its type and hint instead of raw text
- A data folder mounted read only now says so when Termix starts instead of showing a database error
- A copy between hosts that loses its link part way no longer reports success with missing data
- Copying a folder with thousands of files between hosts no longer fills the audit log and pushes out older entries
- The dashboard no longer freezes when its saved layout differs from the one this browser last showed, like after arranging it on another device
- Files no longer lists its short lived .termix-path-check file, and removes old ones a dropped connection left in the home folder
- The desktop app no longer asks a made up address every few seconds for tunnel status when no server is linked
- Closing a local terminal in the Windows desktop app no longer logs an unhandled error
- A checked copy between hosts no longer logs an uncaught error when its connection closes right after
- The desktop plugin sandbox helper uses serde_json 1.0.157, which fixes three known parsing bugs
- Files on a Quick Connect SSH host trusts the host key you just accepted in a terminal instead of refusing it
- Two Files tabs opened with Quick Connect no longer share one connection
- Home in Files opens your home folder instead of failing to load, and paths with ~ or $HOME are expanded
- Searching credentials no longer crashes when a credential has no username
- Google Cloud Secret Manager sources sign in with the key file picked in their form instead of always failing
- Secret source tokens saved by Termix 2.8 leave their old database column once they are moved, instead of failing to on every start
- The From and To filters of the audit log include entries from the same day and use your own time zone
- Audit entries missed earlier the same day are sent to the collector after a restart instead of being skipped
- Audit entry times that plugins, exports and collectors get are right on servers that do not run in UTC
- RustDesk direct IP sessions no longer end with a bare Offline error
- In Docker, a new or renewed HTTPS certificate is used right away. The web page stopped answering until the container was restarted, and TRUSTED_PROXIES was forgotten
- A certificate upload that fails halfway keeps the old certificate and key together
- Desktop app: hosts that only offer the old diffie-hellman-group1-sha1 key exchange connect
- SSH certificates made for an RSA key log in to hosts with OpenSSH 8.8 or newer
- Cancelling an sz download in the terminal stops it on the host too, and the rest of the file no longer fills the terminal
- rz takes big files without holding all of them in browser memory
- On a phone, the close button of an open file in Files stays on the screen
- Big files downloaded from an SMB share could miss the end
- A deleted link that points to a relative path stays in the trash of the file manager and can be restored, and a failed lookup no longer makes the trash forget an item
- An empty file could not be uploaded over FTPS to some servers
- Host metrics keeps updating after the server sat idle for a while instead of failing until a restart (#2213)
- Docker on hosts that need sudo uses the Sudo Password saved on the host instead of asking for it or failing
- Copying files between hosts signs in with the username you picked when a host asks for one
- The Homepage activity and feed widgets show times in your language, and new activity no longer reads as just now for hours
- Audit lines written by built-in tools show the username instead of the user id
- Changing or removing the S3 hosts backup setup while a backup runs is no longer undone when it finishes
- Width and height of a VNC host set the screen size on servers that can change it
- RDP hosts set to 8-bit color connect, in 16-bit
- RDP servers built on FreeRDP, like freerdp-shadow, no longer show a black screen
- Full screen works in the desktop app
- A session or tool opened in its own browser window shows its messages and errors
- SSH config import keeps the whole chain when a jump host has a jump host of its own
- Exporting selected hosts no longer loses the selection while the list loads
- The terminal status bar keeps updating disk use after the first two minutes
- Database export and import keep a credential's certificate
- Changing permissions of a folder or link in Files starts from its real permissions instead of the wrong ones
- The web server in the Docker image no longer runs out of connections with a few hundred tabs and terminals open
- Health check port tests work on macOS and FreeBSD hosts
- The top memory card lists processes on macOS and FreeBSD hosts
- Per core CPU bars on Windows hosts are in order and their labels no longer sit under the bar
- Numbers on the GPU card no longer overlap when the card is narrow
- Servers with thousands of session recordings start several times faster. Every start checked each recording once per feature
- Docker alerts on a host reach the person who turned them on
- Saving a file with Windows line ends keeps them
- A database that is away for a moment no longer signs everyone out
- A download or export that fails half way shows as failed instead of saving a file that is cut short
- One part of the server that fails to start no longer keeps the features from starting
- A host shared with someone directly and through a role now gives them the higher of the two levels
- Sync gives a host shared with you more than once the highest of its levels, like the rest of the app
- Snippets others share with you reach a linked desktop, once the server and the desktop both run 27.1.0
- A linked desktop keeps its snippets and other data when the server can't read them for a moment, and gets back what it dropped before
- The Sync page says what did not sync and why, tries it again on its own, and one kind of data that fails no longer stops the rest
- An action no longer waits behind status checks of hosts that don't answer
- Recent activity is saved on MySQL
- One alert channel that doesn't answer no longer holds up the others
- Back online and other recovery alerts reach the channels the first alert went to, not only rules set to Info
- Long alerts reach Telegram and ntfy instead of being refused or turned into a file
- Alert channels and rules say why they did not load instead of looking empty
- The dashboard links card says when it could not load instead of looking empty
- Widget settings let you type a refresh time or item count without it jumping to another number
- Very long alerts with emoji are no longer cut through the middle of a character
- Widgets saved without some of their settings show instead of failing
- The image widget says a picture could not be loaded instead of saying no address is set, and an empty service link says what to set
- Copying a file to your computer ends with an error when the disk is full or you cancel, instead of waiting forever
- A server that can't read its `.env` file now stops with a clear message instead of making new keys
- Signing in no longer reads every saved host and credential each time
- A host or credential can no longer be saved without its password or key when the server stops at that moment
- Host stats history on MySQL opens fast on hosts with weeks of samples
- The `/health/live` and `/health/ready` checks are no longer redirected when plain HTTP is sent to HTTPS
- Hosts behind an HTTP or SOCKS proxy no longer time out now and then when the server answers right away
- A proxy chain with a single SOCKS proxy works
- Losing a role through single sign-on or a login proxy also takes back what the role shared, the same as when an admin removes it
- Signing in for the first time from two tabs at once makes one account, not two
- OIDC sign in works when the clocks of the provider and Termix are a little apart
- Signing in through a login proxy counts for the alert about a sign-in from a new device
- The login page shows every way to sign in when it is opened right after a restart
- Saving a credential as a new one from a host updates the people the host is shared with, and a folder login no longer replaces it
- Servers on SQLite and the desktop app never got the ready made Viewer, Operator, Auditor and Helpdesk roles
- Importing a data export pointed jump hosts at the wrong hosts. They now follow the hosts they came with
- Restoring a hosts backup from S3 with more than 100 hosts no longer stops halfway when a host and its jump host are far apart in the file
- A data export left out a host's place under another host, its SSH port and whether SSH is on
- Importing the same data export again made a second copy of saved logins without a username
- Hosts that were imported, moved in bulk or added by a feature did not get the shares of their folder
- People a host is shared with kept its old login after an import or a feature changed it
- File manager: names with several spaces in a row open on servers without SFTP
- Opening the file manager on a server that asks for a code is now in the audit log
- Copying files between hosts also copies empty files
- Copying a folder between hosts goes on when its connection drops part way, instead of failing
- A copy between hosts that packs or unpacks for more than 90 seconds is no longer marked as failed
- Saved logins from version 2.8 are all converted when two people sign in at the same moment
- The desktop app no longer ends another program that got the process number of its old backend after a crash
- Desktop settings can be saved again after their file got damaged
- After the password, the login page asks only for the second factors you set up, not every kind the server has
- Two hosts with the same address and username behind different jump hosts each use their own connection. Stats and tools could reach the wrong one
- Linking the desktop app to a server by its name no longer shows an empty sign in panel, also behind a proxy that sets its own frame rules
- Hosts saved with the username $ask log in as the name you type, in terminals and in Files
- Plugins that open SSH connections also log in as the typed name on hosts saved with the username $ask
- Uploading a file from this computer works in Files when the desktop app is linked to a server
- Plugin migrations and queries are checked more closely against the plugin's own tables
- A folder that only holds hosts other people shared with you no longer offers Edit, Delete, Share or Defaults, which did nothing there
- Icons in the dashboard's link cards no longer log a server error for sites that have no icon
- Deleting a host while its stats are read no longer fills the log with errors
- Sizes and speeds just under the next unit read 1.0 MB instead of 1024 KB, and sizes just under ten read 10 KB instead of 10.0 KB
- Old servers such as OpenSSH 5.3 connect right away instead of taking up to 30 seconds or failing
- A host name with several addresses connects through the next one when the first is dead
- Jump hosts and proxies reach hosts saved with an IPv6 address in brackets
- The first jump host uses its own port knocking and its choice of IPv4 or IPv6, and a failed proxy in front of it says why
- Port knocking works over IPv6, and a knock on a silent port is no longer sent twice
- A jump host that never answers no longer keeps a connection waiting forever
- Output of a pasted command is highlighted like output of a typed one
- The key bar under a terminal on a phone scrolls when you swipe over its keys
- Copy on select works when you let go of the mouse outside the terminal
- A terminal has the keyboard right after a snippet is sent to it
- A local terminal says when its connection was lost, like after sleep, and Reconnect opens a new shell in the same tab
- MobaXterm sessions with a space before the icon, or an icon of your own, are imported with the right protocol
- Links that wrap over several lines in tmux and full screen programs open as a whole
- Opening the root folder in Files no longer measures every folder on the server, and folder sizes leave other mounted disks alone, so sleeping disks stay asleep
- Desktop app: the sign in panel is no longer blank when linking a server whose proxy sets its own frame rules
- Files waits longer for slow hosts instead of giving up after 5 to 30 seconds
- The terminal keeps the keyboard after a snippet is sent to it from the list beside it
- Running a snippet from the API or an automation no longer fails with a missing permission
- Copies between hosts no longer sit at 100% for a long time while the copy is checked, and checksums read from a far host are much faster
- Open in terminal in Files goes to the right folder on Synology, where SFTP and the shell use different paths
- Saving a file or uploading over one keeps the old file until the new one is complete, also when the disk is full, the connection drops or the upload is cancelled
- Copying or moving over a file keeps the old one until the copy is complete, and a move to another disk only removes the source after the copy was checked. This also works on macOS and BSD hosts
- Renaming and moving never replaces a file that has the new name, whatever the server does
- Changing permissions with three digits keeps setuid, setgid and sticky, and the list shows them
- Making or unpacking an archive in Files never replaces a file with the same name, leaves no half made archive on a full disk, and says when only some files could not be read
- A download from Files that is cut off half way fails instead of saving a shorter file as complete
- Copying to another host keeps the old file until the new one is complete, and a failed or cancelled copy no longer removes files that were there before
- Moving a folder to another host brings its links and empty folders along, and the source stays when something could not be copied or changed meanwhile
- Copying or moving a file onto itself through two hosts that are the same machine is refused
- Moving a big file to another disk in Files no longer stops after a minute
- Files uses the saved sudo password to create, rename, move, upload and change permissions where the login may not, and saving a file owned by root no longer warns about its permissions
- Files over 1.5 GB can be uploaded over FTP, WebDAV and SMB
- Over FTP, WebDAV and SMB, uploading or saving over a file keeps the old one until the new one is complete, and making or renaming a file never replaces another one
- A cancelled upload or a long download over FTP, WebDAV or SMB no longer closes the connection, and folders open while a file is on its way
- Deleting a folder over FTP or SMB never deletes what a link inside it points at
- In the desktop app, every save in an external editor reaches the host, also from editors that replace the file on each save
- In the desktop app, a download to a full disk ends with an error instead of hanging
- OIDC sign in works when the provider redirects its discovery address, like Nextcloud does
- Client remote tunnels release their port on the host when the desktop app goes away, and can start right after a test
- The Windows MSI no longer waits for Windows to make a restore point, which could take up to a minute with nothing moving, and it installs far fewer files. Updating from an older version waits for it one last time
- Updating from a beta to the stable version with the Windows MSI no longer leaves Termix without its program file
- Homepage host grid shows names and addresses when IPs are turned on in a small widget
- Desktop app: a data folder that can't be written, or a portable copy on a write protected drive, now says so. It used to close at once or start empty in another folder
- Renaming a file on this computer works on drives without hard links, such as USB sticks, and can change only upper and lower case
- The desktop app opens files in an editor picked as an app on macOS
- The desktop app asks once for a client certificate, not once per request
- Closing one plugin window no longer signs out another one of the same plugin
- Desktop app: the local server starts again by itself after a crash, and the screen that says it could not start has a restart button
- Desktop app: a page that crashes loads again instead of staying blank
- Desktop app: closing a full screen window to the menu bar on macOS no longer leaves a black screen
- Desktop app: the first click on the tray icon shows a minimized window on Windows
- Desktop app: a data folder that can't be written says so instead of loading forever
- Desktop app: the app's own log file no longer grows without a limit
- Desktop app: a downloaded update installs when you quit, as the update message says, and Restart now works on macOS
- Desktop app: an AppImage in a folder you can't write to links to the download instead of failing to update
- In the list of all tabs, the X closes the tab instead of opening it, and the list stays open so you can close several in a row
- An `ssh-mldsa44-ed25519` key or host key now says the key type is not supported yet, instead of failing with an unclear error
- Files no longer shows an older folder or keeps loading forever after changing folders quickly or after a reconnect
- The right-click menu in Files no longer shows keyboard shortcuts that did nothing
- Open terminal on a file in the top folder of a host starts in that folder, not the home folder
- Pressing Enter to pick a word while typing a Chinese, Japanese or Korean file name no longer saves the name early
- A file that cannot be reloaded in the editor says why, instead of showing {{error}}
- A save from the external editor now shows in the built-in editor, so typing there no longer undoes it
- Picking folders for Copy to host quickly no longer shows the list of another folder or host
- Copy to host no longer offers the host the files are already on, and recent destinations show the host name instead of a number
- Copy to host says why a host with an untrusted SSH key can't be used
- A folder that fails to open no longer leaves the item picked before selected, where Delete would act on it
- Dragging a link to a folder into the local pane copies the folder instead of failing
- Run in Files works on a script whose name has spaces or other special characters
- The name typed for a new archive no longer resets on its own, and compressing a dot file suggests its name
- Saving file permissions without changing them no longer removes a setuid or sticky bit
- The folder tree in Files no longer mixes up folders with similar paths, and a folder opened with the arrow keys lists what is in it
- Clear all recent files removes all of them, not only the five shown
- Dragging a box over files picks only the ones it covers, and the box stays in view after scrolling
- A compress or extract that fails partway now shows the files it did create
- Opening a link that leads nowhere says so instead of showing a command error
- A file that cannot be read says why instead of "File is empty", and asks for the sudo password when that would help
- SVG pictures and plain text PDFs open in Files instead of showing an error
- Files no longer offers SFTP on a host that has SSH turned off
- Text and links in a PDF sit on the page, not in an empty space below it
- Closing a terminal tab while it connects no longer leaves a login open on the host
- A terminal login that asks several questions at once shows all of them, and a question has its full time to be answered
- A password typed at a terminal login keeps its leading and trailing spaces
- A terminal opens in the right size when the window changes while it connects
- Trying a terminal again after a login that could not start no longer says a connection is already in progress
- Receiving files with sz also works after typing the password for a host
- A saved password is no longer typed after its prompt is gone
- A reloaded terminal tab still learns which tmux session it is in
- A wrong two factor code at a terminal login asks for the code again, instead of leaving an empty terminal
- A sign in question goes away when the connection behind it is gone
- Cancelling a terminal while it starts to connect no longer lets it connect anyway
- A paste over 1 MB reaches the terminal
- Gboard on Android no longer sends a word twice in the terminal
- Ctrl+C stops fast output in a terminal right away, instead of after up to a few seconds
- The firewall card in host stats shows Active and Unknown in your language
- A network share that stopped answering no longer empties the disk card in host stats
- A host with more than ten health checks no longer reports healthy ones as failed
- Disk use of a container shows its root disk instead of a file mounted into it
- Disk percent in host stats matches df, so a disk that is full for everyone but root shows 100%
- Host stats show memory on Linux hosts with a kernel older than 3.14
- People a host is shared with for connecting or viewing are no longer offered process signals that the server refuses
- Host stats on a host shared without its login say you need a login, not that the host was not found
- A host stats history chart that can't be loaded says so and can be tried again instead of staying empty, and Refresh reloads it
- Failed sign ins of a host whose clock runs ahead are no longer dated a year back
- A host whose password expired asks you for the new one, instead of getting the saved password again
- Saving a Docker stack file keeps its permissions, and a new .env file is only readable by its owner
- Docker stacks made outside Termix show Start instead of Deploy, Redeploy and Pull, which always failed
- The Docker update check asks a registry less often and stops at its rate limit, so large hosts no longer use up Docker Hub's pulls
- A host that went down or came back while Termix was restarting now sends its alert
- Reading or deleting an alert updates the lists in other tabs and devices
- The news feed widget shows text like quotes and ampersands properly and opens only web links
- Dashboard cards and widgets say when something could not be loaded, saved or deleted, instead of looking empty
- A note edited on the dashboard no longer brings back older text, and can be edited from the keyboard
- A dashboard card with a very long name is no longer lost after a reload
- A broken widget only takes down its own tile, not the dashboard
- The weather, image, system overview and ping widgets recover properly after a failed request
- One host with a damaged jump host, proxy or port knocking list no longer keeps the whole host list from loading
- Importing over hosts you already have keeps what the file says nothing about, so an SSH config no longer clears logins, folders and tags
- An imported host whose saved login is not on this server no longer gets another one of your saved logins
- An SSH config import reads AddressFamily
- An SSH key in the encrypted PKCS#8 format can be saved with its passphrase
- Turning status checks on or off for many hosts at once takes effect right away
- A host shared with a certificate login signs in with the certificate for the people it is shared with, and so does Quick Connect with a saved certificate login
- Files, Docker and other features use a new password or key right away instead of a connection that is still open with the old one
- Several features at once on a server that allows few sessions per connection wait for their turn instead of failing with "Channel open failure"
- Host stats and Docker use a changed credential right away instead of signing in with the old password until they are opened again
- A dashboard feed or API card on a private address says so and how to allow it, instead of only failing
- Saving a key with a wrong passphrase, or the file of a security key, says so right away instead of failing at the next connection
- A copy of a credential that is kept only on this device is kept only there too
- Editing a credential shared with you no longer shows it without its tags
- A busy or restarting Bitwarden or Vaultwarden server no longer locks your vault
- The OPKSSH, Vault and step-ca sign in can open its window again when the browser blocked it, and says why it failed when the login page or the helper reports an error
- OPKSSH asks you to sign in again after a try that failed or took too long, instead of only reporting a failed login
- A Vault, step-ca or secret manager server that never finishes its answer no longer keeps a connection waiting forever
- An OPKSSH sign in is no longer used in the last minute before it runs out, when the host would refuse it

### Removed

- Support for an external guacd. Termix runs every RDP, VNC and Telnet session itself, and hosts that used guacd open there with no edit. Admins who had guacd set up get one alert that its container can go
- Reaching a host through a guacd in a network Termix can't get to. Give that host a jump host instead
- The GUACD_ settings, REMOTE_DESKTOP_ENGINE and GUACAMOLE_ENCRYPTION_KEY. The log at start and the diagnostics report name the ones still set. Files in the old GUACD_DRIVE_PATH folder stay there, and RDP_DRIVE_PATH can point at it
- The per host guacd address and the guacd SFTP parameters. Files on a host open in Files
- Plugins made for plugin API 1 are no longer offered, and uploading one says it was made for an older Termix. Installed ones already stayed off
- The DATABASE_LAYER_SKIP_PREUPGRADE_BACKUP and DATABASE_LAYER_PREUPGRADE_BACKUP_KEEP settings, only used when upgrading from before 26.10
- The Buttons on host rows setting and its per host menu. Buttons picked before stay on their rows
- Tunnel gateways. Owners see a notice on the Tunnels page
- The terminal toolbar and its Files, Docker, Stats and Tunnels panels. Image upload and tmux detach are in the terminal menu
- The Community layouts and themes setting for theme plugins. Community themes are now plain theme files in Look
- Layout and theme plugins. They are ignored when installed and show as off on the Plugins page, and the layout step is gone from onboarding
- The Send now and New instance id buttons for usage statistics
- The plugin picker in onboarding and the bundled plugin tiers. Plugins are added on the Plugins page
- Meeting rooms from the Session Sharing plugin. Sharing a session with several people does the same job
- The Manage tab. Hosts, credentials and host defaults each have their own page
- Credential list settings and drag to reorder credentials. The Credentials page sorts by any column and always shows tags
- From the Wake-on-LAN plugin: the Power tab, wake and shutdown schedules, network scans, shutting hosts down and custom commands. Saved schedules stop running
- From the Session Recording plugin: command rules and watching a live recording. Rules stay in the database but no longer run. Share a session to let someone watch it live
- From the Proxmox and Cloud Providers plugins: the stats and cloud tabs, dashboard cards, alerts, snapshots and making new guests
- From the Web Endpoint plugin: the terminal side panel, dashboard card, down alerts and wildcard addresses
- From the Tailscale plugin: the dashboard card and alerts
- Some API answers and routes nothing calls anymore: GET /users/sso-providers, /users/:method/login, /database/restore, /database/migration/status and /database/migration/history, the version field of GET /version (use remoteVersion), recordingPath in recording answers, and the updates key of PUT /plugin-api/snippets/reorder (use snippets)
- Empty 2.8 columns for RDP, VNC, Telnet and authenticator logins. Each is dropped once its last value has moved
- Opening encrypted database files made before 26.10. Update to 26.12.2 first

## 26.12.2

### Added

- The Docker image also gets a 26.12 tag that follows the 26.12 patches

### Fixed

- Plugins are held more tightly to their own database tables and the files they are allowed to read

## 26.12.1

### Added

- Desktop app: a progress bar with percent, size and speed while an update you asked for downloads
- Plugins can nest the hosts they create or update under another host you own, with the same checks as the host editor
- A plugin's link can open the app on that plugin's tab, after a sign in when needed, instead of on a separate full-screen page

### Fixed

- The Homepage switch on Home stays fully visible on narrow screens
- Features enabled together on SQLite can finish their setup without a database transaction error
- When the server runs out of memory, a feature's process is stopped instead of the whole server
- In a container that is nearly out of memory, features nobody is using stop before another one starts, so one in use is not killed
- Features save their data on MySQL and MariaDB instead of failing after every write
- Server logs say why a feature's database call failed
- SQLite writes the changes made during a save in one save instead of rewriting the whole file for each
- Linked desktops can download the matching official version of a feature bundled on the server
- Searching host defaults finds field labels inside contributed sections
- Toolbar buttons pick up their host settings when the host list loads or changes
- Opening a tool on an existing host page selects the requested section
- Checking plugin migrations is faster on large SQL and SQL with many comments
- The public plugin list and saved plugin registrations have request limits like other routes
- A feature that needs another feature's service no longer fails when both are turned on together or picked during first setup
- Phone keyboards no longer start the username on the sign in, register and password reset screens with a capital letter
- Desktop app linked to a server: a terminal that connects through the server reconnects when that connection drops, instead of going silent with no message
- The memory total on the plugins page uses the container's real use when it has no memory limit, so the low memory warning no longer shows too early
- Exporting and importing remote desktop hosts keeps their separate SSH port
- Importing an SSH config removes quotes around every value, so quoted users, ports and key paths import correctly
- Desktop app on Linux ARM64: the local terminal and serial console use ARM64 native parts instead of x64 ones that could not start
- The plugins page no longer logs a server error when Termix cannot reach GitHub to look up the newest release
- Plugins start again in the Linux AppImage desktop app
- Desktop app linked to a server: terminals and consoles for hosts set to connect from the server, directly or through the desktop wide default, now open on that server instead of on this desktop
- Host actions and menu items from plugins can open links again when you click them
- Docker: plugin data keeps its owner when the container restarts, so plugins can read their own files again
- Behind a login proxy, the plugin list for the sign in screen, guest pages and the diagnostics check now loads through /plugin-api/
- Background checks on a new host start working once you trust its key the first time, instead of staying stopped until a restart
- Screen readers no longer announce an extra unnamed list next to searchable dropdowns, and their empty placeholder is translated
- Screen readers name the sort dropdown on the Plugins tab
- Screen readers name the fields in settings forms and the host editor by the label next to them
- Open tabs like Notes are saved again for every user, not only the first one to open them
- Plugin apps, tabs and host actions with an icon the layout can't draw show the plugin icon instead of crashing the layout
- Saved plugin registrations are cleared when a plugin is turned off, updated, uninstalled or restored, and when you reset the look
- Plugins start in the Mac App Store app, which was built without the plugin runtime
- A plugin button that failed to load more than once is tried again instead of staying hidden until a reload
- Opening a searchable dropdown no longer scrolls the page up
- Over plain http on a LAN address, copy and paste from plugin pages and copying layout repair details work again
- SSH logins to devices that only offer CBC ciphers with HMAC (some ZTE OLTs) no longer reset after the key exchange
- Importing a host file exported without credentials no longer fails every host that signs in with a password or key, and an overwrite keeps the secrets already saved
- Hosts imported from a file exported without credentials use the matching credential of this account instead of a different one
- Desktop app linked to a server: plugin views send their requests for hosts that connect from the server to that server, so links shared from there open
- Panels beside a terminal can read the terminal's folder again, so following the terminal and syncing to it work
- Plugin sockets report how much they still have to send, so a plugin can slow a fast stream down instead of piling it up in memory
- Tab in a terminal shown inside another plugin's page goes to the shell instead of moving focus out of the terminal
- Docker: a server that ran out of memory exited with code 143 and no reason in the log. It now exits with 137 and logs that the container's memory limit is too low
- Exporting and importing hosts keeps sub-hosts under their parent host
- Importing an SSH config sets ProxyJump hosts from the same file as jump hosts
- Full page views that plugins open from a button or menu show up instead of staying hidden
- Desktop app opens its window as soon as the built-in server is up instead of waiting up to 15 seconds for every plugin
- A plugin that fails to start no longer leaves its process running each time it is retried
- Linked desktop app: remote desktop hosts set to connect from the server no longer stop at "Remote server required"

- Database imports keep the host connection type and port knocking sequence
- An SSH config Host line with several aliases imports once under its first concrete name
- SSH config Match blocks no longer change the settings of the previous host
- Desktop proxy bypass rules honor wildcard, port and IPv6 entries in NO_PROXY
- Renaming or deleting a host folder treats percent and underscore in its name literally
- Plugins can reuse a callback after its previous caller releases it

## 26.12.0

### Added

- /health/live and /health/ready for container health checks. Ready answers 503 while the server shuts down
- Charts can use a chosen clock format for time labels
- Link from Appearance to instructions for installing more layouts and themes
- Diagnostics report in the desktop app includes the update status and the app's own log
- Plugins tab: plugins made for an older Termix can be updated right from the notice that lists them
- Diagnostics report: when a reverse proxy changes the Host header so plugin frames are blocked, it says so and how to fix the proxy, instead of only listing plugins that timed out
- Plugins can save big files straight from the server, so the save dialog shows at once and the file never has to fit in memory first
- Termix also warns about a login proxy that answers plugin files with its own sign in page, not only one that redirects or refuses them
- Desktop app linked to a server: a plugin the server runs can be turned off on this desktop only, from the Plugins tab. Sync leaves it off until you turn it back on
- Docker image: a termix-health command for compose healthchecks, since the image has no curl or wget
- API keys limited to actions can be held to the hosts you pick, and can run what approval rules would hold for a person. A rule that refuses an action still refuses it
- A host can use IPv6 first, or only IPv4 or IPv6, when its name has both kinds of address
- Plugins can tell when a request or socket came with an API key, so they can keep actions that need a person away from scripts
- Plugins can set the icon shown left of a host's name, including their own pictures
- Desktop app: sign in to a login proxy like Authelia in front of a linked server, and its session cookie goes with every request
- Desktop app: an opt-in setting keeps logins of web pages shown in the app after a restart. Signing out clears them

### Changed

- On a server, a host can only use the SSH agent from SSH_AUTH_SOCK. A custom agent socket path works in the desktop app only
- Plugins made for an older Termix get their update on the next update check, even with auto update off
- Desktop app: an update that fails its signature check links to its release page instead of only saying the check failed
- Signing in to the mobile app through an identity provider needs the newest mobile app
- After a server restart, a sign in that was waiting for its second factor starts over
- Docker with every capability dropped: plugins need CHOWN, DAC_OVERRIDE, FOWNER, SETUID, SETGID and KILL in cap_add. The compose file and install docs list them

### Fixed

- A plugin that drops the connection core opened for it, like after a failed host name lookup, no longer crashes
- Disk cards show the whole mount point when it has a space in it
- Sessions from Opera show as Opera instead of Chrome
- A new or switched to SSH Terminal tab takes keyboard focus again, without a click
- Quick Connect with a saved key credential uses the passphrase you type
- Plugins are no longer all restarted when the computer wakes from sleep or the desktop app comes back from the background
- Desktop app: the back button on the diagnostics page works again (the title bar no longer swallows the click)
- Let regular users register passkeys for their own accounts
- Plugin views opened in their own window list your hosts and use your theme again
- Bar rows in toolbars, like CPU, memory and disk under a terminal, keep each percent next to its own bar instead of the next label
- Finished plugin streams and disconnected HTTP responses could keep memory allocated
- An active desktop display connection could be stopped as idle
- A failed background call could leave an unhandled rejection in a plugin process
- Repeated plugin process failures could turn off the active layout
- The container memory warning could count shared process memory more than once
- Cross-host file copies and streamed downloads could fail when a plugin opened an SFTP file
- Starting on a 2.8 database now names the 2.9.1 Docker image that exists, ghcr.io/lukegus/termix:2.9.1
- Search boxes and other forms in plugin pages did nothing when you pressed Enter or the submit button
- Forms in plugin pages, like the SSH password prompt, could still miss a click on their submit button inside some panes
- Desktop app linked to a server: the setup screen could flash open and closed over and over after an update
- MariaDB before 12: Termix failed to start with an SQL syntax error in the unique username migration
- Importing hosts merged hosts with the same address, port and user that sit behind different jump hosts
- Importing an SSH config kept the quotes around a quoted HostName
- Desktop app linked to a server: plugin updates from the server are checked more closely before they are installed
- Desktop app linked to a server: plugins signed with the current Termix keys were switched off after each update and had to be turned on by hand
- Desktop app: windows a plugin opens always get a session of their own
- Rate limits now apply however a URL is cased
- Route rules for sessions started by plugins now apply however a URL is cased
- Docker with all capabilities dropped: stopping the container skipped the final save, and plugins could not always be stopped. The compose file now adds KILL
- Plugins that run work as other users now need that permission granted, not only listed
- Plugin migrations are checked more strictly for database functions
- SOCKS proxy chain passwords are handled like other saved passwords: left out of host reads and shared exports, and kept when a host is saved
- Plugin pages can read your hosts, credentials, sessions and keys only when their plugin asks for that access
- Hosts could pulse as checking when no status checks were running
- Plugins were restarted after the server was busy for half a minute, and turned off after this happened a few times, even though they were working
- Plugin pages could not run other plugins' actions they are allowed to run and showed "Not available to plugin views"
- Plugin pages could not read pictures from the clipboard. They can again, right after a click, like text
- Dropdowns in plugin pages closed again the moment they opened
- Downloads from plugin pages did nothing
- Downloads from plugin pages still did nothing when the page saved the file without adding the link to the page, or let go of the file right after, like the Import-Export host export and Remote Desktop files
- Toasts raised by plugin pages never showed
- Plugin pages never loaded when the address had a query, like ?success=true after a login redirect
- Plugin pages never loaded in Chrome when Termix was opened on a local network address
- Plugin pages could not show their own pages in an inner frame
- Plugin tabs could not put keyboard focus back after a tab switch until you clicked them
- After switching tabs with a shortcut, typing could still go to the terminal in the tab you left, on another server
- With DevTools open, the console filled with errors about plugin files under plugin-assets/node_modules
- Desktop app: plugin sockets to the built-in server were blocked, so some sessions hung while connecting
- Desktop app: plugins could start without knowing they run in the desktop app and hide their desktop-only entries
- The web app could fail to start behind a proxy or CDN that rewrites the page security policy
- Host editor: a plugin's host settings tab went missing when the plugin also added a section in another group
- SSH relays could keep a connection slot or a jump host open when the client left early
- Cross-host action reads could serve a result cached for different inputs
- Plugin binary downloads now stop at the size limit instead of reading the whole file first
- Dragging a pane or tile edge could stay stuck when the mouse was let go outside the window
- Docker: security key logins did not work, SSL_CERT_PATH and SSL_KEY_PATH were ignored, and the saved .env was run as a script instead of read
- Desktop app: local terminals no longer inherit Termix's own keys and internal settings from the environment
- Postgres: an idle connection dropping could crash the server, and connecting to a database that does not answer waited forever
- Desktop app: updates could fail their signature check when an old copy of the signing trust data was cached
- Desktop app on Windows: hardware acceleration is on again, so long terminal sessions scroll smoothly. It turns itself off if the graphics process keeps crashing, and can be turned off in the desktop settings
- Desktop app: when the local server cannot start, the screen shows its last lines and a button to open the log folder, and says when a portable app was unpacked over an old one
- Desktop app: Sync and plugins failed against a server whose certificate comes from a private CA, since the app drops NODE_EXTRA_CA_CERTS. The backend and plugins now trust the system certificate store like the app window does, so add the CA there
- Desktop app: linking to a server, plugin downloads and update checks ignored the system proxy
- Desktop app linked to a server: File Manager and other plugins connected straight to hosts set to connect from the server, and status checks showed hosts only the server can reach as offline
- Desktop app linked to a server: a plugin starting in the app, like after switching to the full build, no longer resets every host's own settings for that plugin on the server to the plugin's defaults
- Desktop app: linking and sync never finished when the server is only reachable through a SOCKS proxy, from the system settings or ALL_PROXY
- Diagnostics report in the desktop app: plugin files were listed as failing to load when they loaded fine
- A plugin waiting on another plugin, like a layout on a linked desktop, now starts as soon as that plugin is turned on instead of after a restart
- Desktop app on macOS: clicking the Dock icon while the app was starting left a blank second window, and closing that window hid the real one
- Desktop app: signing in with OIDC could end on a refused connection to localhost, and reloading that tab or going back was refused too
- Custom SSH ports showed as 22 on older and imported hosts, and saving could replace them. Startup repairs the hosts it safely can

## 26.11.3

### Added

- Diagnostics report: one file with errors, logs, plugin states and connection checks to attach to a bug report. Names and addresses are hidden by default and secrets are always removed. Open it from a plugin's page, Ctrl+Alt+Shift+D, the login page, a slow loading screen, or any Termix address with ?diagnostics added
- Admins can watch the server log live in the diagnostics page
- Admins can let community layouts and themes run outside the sandbox again, behind a warning, in Plugins, Registries
- Set SERVE_OPENAPI=true to serve this server's own API spec at /version/openapi.json: core and every plugin that is on, at the versions it runs, with the server's address filled in
- Access plugins can end the connections already open to a host when its access ends, and can keep status checks from contacting it
- Desktop app: termix:// links open the app. termix://host/<id> connects to a saved host after asking, and a shortcut with --host=<id> opens straight into it
- Quick Connect can use a saved credential, resolved on the server so its password never reaches the browser
- Confirm prompts can have a checkbox, like Delete permanently in the file manager
- Host row badges from plugins can show an icon and their own color
- Dashboard cards from plugins let the layout's card color show behind them
- Signing out can also sign you out of your single sign on provider, when its login method asks for it
- Desktop app: logins of web pages a plugin shows in the app are kept across reloads and reopened tabs until Termix quits or you sign out. Pages on this computer still start signed out
- Setup has a Pick a layout step that shows every installed layout with a screenshot and a link to its video. Admins can also install layouts from the registry or turn on ones that are off
- Layouts with a host tree can list what runs inside a host, like containers and guests, under it

### Fixed

- Signing out from the menu ends the session on the server too, not only in the browser
- Embedded web pages from plugins, like Homepage iFrame widgets, show again in Safari and Firefox when the page is on another host
- Desktop app: parts of plugins that only show in the desktop app, like a local terminal, show again
- Plugins that are blocked or stopped after an upgrade show their update again, and Update all no longer greys out when only those are left
- Update all opens a review for each plugin whose update asks for new permissions, instead of skipping it without a word
- When a login proxy in front of Termix blocks plugin files, Termix says so and links to the fix, instead of showing "Getting plugins ready" on every load
- A plugin that can't read its own files says which folder and how to fix it, instead of "did not start"
- A blocked plugin says "Can't start" with the reason, instead of always "Waiting on another plugin" even when it only needs an update
- The plugin loading screen no longer says it only shows the first time
- The loading screen stays up until plugins are ready, so buttons and rail items no longer pop in and host details no longer flash right after it
- Plugins can write to files they saved before 26.11.2 again, like Session Recording's recordings
- The first plugin installed from the store on a new install starts without a restart
- A terminal's tab shows its Share button and Share menu entry again, and Refresh connection, Reconnect all and focus in split screen work on it again
- Shared session links open again, for people with or without an account
- A plugin that stops right as Termix sends it a message can no longer crash the whole server
- Desktop app: plugin updates no longer fail with "inclusion promise could not be verified", thanks to dean for finding the cause
- Termix starts again when the data folder doesn't allow changing file owners, like some network shares, instead of restarting over and over. Plugins then run as Termix's own user
- When most plugins go quiet at once because Termix itself was busy, they are no longer all restarted together
- A plugin's scheduled job no longer fails with "The plugin process is not running" when it fires while the plugin is waking up
- Desktop app on Windows: the notice that Termix is still running in the tray now shows in the portable app too, and shows again next time if Windows hid it
- When plugins can't load in the browser, Termix says which ones and why, instead of their parts quietly disappearing
- A plugin part at the edge of the screen no longer takes the whole width, which hid the tabs and made every other plugin's parts disappear
- Signing in to the mobile app through the browser works with every login method again, not only a password and code. Newer apps get the session through a one-time code only the app can use
- Single sign on started from the login page the mobile app opened goes straight back to the app
- Uploading files to a plugin works again, like drag and drop or the upload button in the file manager
- Desktop app: the interface size and other settings no longer go back to old account values on launch when the app isn't linked to a server
- Desktop app: `NODE_EXTRA_CA_CERTS` works again, so servers with a certificate from a private CA can be linked. Plugins now trust those certificates too
- Exported hosts keep whether SSH is on, so importing them no longer turns SSH on or off by the connection type
- Desktop app: linking to an account that already has the same hosts, folders and credentials adopts them instead of making a second copy of each, thanks to ZacharyZcR
- A plugin that cancels work with its own error type still cancels it, thanks to ZacharyZcR
- Uploads in the file manager finish again instead of hanging, and uploads to other plugins no longer fail as they finish
- A plugin's host row button keeps working after the plugin sat idle for a moment, like after you close one of its tabs, instead of doing nothing until a reload
- Desktop app: a linked app with an old Sync plugin from before plugin API 2 updates it on its own, so it can sync again instead of saying sync is off on the server
- Quick Connect asks to trust a host's key only the first time, not on every connect, and warns if the key changes
- Desktop app on Windows and Linux: Ctrl+W reaches the terminal again, like for search in nano or deleting a word, and still closes other tabs

## 26.11.2

### Added

- What plugins add to the app is kept on the server too, so a new browser, device or cleared cache opens almost as fast as usual instead of starting every plugin first
- The first time plugins have to start one by one, one screen says so with how far along it is, instead of a page that keeps changing
- Plugin pages can let Termix scroll them, so parts from other plugins on the page move with it instead of trailing behind
- Plugin pages can tell when parts from other plugins on them have drawn, so they can show one loading screen instead of filling in piece by piece
- Secret references like `bw://web-1/username` also work in a host's or credential's username, and in the username of other protocol logins
- Desktop app: closing the window can quit Termix instead of keeping it in the tray
- Desktop app: the first time closing the window keeps Termix in the tray, a notice says it is still running and how to quit
- Admin setting to trust a host's first key without a prompt when nobody can confirm it. Each such key is audited
- Every desktop file, tarball and Flatpak bundle on a release carries signed build provenance, and each release has a signed `SHA256SUMS` file with build provenance in `SHA256SUMS.intoto.jsonl`. Check them with the new Verify your download page in the docs
- Docker images are signed with cosign and carry build provenance and an SBOM attestation
- Desktop app: Windows builds are code signed, thanks to Ember Swan
- A CycloneDX SBOM of the server's dependencies ships with each build: `/app/sbom.cdx.json` in the Docker image and `termix_sbom.cdx.json` on the release
- The server sends the same security headers with or without the bundled nginx: a strict Content-Security-Policy, Referrer-Policy, Permissions-Policy, Cross-Origin-Opener-Policy and HSTS over HTTPS
- Desktop app: the app page carries a Content-Security-Policy
- Limits on how often logins, second factor checks, password resets, sign ups, API key creation, exports and imports can be tried, per address and per account. Too many bad API keys from one address are refused for a while
- Rotate the encryption key from the API (`POST /encryption/rotate-key`) or with `ENCRYPTION_KEY_PREVIOUS`, and the database key with `DATABASE_KEY_PREVIOUS`. Everything moves to the new key at start
- The example Docker compose drops every capability it doesn't need, sets no-new-privileges and shows a read-only, non-root setup. The image runs on a read-only root filesystem
- Every plugin made for plugin API 2 runs in its own process. It can only read its own files, opens no network connections or programs unless it was granted that, and reaches Termix only through checked calls. Secrets, the database, SSH connections and saved logins stay in the server
- The desktop app fences each plugin the same way: it runs on its own copy of Node inside the system's sandbox (an AppContainer on Windows, a Seatbelt profile on macOS, Landlock and seccomp on Linux), so it can't read your files or the database, start programs or open connections it wasn't granted, and it is stopped when it goes over its memory limit.
- Desktop app: plugin frames keep the frame rules the server sends
- In the Docker image each plugin also runs as its own Linux user, so it can't read the database, keys or other plugins' data. With `NET_ADMIN`, plugins that may not open connections are also blocked by a firewall rule
- The screens of every plugin made for plugin API 2 run in sandboxed frames with no access to your login, the rest of the page or other plugins. Each frame reaches only its own plugin, with a short key that ends with your session, and asks Termix for anything else through a fixed list of checks. They keep the same look, theme, shortcuts and language. A frame loads nothing from other sites: pictures come through Termix, and it can only cover the screen, open links, start downloads or revoke your API keys right after you used it
- A plugin process starts when something needs it and stops after 10 idle minutes (`TERMIX_PLUGIN_IDLE_MINUTES`). Its jobs, event listeners, operations and services stay with Termix and start it again when they are needed. Plugins on the sign-in and connect paths, and plugins with work to watch, keep running. A plugin process that crashes, hangs, uses too much memory (`TERMIX_PLUGIN_MEMORY_MB`) or CPU (`TERMIX_PLUGIN_CPU_LIMIT`) is restarted, and marked failed if it keeps crashing
- No plugin runs inside the server any more. A plugin made for an older Termix (plugin API 1) stays off until it is updated. The plugins page names each one, says why and links the guide for moving it
- When a newer Termix is out, the plugins page names every installed plugin that won't run on it, so you can update those first
- Plugins from the registry are checked against the build provenance their release workflow signed, and the plugin page shows which build made the installed copy
- A plugin can ask to read the server's environment variables and files, for secrets a config file points at. Termix's own keys and data folder stay out of reach, and an admin has to allow it
- Plugin signing keys now come from an offline Termix root key. Official and community plugins install only when a key the root vouched for signed them, and each signing key expires
- Termix checks a root signed revocation list on start and once a day. A revoked plugin, plugin version or signing key is turned off and every admin gets an alert. Servers without internet keep the last list they had
- Admins get an alert when a plugin update is signed by a different key than the version before
- Desktop app: an update also has to carry a signature from the Termix release key before it installs
- Each audit log entry carries a hash of the one before, so a changed or removed entry shows. Termix checks the chain every hour and alerts every admin when it breaks. Plugins can show the chain's state and its newest hash to keep somewhere else
- Every admin gets an alert for a new admin, role changes, plugin installs, updates, turning a plugin on or giving it access, sign in setting changes, new API keys and a failed plugin revocation check
- Role changes, plugin access grants and sign in switches are written to the audit log
- Each user can list their own API keys with when they were last used, and revoke one or all of them. Admins can sign everyone out at once, and revoke every API key with it
- New API key scope `read`: the key can only read. A new key gets it, and expires after 90 days, unless the creator asks for something else
- Optional admin wait for servers with two or more admins: a new admin, turning off password login, turning off a sign in plugin or a plugin with dangerous access waits a set time, the other admins get an alert and can cancel it. Off by default. Turning it off or shortening it waits too. `TERMIX_ADMIN_HOLD_MINUTES` sets it from the server
- `termix-recover` on the server (`docker exec termix termix-recover`) lists admins, removes a locked out admin's second factor and signs people out, without signing in
- The sign in event plugins get now says which sign in method and device were used
- The server answers `/.well-known/security.txt` with where to report a security problem in Termix
- Docker images are reproducible: building the same commit again gives the same image, byte for byte
- Plugins can give small per host or per tab values, like usage bars, badges and status dots, that Termix draws itself. A dashboard with many hosts no longer needs a plugin frame for each row
- The plugins page shows how much memory Termix and each plugin process use and what keeps a plugin running, and admins get an alert when the server runs low on memory
- Plugin screens load faster and use far less memory: a plugin's background code starts only when something needs it and stops again when idle, every plugin view shares one cached copy of the app's scripts, and repeated reads of your permissions and settings are shared
- A plugin screen in a frame can show other plugins' parts again, like Homepage widgets, Host Metrics manager cards, host page tiles and terminal side panels. Termix draws each part in its own frame over the spot, clipped to the screen, hidden under open menus, and they still scroll, resize, drag in edit modes and take Tab focus
- Sign in methods and second factors from plugins are drawn by Termix itself, so no plugin code runs on the sign in screen. Passkeys and security keys use the browser prompt Termix runs, and the plugin's server checks every answer
- Sign in, serial port and web endpoint plugins run their screens in sandboxed frames too. Termix asks the browser for a serial port or a passkey for them, and shows a web endpoint page only at the address the plugin's server picked
- Theme files can only load images and fonts that ship with the theme
- Admins can turn an account off and back on. A turned off account is signed out everywhere, can't sign in, its API keys stop working and plugins can't run background work as it
- New SSO and LDAP accounts can wait for an admin to approve them before they can sign in. Admins get an alert when someone is waiting
- Invite links: an admin makes a link with roles, an expiry and a number of uses, and it works even when sign up is off. A link that makes an admin waits out the admin cooling-off time
- Display name and email on every account, set by the user or an admin, and the time of each user's last sign in
- Plugins can make, change, turn off and delete accounts and keep their roles in step, for user provisioning from an identity provider. An account made this way is linked to its first SSO or LDAP sign in when the verified email matches, and sign in doesn't rename it
- Access review: one list of every host, folder and credential share, with who has it, at what level, who gave it and when it ends, filtered by user, role or kind and exported as CSV (`GET /rbac/access-review`)
- Admin setting to stop admins from opening every user's hosts. When it is off, admins see only what is shared with them. Turning it on waits out the admin cooling-off time
- Ready made Viewer, Operator, Auditor and Helpdesk roles on new and upgraded servers. They are plain roles to edit or delete
- New permission `admin.audit.view` for reading the audit log
- Sidebar panels put search, their buttons and an icon add button on one row
- The tile picker starts with every group folded when it has more than four, so it reads as a list of apps
- Linux desktop entries list Termix as a terminal emulator, so terminal launchers can find it

### Changed

- The host list works out what each plugin offers for a host once per change instead of on every redraw, which saves a lot of CPU with many plugins
- Firefox no longer logs a clipboard warning for every plugin view
- Parts a plugin page shows from other plugins open at the size they had last time instead of growing from nothing
- Each plugin view downloads its icons as one file instead of dozens
- Status signals for many hosts load much faster: hosts are checked once per request and signals are read side by side
- Text boxes, dropdowns and checkboxes are a shade darker than what they sit on, so they stand out on pages and panels alike
- Server wide status tiles keep their answer for a minute like host tiles, instead of asking the plugin on every refresh
- Each plugin seals its secrets with its own key, so one plugin can't open what another sealed. Values sealed before move to the new key on the first start
- An API key made without picking scopes or an expiry is now read only and lasts 90 days. Ask for `full` and no expiry to get the old behavior. Existing keys keep what they had
- GitHub releases stay drafts until every download is uploaded, and a published release never changes its files
- Over HTTPS the login cookies use the `__Host-` prefix, so another site on a sibling domain can't set or replace them
- The Docker health check uses Node instead of wget, which is no longer in the image. ping needs no extra capability
- Server logs mask API keys, tokens, passwords and private keys, also inside error messages
- Desktop app: the app page is served from its own `app://termix` address instead of from files on disk. Saved view settings move over on the first start. A server older than 26.11.2 that sets `CORS_ALLOWED_ORIGINS` needs `app://termix` added
- Desktop app: updates install on Windows, macOS, AppImage and deb only after the release's signed `SHA256SUMS` checks out. Releases without it are offered as a download link
- Desktop app: the local server runs as an Electron utility process, and the app binary can no longer be started as a plain Node or with Node debug flags
- Desktop app: only the app itself can sign in to its local server. It sends a secret made fresh at every launch, so other programs and other users on the computer can't
- The Docker image runs on Node 26
- A plugin can no longer turn on the server's debugger
- Plugins signed with the old single key keep loading until 2027-05-01. Termix moves installed plugins over to the new signatures on its own, without downloading them again
- The `admin.users.view`, `admin.users.manage` and `admin.sessions.manage` permissions now work: a role with them can list and manage normal users and their sessions without being an admin. Only admins can change an admin account or give admin
- Someone who manages roles without being an admin can only give permissions they hold themselves
- The admin role always has every permission and its list can't be edited
- The admin role and the admin flag always match. A role map from SSO that names `admin` makes the user an admin
- Deleting a user as a non-admin needs a successor other than yourself, so nobody takes over someone's hosts and credentials by accident
- New accounts start with host rows that show the connect buttons, with edit and share behind the arrow, and a short add host form. Pick Advanced in Interface settings for the old look

### Fixed

- A desktop relaying through the server can reach a shared host even when the share has no login of its own
- Settings opens faster: the plugin list loads once and is reused instead of being fetched again by every part of the page
- The companion bar beside a tab scrolls when it has more buttons than fit, instead of covering what is below it
- Desktop app: a plugin copied from the linked server, like Remote Desktop, no longer fails to start with "Cannot find module 'ws'"
- Submenus inside a menu open again instead of being cut off by the menu around them
- Right after the server starts, a host no longer says it needs a plugin that is installed and still starting. Its login waits for that plugin instead
- Windows: saving the database tries again when the file is briefly locked, so a quick restart no longer leaves every plugin off
- Opening a host tool no longer logs an error when no plugin keeps recent activity
- Postgres and MySQL: the list of who a credential is shared with loads again
- Linux desktop app: the window follows the system display scale again, so it is no longer tiny on HiDPI screens. Set `TERMIX_FORCE_DEVICE_SCALE_FACTOR` to pick a scale by hand
- After an update the browser no longer keeps an old copy of the plugin SDK, which broke layouts with a missing export error until site data was cleared
- Outbound requests never reach a cloud metadata address, even for a host allowed as private
- Updating a plugin never moves it back to an older version unless you pick that version
- Saved passwords and keys of hosts and credentials only open for the host or credential they belong to. Existing ones move over at the first start, with a backup of the old values in the data folder
- Outbound checks also refuse private IPv4 addresses written in IPv4-compatible or NAT64 IPv6 form
- Starting the server no longer hangs when downloading a missing plugin from the registry stalls
- Tile grids (dashboards, Homepage, host pages) go back to columns when the window gets wide again, and show their tiles when a page opens on a narrow screen
- A very long path prefix header no longer slows down the request it came with
- Desktop sync: when the same change was sent twice in one sync, the change was saved but the desktop was told it conflicted. The repeat is now answered as a duplicate
- SOCKS4 and SOCKS5 proxy chains set up in the host editor now connect. The proxy type was passed on in a form the proxy client refused
- Hosts shared with you without a login now sync to the desktop and mobile apps, and connecting asks you to add a login instead of saying the host is not on the sync server
- Desktop app: when both the owner and someone a host is shared with are signed in, the shared copy now syncs too
- API key requests are much faster: the slow key check no longer runs on every request
- Desktop app: quitting waits for the local server to stop, so it no longer keeps its ports after the app closes
- Desktop app: the local server and everything it started stop when the app closes or crashes
- A plugin that hangs while stopping no longer keeps the server from shutting down
- Stopping the server with Ctrl+C or docker stop waits for plugins to stop before it closes the database
- Desktop app: the page can only change the desktop settings meant for it
- Database exports always write inside their own temp folder, whatever the username
- New usernames can't contain slashes or control characters
- Proxy tests connect to the exact address they checked
- A host whose key was never checked is no longer trusted when a plugin, schedule or the API connects with nobody to ask. Open a terminal to the host once, or turn on the new admin setting
- A jump host's first key is asked about like any other host's
- A credential shared for use only stays hidden. Quick Connect, copying a host's password, host export and desktop sync no longer hand out its secret
- Hosts shared at connect or view level reach linked desktops without their login and connect through the server there
- Quick Connect can log in with a saved credential, the server reads it when connecting
- Copying a host's password or key and reading host status need the View hosts permission, like every other host read
- Signing out, revoking a session, changing a password, an expired session or an idle timeout now also closes that login's open terminals and other live connections within seconds
- API key connections end when the key is deleted or expires
- Live connections follow the same sign in rules as the rest of Termix, including the second factor setup step
- Desktop app: the local server answers only requests sent to its loopback address, and only the app itself can sign in to it
- Desktop app: only the app page in the main window can call the desktop app, and every call's input is checked
- Desktop app: pages opened from an embedded web view keep the same limits as the view
- Desktop app: settings from the local server for the linked server are checked before use
- A database save that fails is now reported to the action that asked for it, and a failed save never leaves a cut database file
- Updated dependencies with known security fixes, including undici, multer and Electron
- Desktop app: a server's login page only hands its session to the desktop app itself, never to another page shown inside it
- Restoring a database backup only reads and writes files inside the data folder
- Encrypted values with a cut short check tag are refused
- The Docker image bundles opkssh 0.19.2 and no longer ships npm, which the server never uses
- A failed sign in gives the same answer and takes the same time whether or not the username exists
- A password reset request gives the same answer whether or not the username exists
- The code step of a sign in with a second factor can only be finished once
- Pages on other subdomains or ports of the same host can no longer act as the signed in user or read their data. Add origins that need this to CORS_ALLOWED_ORIGINS
- Server answers no longer name the web framework the server runs on
- A broken file upload is answered as a bad request instead of a server error
- Plugin pages can only be shown inside Termix itself, not framed by other sites
- The API docs list the path parameters and answers of every route
- Plugins that run commands with sudo send the sudo password on stdin, so it never shows up in the host's process list
- A login that still has to set up a second factor can only open the setup screen, not manage plugins
- Rotating the JWT secret from the API now really replaces it and signs everyone out
- Error answers from the server no longer include internal error text
- Bad JSON and too large uploads get a 400 or 413 answer instead of a server error
- SSH key uploads on a host are limited to 1 MB
- Download names with unusual characters in a user export are kept safe
- A settings import no longer brings in password reset codes or the audit forwarding token
- Plugin tools on a shared host you have no login for now say a login is missing, not that the host was not found
- Plugins that are still starting after a server restart now show up once they are running, instead of staying missing until you reload the page
- Moving a deleted user's hosts to someone else also moves the folder shares they made
- Folder and credential shares that ran out are removed, like host shares
- A failed user delete no longer puts the database error in the reply
- Desktop app linked to a server: a change the server only partly saved comes back to the desktop instead of both sides looking synced
- Sync no longer fails on every pass on servers upgraded from before 2.8 straight to 2.9 or later
- Desktop app with connections starting on the server: hosts given by name connect again instead of failing with Bad packet length
- Host scripts run on hosts whose login shell is fish or csh
- Hovering a theme in Appearance or setup no longer flashes the page white while its colors load
- Linux desktop app: Ctrl+W closes the active tab instead of the window
- Desktop app and Chrome on macOS: a button's tooltip shows wherever the pointer rests on it, not only beside its icon

### Removed

- Desktop app: the 32-bit Windows (ia32) and 32-bit ARM Linux (armv7l) builds, since Electron no longer makes them

## 26.11.1

### Added

- Plugins in the desktop app can drag files out to Explorer or Finder
- Termix actions: plugins can declare what they do once, and it works from the API with permission checks, dry runs, run history and approvals
- API keys can be limited to reading or running actions, when an admin makes them
- A click on a host can open its host page, when a plugin offers one
- Plugins can build pages of tiles you drag and resize, and add many copies of one dashboard card, each with its own settings
- A plugin a newer release ships is downloaded on its own when your image does not have it, and tried again on the next start when offline
- Plugins can decide who may connect to a host, so a host can need approved access before an SSH or remote desktop session opens
- When more than one plugin flags a host, its row shows one status dot with every reason in its tooltip
- Plugins that issue SSH certificates can save them on the SSH key login they were issued for
- Cmd+B shows or hides the sidebar, and can be changed in keybindings
- The macOS menu bar icon can be monochrome (the default), in color or hidden, from the Termix menu
- Browser back and forward, and the mouse back and forward buttons, move between the tabs you used instead of leaving Termix
- Closing a tab goes back to the tab you used before it
- Admin setting to stop anyone saving passwords and keys on hosts and credentials. Termix asks for them when connecting (#1753)
- A signed in user can prove a second factor again, for plugins that ask before something sensitive
- Desktop app: a credential can be kept on this device only, and used as a personal login for a shared host or folder. It is never sent to the server (#1749)

### Changed

- Inputs, selects, tab groups and menus share one fill and one border color
- Plugin cards and pages use the dashboard look everywhere, with shared lines between sections instead of separate boxes with gaps
- The Plugins tab and plugin pages use the same look
- List rows in plugins follow the host list status colors: accent for good, dark for offline or bad
- Line charts that cover a few minutes show seconds in their times
- Plugins a new release adds to the image start on only when they are recommended. The rest are installed and left off for an admin to turn on
- Session tokens are stored as hashes, so a database copy holds no working logins (#1753)

- Host status, import and export, and credential tools now start on for new installs
- Sync now starts on in a new desktop app, so it can link to a server
- The first run plugin picker leaves plugins you did not choose off instead of removing them
- The Linux Flatpak now installs from flatpak.termix.site on x86_64 and arm64, and `flatpak update` keeps it current
- Dropdowns and text areas are the same size as the text fields next to them
- A page's own tabs sit above its search bar
- A plugin view that is still starting shows the same loading spinner as the rest of Termix

### Fixed

- Exporting hosts keeps each host status check setting and interval (#1787)
- A linked desktop app now updates a plugin that came with the app when the server has a newer copy (#1785)
- The first run plugin picker no longer sets the default layout and themes to Remove. They always stay on
- Alerts with no icon no longer squeeze their text to one word per line
- Password fields with the show button are the same height as the other fields next to them
- Button groups next to tabs no longer touch the lines of the tab row
- The Secure your account setup step no longer shows up empty when no passkey or authenticator plugin is on
- An installed plugin update older than the copy in a newer image is removed at startup instead of logging an error every boot
- Canceling a download to the desktop app right as it starts no longer leaves a partial file behind
- Changing two interface settings at once, like resetting the dashboard, now saves both instead of only the last one
- Release notes on a plugin's page are no longer cut off on the left
- The Community badge in Browse is no longer missing its top border
- Official plugin pages no longer show a stray divider before the author
- The version picker on a plugin's page is no longer empty for a plugin installed from a local build
- The plugin video no longer has a second border around it
- The hint at the bottom of Browse and the stored data footer on plugin pages have the same padding as the rest of the page
- Sign in methods on the Security page have a line between them
- Chart axis labels with long units, like KiB/s, are no longer cut off
- Filters, view toggles and small buttons in a toolbar are the same height as the search box next to them
- Save and Cancel at the bottom of a form are the same height as other buttons
- State badges in tables no longer stretch across the whole column
- Text boxes, dropdowns, checkboxes and button groups share one border color
- Small icons in buttons sit centered instead of half a pixel off
- Installing Termix as an app works behind a proxy that needs a login cookie
- The hosts Import / Export button and menu entry show their name again instead of a text key
- SSH logins to servers that only offer group exchange no longer stall for up to a minute while checking a large key exchange group
- Plugin views can open the host editor again, so the terminal's Edit host button works after a failed connection
- The Linux arm64 and armv7l desktop builds start again instead of failing to load the image library
- The terminal offers to fill a saved sudo or SSH password at a password prompt again
- Closing the desktop app on GNOME, like Fedora Workstation, quits it instead of minimizing, since GNOME has no tray to bring it back from
- A deleted or changed host no longer stays in the host list when a list refresh was already running (#1782)
- Plugin connections to a shared host are no longer reused between people, so each person connects with their own login
- A session that still has to set up a second factor can no longer open terminals or other live connections
- A login still waiting on its second factor can no longer be used for desktop sync
- Someone with time limited manage access can no longer share a host or credential so it outlasts their own access
- Changing your password signs out your other sessions before it answers
- A host setting that needs a permission can no longer be changed through host import, bulk edits, host defaults or desktop sync without it
- Requests sent with no body get a clear error instead of a server error
- On PostgreSQL and MySQL, a link with an invalid id finds nothing instead of failing with a server error
- On MySQL, a plugin update that stopped halfway through its database changes finishes on the next start
- Plugin host settings no longer show the previous host's values for a moment after you switch hosts
- Switching layouts closes the old layout's tabs again when you sign in
- A plugin panel beside a tab that fails no longer blanks every open tab
- Scrolling with the pointer over a row of tabs scrolls the page again
- A host list refresh that finishes late no longer puts an older list back on screen
- Switches in settings and the host editor are named for screen readers
- The show password button and the sign in fields are translated

## 26.11.0

### Fixed

- Saving the database no longer holds up the whole server while it encrypts and writes. A big database is also saved less often by background writes, which fixes slow requests and dropped connections
- The macOS menu bar icon shows the logo instead of an empty shape on multi-architecture builds
- Disabled plugins no longer show update or review buttons, and no longer count as pending updates
- One slow request, like a plugin waiting on an SSH host, no longer shows Server connection lost. The app now checks the server first
- Canceled requests no longer show Server connection lost
- The macOS Window menu has an item to reopen the main window after it is closed
- Hosts with both an SSH key and a password can log in to servers set to AuthenticationMethods publickey,password

## 26.10.6

### Added

- The mobile app can sign in through your browser with any login method, including passkeys and security keys
- Plugins can say how they show in the mobile app
- The plugin list tells the mobile app which plugin API each plugin needs, so the app can say when it or a plugin needs an update
- Hosts can have a color and an icon, which sync to the desktop and mobile apps
- A sidebar setting to turn off alternating row colors
- TERMIX_NGINX_TEMPLATE, TERMIX_NGINX_CONF, TERMIX_NGINX_PID and TERMIX_APP_DIR let an install outside Docker, like the Proxmox LXC script, switch nginx to HTTPS when a certificate is added
- Removing a user or role from a shared folder can also remove their access from every host in the folder and its subfolders
- A personal login set once on a folder is used for every host shared with you in it and its subfolders, unless a host has its own

### Changed

- body-parser is updated to 2.4.0 for a security fix

### Fixed

- The log line for a rejected proxy login now shows the source address, so you can add it to TRUSTED_PROXY_AUTH_TRUSTED_PROXIES
- Deleting your own account now removes all of its data, like an admin delete does, instead of leaving some behind
- An SSH key with a passphrase is unlocked once and kept unlocked in memory for a short time, so connecting to many hosts with it no longer freezes the server for minutes
- A change pushed from one linked desktop or phone now reaches your other linked devices right away, instead of on their next check a few minutes later
- The macOS menu bar icon shows the Termix logo instead of an empty square
- Cmd+1 (Alt+1 on Windows and Linux) and the other number shortcuts pick the open tabs as numbered in the tab bar, not the home tab
- A plugin the app no longer ships and could not download (for example on a locked down network) shows as failed with the reason on the Plugins tab, instead of as installed
- The desktop app no longer shows This layout could not be shown when the layout is asked for before its plugin has finished starting; it tries again
- On the desktop, a plugin installed from the registry that uses core's packages through require (like ACME SSL and axios) starts instead of failing with Cannot find module
- Adding a certificate on an install where Termix cannot manage nginx says what to set instead of only asking for a restart
- A login someone shared with you works on a host shared with you, for personal SSH authentication and when the owner shares SSH authentication
- Lists in plugins (like the AI Assets table) use their full width on narrow screens, keep cells under the right header and no longer overlap rows
- Installing an official plugin from a file works offline: pick the .tmxplug and its .sig from the release together and it installs as official, so plugins like Fleets no longer stop with migration refused. It can also fill in a plugin that was on but could not be downloaded

## 26.10.5

### Added

- Safe mode: start the server with TERMIX_SAFE_MODE=1 to run only layout and theme plugins, so a broken plugin can be turned off
- TERMIX_PLUGIN_REGISTRY_PRIVATE_HOSTS lets plugin registries live on a private address, like a registry in your LAN
- Plugin registry browsing and downloads use HTTP_PROXY and HTTPS_PROXY when they are set
- Docker image sizes: the default image now ships the most used plugins, the minimal tag ships only the look plugins and the full tag ships every official plugin
- Plugins an older image shipped and you had on are downloaded from the registry on the first start of a smaller image, so nothing goes missing

### Changed

- Card grids in the Plugins tab and in plugins can show Auto (as many as fit) or a set number of cards per row

### Fixed

- The macOS app asks for Local Network access, so it can reach servers on your LAN
- The desktop app can change the connection origin of a host shared with you, instead of failing to save

## 26.10.4

### Fixed

- Pin classic layout plugin (fixes proxmox install)

## 26.10.3

### Added

- Choose the layout of the whole app in Settings, Appearance. Admins can also set the default layout and theme for everyone
- Plugins can add layouts and themes
- A repair screen shows when the chosen layout cannot load, with ways to update, switch, reset or turn it off. Open it any time with ?safe-layout=1, or for everyone with TERMIX_SAFE_LAYOUT=1
- Hovering a theme in Settings previews it
- Restore the bundled copy of a plugin from the repair screen, which also pins the shipped version
- Switching layouts closes the tabs only the old layout could show, like its Settings tab
- A chosen layout whose plugin was uninstalled falls back to the default instead of the repair screen
- Filter plugins by type, like layouts, themes or tabs, from a filter list beside the results
- Browse shows plugins a page at a time
- Plugins that need a newer Termix are hidden in Browse, with a toggle to show them
- Hosts can be managed from a config file through a plugin. Managed hosts are read only for everyone, but pins and order still work
- A plugin can block adding hosts by hand, so every host comes from one place
- Plugins can set login rules: sign out after a time without activity, limit how long a session lasts, turn off remember me and require a second factor
- A user who must have a second factor but has none can sign in only to set one up
- Admins can redirect HTTP to HTTPS and send HSTS while HTTPS is on. Off by default so reverse proxies keep working
- A plugin can answer all sync requests and use the replica store, change feed and linked server list, so sync no longer lives in the core app
- The desktop app can hold several accounts, each with its own copy of a server's data. The app signs in as the active one and its auto session follows a switch
- The linked server list holds one link per account, with room for more connection options per server
- A plugin can carry SSH connections over its own stream, and core relays a host's connection over a socket for another Termix
- Plugins can create a folder with a color and icon and remove it when it is empty
- Another Termix server can manage this one with an API key, which can now ask for a one minute ticket to open plugin sockets as its user
- FIDO2 security keys (ed25519-sk and ecdsa-sk) work through SSH Agent authentication when Termix runs in the desktop app. The key asks for a touch or PIN on your own machine
- Pasting a security key file now explains how to use it instead of failing to decode it
- Plugins can add a panel that sits beside a host tab, like a terminal. You can open, resize and move it
- The desktop app can link to a server that requires a client certificate (mutual TLS). It uses a PFX or P12 file for sync and the certificate in your system store for the app window
- Plugins can show a web page in a native view in the desktop app, for sites that do not load in an iframe
- The desktop app draws its own title bar in the colors of your theme instead of the native white one

### Changed

- Server and desktop sync moved out of the core app into a plugin, including the Sync screen, the link wizard and the first run step. Existing links and offline copies keep working
- The icon rail, sidebar, tab bar, dock, Dashboard, Manage, Settings and command palette now come from a bundled layout. It can be swapped for another layout but not removed, and a fix to it no longer needs a Termix release
- Your theme is saved to your account so your other devices use it too, unless you keep settings on this device only
- The themes besides light and dark now come from a bundled themes plugin. It can be swapped but not removed, and Termix keeps a basic light and dark theme of its own
- A theme that no longer exists shows as System instead of an unstyled page
- Installs and updates from a registry check the Termix version a plugin needs, not only its plugin API
- Host online and offline dots now come from the Host Status plugin. The check interval setting moved to its settings and keeps its value. Without the plugin hosts show no dot
- Audit log forwarding and the CSV and NDJSON export now come from the Audit Tools plugin. The collector URL and token move to its settings on upgrade. The audit log viewer, retention and the audit log itself stay in Termix
- Client tunnels on your own computer and opening a host in Windows Remote Desktop moved out of the desktop app into plugins, so fixes to them no longer need a new desktop build
- The local terminal, the local side of the file manager with its transfers, and opening a file in an external editor moved out of the desktop app into plugins, so fixes to them no longer need a new desktop build
- The recent activity list and the first run steps for the preset and for theme, accent, font and language now come from bundled plugins. Existing entries and choices are kept, and people who went through those steps are not asked again
- Branding (app name, tagline and logo) is now saved by the bundled layout plugin. An existing setup keeps its branding, and the sign in screen still reads it from Termix
- Without the plugin that stores recent activity, the list stays empty and nothing is recorded
- Importing hosts from a JSON or SSH config file and exporting hosts now come from the Import and Export plugin. Exports are now written to the audit log. Without the plugin there is no import or export
- Generating and checking SSH keys in the credential editor and deploying a key to a host now come from the Credential Tools plugin. Deploys are now written to the audit log. Without the plugin those buttons are hidden

### Fixed

- Linking the desktop app to a server no longer stalls on the server dashboard after sign in
- Exporting your data no longer fails when a plugin table has a text key, like saved passkeys
- The Windows on ARM desktop app starts again instead of failing with a local server error

### Removed

- The desktop app no longer has its own client tunnel and native Remote Desktop code

## 26.10.2

### Added

- Hide sidebar after opening, in Customize Sidebar, closes the host list once you open a host
- Sort the dashboard's Host Status card by name, IP address or status
- Windows on ARM builds of the desktop app (installer, MSI and portable)
- Plugins get an event when a host is added
- Plugins can start a short-lived session as a user and read the user's language, for tasks that run without a browser
- Plugins can pin a panel to the right edge of the window that pushes the page over

### Changed

- The Docker Compose files no longer start a guacd container. npm run dev -- --guacd also points remote desktop at the guacd it starts
- The side menu now opens over the page when it expands on hover, so open sessions like remote desktop are not resized each time. Turn on Push content when it expands in Settings to get the old behavior back
- On macOS, moving between split panes is now Cmd+Option+Arrow, so Option+Arrow can move the cursor by word in a terminal

### Fixed

- Picking a section lower down in the host editor, like Warpgate, stuttered on the way and sometimes stopped before it got there
- Sorting hosts by IP address put 10.0.0.210 before 10.0.0.3
- The local terminal failed to start in the universal macOS build
- Hosts shared with you never showed up on a linked desktop
- A linked desktop could never turn on an unsigned plugin the server had enabled
- Creating, cloning or deleting hosts failed with "no such table: main.p_vault_profiles" after the Vault plugin was removed
- Opening a user in Settings, Users blocked the other admin sections until you went back to the user list
- A linked desktop could keep showing the same sync conflicts, or delete a local host, when the server could not send its copy
- Usernames are now unique
- Importing user data keeps foreign keys on
- Trusted proxy login checks the address nginx saw, not nginx itself
- The desktop login frame only trusts the server's own origin
- External login URLs and callback ports are checked on the desktop app
- A changed jump host key is no longer accepted without asking
- Synced plugins signed only by a key the server sent are no longer turned on by themselves
- Two connects to the same host at once could overwrite each other's connection
- Indonesian uses the same technical terms everywhere
- When the server was down or still starting, the login page said it could not connect to the database and stopped trying. It now says the server is not responding and continues on its own once the server is back
- nginx answered 404 instead of 502 while the backend was down
- A client tunnel that could not start always said "Endpoint SSH connection closed" on the desktop app instead of the real reason, like the target refusing the connection
- The Docker server crashed and restarted every few hours in ssh2's native crypto on Node 24
- Plugin names and descriptions showed in English in the plugin manager, setup picker and host editor no matter the UI language
- Creating a host through the API without an auth type failed with a server error. It now picks the type from the credential, key or password, or says auth type is required
- The desktop app would not start its local server when another program used port 30001. It now picks a free port on its own
- A linked desktop could never finish syncing with a server on Postgres
- Routine plugin activity filled the audit log and pushed out real security entries
- Opening a full-screen view link while signed out showed a spinner forever. It now shows the login and opens the link after
- A linked desktop behind a proxy that needs extra headers, or with an allowed self-signed certificate, could not open remote terminals or tunnels

## 26.10.1

### Added

- Slovak, Croatian, Slovenian, Lithuanian, Latvian, Estonian and Malay
- The desktop app can update itself. Pick Automatic, Ask first or Never in Settings, Updates. Store and package manager installs keep updating the way they do now
- Community plugins. Turn on the community registry in Plugins, Registries to browse and install plugins made by other people, each version reviewed before it is listed
- Custom plugin registries. Add your own registry by its index URL; its signing key is pinned when you add it

### Changed

- Every language is now fully translated, in Termix and in every plugin, and stays up to date with each release
- Languages with more than two plural forms, like Russian, Polish and Arabic, now use the right one
- The Plugins tab shows how many times each plugin was downloaded, in a Downloads column
- Plugins, Browse hides plugins you already have. Turn on Show installed to see them

### Fixed

- Regional browser languages like `es-MX`, `pt` or `zh-HK` showed English instead of the closest translation
- Counts like "1 keys" or "Moved 1 host(s)" now use the singular
- Plugin updates on the desktop app, synced or installed from the Plugins tab, failed to start with "Cannot find package"
- The desktop app showed plugins that only run on the server as not running and out of date
- Keep the terminal WebSocket open past nginx's 60s default
- Plugin download counts now show in the Plugins tab without waiting for the background check
- Clicking into a saved password, key passphrase or sudo password field and saving without typing erased it, which stopped sudo autofill
- The desktop app now says when its data is from 2.8 or older and needs 2.9 first, instead of only saying the local server could not start
- Client tunnels on the desktop app stopped with "Endpoint SSH connection closed" when a reverse proxy dropped their idle connection
- Typing right after opening a host from the sidebar went to the host search instead of the new session
- SSH config import failed on files that put a tab or `=` between a keyword and its value
- App icons and the favicon have rounded corners again

## 26.10.0

### Added

- Plugins. Every feature beyond hosts, credentials and sharing is now its own plugin with its own repo, and you pick which ones you want
- A Plugins tab to install, update, pin, turn off and remove plugins from the official registry, with release notes and a beta channel per plugin
- Developer mode to install a plugin from a file, and a plugin SDK on npm to build your own
- The community plugin registry is open for submissions. Termix can install community plugins in a later update
- Redesigned UI with a Manage tab for hosts and credentials and a Settings tab with search
- New full screen onboarding where you choose which plugins to start with
- Beta channel for Termix itself in Settings > Updates
- Docs links on every settings page, in the Plugins tab, in plugin settings and in the command palette
- Plugins can link their own docs and list the environment variables they read, shown on their page in the Plugins tab
- Report a bug links that open a prefilled issue in the right repo
- `TRUSTED_PROXIES` to choose which proxies nginx takes client IPs from

### Changed

- Termix now uses calendar versions (year, month, patch), starting with 26.10.0
- Redesigned host defaults with admin, user and folder levels
- Simpler host status: online or offline, kept live without a refresh
- Bug reports and feature requests now go to each repo instead of the Support repo

### Fixed

- A lot of bugs across the app, the desktop app and every plugin
- Several security issues reported through GitHub advisories

### Removed

- Downgrading to 2.8 is no longer supported. A 2.8 install has to start 2.9 once before upgrading
- The donation reminder popup
