# Connect your own AI

Mise talks to an AI running on your own computer. Nothing goes to an AI company, there is
no key to copy, and nobody else can use it, even though the website itself is public.

```
Mise in your browser ──HTTPS──▶ Tailscale on your computer ──▶ the gate ──▶ your AI
```

- **Tailscale** makes the computer reachable only from devices on your own network, and
  tells the gate which account is asking. A browser cannot fake this.
- **The gate** (`gate/mise_gate.py`) accepts one Tailscale account and one website. It can
  only chat; it cannot reach anything else on the computer, and it never records messages.

You need a computer running an AI with an OpenAI-style `/v1/chat/completions` address,
Python 3.11 or newer, and Tailscale on that computer and on your phone.

## 1. Install the gate

On the AI computer:

```sh
mkdir -p ~/.local/share/mise-gate ~/.config/systemd/user
cp gate/mise_gate.py ~/.local/share/mise-gate/
cp gate/mise-gate.service ~/.config/systemd/user/
```

Create `~/.config/mise-gate.env`, readable only by you (`chmod 600`):

```sh
MISE_GATE_LOGIN=the account shown by "tailscale status"
MISE_GATE_ORIGINS=https://your-name.github.io
MISE_GATE_UPSTREAM=http://127.0.0.1:8080
MISE_GATE_PORT=8090
```

The website address has no path and no final slash. Then:

```sh
systemctl --user daemon-reload
systemctl --user enable --now mise-gate
loginctl enable-linger   # keeps it running while you are signed out
```

## 2. Let your devices reach it

```sh
sudo tailscale serve --bg 8090
```

If it prints a link, open it to turn on HTTPS for your network. This writes the computer's
Tailscale name into a public certificate list; the computer itself stays private. Do
**not** use `tailscale funnel`, which is for the open internet. The gate refuses it anyway.

`tailscale serve status` shows the address, such as `https://my-computer.my-network.ts.net`.

## 3. Connect Mise

With Tailscale connected on your phone, open Mise → Settings → Your AI, enter the address,
and choose Connect. Edge may ask to find devices on your local network; allow it. The
address stays in that browser and is not part of backups.

## If it doesn't connect

| Message                             | What to do                                                  |
| ----------------------------------- | ----------------------------------------------------------- |
| Your AI isn't answering             | Turn on the computer, and connect Tailscale on this device. |
| The AI itself is still starting     | Wait a minute. If it lasts, check the AI program.           |
| This account isn't allowed          | Sign in to Tailscale with the account in `MISE_GATE_LOGIN`. |
| Your AI doesn't accept this website | Correct `MISE_GATE_ORIGINS`, then restart the gate.         |

To undo everything: `sudo tailscale serve reset`, then
`systemctl --user disable --now mise-gate`.
