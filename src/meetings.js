// Finds the "join" link of a calendar event (pure function, unit-tested).
// Order: Google's conference data → Meet link → links in the location → links in the description.

const PATTERNS = [
  { provider: "Meet", re: /https:\/\/meet\.google\.com\/[a-z0-9-]+/i },
  { provider: "Zoom", re: /https:\/\/[\w.-]*zoom\.us\/(?:j|my|w|s)\/[^\s"'<>]+/i },
  { provider: "Teams", re: /https:\/\/teams\.microsoft\.com\/l\/meetup-join\/[^\s"'<>]+/i },
  { provider: "Teams", re: /https:\/\/teams\.live\.com\/meet\/[^\s"'<>]+/i },
  { provider: "Webex", re: /https:\/\/[\w.-]*webex\.com\/[^\s"'<>]+/i },
];

function providerOf(url) {
  return PATTERNS.find((p) => p.re.test(url))?.provider || "";
}

function findInText(text) {
  if (!text) return null;
  const decoded = String(text).replace(/&amp;/g, "&");
  let best = null;
  for (const p of PATTERNS) {
    const m = decoded.match(p.re);
    if (m && (best === null || m.index < best.index)) best = { url: m[0], provider: p.provider, index: m.index };
  }
  if (!best) return null;
  return { url: best.url.replace(/[).,;]+$/, ""), provider: best.provider };
}

/** Returns {url, provider} or null. */
export function extractJoin(ev) {
  const video = ev.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video" && e.uri);
  if (video) return { url: video.uri, provider: providerOf(video.uri) || ev.conferenceData?.conferenceSolution?.name || "" };
  if (ev.hangoutLink) return { url: ev.hangoutLink, provider: "Meet" };
  return findInText(ev.location) || findInText(ev.description);
}
