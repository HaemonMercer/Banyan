# Tauri + React + Typescript

## Run Banyan in Docker

```bash
docker compose up -d --build      # then open http://localhost:8080
kiri compose up -d --build        # same thing with Kiri instead of Docker Desktop
```

Your notes live in the `banyan-data` volume (`/data` in the container), in the same folder layout as the desktop app.
By default the port is only open on this computer (`127.0.0.1:8080`). To reach it from other devices, change the port mapping in `docker-compose.yml` to `"8080:8080"` and set `BANYAN_PASSWORD` (and optionally `BANYAN_USER`, default `banyan`) to require a login; put it behind HTTPS before exposing it to the internet.
The image is built from the same frontend (`npm run build:web`) plus the web server in `server/`.


This template should help get you started developing with Tauri, React and Typescript in Vite.

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)
