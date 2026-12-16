# COURTSIDE Online

A small real-time 1v1 basketball party game. Players can create a private party, share a five-character code, and play from separate computers over the internet.

## Run it on your computer

1. Install Node.js (version 18 or newer).
2. Unzip this folder.
3. Open a terminal in the folder.
4. Run `npm install`.
5. Run `npm start`.
6. Open `http://localhost:3000`.

Two people on the same computer/network can test by opening the page in two browser windows. For friends on different networks, deploy the project to a Node.js host that supports persistent WebSocket connections and HTTPS/WSS.

## Deploy for friends online

Upload this whole project folder to a Git repository, then create a **Node web service** with your hosting provider:

- Build/install command: `npm install`
- Start command: `npm start`
- The host must support WebSockets and provide HTTPS.
- Use the public HTTPS address the host gives you; share it with your friends.

Do not use a static-only website host: the `server.js` process is required to create rooms and relay live game state.

## Current prototype

- Private five-character party codes
- Two-player lobby and host-start control
- Live player movement over WebSockets
- First-to-11 scoring, 2s and 3s
- Possession changes after a missed shot
- Green-window shot timing

This is an early playable prototype. It does not yet include accounts, matchmaking, spectators, anti-cheat protections, or mobile joystick controls.
