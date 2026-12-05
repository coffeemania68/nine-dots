# Nine Dots — project launcher for Chrome

A Chrome (Manifest V3) extension that opens a grid of project links from the toolbar. **Each Chrome profile keeps its own menu**, so a profile for one channel shows that channel's tools, and another profile shows another's.

크롬 프로필마다 다른 프로젝트 메뉴를 격자로 띄우는 런처입니다.

![Nine Dots in three Chrome profiles](docs/screenshot.jpg)
<sub>The same extension in three of my Chrome profiles (some labels blurred). The UI is in Korean.</sub>

## Features
- Grid of links grouped into sections (make, publish, analyze…), plus shared tools shown in every project
- Edit mode in the popup: add, edit, delete and drag to reorder sites
- Options page: add/rename/recolor projects, export and import data, reset to the seed file
- Filter by name, number keys 1–9 to open items, built-in notes
- **Private by design:** permissions are only `storage` and `activeTab`; no network calls, no analytics. Data stays in `chrome.storage.local`.

## Install (unpacked)
1. Download or clone this repo.
2. Edit `config.js` with your own projects (optional; you can also edit in the popup later).
3. Open `chrome://extensions`, turn on Developer mode, click **Load unpacked**, pick this folder.

## Files
| File | Role |
|---|---|
| `config.js` | First-run seed (example data) |
| `store.js` | Storage layer: normalizes and saves menus per profile |
| `popup.html/js/css` | The launcher grid and edit mode |
| `options.html/js/css` | Project management, import/export, reset |

Built by a solo creator for daily use, with AI coding agents.
