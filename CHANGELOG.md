# Changelog

## 27.1.0

### Added

- After the update, plugins that were on and hold data come back by themselves from the official registry, signed and with the same permissions
- The Plugins page has an After the update tab that lists what moved into Termix, what came back, what stayed off and what could not come back, with Turn on and Retry
- Servers without internet can bring old plugins back with the termix-old-plugins.tar file from the release
- After the update from 26.12, admins get one alert that names the wake and shutdown schedules, recording rules and plugin alerts that no longer run
- Before an update, SQLite installs keep a copy of the database for 30 days, and Postgres and MySQL installs log a reminder to take a dump
- Click the logo to see every page and pin the ones you want in the sidebar, where pins from the old rail stay
- Settings, Layout chooses where the sidebar, tabs and host tools appear
- The tab bar can sit at the top or the bottom of the window
- The bottom bar can show always, only while something runs, or never
- The bottom bar shows the host in front with its delay, file transfers, jobs, tunnels, open connections and when an update is ready
- A bell opens recent alerts, where you can mark them read
- The jobs list shows imports, exports, backups, restores, syncs, plugin installs and desktop update downloads
- Settings, Layout, Open to picks the page shown after sign in
- Saved workspaces keep splits, groups and terminal folders, and open from the tab menu, Find anything, a shortcut or right after sign in
- Find anything searches hosts, settings, snippets, plugin commands and docs pages, and a typed address or ssh command opens Quick Connect filled in
- Reopen a closed tab from the tab menu, Find anything or a shortcut, and a terminal opens in the folder its shell was in
- Group tabs from the tab menu and fold a group in the tab bar or the open sessions list
- Move a connected terminal into its own window and back without reconnecting
- Middle click or Delete closes a tab, an open session or an open host in any list
- Close the other tabs of the tab bar from the tab menu
- Settings, Layout can hide the refresh and close buttons on tabs, so more tabs fit
- Each split screen pane has its own small tool row
- Hosts has a searchable table with folder groups, column choices and stats for the rows on screen
- Select several hosts to tag, move or edit them at once, including credential, username, port, jump hosts, terminal look and status checks
- The host Overview shows containers, activity, sharing and notes, and you can add, remove, move and resize its cards for every host or for one
- Overview cards for temperature and SSH logins
- Online history shows how much of the last 7, 30 and 90 days each host was up, with a bar per day and a list of outages
- Download a host's history or its online and offline changes as CSV
- Compare one number across up to 8 hosts in one chart
- Install waiting updates on one or several hosts with apt, dnf, yum, zypper, pacman, apk, FreeBSD pkg or Windows Update, and follow each host in a job
- Restart or shut down one or several hosts, without an offline alert for the ones you planned
- Host stats show how many updates wait on a Linux host and whether it needs a restart, and the Hosts page can show only those hosts
- Disk cards show inode use, and health checks can warn or fail on how full a disk is
- Host metrics reads FreeBSD, OPNsense and pfSense hosts, and shows processes, ports, firewall, logins and updates on Windows and macOS hosts
- A card a host cannot fill says why
- Files, Host metrics and Docker have an Open terminal button when a host key has to be checked first
- Quick Connect offers every protocol a saved host can use, with each one's own options
- Send a process a signal like TERM, KILL or HUP from its row menu
- Check connection in a host's menu says in plain words why a host can't be reached, without signing in to it
- The connection menu and the host Overview show the key exchange, cipher, host key, login method and jump path of each SSH connection, and say which are weak
- Smart folders save a host filter, like a tag or a system, and fill themselves in the host list
- Custom fields on a host, like rack or owner, show on the Overview and in Hosts, and work in search and snippets
- Give a host or folder a color that shows in the tree, the tab bar and the tool row
- Mark a host or folder with Be careful, and it shows a warning icon and asks before actions that can do damage
- Save a host as a template and start new hosts from it, without its passwords and keys
- Deleted hosts, credentials and folders go to a trash for 30 days, and you can undo a delete
- When two people edit the same host, credential or snippet, their changes are merged and only a clash on the same field asks which to keep
- Share several hosts with the same people or roles in one form
- Share a host as a QR code or link without its password
- Hosts in the sidebar show their system logo once Termix has read their stats
- A menu button at the end of each host row opens the right click menu
- RDP, VNC, Telnet and file protocol hosts can use jump hosts, and shared folders can hold your own login for them
- Host sources under Hosts, More, import hosts from Proxmox, cloud accounts, Tailscale or Headscale and keep them in sync
- Proxmox hosts have a Guests tool to start, stop and open guests, for one node or the whole cluster
- Find on network scans a range for SSH, RDP and VNC and adds the hosts you pick
- Shell integration, off by default, marks each command with its exit code and run time, jumps between commands, copies their output and opens Files in the terminal's folder
- A watch rule can tell you when a long command ends
- Programs in a terminal can send you a notification while its tab is not in front
- A command box under the terminal writes a command of one or more lines and sends it
- Show times puts the local time beside terminal output
- Open this folder in Files, in the terminal menu, opens the folder the shell is in
- Search command history across all hosts, pause it, and delete old commands that look like they hold a password
- Highlight your own words or patterns in the terminal
- Eight more terminal color schemes, and import your own from iTerm2, Windows Terminal or Alacritty
- A font ligatures setting for the terminal
- A screen reader mode for the terminal
- The terminal speaks the Kitty keyboard protocol, so programs like Neovim see every key combination
- The desktop local terminal can open Git Bash, the shells of the system or your own
- Termix can ask before a server uses your forwarded SSH key
- Turn off the SSH login check for a host whose account starts something other than a shell
- Run a snippet in all open terminal sessions from its menu
- Snippets keep their last 50 versions, and you can compare and restore them
- Run a snippet on a schedule on hosts, a folder or a tag, with an alert when it fails and when it works again
- Picture thumbnails in the file manager grid view
- Files searches subfolders by name and inside files
- Follow a growing log file in Files, with pause and a filter
- Change the permissions and owner of a folder and everything in it
- Create symbolic links in Files, change where they point and spot broken ones
- File properties show SHA-256, SHA-1 and MD5 checksums and compare a pasted one
- The editor marks mistakes in YAML and JSON files
- Binary and very large files open in a hex view with search
- Big uploads in the browser go on where they stopped after a dropped connection
- Set a speed limit for all file transfers or for one of them
- The desktop app can sync a folder between your computer and an SSH host, with a preview first
- SSH tunnels can forward Unix sockets, like the Docker socket
- A tunnel to a web page opens in the browser with one click
- Create a Docker or Podman container from an image with a form, and copy it as a compose file
- A container's page shows its command, ports, volumes, networks and environment, changes its restart policy and duplicates it
- A disk use page shows what each Docker or Podman prune would free
- Update containers made without compose, and go back to the previous image for 14 days after any update
- Compose and env files keep earlier versions that you can compare and restore
- Browse, edit, download and upload files inside containers, volumes and images
- Make a stack from a Git repo, see what a pull changes, and get told when there are new commits
- Log in to private registries without the login staying on the host
- RDP works through a Remote Desktop Gateway, also from Quick Connect
- RDP uses H.264 when the server and browser have it, so video and scrolling are much smoother
- RDP sessions can use up to four monitors, each in its own window
- Copy and paste pictures and files in RDP sessions
- Choose whether an RDP session's sound plays here, on the server or not at all
- Use your microphone in RDP sessions, after you turn it on for the host
- A remote desktop session that needs too much memory closes with a message and others keep running
- RDP and VNC over TLS show an unknown certificate and ask once before trusting it
- Type the clipboard as keys in RDP and VNC, for login screens that take no paste
- A Screenshot button in remote desktop sessions saves or copies the picture
- RDP hosts on VMConnect have a VM id field
- RustDesk hosts can set the name shown on the remote device
- The Recordings page plays every recording in one player with search, speed, skip idle time and links to a moment
- Add notes at a point in a recording and jump back to them
- Export recordings as text, asciicast or video, several at once
- A Record control on every session, with a mark in the bottom bar while it records
- Serial and RustDesk sessions can be recorded too, and admins can require recording
- A session share link can have a password, and you see how many people are watching
- Sessions other people shared with you are listed on the Hosts page
- The Credentials page shows what each credential is used by, makes new keys and puts a public key on a host
- A saved login can hold just a user name, and Termix asks for the password when you connect
- A password generator in the password fields
- Change on hosts changes a password or key on every host that uses it, and keeps the old login where it fails
- The Credentials page marks weak keys, SHA-1 certificates and reused passwords
- Credentials show when the secret last changed or when the certificate ends, and can remind you
- Test a saved credential against a host from the Credentials page
- Warnings before a certificate runs out, for the https pages of your hosts and your SSH certificates
- Known hosts lists every saved server key, forgets them and imports or exports a known_hosts file
- A critical alert when a host's key changes
- An alert for many failed logins on a host, off by default
- Mute alerts for a host or folder for an hour, until a time or every week
- Quiet hours for each alert channel, where only critical alerts get through
- A rule can repeat an alert until someone reads it, then send it to another channel
- An alert that could not be delivered is sent again after 1, 5 and 30 minutes
- A daily or weekly summary for an alert channel instead of single messages
- Push notifications for a browser or the installed web app, turned on under Settings, This device
- Alert webhook templates can use a color and a firing or resolved status
- Send a test email from Settings, Alerts and email
- Edit on the dashboard and Host metrics moves, resizes, adds and removes cards, with Undo and Redo
- Your links show each site's icon and whether it answers
- One time range for every Host metrics chart, from live to 7 days
- Admins can require two-step login for everyone, at every login or only on a new device
- Single sign-on with OpenID Connect, Google or GitHub shows your profile picture
- Admins can show a message on the sign in page
- Password rules for the shortest password and an optional check against known leaks
- Password reset codes go by email when SMTP is set up
- Sign in history for yourself and, for admins, for each user
- Risky admin changes can be made to wait, with a list to approve or cancel them
- API keys can be limited to a list of IP addresses
- Admins can limit the server or just admin accounts to a list of IP addresses
- OpenID Connect and SAML providers have a group roles field
- Single sign-on providers have a Test button
- The OpenID Connect form fills in its addresses from the issuer URL
- The audit log records who showed, copied or exported a saved password or key
- Compare a saved audit log hash with the log as it is now
- Make a new sign-in key or encryption key for the server from Settings, Security
- Forget a host's saved OPKSSH sign-in before it expires
- Automatic certificates follow the certificate authority's renewal times and can cover a public IP address
- Back up the whole server to one file encrypted with a passphrase
- Restore a full backup on an empty server, a new desktop app or with termix-recover
- Full backups can run daily or weekly, are checked and keep the last 7
- Copy full backups to Amazon S3 or a compatible bucket
- TERMIX_BACKUP_DIR sets the folder backups are kept in
- Move a whole server between SQLite, Postgres and MySQL with termix-recover move-database
- Admins are warned when the disk with the server's data is nearly full
- Slow database queries are logged, and DATABASE_SLOW_QUERY_MS sets how slow
- A second server on the same database is refused unless TERMIX_ALLOW_MULTIPLE_INSTANCES is set
- A /metrics page for Prometheus, off until you set a token or a list of addresses
- The log names environment variables with a value Termix doesn't understand or that the .env file overrides
- The Docker image is rebuilt under the same version when Debian, Node or nginx get security fixes
- Release SBOMs also list the libraries of the web app, desktop app, Rust parts and SDK
- Lock the desktop app with a PIN, Touch ID or Windows Hello
- The desktop app can open ssh, rdp and vnc links and .rdp files, once you turn that on
- Links and .rdp files never connect by themselves and never bring passwords or drive sharing along
- The desktop app shows alerts as system notifications while it is in the background
- The desktop app can start at login, in the tray if you like
- Pinned and recent hosts show in the Windows jump list and the macOS Dock menu
- A global shortcut shows or hides a terminal from any app
- The desktop app opens at the size and place where you left it
- An rpm package for Fedora and RHEL on x64 and arm64, which updates itself
- Copied passwords, tokens and keys leave the clipboard after 30 seconds
- A Keep the screen on setting for while a session is open
- The installed web app's icon has shortcuts for Hosts, Quick Connect and Last host
- When the server can't be reached the web app says so and keeps trying
- Every screen works with the keyboard alone, including drag actions, with a skip link and a shortcut to leave a terminal
- Windows high contrast mode shows focus, selection and status
- Arabic and Hebrew read right to left
- One date and time setting in Look for 12 or 24 hours, date order and time zone
- 16 new themes, sorted into dark, light and high contrast
- Pick an accent color and an interface font in Look, and choices made in 26.12 come back
- Community themes from Termix-Registry or a URL, applied or copied from Look
- The plugin SDK lists everything plugins can rely on, and nothing on it changes without 6 months notice
- Plugin settings can show editable lists of text values
- A plugin can ask you to change settings, which are only saved after you press Apply
- An old official plugin taken over by a community developer can be switched to their version and back
- Old official plugins show under No longer maintained on the Plugins page and still install
- Browse has a Turn on button for community plugins while they are off
- A page of a plugin made for an older Termix says it needs an update
- A plugin page that never starts says so and has a Reload button
- Import from Apache Guacamole, Nexterm, XPipe, Active Directory, Royal TS, Remmina, Tabby and Asbru
- Imports from other apps and SSH config bring along port forwards, jump hosts and proxies, and list what could not come over
- Import .rdp files, with their RD Gateway
- CSV imports keep the Windows domain, MAC address and folders
- Import from another app opens from the empty Hosts page, the first run and Find anything
- Export SSH hosts as an SSH config, with key files if you ask

### Changed

- The server now idles at about 100 MB of memory in Docker and stays flat under load, and the built-in tools share one process
- Updating works from 26.10.0 or newer, and older versions need 26.12.2 first
- On SQLite you can go back by starting the 26.12.2 image again, and Postgres or MySQL need the dump you took before updating
- The tools that were official plugins are now built into Termix, so every install has them and the image ships no plugins
- Their hosts, settings, saved items and history carry over
- Single sign-on and desktop sync that were turned off stay off
- Two-step codes, passkeys and online status are on every install
- RustDesk, Moonlight, web pages over SSH, the serial console and Wake-on-LAN are built in, and hosts saved in 26.12 work without edits
- Login rules like idle sign out and a second factor before connecting are built in, and rules saved in the Login Security plugin keep applying
- LDAP and Active Directory sign in is built in, under Server, Login
- SSH certificate login with Vault, OpenBao and step-ca is built in, with profiles under Credentials that existing hosts move to by themselves
- Secret managers are built in, and a password, key or username can point to one
- Audit log forwarding and export are built in, under Settings, Security
- Automatic HTTPS certificates are built in and keep renewing, except ones proven through the DNS plugin
- Auto-Tmux works on every install, without the Tmux Monitor plugin
- Tailscale SSH, Warpgate and OPKSSH logins are on every install and saved hosts keep working
- Usage statistics are built in with one switch and a preview of the report, and stay off where they were off
- There is one Docker image and one desktop installer per platform, and the -full and -minimal tags now point at that image
- The Docker image is smaller, and OPKSSH downloads its helper on first use
- The app has one layout, and people on an old layout plugin move to it with their dashboard, open folders and sidebar width
- A new look with Dark and Light themes that follow the system, new icons and logo colors, and your saved theme is kept
- A server updated from an older version stays dark for anyone who never picked a theme
- Look has a theme editor, and admins can share a theme with everyone and set the default
- Menus, dialogs and tabs show at once, with no animations
- Settings is one tab with search, and people only see the places they can open
- Terminal and Security settings show the common choices first
- Terminal settings show a live preview
- Settings from plugins each have their own page
- The Plugins page is rebuilt, with updates as a button on each row
- Plugin screens follow your theme and run on their own fixed set of parts, so app changes don't break them
- A plugin that uses the id of a built-in feature is ignored and its data is kept
- A plugin whose id would share tables with another one is refused at install
- A page a plugin serves from its own address has its own origin, apart from Termix
- The login page is one small form that loads much faster
- A refused single sign-on login says why in plain words
- Adding a second factor asks for the one you already use first
- A window goes back to the login page as soon as its account is turned off or signed out elsewhere
- A new install asks to add a first host or link a server, and admins see the usage statistics choice there
- Updated installs open straight to the app, with What's new in the account menu
- The desktop account menu has Sync
- A linked desktop app sends you to the server for API keys and sessions
- Add and edit host are one form with the login on the left and tools on the right, and pasting an ssh command fills it in
- Editing a host and host defaults open as pages, and a setting from the defaults says so and can be reset
- Forms use section cards, with advanced settings in their own block
- Credential and tunnel forms look like the host form
- New and edit folder open in a dialog, and folders use the accent color unless you pick one
- Share in the sidebar opens the share form on the Hosts page
- Right click a folder in the sidebar for the same actions as its buttons
- The host you are using is marked in the sidebar, open hosts take the accent color and offline ones fade
- The host tool row shows every tool a host has turned on, and More tools lists only that host's actions
- Host tool menus can open another tab of the same tool
- Sessions opened by a script or another app say so
- The tab bar has round tabs with icons
- With the tab bar off, nothing stays open out of sight
- Tool tabs close with the Delete key
- Split panes have one thin line, a pane menu, smooth resizing, and picking a tool changes only that pane
- The Connections page lists open and background sessions with Reconnect, Rename and Close
- The History page has a host picker
- Remote desktop controls sit in one compact toolbar
- Hosts and Credentials tables select whole folders and show usage meters
- Moving, tagging and renaming happens in a line above the table
- Import and export are in the More menu of the Hosts page
- Import, export and back up open as pages in the Hosts tab, and Import a Termix file can replace hosts you already have
- Import from another app also takes SSH config and says how many hosts were already there
- A person's own export is called Your own hosts and settings and sits under Account
- Host backups to S3 connect to the bucket themselves, without the Object Storage plugin
- The Status bar, Counters bar and Busiest hosts cards are now one Fleet card, and Host status is part of Pinned and recent hosts
- A new dashboard starts with Fleet numbers, All hosts, Alerts, Recent activity and Your links
- The Homepage is part of the dashboard, with its widgets under your saved cards
- Dashboard and stats cards share one design and follow real status colors
- Private hosts and the certificate authority for dashboard widgets are under Settings, Security
- Host Overview and Host metrics start with fewer and bigger cards
- Process and port lists can be searched and sorted
- Charts place points by time and show a gap where samples stopped
- Charts follow the date and time setting
- The logins card says when a host has no tool that lists sign ins
- Host stats read a host with one command instead of many, and only what is on screen or asked for
- Waking a host before RDP or VNC waits until it answers, so Wait time is gone
- An alert about a host opens that tool on the host
- Hosts that go offline together send one alert, and a host that keeps going up and down waits until it settles
- The terminal fills its pane, and on a phone the side list sits under it
- Terminals, files, stats, Docker and remote desktop share one connection screen with the log, Retry and Edit host
- Password, two-step, host key and passphrase prompts open inside the terminal
- The terminal menu has search, split, snippets, macros, history, broadcast, watch rules and upload
- Snippets, macros and history open beside the terminal
- Ctrl+Shift+L opens or closes the side list beside the terminal
- The terminal side list resizes like split panes
- The terminal cursor stops blinking when the system asks for less motion
- Terminals and X11 apps use one X server setting under Settings, Connections
- Command history skips lines that start with a space, hidden input and lines that look like they hold a secret
- Files groups New file and New folder in one menu and selects with the arrow keys or by typing a name
- Documents open inside Files, which asks before losing edits or saving over a changed file
- The bottom bar shows file counts, free space and transfer progress, and copies between hosts can pause
- The SFTP page has two sides with the same file list as Files, and copies run as jobs
- On a phone Files shows the folder path on its own row
- A move between hosts finishes only after the source is removed
- Clicking an image in Files zooms in on that spot
- Uploads and downloads over SFTP are faster
- A file from sz can be up to 2 GB and uses much less memory
- SMB shares that need signing or encryption open now, copies are several times faster and an empty share shows them all
- A problem with one FTP, WebDAV or SMB server ends only that connection and says why
- The remote desktop picture fills its pane under one thin bar, with special keys in a Keys menu
- When a jump host fails, the message says which one and why
- Picture quality and sound can be changed from the bar
- A host that asks for a login shows the form inside the pane
- VNC sessions can copy text from TigerVNC
- Open in Windows Remote Desktop starts it directly without a publisher warning
- The RDP, VNC and Telnet options are only the ones that do something
- Importing an SSH config shows a preview and can read the whole .ssh folder
- Docker shows every container in one table with buttons on each row
- Docker logs follow as they come and can be searched
- Docker stack actions and container updates show in Jobs
- When Docker can't be used on a host, the message says why
- Container and stack details open in place, and one action updates every container
- Docker cleanup names what it will remove, and stack env files are only shown to people who can edit the host
- Docker asks before stopping the container Termix runs in, and does not update it from inside
- The container console uses the same copy and paste keys as the terminal
- Docker uses less memory and a new container answers in a few seconds
- Tunnels shows every tunnel in one table with Start and Stop, and the form says in a sentence what it does
- Saved tunnel sets and X11 apps are under More on the Tunnels page
- X11 apps is a page in the Tunnels tab
- Tunnels show starting or stopping until the server confirms
- A dropped tunnel waits longer before each new try, up to a minute
- Snippets have folders, and beside a terminal you can edit them and send one to several terminals
- Running a snippet on many hosts is one job, with each host's output under Runs
- Editing and sharing a snippet opens beside the list, and hosts are picked in one search with folders
- Macros are edited as a list of steps
- Credential menus copy public keys and deploy commands over HTTP too
- Hosts can use a custom icon, and more systems get their logo by themselves
- Users and roles are one search list when sharing
- Pages opened from a screen open inside the tab, and Escape or the back button goes back
- Lists and tables share one row style, with row buttons always shown
- Labels use sentence case and the same words on every screen
- Screen readers name every field, list and button and hear jobs, errors and page changes
- Tooltips open when the keyboard reaches a button
- Messages stay for 8 seconds
- Termix fits a 320 px window and 200 percent zoom
- Links, open hosts and selected rows use colors that are easier to read
- The first visit downloads much less, so signing in on a slow phone takes less than half the time
- The app starts faster and the Hosts page shows about twice as fast
- Hundreds of hosts no longer slow down typing or status changes
- The app opens while community plugins are still starting
- The desktop app takes less space and starts about twice as fast the first time
- Busy terminals and many downloads use less memory
- The Docker image serves the app with brotli, and with HTTPS also HTTP/2
- SSH uses the post-quantum mlkem768x25519-sha256 key exchange when the host has it
- Hosts that only offer chacha20-poly1305 connect from a server, but not from the desktop app
- Pageant logins in the Windows desktop app need PuTTY 0.77 or newer
- Termix uses fewer outside libraries and updates the rest with security fixes
- The page security policy no longer allows inline styles
- New passwords need 8 characters or what the admin sets, and old ones keep working
- Passwords are stored with argon2id and older ones move over at the next sign in
- Changing your email address asks for your password
- Only an admin can open a tunnel or Telnet to the Termix server itself
- Web pages on other addresses can't read the Termix API unless they are in CORS_ALLOWED_ORIGINS
- When a share ends or a host is deleted, everything open on it closes and the lists update without a reload
- People who manage users or roles can only change accounts and roles with no more rights than their own
- The audit log names every share that was changed or removed and every account merge
- The audit log leaves out the small inner steps of built-in tools, so what people did stays in it longer
- Usage reports ask PostHog not to look up a location or make a person profile
- The phone app's Tailscale list shows the devices of your own Tailscale and Headscale sources
- The Vault and OpenBao sign in error names the role and redirect address to check
- A stable release comes out when there is something to ship, and security fixes come out any day
- Only the owner can change the address, ports, jump hosts, proxy or Cloudflare Tunnel of a shared host

### Fixed

- The connection log no longer repeats the same line when a connection is tried again
- The sign in page keeps saying that an account waits for approval until the next try
- With saving passwords and keys turned off, hosts and credentials can still use a login from a secret manager
- A trusted proxy role mapped to `admin` makes the user an admin, and losing that role takes it away again. The last admin stays one
- The passkey settings say that a passkey is only a second step when you sign in through an identity provider
- With `SERVE_OPENAPI` on, the server answers its API spec again instead of an empty one
- Signing in and saving say when the disk of the Termix server is full, instead of only that it failed
- An upload to a host without space left says so
- Opening a host that has no way to connect turned on shows its overview instead of doing nothing
- A reload comes back on the tab that was in front, not on the first one
- Opening a host while the page still loads no longer leaves out the tabs from last time
- Putting a certificate on a server behind a reverse proxy no longer sends everyone to a port that may be closed
- An update cut off by a power loss or a full disk is finished by the next start, also on MySQL
- The server starts again after a power loss in the middle of an encryption key change
- A MySQL or MariaDB database loaded from a dump with another text order can be upgraded
- Making a new encryption key goes on when one saved secret can't be read, and covers secrets saved while it runs
- A server that can't read its .env file stops with a clear message instead of making new keys
- The Docker image keeps its keys and certificate in the folder set with DATA_DIR
- The Docker image starts with HTTPS on, and installs plugins, when the data folder is on a share that refuses file mode changes, like SMB
- A data folder mounted read only now says so when Termix starts instead of showing a database error
- One part of the server that fails to start no longer keeps the features from starting
- SQLite mode writes only what changed instead of the whole database file on every save
- The permission list of a plugin says that it answers web requests under Termix's address, not that it opens a port on the server
- A phone alert channel shows its type and hint instead of raw text
- On a phone, the close button of an open file in Files stays on the screen
- Signing in no longer reads every saved host and credential each time
- A power loss while your open tabs are saved no longer loses them
- Files left behind by an import or export that was cut off are removed at the next start
- A host or credential can no longer be saved without its password or key when the server stops at that moment
- Saved logins from version 2.8 are all converted when two people sign in at the same moment
- Secret source tokens saved by Termix 2.8 leave their old database column once they are moved, instead of failing to on every start
- Recent activity is saved on MySQL
- Host stats history on MySQL opens fast on hosts with weeks of samples
- Servers on SQLite and the desktop app never got the ready made Viewer, Operator, Auditor and Helpdesk roles
- A server without internet no longer fills its log with failed update checks and usage reports, and Settings says that it could not check for updates
- Cleaning up old audit entries no longer breaks the check of the log when something is logged at the same moment
- The audit log says when it can't be loaded instead of looking empty
- The server log in the diagnostics page shows new lines on a server that just started, and goes on after a restart
- Uploading a certificate says when the certificates in the file are in the wrong order or did not sign yours
- In Docker, a new or renewed HTTPS certificate is used right away and TRUSTED_PROXIES is kept
- A certificate upload that fails halfway keeps the old certificate and key together
- The `/health/live` and `/health/ready` checks are no longer redirected when plain HTTP is sent to HTTPS
- The app page sends Strict-Transport-Security behind an HTTPS proxy, as the rest of the server does
- The web server in the Docker image no longer runs out of connections with a few hundred tabs and terminals open
- A database that is away for a moment no longer signs everyone out
- A download or export that fails half way shows as failed instead of saving a file that is cut short
- Long running and closed terminals use less CPU and memory
- OpenBao, step-ca and OPKSSH sign-in links send the browser back to the address Termix was opened on, including a base path and behind more than one proxy
- Security keys and passkeys say why they can't be used, and can always be turned off again
- The desktop app opens the browser to add a security key or passkey for a linked server
- Two sign-ins started in the same second can each complete their second factor
- After the password, the login page asks only for the second factors you set up, not every kind the server has
- Linking the desktop app works behind a proxy that sets its own frame rules
- The desktop app only finishes a browser sign in with the answer to that sign in, and a stray request no longer ends it
- OIDC sign in works when the provider redirects its discovery address, like Nextcloud does
- OIDC sign in works when the clocks of the provider and Termix are a little apart
- The login page shows every way to sign in when it is opened right after a restart
- Signing in through a login proxy counts for the alert about a sign-in from a new device
- The last admin stays admin when single sign-on or an account merge would take that away
- Signing in for the first time from two tabs at once makes one account, not two
- After a password reset that clears an account's data, hosts and credentials shared with it work again
- A dropped connection while the app loads no longer hides admin parts until a reload
- Losing a role through single sign-on or a login proxy also takes back what the role shared, the same as when an admin removes it
- Deleting an account and handing its hosts to someone else keeps their RDP, VNC and other extra logins
- Deleting an account or a share also ends everything passed on from it and everything open on its hosts
- A host shared with you more than once gets the highest level, also on a linked desktop
- Hosts moved, imported or added in bulk get the shares of their folder, and a deleted folder takes its shares along
- Access you take away from one host in a shared folder stays away when the host is edited, imported or synced again
- Saving a credential as a new one from a host updates the people the host is shared with, and a folder login no longer replaces it
- People a host is shared with kept its old login after an import or a feature changed it
- User, role and sharing screens no longer offer changes the server refuses, and say so when a list could not be loaded
- A folder that only holds hosts other people shared with you no longer offers Edit, Delete, Share or Defaults, which did nothing there
- Editing a credential shared with you no longer shows it without its tags
- Hosts shared without a login or only for viewing no longer offer things the server refuses
- A host shared with someone who has no access to its jump host now connects through it with the owner's login, showing nothing about it
- A terminal through a jump host asks to accept the key of a new jump host, instead of failing until you opened that host on its own
- A changed or certificate login is used right away, also by shared hosts and Quick Connect
- One host with a damaged jump host, proxy or port knocking list no longer keeps the whole host list from loading
- Turning status checks on or off for many hosts at once takes effect right away
- Two hosts with the same address and username behind different jump hosts each use their own connection, so tools can't reach the wrong one
- Hosts saved with the username $ask log in as the name you type
- Old servers such as OpenSSH 5.3 connect right away instead of taking up to 30 seconds or failing
- A host name with several addresses connects through the next one when the first is dead
- Desktop app: hosts that only offer the old diffie-hellman-group1-sha1 key exchange connect
- SSH certificates made for an RSA key log in to hosts with OpenSSH 8.8 or newer
- Jump hosts and proxies work over IPv6 and single SOCKS chains, and a jump host that never answers no longer hangs
- Online status is right and prompt for hosts behind proxies or port knocking, also with many offline hosts
- Status checks no longer connect to VNC ports, so TigerVNC no longer blocks the Termix server for too many failed logins
- An action no longer waits behind status checks of hosts that don't answer
- A link a program names itself in the terminal asks with the same question as other links, and follows the same setting
- Termix stays quick for everyone when a host prints very long lines or an import file has them
- Files, Docker and host stats stop after the host refuses the login, instead of trying the same password up to eight more times, which could lock the account
- A connection the server closes during the login fails right away instead of after 30 seconds
- Switching a saved login from a key to a password no longer keeps signing in with the old key
- A password typed after a saved login fails is now the one used to sign in, in terminals and files
- A host whose password expired asks you for the new one, instead of getting the saved password again
- Saving a key with a wrong passphrase, or the file of a security key, says so right away instead of failing at the next connection
- A copy of a credential that is kept only on this device is kept only there too
- Several features at once on a server that allows few sessions per connection wait for their turn instead of failing with "Channel open failure"
- Saving a change to a host that signs in with a key or a credential no longer removes the password saved on it
- Saving a host no longer clears its proxy password
- Copy password on a host with SSH off copies the password saved for its other protocol
- Sorting the host list also sorts the hosts nested under another host
- Cloning a host copies all its settings, such as the connection settings, environment variables and proxy, and says so when some could not be copied
- Alt+1 to 9 jumps to a tab on French and Czech keyboards
- Ctrl+K and Ctrl+W work on Dvorak, Russian and Greek keyboard layouts
- The host editor asks again for the sign-in methods when the first request fails
- Settings kept on this device are no longer lost on reload
- The metrics chart widget shows network speed instead of the total bytes since the host started
- Plugins start when the data folder or a folder above the app is a link or has its own package files
- Restoring a hosts backup from S3 with more than 100 hosts no longer stops halfway when a host and its jump host are far apart in the file
- A data export keeps parent hosts, jump hosts, SSH settings, folder colors, logins and feature secrets, and importing it again makes no copies
- Importing a Termix JSON file or another app's hosts takes up to 10,000 instead of stopping at 100
- Importing on another server never links a host to a different saved login
- Database export and import keep a credential's certificate
- Restoring an S3 backup says when a file is damaged or not a backup instead of blaming the bucket, shows how many hosts were already there, and takes the passphrase of an older backup
- Back up now no longer throws away changes to the backup settings that were not saved yet
- SSH config import keeps the whole chain when a jump host has a jump host of its own
- An SSH config import reads AddressFamily
- Importing over existing hosts keeps what the file says nothing about and never links a host to another saved login
- An SSH key in the encrypted PKCS#8 format can be saved with its passphrase
- SecureCRT imports keep the path of the key file and the session description
- MobaXterm sessions with a space before the icon, or an icon of your own, are imported with the right protocol
- Exporting selected hosts no longer loses the selection while the list loads
- Changing or removing the S3 hosts backup setup while a backup runs is no longer undone when it finishes
- A slow or restarting Vault, Bitwarden or secret manager server no longer hangs a connection or locks your vault
- OPKSSH, Vault and step-ca sign ins say why they failed and ask again after a failed or expired try
- Google Cloud Secret Manager sources sign in with the key file picked in their form instead of always failing
- Only what you paste yourself leaves your clipboard in a terminal, and programs on a host can still fill it
- A terminal keeps its screen while the connection is gone, keeps trying for 5 minutes instead of 1, and starts a new shell under the old output when the server was restarted
- A new shell after a dropped connection no longer starts inside the screen of the vim or htop that was open
- Closing or cancelling a terminal while it connects no longer leaves a login open on the host
- Terminal logins with several questions show all of them, and a wrong two factor code asks again
- A password typed at a terminal login keeps its leading and trailing spaces
- A terminal opens in the right size when the window changes while it connects
- Trying a terminal again after a login that could not start no longer says a connection is already in progress
- A sign in question goes away when the connection behind it is gone
- A paste over 1 MB reaches the terminal
- Gboard on Android no longer sends a word twice in the terminal
- Ctrl+C stops fast output in a terminal right away, instead of after up to a few seconds
- A reloaded terminal tab still learns which tmux session it is in
- Files can be received with sz after typing a password, and a saved password is never typed after its prompt is gone
- Cancelling sz stops it on the host, and rz takes big files without using much memory
- A big paste into a program no longer fills the command history with thousands of lines
- A host made on a linked desktop with RDP, VNC, Telnet or a file protocol on keeps it on after syncing to the server
- Docker works on Windows hosts whose SSH shell is PowerShell
- A container shell uses the full window size from the start, so long lines wrap in the right place
- White, green, yellow and cyan text, like what you type in PowerShell, is readable in terminals with the light look
- A terminal that finishes connecting no longer closes a menu or dialog you have open
- Ctrl+V and the Paste button work in Telnet
- Output of a pasted command is highlighted like output of a typed one
- The key bar under a terminal on a phone scrolls when you swipe over its keys
- Copy on select works when you let go of the mouse outside the terminal
- The terminal keeps the keyboard after a snippet is sent to it
- A local terminal says when its connection was lost, like after sleep, and Reconnect opens a new shell in the same tab
- Links that wrap over several lines in tmux and full screen programs open as a whole
- Files waits longer for slow hosts instead of giving up after 5 to 30 seconds
- Open in terminal in Files goes to the right folder on Synology, where SFTP and the shell use different paths
- Mouse wheel scrolling works in tmux with mouse support off
- Receiving a file with sz in a terminal saves the completed download
- Scrolling a host list with hundreds of hosts no longer stutters
- Reconnect, its shortcut and the host tools work again in terminals that came back after a page reload
- Switching back to a terminal no longer shows old frames or a half drawn line until the window is resized
- Reloaded terminal tabs show a dropped connection and never take over another tab
- Reloading no longer piles up old tabs with nothing running under Background on the Connections page
- With an idle limit on, sessions no longer end up to a minute early
- GitHub update checks work through an outbound proxy
- Tab order, groups, names and numbers stay right when you close, drag or rename tabs
- Deleting a folder with its hosts also removes the settings tools kept for those hosts
- In the list of all tabs, the X closes the tab instead of opening it, and the list stays open so you can close several in a row
- The page language is set to the language picked in Termix, so screen readers and browser translation read it right
- Uploads that take longer than 5 minutes are no longer cut off
- Searching credentials works when one has no username
- Screen readers announce the alert count and the selected host list on the dashboard
- The dashboard no longer freezes when its saved layout differs from the one this browser last showed, like after arranging it on another device
- Files works on Quick Connect hosts and paths with ~ or $HOME
- File manager: names with several spaces in a row open on servers without SFTP
- Opening the file manager on a server that asks for a code is now in the audit log
- Files no longer shows an old folder or loops after quick changes, and the folder tree keeps similar paths apart
- The right-click menu in Files no longer shows keyboard shortcuts that did nothing
- Open terminal on a file in the top folder of a host starts in that folder, not the home folder
- Pressing Enter to pick a word while typing a Chinese, Japanese or Korean file name no longer saves the name early
- A file that cannot be reloaded in the editor says why, instead of showing {{error}}
- A save from the external editor now shows in the built-in editor, so typing there no longer undoes it
- Copy to host shows the right folders and host names, and says why a host can't be used
- A folder that fails to open no longer leaves the item picked before selected, where Delete would act on it
- Dragging a link to a folder into the local pane copies the folder instead of failing
- Run in Files works on a script whose name has spaces or other special characters
- The name typed for a new archive no longer resets on its own, and compressing a dot file suggests its name
- Saving file permissions without changing them no longer removes a setuid or sticky bit
- Clear all recent files removes all of them, not only the five shown
- Dragging a box over files picks only the ones it covers, and the box stays in view after scrolling
- A compress or extract that fails partway now shows the files it did create
- A broken link or unreadable file says why and asks for the sudo password when that would help
- SVG and PDF files open and show correctly
- Files no longer offers SFTP on a host that has SSH turned off
- Opening the root folder in Files no longer measures every folder on the server, and folder sizes leave other mounted disks alone, so sleeping disks stay asleep
- Saving, uploading, copying or moving over a file keeps the old one until the new one is complete
- Renaming and moving never replaces a file that has the new name, whatever the server does
- Changing permissions with three digits keeps setuid, setgid and sticky, and the list shows them
- Making or unpacking an archive in Files never replaces a file with the same name, leaves no half made archive on a full disk, and says when only some files could not be read
- A download from Files that is cut off half way fails instead of saving a shorter file as complete
- Moving folders between hosts brings links and empty folders along, and never copies a file onto itself
- Moving a big file to another disk in Files no longer stops after a minute
- Files uses the saved sudo password to create, rename, move, upload and change permissions where the login may not, and saving a file owned by root no longer warns about its permissions
- FTP, WebDAV and SMB transfers work with large files, never lose the old file and never delete through links
- Big files downloaded from an SMB share could miss the end
- An empty file could not be uploaded over FTPS to some servers
- A deleted link that points to a relative path stays in the trash of the file manager and can be restored, and a failed lookup no longer makes the trash forget an item
- Changing permissions of a folder or link in Files starts from its real permissions instead of the wrong ones
- Saving a file with Windows line ends keeps them
- Copies between hosts handle empty files, slow packing and dropped connections
- Copies between hosts no longer sit at 100% for a long time while the copy is checked, and checksums read from a far host are much faster
- Copies between hosts no longer report success with missing data or flood the audit log
- Copying files between hosts signs in with the username you picked when a host asks for one
- Files no longer lists its short lived .termix-path-check file, and removes old ones a dropped connection left in the home folder
- Opening a link in Files works after the connection dropped, instead of saying it could not reconnect
- Opening Files on the same host in two tabs or devices at once no longer fails with "SSH connection not established"
- Two people who share a host can have Files open on it at the same time
- Properties and other floating windows in Files fit on a phone screen
- Undoing a paste in Files offers to delete permanently when the copy cannot go to Trash
- Copying a file to your computer ends with an error when the disk is full or you cancel, instead of waiting forever
- Uploading a file from this computer works in Files when the desktop app is linked to a server
- Comparing two files in the file manager follows the light theme
- The web app added to an iPhone's Home Screen no longer draws under the status bar and the home bar
- Unlinking a desktop and removing its data can no longer remove that data on the server when a sync runs at the same moment
- A sync that stops halfway through an answer ends after a minute and tries again, and a slow connection gets the time it needs
- Termix sites keep saved logins, show more than 5,000 hosts and no longer add hosts twice
- Two quick changes under What syncs no longer turn the first one back on
- Sync errors name the host or other item they are about
- The Sync page says what did not sync, retries it and keeps every edit a sync replaces
- Sync and the unlink question say how many changes still wait while the server can't be reached
- A desktop app linked to two servers no longer turns plugins off and on again each time it syncs. It runs the ones of the server you are using
- Snippets others share with you reach a linked desktop, once the server and the desktop both run 27.1.0
- A linked desktop keeps its snippets and other data when the server can't read them for a moment, and gets back what it dropped before
- Restoring the server from a backup no longer makes linked desktops drop or overwrite what changed since
- A linked desktop that does not have a host's login, jump host or snippet no longer clears it on the server when it edits that host
- Syncing no longer doubles folders, snippets, workspaces or widgets with the same name
- Linking a desktop that already has the same host keeps its version on the Sync page when they differ
- Two accounts on one desktop can have the same snippets, folders and layouts, and each follows its own server's host defaults
- The first sync of thousands of hosts no longer freezes the app or the server while it runs
- A change that was saved right before the connection dropped no longer shows as a conflict in sync
- A linked desktop gets the same details of a host shared with you as the host list shows
- Hosts, sites and tunnels that connect through the linked server work behind a system proxy or HTTPS_PROXY
- The client certificate button in the Sync proxy settings can be reached with the keyboard
- Cancel on the Windows login prompt of a remote desktop ends the session, instead of saying it is connecting forever
- Session length and password length stay empty when they could not be loaded, instead of showing a default as if it was saved
- The file list of a remote desktop, the Docker logs and the alert list no longer show an older answer that came in late
- A health check script that runs out of time is ended on the host instead of piling up there
- Opening an Apple Remote Desktop session from the dashboard card opens it as Apple Remote Desktop, not VNC
- The remote desktop file list says downloading while it downloads, and an upload that ends after you went to another folder no longer shows the old folder's files
- A remote desktop that reconnects on its own no longer keeps a "Could not connect" card over the picture
- RustDesk shows the whole screen when its size is not a multiple of 64, instead of cutting off edges and misplacing clicks
- Ctrl+C, Ctrl+V and other shortcuts work in Windows remote desktops while a Cyrillic, Greek or other non-Latin keyboard layout is on
- The Windows or Command key works in VNC sessions to Linux, instead of arriving as Alt and Shift
- Emoji and other rare characters survive copy, paste and file names in remote desktop sessions
- Remote desktop sound that the browser held back no longer plays all at once on the first click
- View only stays on when a remote desktop session reconnects
- Uploads to a remote desktop drive can no longer arrive cut short, and are faster over slow links
- A two finger drag on a touch screen scrolls a VNC, ARD or RustDesk desktop that is not zoomed in
- Choosing an external editor says when the choice could not be saved
- Saving remote files to the desktop keeps empty files and accepts any file extension
- Width and height of a VNC host set the screen size on servers that can change it
- RDP hosts set to 8-bit color connect, in 16-bit
- RDP plays the sound of a Windows computer without the shared drive or the printer turned on
- The shared drive of an RDP session has its full name on Windows, not only the first letter
- RDP says when the password has expired or the account is locked or turned off
- Signing out of Windows over RDP no longer signs you back in
- A RemoteApp the server can't start says so instead of connecting over and over
- RDP servers built on FreeRDP, like freerdp-shadow, no longer show a black screen
- An IPv6 address works as the Kerberos server for RDP
- RustDesk direct IP sessions no longer end with a bare Offline error
- Full screen works in the desktop app
- A session or tool opened in its own browser window shows its messages and errors
- Cancel in the desktop app's certificate question no longer picks a certificate when there are more than eight
- The boot list in a host journal shows when each boot ended
- The tmux session picker uses host settings from the linked server
- Plain HTTP pages no longer log a browser warning about the opener policy
- The desktop app saves every external editor change to the host and reports a full disk
- Client remote tunnels release their port on the host when the desktop app goes away, and can start right after a test
- Homepage host grid shows names and addresses when IPs are turned on in a small widget
- Renaming local files and picking an editor app work on every drive and on macOS
- The Windows MSI installs much faster, though updating from an older version waits one last time
- A data folder the desktop app can't write says so instead of closing or loading forever
- The desktop app asks once for a client certificate, not once per request
- Closing one plugin window no longer signs out another one of the same plugin
- The desktop app restarts its server or page after a crash and wakes properly from the tray
- Desktop updates install when you quit, and the app's log no longer grows forever
- The desktop app no longer asks a made up address every few seconds for tunnel status when no server is linked
- Closing a local terminal in the Windows desktop app no longer logs an unhandled error
- The desktop plugin sandbox helper uses serde_json 1.0.157, which fixes three known parsing bugs
- The desktop app no longer ends another program that got the process number of its old backend after a crash
- Desktop settings can be saved again after their file got damaged
- The desktop app starts on a fresh Debian, since the deb now installs the sound library it needs
- Single sign-on, Vault and secret sources work with a server on a private IPv6 address
- The web page opens over IPv6, as with rootless Podman or on an IPv6 only network
- Windows no longer cancels dragging a file from the file manager to the desktop in the desktop app
- Checking for Docker updates no longer says all images are up to date when some could not be checked, and names the tool the host is missing
- Host metrics on a page no longer keep reading the host while the browser tab is hidden
- A Docker tab in the background no longer keeps asking the host for lists and stats, and an open stack whose host went away no longer shows an error every few seconds
- Host stats go on after sleep and stop when their tab closes
- Coming back to the browser tab of a remote desktop where nothing moves no longer reconnects the session
- Cancel on the code or passphrase question of host stats closes the tab
- Hosts that hang no longer hold up the stats of every other host
- Live host metrics no longer keep opening a new session every few seconds on hosts that cannot stream them, like Windows
- Host metrics works on Windows servers that have the tools of Git or Cygwin on their path
- Network details in Host metrics show IP addresses on Alpine and other hosts with BusyBox
- Host metrics keeps updating after the server sat idle for a while instead of failing until a restart (#2213)
- Docker on hosts that need sudo uses the Sudo Password saved on the host instead of asking for it or failing
- Audit lines written by built-in tools show the username instead of the user id
- The From and To filters of the audit log include entries from the same day and use your own time zone
- Audit entries missed earlier the same day are sent to the collector after a restart instead of being skipped
- Audit entry times that plugins, exports and collectors get are right on servers that do not run in UTC
- A plugin that opens many SSH connections, like the old Snippets plugin with thousands of runs, no longer grows until it runs out of memory
- A plugin that reads a request body itself, like SCIM Provisioning, no longer answers Not authenticated to some of its requests
- A plugin keeps running on its old version when there is no room on the disk for an update
- A plugin query that reads far too much ends with an error instead of holding up the server
- A plugin that prints far too much no longer slows down the other plugins
- Admins get an alert when an automatic plugin update installs a version that does not start, and Update all says so
- The Plugins page says why a plugin process ended while it started, with the error it wrote, instead of only that it ended
- A plugin that could not start can be turned off on the Plugins page, so it is no longer tried at every server start
- termix-recover and npm run recover start again
- Plugin frames can send requests to the linked server on desktop
- Plugin views on a linked desktop can upload files picked from disk to the linked server
- Plugin migrations and queries are checked more closely against the plugin's own tables
- Icons in the dashboard's link cards no longer log a server error for sites that have no icon
- Deleting a host while its stats are read no longer fills the log with errors
- Sizes and speeds just under the next unit read 1.0 MB instead of 1024 KB, and sizes just under ten read 10 KB instead of 10.0 KB
- The firewall card in host stats shows Active and Unknown in your language
- A network share that stopped answering no longer empties the disk card in host stats
- A host with more than ten health checks no longer reports healthy ones as failed
- Disk use of a container shows its root disk instead of a file mounted into it
- Disk percent in host stats matches df, so a disk that is full for everyone but root shows 100%
- Host stats show memory on Linux hosts with a kernel older than 3.14
- A host stats history chart that can't be loaded says so and can be tried again instead of staying empty, and Refresh reloads it
- Failed sign ins of a host whose clock runs ahead are no longer dated a year back
- Health check port tests work on macOS and FreeBSD hosts
- The top memory card lists processes on macOS and FreeBSD hosts
- Per core CPU bars on Windows hosts are in order and their labels no longer sit under the bar
- Numbers on the GPU card no longer overlap when the card is narrow
- Servers with thousands of session recordings start several times faster
- Updating a stopped Docker Compose container no longer starts it
- Docker logs set to All logs show all of them, not only the last 100 lines
- The container console opens on Windows Docker hosts and finds bash in images that have no `which`
- The container console closes its connection when it can't start and fits its pane
- Docker connects again on its own after a server restart or a long time in the background
- Docker says why containers or a stack could not be listed and offers to try again
- A Docker host shared to connect or view no longer offers buttons that only fail
- Saving a Docker stack file keeps its permissions, and a new .env file is only readable by its owner
- Docker stacks made outside Termix show Start instead of Deploy, Redeploy and Pull, which always failed
- The Docker update check asks a registry less often and stops at its rate limit, so large hosts no longer use up Docker Hub's pulls
- Docker alerts on a host reach the person who turned them on
- A host that went down or came back while Termix was restarting now sends its alert
- Reading or deleting an alert updates the lists in other tabs and devices
- Dashboard cards and widgets show errors, keep notes and long names, and recover after failed requests
- The Homepage activity and feed widgets show times in your language, and new activity no longer reads as just now for hours
- Alerts reach every channel, recovery alerts go where the first one went, and long ones arrive whole
- Alert channels, rules and the links card say when they could not load
- Widget settings let you type a refresh time or item count without it jumping to another number
- Widgets saved without some settings still show, and the image widget says why it failed
- A dashboard feed or API card on a private address says so and how to allow it, instead of only failing
- Tunnels deliver late replies and large downloads, say why a port is taken and come back after a drop
- A tunnel down alert calls the tunnel by its name instead of an internal code
- Wake-on-LAN also reaches hosts on the server's other network cards, and says what to try when Termix runs in a container and the host does not come up
- A snippet that prints a very large amount no longer fills up the server's memory, its output is cut at 1 MB with a note
- A snippet command that is killed on the host now shows as failed
- Snippet folders with % in the name can be changed again, and renaming a folder no longer moves ones whose names only look like it
- A shortcut bound to a snippet note pastes it without running it
- Snippet notes stay notes after an export and import
- Command history no longer keeps a line that holds one of your saved snippet secrets
- The Plugins page and plugin pages no longer wait forever or show nothing when loading fails
- Removing a plugin and its data works when its tables point at each other and it did not run since the restart
- Running a snippet from the API or an automation no longer fails with a missing permission
- An `ssh-mldsa44-ed25519` key or host key now says the key type is not supported yet, instead of failing with an unclear error
- Turn off update checks works, on the web it was saved but the check still ran
- A plugin process lets go of an SSH connection once it is disposed or its withConnection call ends. The snippets plugin kept every finished run in memory until it ran out

### Removed

- External guacd and its settings, since Termix runs every RDP, VNC and Telnet session itself and hosts need no edits
- Tunnel gateways, and owners see a notice on the Tunnels page
- The Wake-on-LAN Power tab, schedules, network scans and shutdown commands
- Command rules and watching a live recording from Session Recording
- Meeting rooms from Session Sharing, which sharing with several people replaces
- The Proxmox and Cloud Providers stats and cloud tabs, dashboard cards, alerts, snapshots and new guests
- The Web Endpoint side panel, dashboard card, down alerts and wildcard addresses
- The Tailscale dashboard card and alerts
- Layout and theme plugins, and `TERMIX_SAFE_LAYOUT` with them, since community themes are now plain theme files in Look
- Plugins made for plugin API 1 are no longer offered or accepted
- The plugin picker in onboarding and the bundled plugin tiers
- The terminal toolbar and its panels, with image upload and tmux detach in the terminal menu
- The Manage tab, since hosts, credentials and host defaults have their own pages
- Credential list settings and drag to reorder, since the page sorts by any column
- The Buttons on host rows setting and its per host menu
- The Send now and New instance id buttons for usage statistics
- A few API routes and fields nothing used, like GET /users/sso-providers, /database/restore and the version field of GET /version
- Empty 2.8 login columns, once their last value has moved
- Opening database files from before 26.10, so update to 26.12.2 first
- The DATABASE_LAYER_SKIP_PREUPGRADE_BACKUP and DATABASE_LAYER_PREUPGRADE_BACKUP_KEEP settings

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
