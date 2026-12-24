import test from "node:test";
import assert from "node:assert/strict";
import { ORIGIN, groupAuthEntries, parseSessionValue, storageStateFrom, cookieStateFromDocument, cookieStateFrom } from "../session.js";

const KEY = "sb-example-auth-token";
const SESSION = { access_token: "fake-access", refresh_token: "fake-refresh", user: { id: "fake-id", name: "테스트" } };
const JSON_VALUE = JSON.stringify(SESSION);
const ENCODED = "base64-" + Buffer.from(JSON_VALUE).toString("base64url");
const half = Math.floor(ENCODED.length / 2);
const CHUNKS = [
  { name: KEY + ".1", value: ENCODED.slice(half) },
  { name: KEY + ".0", value: ENCODED.slice(0, half) }
];
const cookie = (name, value, extra = {}) => ({
  name, value, domain: "www.example.test", path: "/", session: true, httpOnly: true, secure: true, sameSite: "strict", ...extra
});

test("parses plain, base64 and nested sessions", () => {
  assert.deepEqual(parseSessionValue(JSON_VALUE), SESSION);
  assert.deepEqual(parseSessionValue(ENCODED), SESSION);
  assert.deepEqual(parseSessionValue(JSON.stringify({ data: { session: SESSION } })), SESSION);
});

test("rejects a session without a refresh token", () => {
  assert.throws(() => parseSessionValue(JSON.stringify({ ...SESSION, refresh_token: "" })));
});

test("ignores keys that are not auth tokens", () => {
  assert.equal(groupAuthEntries([{ name: "theme", value: "dark" }, { name: KEY + ".x", value: "1" }]).length, 0);
});

test("joins storage chunks in order", () => {
  assert.deepEqual(storageStateFrom(CHUNKS), {
    cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: KEY, value: ENCODED }] }]
  });
});

test("rejects missing or ambiguous storage chunks", () => {
  assert.throws(() => storageStateFrom([CHUNKS[0]]));
  assert.throws(() => storageStateFrom([...CHUNKS, { name: KEY, value: ENCODED }]));
  assert.throws(() => storageStateFrom([]));
});

test("reads chunked cookies from the page", () => {
  const state = cookieStateFromDocument(CHUNKS);
  assert.deepEqual(state.cookies.map(c => c.name), [KEY + ".0", KEY + ".1"]);
  assert.equal(state.cookies.map(c => c.value).join(""), ENCODED);
  assert.equal(cookieStateFromDocument([CHUNKS[0]]), null);
  assert.equal(cookieStateFromDocument(undefined), null);
});

test("reads a URL-encoded cookie from the page", () => {
  const value = encodeURIComponent(JSON_VALUE);
  assert.equal(cookieStateFromDocument([{ name: KEY, value }]).cookies[0].value, value);
});

test("maps browser cookies to Playwright fields", () => {
  const [session] = cookieStateFrom([cookie(KEY, ENCODED), cookie("other", "x")]).cookies;
  assert.deepEqual(session, {
    name: KEY, value: ENCODED, domain: "www.example.test", path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Strict"
  });
  const [persistent] = cookieStateFrom([cookie(KEY, ENCODED, { session: false, expirationDate: 2000000000, sameSite: "no_restriction" })]).cookies;
  assert.equal(persistent.expires, 2000000000);
  assert.equal(persistent.sameSite, "None");
  assert.equal(cookieStateFrom([cookie("other", "x")]), null);
});
