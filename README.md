# Cadence Studio

Turn a script or an SRT subtitle file into an MP3 voiceover for Shorts, Reels, and TikTok. Cadence Studio is a web app that uses Gemini text-to-speech, with a waveform preview and SRT caption export.

## Features

- **Script to MP3:** write or paste up to 5,000 characters and generate a narration.
- **SRT to MP3:** upload an `.srt` file and choose how it is read:
  - **Sync to SRT Timestamps** places each line at its cue time and keeps the silent gaps. Lines that run long are sped up slightly, and may push later lines back.
  - **Continuous Voiceover** reads every cue in one natural flow.
- **Seven voices and six delivery styles:** pick a preset, such as Documentary Hook or Mystery & Suspense, or write your own direction.
- **AI script tools:** tighten the pacing, adapt the script to Indonesian, or add breath cues.
- **Audio finishing:** volume normalization, silence trimming for scripts, and MP3 export at 128, 192, or 320 kbps.
- **Preview and captions:** play the result on a waveform, check captions in a vertical 9:16 preview, and download them as `.srt`.
- **Session takes:** compare and download the versions you generated. Takes are cleared when you reload the page.

Caption timing for scripts and Continuous Voiceover is estimated from text length, so check it before publishing.

## Tech stack

React 19, TypeScript, Vite, Tailwind CSS, Express, the Google Gen AI SDK, and lamejs for MP3 encoding.

## Getting started

You need [Bun](https://bun.sh), Node.js 22.18 or later, and a [Gemini API key](https://aistudio.google.com/apikey).

```bash
git clone https://github.com/hidea022/cadence-studio.git
cd cadence-studio
bun install
cp .env.example .env
```

Set your key in `.env`:

```env
GEMINI_API_KEY="your_api_key"
```

Start the app:

```bash
bun run dev
```

Then open http://localhost:3000. To use another port, set `PORT` in `.env`.

### Production

```bash
bun run build
NODE_ENV=production bun run start
```

The server has no login or rate limiting. Add both before hosting it publicly, because every request uses your Gemini quota.

## Usage

1. Choose script or SRT input.
2. Pick a voice, a delivery style, and a bitrate.
3. Generate the narration. In the script editor, you can press `Ctrl`/`Cmd` + `Enter`.
4. Preview it, then download the MP3 and SRT files.

Your script or subtitle text is sent to the Gemini API to generate the audio. Gemini usage limits and charges apply to your API key.
