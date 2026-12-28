# Phone Use

[English](README.md) | [简体中文](README.zh-CN.md)

An open-source Codex MCP App for viewing and directly controlling a connected phone, powered by [MobileCLI](https://github.com/mobile-next/mobilecli).

**Experimental.** Real iPhones and booted iOS simulators on macOS use the same panel and controls. Android uses MobileCLI's same interface, but has not been verified on hardware for this project.

## What it does

- Live MJPEG screen preview inside a Codex panel, with no simulated notch or phone bezel.
- Click to tap, drag to swipe, hold to long press. A compact toolbar provides **Home / Screenshot / Recent apps**. Click a phone input field, then type with your Mac keyboard (including committed IME text and paste), or click the phone’s onscreen keyboard. **Paste long text** is collapsed in the inspector.
- iOS real-device Home uses a fast, long bottom-edge swipe through MobileCLI (simulators use the native Home button) and checks that SpringBoard is in the foreground; Android uses the Home hardware key. During video loss, Android hardware keys and simulator Home remain available. All coordinate gestures, including iOS bottom-edge swipes, require a fresh frame. An already visible Home screen may not change when Home is pressed again. Screenshot captures a fresh full-resolution PNG through MobileCLI and requests a host download (or a browser download in local preview).
- Recent apps uses Android's `APP_SWITCH` key or a short, slow iOS swipe from the bottom edge; iOS acceptance should be checked on the target device.
- Explicit **You / AI** control ownership, with one shared command queue. Switching ownership cancels queued actions.
- **Pause preview** stops screen capture. Both **Disconnect** and **Stop automation** release the panel's connection and terminate the selected iOS DeviceKit runner to end the phone's automation session. Paused capture blocks device input and screenshot capture. Pausing alone can leave iOS's “Automation Running” indicator visible.
- MCP tools for device discovery, UI-tree observation, optional fresh screen images, and AI actions. Manual controls call app-only tools directly, without a model round trip.

Frames are requested at up to 10 fps, at full source resolution (scale 1). The app polls the latest frame about every 120 ms. This is interactive screen mirroring, not a guaranteed-latency video transport. Hidden or closed panels stop leasing capture; the server stops its stream within roughly 6 seconds. It does not automatically terminate a device agent when the panel closes.

## Requirements

- Node.js 22 or newer; `node`, `mobilecli`, and `codex` available in PATH.
- Codex desktop with MCP Apps support.
- MobileCLI (initial integration tested with 1.0.18).
- Real iPhone: trusted USB pairing, Developer Mode, Xcode/signing prerequisites, and MobileCLI's DeviceKit agent installed. Follow MobileCLI's documentation for setup and dependency licenses. Phone Use does not bundle or relicense MobileCLI or DeviceKit.

```sh
npm install -g mobilecli@latest
mobilecli devices --platform ios
mobilecli agent install --device YOUR_DEVICE_ID --provisioning-profile /absolute/path/to/profile.mobileprovision
mobilecli agent status --device YOUR_DEVICE_ID
```

Use a profile that authorizes the DeviceKit bundle ID and your selected device. Never commit provisioning profiles or signing keys.

## iOS simulators

Start an available simulator using Xcode's Simulator app or `xcrun simctl boot SIMULATOR_UDID`, then:

```sh
mobilecli devices --platform ios
mobilecli agent install --device SIMULATOR_UDID
```

Select the device labeled **ios simulator** in Phone Use and connect. A simulator needs the DeviceKit simulator agent, but no provisioning profile or physical USB pairing. Discovery currently shows booted simulators; Phone Use does not boot a shut-down simulator for you. Stop automation terminates the simulator runner and leaves the simulator booted.

## Install a packaged release

Download `phone-use-VERSION.zip` or `.tar.gz` from [GitHub Releases](https://github.com/shaw-baobao/phone-use/releases). Verify it against the accompanying `SHA256SUMS`, extract it, and run:

```sh
cd phone-use-VERSION
node scripts/install.mjs
```

The package already contains the bundled server and panel. No `npm ci` or build step is needed. Node.js 22+, MobileCLI, Codex, and the platform prerequisites are still required; these tools and the DeviceKit agent are not included in the archive. For a local browser preview, run `node dist/server.mjs --preview`.

## Install in Codex

```sh
git clone https://github.com/shaw-baobao/phone-use.git
cd phone-use
npm ci
npm run build
npm test
npm run install:codex
```

The installer stages only the bundled server, panel, plugin metadata, README, and license into Codex's plugin cache. It registers the `phone-use-local` marketplace, installs `phone-use`, and registers the `phone_use` MCP server using the current Node executable. It does not alter other MCP servers or phone apps.

Reconnect your Codex chat (or restart Codex), then ask **“Open the Phone Use live screen”**. Choose the exact device, click **Connect**, and keep the phone unlocked. Manual control is enabled first. Select **AI** to allow the assistant to use `phone_action`; select **You** to take control back.

After pulling updates, run `npm ci`, `npm run build`, and `npm run install:codex` again, then reconnect Codex. To uninstall:

```sh
codex mcp remove phone_use
codex plugin remove phone-use@phone-use-local
```

## Connection recovery

If MobileCLI reports that WebDriverAgent or DeviceKit did not become ready, the panel shows **Connection failed** and preserves the original error. Device discovery, an installed agent, and an unlocked phone do not prove that the agent service is reachable. **Stop automation** remains available while connecting and after a failed connection; it cancels the pending CLI read and attempts to terminate only the selected iOS runner. Then choose **Connect** to retry explicitly. Cancelling a CLI request does not guarantee that MobileCLI's shared daemon has cancelled its internal work; this plugin does not restart the shared daemon or retry input automatically.

Regression checks: `node --test tests/core.test.mjs tests/connection-ui.test.mjs tests/cli.test.mjs`. These check failure state, cancellation, and panel recovery controls; a working live screen still requires verification on the target device.

## Local browser preview

```sh
npm run preview
```

Open the localhost URL printed by the process, including its random token fragment. The HTTP listener binds only to `127.0.0.1`; input requests require that token and matching host/origin. Treat the URL as a local control credential. Do not share it. The preview is intended for local development, not remote hosting.

## Architecture

```text
Codex panel / localhost preview
  │ normalized pointer coordinates, session, displayed-frame sequence
  ▼
MCP App tools ───── AI observation/action tools
  │                    │
  └── control owner + shared action queue ──┐
                                          ▼
                                 MobileCLI subprocesses
                                          ▼
                               DeviceKit / Android backend
```

The server uses argument arrays with `shell: false`. It decodes bounded MJPEG frames, corrects orientation, rejects expired frame sessions, and maps pointer coordinates over the actual image (excluding letterboxing). Rotation invalidates a gesture session. Commands are sent once; errors never trigger an automatic action retry. A successful tool response means the command completed, not that the intended phone state was verified. Read a fresh UI tree or screen afterward.

Manual control tools have MCP App-only visibility. AI control requires the user to grant ownership in the panel. Ownership is scoped to one server process; other MobileCLI tools or a second Phone Use server can still control the same phone independently. Use one active controller per device. The capture stream is separate from the serialized action queue so the screen can update during actions.

## Tool surface

| Tool | Purpose |
| --- | --- |
| `phone_open` | Open the panel; optionally connect an exact device ID |
| `phone_devices` | Discover devices |
| `phone_observe` | Read the current UI tree and include a fresh cached image when available |
| `phone_action` | AI tap, swipe, long press, text, Home, app launch (AI ownership required). For coordinate gestures, pass `session` and `frameSeq` from `phone_observe` (frame age under 2.5 seconds) |
| `phone_stop` | Disconnect; optionally stop the selected iOS runner |
| App-only tools | Connect, frame polling, ownership, pause, manual input |

Normalized coordinates run from 0 to 1 across the displayed phone image. Authentication is a user handoff: pause capture while the user enters credentials. Screens and typed text stay on the local MCP/host path; this project has no analytics or external upload endpoint. Your Codex/model provider may receive observations you explicitly request through tools.

## Development

```sh
npm run build
npm test
npm run preview
```

The repository includes self-contained generated `assets/panel.html` and `dist/server.mjs` so the installed plugin needs no `node_modules`. CI checks the build, regression tests, and generated-file consistency. Tests cover MJPEG parsing, coordinate mapping, frame expiry, rotation, ownership cancellation, literal text arguments, action failures, and the bundled MCP protocol/resource.

## Limitations

Device lock, trust, signing, or agent failure requires user intervention. Direct keyboard input supports text, Backspace, Delete, Enter, Tab, arrows, Escape, select-all and undo. Only committed IME text is sent. Changing ownership, pausing, losing keyboard focus or changing sessions clears unsent keyboard input; failures are never retried automatically. Host shortcuts and copy/cut remain local; editing shortcuts depend on the target app.

This release has no audio, multi-touch, pinch gesture, full hardware keyboard passthrough, remote access, or device-agent installation wizard. AI observation uses MobileCLI's UI tree plus a cached fresh frame; a paused preview blocks observation. “Stop automation” currently terminates iOS's selected runner and reports whether a runner was actually stopped; it does not uninstall the agent or stop MobileCLI's shared daemon.

MIT license for Phone Use. Third-party packages retain their own licenses; see [bundled notices](assets/THIRD_PARTY_NOTICES.txt). The design uses the MCP Apps SDK and MobileCLI; it is an independent project and does not fork iPhone-use code.

## Versioned releases

`package.json` is the runtime version source. Keep `.codex-plugin/plugin.json` and the root entries of `package-lock.json` in sync. The build checks plugin/package equality; the panel, MCP server, and resource URI all use that version.

```sh
# After updating versions and release notes:
npm ci
npm run build
npm test
npm run package
git add .
git commit -m "Release vX.Y.Z"
git tag -a vX.Y.Z -m "Phone Use vX.Y.Z"
git push origin main vX.Y.Z
```

[Release workflow](.github/workflows/release.yml) runs on `v*` tags and also accepts an existing tag via Actions → Release → Run workflow. It checks that the tag matches the source version, builds and tests, verifies generated files, creates ZIP/tar.gz packages with SHA-256 checksums, then uploads and publishes a GitHub Release. Archives contain only an explicit allowlist of runtime/plugin files; development dependencies, device screenshots, signing profiles, and local state are excluded.

Only the publishing job has `contents: write`. Pre-release tags (for example `v0.2.0-beta.1`) are marked as prereleases. Failed draft uploads can be retried; an already published release is never silently overwritten. These archives are platform-independent JavaScript packages, not standalone native executables.

The iOS real-device system gestures are validated on iPhones with gesture navigation. Older iPhones with a physical Home button have not been validated.
