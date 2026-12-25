# wav.ninja (local)

Paste a YouTube link, cut the audio into precise clips and export them as WAV or MP3. This fork runs entirely on your own Mac. It is based on [chang432/youtube-cutter](https://github.com/chang432/youtube-cutter).

## Run Locally (macOS)

Everything runs on your machine. No AWS account, Docker or cookies needed.

```bash
brew install ffmpeg deno node python
bash local_deploy.sh
```

Then open http://127.0.0.1:5055. Use `PORT=5056 bash local_deploy.sh` for another port.

If YouTube asks you to sign in to confirm you're not a bot, use the login from your browser:
`COOKIES_FROM_BROWSER=chrome bash local_deploy.sh`

## The editor

- Drag on the waveform to select, drag the red edges to trim, pinch or Cmd+scroll to zoom (down to 1 ms per pixel).
- `I` / `O` set the In and Out points, `E` saves the selection as a clip, `B` splits at the playhead.
- `Space` plays, `Enter` plays the selection, `J` `K` `L` shuttle, `Cmd+Z` undoes. Press `?` for the full list.
- Clips are remembered per video in the browser. Several clips export as one zip.

## How it works

- `local_app.py`: Flask server. Downloads with yt-dlp, measures the waveform, cuts with ffmpeg.
- `frontend/src/editor/`: the editor. `store.js` holds clips, undo and zoom, `player.js` playback, `Timeline.jsx` drawing and mouse input.
- Tests: `cd frontend && npm test`

The remaining folders and scripts (`docker/`, `api/`, `SubProcesses/`, `deploy_*.sh`) are the original project's cloud setup. The local version does not use them.

## License

[MIT](https://choosealicense.com/licenses/mit/)
