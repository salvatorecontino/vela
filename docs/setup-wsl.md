# Setup on Windows + WSL

All commands run inside WSL (bash), not PowerShell.

```bash
mkdir -p ~/dev/personal && cd ~/dev/personal
git clone https://github.com/salvatorecontino/vela.git
cd vela
npm run init          # creates .env with a random VELA_TOKEN
nano .env             # paste MISTRAL_API_KEY
npm run doctor
npm start
```

Tunnel (second terminal):

```bash
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -o /tmp/cf.deb
sudo dpkg -i /tmp/cf.deb
cloudflared tunnel --url http://localhost:8787
```

Copy the `https://<random>.trycloudflare.com` URL and add `/v1` when pasting it
into Cursor. The URL changes every time the tunnel restarts.

Use a dedicated Mistral API key for Vela (with an expiration date and the
"shared connectors only" scope), so it can be revoked on its own.
