# A8h: the owner's end-to-end test of two-way chat

A script for the test that closes A8
([plan](minecraft-ff14-features.md), item A8h): two-way chat, linking and
pictures, tried against Discord, the live dashboard and the owner's vanilla
26.3 server. Everything below was built and tested against fakes only;
each step names what the code expects, so a difference is a finding.

Fill in each **Result** as you go. Afterwards the results go into the
roadmap (a Done entry, as for the first bridge's test in #50), each
difference becomes its own fix, and this file can be deleted in that PR.

Setup is in [`MINECRAFT_BRIDGE.md`](../MINECRAFT_BRIDGE.md#two-way-chat):
follow it as a new user would, and note anything in it that was wrong or
unclear (that's part of the test too, as nothing in it has been followed
on a real host yet).

## Before starting

- [ ] Production runs `main` at #101 or later (the deploy of
      `/minecraft link` and `/minecraft avatar` succeeded).
- [ ] The production app has the **Message Content** intent switched on
      (Developer Portal → Bot). Without it the bot can't log in (close code
      4014), so a running bot means it's on.
- [ ] A test Discord server with the bot in it, and a chat and an alerts
      channel where the bot has View Channel, Manage Webhooks and Read
      Message History. Use a test server: step 8 pings `@everyone`.
- [ ] A second Discord account in that server, with no roles, for steps 6
      and 7. Discord on a phone, for step 6.
- [ ] The helper's checkout on the Minecraft host is at `main` (`git pull`,
      then `npm ci`).

## 1. Pairing

- [ ] On the dashboard: Your servers → the test server → Minecraft servers →
      Add a Minecraft server. Pick the two channels.
  - Expected: the config page shows the whole `mcbridge.json` once; two
    webhooks named after the server appear in the channels' Integrations;
    the Minecraft servers page lists the bridge as not yet announced.
  - **Result:**
- [ ] Reload the config page, or go back and submit the form again.
  - Expected: no second bridge (the form's one-time token is used up).
  - **Result:**

## 2. RCON and Docker

- [ ] Turn RCON on as the guide says. Record the Docker image (name and
      tag) and how it sets RCON: whether it was on already, and which
      environment variables it reads (`server.properties` after a start
      shows what it wrote).
  - **Result:**
- [ ] Start the helper. Expected in its console: `two-way chat: connecting
      to https://shrimp-fried-rice.alexle.dev`, `connected to the bot`,
      and, once the server is up, `two-way chat is on: messages from
      Discord go into the game`.
  - **Result:**
- [ ] Optional: set a weak `rcon.password` (`minecraft123`), restart the
      server: one alert, "rcon.password in server.properties is too easy
      to guess", and nothing reaches the game. Put the real one back.
  - **Result:**

### RCON's own behaviour (the probe)

The helper assumes three things about vanilla's RCON that came from
memory of its source: a command over 1446 bytes is cut or refused, a read
holding two packets loses the second, and text is UTF-8. The helper can't
show any of them, as it never sends past 1446 bytes or two packets at
once, and sends only ASCII. Save this as `.logs/rcon-probe.mjs` in the
repository (`.logs/` is gitignored), join the server in game, and run
`node .logs/rcon-probe.mjs 25575 '<rcon.password>'` (or the published
port, for Docker). It takes about 25 s.

```js
// node rcon-probe.mjs <port> <password>
import { connect } from 'node:net';

const [port, password] = process.argv.slice(2);

function packet(id, type, body) {
	const payload = Buffer.from(body, 'utf8');
	const buf = Buffer.alloc(14 + payload.length); // ends in two zero bytes
	buf.writeInt32LE(10 + payload.length, 0);
	buf.writeInt32LE(id, 4);
	buf.writeInt32LE(type, 8);
	payload.copy(buf, 12);
	return buf;
}

// Logs in, then sends each of `writes` as one socket write, and after 3 s
// prints the replies' ids and whether the server closed the connection.
function session(label, writes) {
	return new Promise((resolve) => {
		const socket = connect(Number(port), '127.0.0.1');
		let data = Buffer.alloc(0);
		const ids = [];
		let closed = false;
		socket.on('connect', () => socket.write(packet(1, 3, password)));
		socket.on('data', (chunk) => {
			data = Buffer.concat([data, chunk]);
			while (data.length >= 4 && data.length >= 4 + data.readInt32LE(0)) {
				const id = data.readInt32LE(4);
				ids.push(id);
				data = data.subarray(4 + data.readInt32LE(0));
				if (id === -1) console.log('the server refused the password');
				if (id === 1) for (const w of writes) socket.write(w);
			}
		});
		socket.on('error', (error) => console.log(`${label}: ${error.message}`));
		socket.on('close', () => (closed = true));
		setTimeout(() => {
			socket.destroy();
			console.log(`${label}: replies to ids [${ids}]${closed ? ', then the server closed' : ''}`);
			resolve();
		}, 3000);
	});
}

// A tellraw exactly `bytes` long, naming its own length.
function sized(bytes) {
	const head = `tellraw @a "len ${bytes} `;
	return head + 'x'.repeat(bytes - head.length - 1) + '"';
}

await session('UTF-8 and section sign', [
	packet(2, 2, 'tellraw @a "raw UTF-8: café ü 日本 🦐"'),
	packet(3, 2, 'tellraw @a "\\u00a7cescaped section sign, red if applied"'),
]);
await session('two packets in one write', [
	Buffer.concat([packet(4, 2, 'tellraw @a "two in one: first"'), packet(5, 2, 'tellraw @a "two in one: second"')]),
]);
for (const bytes of [1446, 1447, 1450, 1460, 1500, 4000]) {
	await session(`${bytes} bytes`, [packet(6, 2, sized(bytes))]);
}
```

Paste its output and what showed in game:

- [ ] **UTF-8**: does `raw UTF-8: café ü 日本 🦐` show as sent, or garbled?
      (The helper escapes non-ASCII, so this changes nothing today; it
      settles what the code's comments may claim.)
  - **Result:**
- [ ] **`§`**: is the escaped-section-sign line red (the code is applied)
      or does it show a `§c`? (The helper strips `§` from Discord text
      either way.)
  - **Result:**
- [ ] **Two packets in one write**: did both lines show in game, and were
      ids 4 and 5 both answered? (If both work, one command at a time is
      caution, not a need.)
  - **Result:**
- [ ] **The command limit**: the largest `len N` line that showed whole.
      For the others: cut, missing, or did the server close? If 1446
      itself fails, two-way chat cuts long messages wrongly (the helper's
      `MAX_COMMAND_BYTES`).
  - **Result:**

## 3. Announcing, and Discord to the game

- [ ] Once the helper connects, the bot posts the announcement in the chat
      channel under the server's name, and the Minecraft servers page
      says it's announced.
  - **Result:**
- [ ] Post `hello` in the chat channel. Expected in game: `[Discord]
      YourNickname: hello` in the prefix's colour, a moment later. (This
      is the check that 26.3 takes the JSON-style component.)
  - **Result:**
- [ ] Post `café naïve 日本語 🦐 👨‍👩‍👧`. Expected: each arrives intact; the
      emoji may draw as boxes if Minecraft's font lacks them, but not as
      `\u` text. Record what shows.
  - **Result:**
- [ ] Post `§cnot red`. Expected: `cnot red`, no colour.
  - **Result:**
- [ ] Post a mention of a member, a role and a channel, a custom emoji, an
      image, a sticker, and a reply to a relayed game message. Expected:
      `@name`, `@role`, `#channel`, `:name:`, `[image]`, `[sticker]`,
      `(reply to Player) …`.
  - **Result:**
- [ ] Post a 2000-character message. Expected: one line in game, cut with
      `…`.
  - **Result:**
- [ ] **How `tellraw` is logged**: find the lines from the posts above in
      the server's `logs/latest.log` and paste one. Expected: nothing from
      them comes back to Discord as chat or a join (`toMinecraft.ts`
      relies on the prefix's rules for this).
  - **Result:**
- [ ] A slash command in the channel (`/minecraft link`), and a post by
      another app or webhook: neither reaches the game.
  - **Result:**
- [ ] Stop the server: the stop post says messages won't reach the game
      until it's back; a post now doesn't reach it after the restart.
  - **Result:**

## 4. Settings

- [ ] On Change its settings: change the name, prefix, colour (a hex one)
      and default picture. Expected: without restarting the helper, the
      next game chat in Discord and the next Discord post in game use
      them; `mcbridge.settings.json` appears beside the config.
  - **Result:**
- [ ] Set a picture for one player by name (each of generated, skin,
      none), then remove it.
  - **Result:**
- [ ] The settings while the bot is away: set `bot.url` in
      `mcbridge.json` to `https://127.0.0.1:9/` (nothing listens there)
      and restart the helper. Expected: game chat in Discord keeps the
      dashboard's name and pictures (from `mcbridge.settings.json`). Put
      the real `bot.url` back and restart it.
  - **Result:**

## 5. Linking

- [ ] Get a code in My Minecraft accounts for your Minecraft name, and
      type `!link <code>` in game. Expected: the line doesn't reach
      Discord; you alone see the bot's answer in game; the link shows in
      My Minecraft accounts and on the bridge's settings page.
  - **Result:**
- [ ] Paste the `!link` line exactly as `latest.log` has it (the parser was
      written from a hand-written line), and the login line before it.
  - **Result:**
- [ ] With `/minecraft link name:` instead of the dashboard: the code works
      the same. Try `server:` autocomplete if there are two bridges.
  - **Result:**
- [ ] A wrong code: told so. Five wrong codes for one name: its codes stop
      working, and a fresh one works.
  - **Result:**
- [ ] Unlink in My Minecraft accounts, link again, then have a manager
      remove the link on the bridge's settings page.
  - **Result:**

## 6. Pictures, desktop and mobile

With your name linked, for each choice (Discord picture, skin, generated,
the server's choice), set it in My Minecraft accounts (and once with
`/minecraft avatar`), then chat in game. Expected: your next chat in
Discord uses it, without logging out (the bot sends `link-changed`).

- [ ] Each choice, as seen in the Discord desktop app.
  - **Result:**
- [ ] Each choice, as seen in the Discord phone app.
  - **Result:**
- [ ] My Minecraft accounts in a phone browser: the forms and previews
      work; skin previews load only after "Show skin previews".
  - **Result:**

## 7. Who may manage

With the second account:

- [ ] With no role: the server list shows the test server, linking My
      Minecraft accounts only; the Minecraft servers, settings, regenerate
      and remove URLs (paste them) answer 404.
  - **Result:**
- [ ] As the owner, choose a role on the Who may manage page and give it to
      the second account: it can open the bridge's settings. Open the
      settings page, take the role away, then save: refused (each save
      asks Discord afresh).
  - **Result:**

## 8. A leaked webhook

- [ ] With the chat webhook's URL from `mcbridge.json`:
      `curl -H 'Content-Type: application/json' -d '{"content":"@everyone leaked webhook test"}' '<webhook URL>'`.
      Does it ping `@everyone`? (The helper always sends `allowed_mentions`
      allowing nothing; this is what a leaked URL could do, which the
      guide's advice to regenerate rests on.)
  - **Result:**
- [ ] Regenerate its config: the old webhooks are gone (the curl above now
      answers 404), the running helper posts "the bot no longer accepts
      this bridge's secret", and with the new config it works again.
  - **Result:**

## 9. A bot deploy

Merging any PR deploys (the PR recording these results will do). Keep the
helper and the server running.

- [ ] While the deploy job restarts the service (its log shows the restart,
      then waits for `Ready! Logged in as`), post two or three numbered
      messages in the chat channel. Expected: after the bot is back, they
      reach the game once each, in order, and later posts follow them.
  - **Result:**
- [ ] The helper's console shows `the bot couldn't be reached` during the
      restart, then `connected to the bot` again, with no alert.
  - **Result:**
- [ ] A link code given before the deploy is refused after it (codes live
      in memory).
  - **Result:**

Not covered: more than 20 messages during a restart, which would show
which messages Discord's `after` picks (decision 0010); a few seconds'
restart leaves no time to post that many by hand.

## Findings

Anything that differed, with the step:

-
