// ============================================================
// Nine Dots seed file (example)
//
// Since v1.2.0 this file is only the first-run seed. When the popup
// opens for the first time in a Chrome profile, these values are copied
// into that profile's chrome.storage.local, and from then on the stored
// data is the source of truth. Edit menus in the popup (pencil button)
// and projects on the options page.
//
// Replace the examples below with your own projects.
// A url of "TODO" is shown dimmed as "address not set yet".
// ============================================================

// Tools shown in every project
const SHARED_TOOLS = [
  { icon: "🧠", label: "Claude",     url: "https://claude.ai/new" },
  { icon: "⚡", label: "Grok",       url: "https://grok.com/" },
  { icon: "💬", label: "ChatGPT",    url: "https://chatgpt.com/" },
  { icon: "🔎", label: "Perplexity", url: "https://www.perplexity.ai/" },
];

const PROJECTS = {
  "video-channel": {
    name: "Video channel",
    accent: "#7C6BF0",
    groups: [
      {
        title: "Make",
        items: [
          { icon: "🎬", label: "Video tool",  url: "https://example.com/editor" },
          { icon: "🖼️", label: "Thumbnails",  url: "TODO" },
        ],
      },
      {
        title: "Publish",
        items: [
          { icon: "▶️", label: "YouTube Studio", url: "https://studio.youtube.com/" },
          { icon: "🎵", label: "TikTok",         url: "https://www.tiktok.com/" },
        ],
      },
      {
        title: "Analyze",
        items: [
          { icon: "📊", label: "Analytics", url: "https://studio.youtube.com/" },
        ],
      },
    ],
  },

  "side-project": {
    name: "Side project",
    accent: "#4A7FE0",
    groups: [
      { title: "Make", items: [ { icon: "💻", label: "GitHub", url: "https://github.com/" } ] },
      { title: "Publish", items: [] },
    ],
  },
};
