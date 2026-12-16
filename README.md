# Marble Rush – TikTok LIVE gift race

A non-stop marble race for TikTok LIVE. Viewers send gifts to join; bigger gifts make their marble faster.
Gifts during a race give a TURBO, likes give a small boost, comments join for free. Bots fill the field
so it never stops. Leaderboard: most wins and top gifters.

## Run in the cloud (Render, free)
1. Put these files in a GitHub repository.
2. On render.com: New → Blueprint → pick the repository → Apply (uses `render.yaml`, free plan).
3. Open `https://YOUR-APP.onrender.com/?user=YOUR_TIKTOK_NAME`.

## Run on a computer
`npm install` then `node server.js`, open `http://localhost:8787/?user=YOUR_TIKTOK_NAME`
(add it as a Link / Browser source in TikTok LIVE Studio or OBS, 720×1280).

## Link options
`lobby=25` join time (s) · `min=4` minimum racers (bots fill) · `max=40` · `chat=0` comments can't join ·
`title=MY%20RACE` · `sound=1` · `lang=hu` Hungarian · `ws=ws://localhost:21213` use TikFinity instead of the built-in bridge.

The TikTok connection uses the unofficial `tiktok-live-connector` library.
