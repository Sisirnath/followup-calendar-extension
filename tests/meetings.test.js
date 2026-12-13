import { test } from "node:test";
import assert from "node:assert/strict";
import { extractJoin } from "../src/meetings.js";

test("Google conference data wins", () => {
  const j = extractJoin({
    conferenceData: { entryPoints: [{ entryPointType: "phone", uri: "tel:+1" }, { entryPointType: "video", uri: "https://meet.google.com/abc-defg-hij" }] },
    location: "https://zoom.us/j/123",
  });
  assert.deepEqual(j, { url: "https://meet.google.com/abc-defg-hij", provider: "Meet" });
});

test("hangoutLink is used when there is no conference data", () => {
  assert.equal(extractJoin({ hangoutLink: "https://meet.google.com/xyz-abcd-efg" }).provider, "Meet");
});

test("Zoom link in the location", () => {
  const j = extractJoin({ location: "Zoom: https://us02web.zoom.us/j/8812345678?pwd=abc." });
  assert.deepEqual(j, { url: "https://us02web.zoom.us/j/8812345678?pwd=abc", provider: "Zoom" });
});

test("Teams link inside an HTML description", () => {
  const d = '<p>Join: <a href="https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=%7b%7d&amp;x=1">Click here</a></p>';
  const j = extractJoin({ description: d });
  assert.equal(j.provider, "Teams");
  assert.ok(j.url.startsWith("https://teams.microsoft.com/l/meetup-join/"));
  assert.ok(!j.url.includes('"'));
});

test("no link -> null", () => {
  assert.equal(extractJoin({ location: "Room 4B", description: "Bring notes" }), null);
});
