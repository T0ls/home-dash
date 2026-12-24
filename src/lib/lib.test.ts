import { test } from "node:test";
import assert from "node:assert/strict";
import { applyUserHome, canAccess, resolveHome } from "@/lib/user-home";
import { normalizeHref, sanitizeUserBookmarks } from "@/lib/user-bookmarks";
import { classifyBackgroundUpload, isSafeUserSlug } from "@/lib/background-image";
import { isAutheliaPortal, isPortalRedirect } from "@/lib/status";
import { userSlug, type CurrentUser } from "@/lib/users";
import type { ServiceGroup } from "@/lib/config";

const user = (over: Partial<CurrentUser> = {}): CurrentUser => ({
  displayName: "Alex",
  username: "alex",
  groups: [],
  known: true,
  mock: false,
  ...over,
});

test("canAccess: open, by user, by group, admin, single-user, guest", () => {
  assert.equal(canAccess({}, null), true);
  assert.equal(canAccess({ users: ["ALEX"] }, user()), true);
  assert.equal(canAccess({ users: ["bob"] }, user()), false);
  assert.equal(canAccess({ groups: ["admins"] }, user({ groups: ["Admins"] })), true);
  assert.equal(canAccess({ groups: ["admins"] }, user()), false);
  assert.equal(canAccess({ users: ["bob"] }, user({ role: "admin" })), true);
  assert.equal(canAccess({ users: ["bob"] }, user({ singleUser: true })), true);
  assert.equal(canAccess({ users: ["bob"] }, null), false);
});

const svc = (group: string, name: string) => ({ id: `${group}/${name}`, name, target: "_blank" as const });
const groups: ServiceGroup[] = [
  { name: "A", services: [svc("A", "1"), svc("A", "2")] },
  { name: "B", services: [svc("B", "3")] },
];
const ids = ["A/1", "A/2", "B/3"];
const named = groups.map((g) => ({ name: g.name, ids: g.services.map((s) => s.id) }));

test("resolveHome: empty file keeps config order and shows everything", () => {
  const r = resolveHome({}, ids, named);
  assert.deepEqual(r, { hiddenServices: [], orderServices: ids, orderGroups: ["A", "B"], customized: false });
});

test("resolveHome: saved order wins, unknown ids drop, new services are appended and shown", () => {
  const r = resolveHome({ orderServices: ["A/2", "gone/x"], hiddenServices: ["A/1", "gone/y"], orderGroups: ["B"] }, ids, named);
  assert.deepEqual(r.orderServices, ["A/2", "A/1", "B/3"]);
  assert.deepEqual(r.hiddenServices, ["A/1"]);
  assert.deepEqual(r.orderGroups, ["B", "A"]);
  assert.equal(r.customized, true);
});

test("resolveHome: old whitelist format hides what it does not list", () => {
  const r = resolveHome({ services: ["B/3"] }, ids, named);
  assert.deepEqual(r.hiddenServices, ["A/1", "A/2"]);
  assert.deepEqual(r.orderGroups, ["B", "A"]);
});

test("applyUserHome: hides, reorders, drops empty groups", () => {
  const out = applyUserHome(groups, { hiddenServices: ["B/3"], orderServices: ["A/2", "A/1"], orderGroups: ["B", "A"], customized: true });
  assert.deepEqual(out.map((g) => [g.name, g.services.map((s) => s.id)]), [["A", ["A/2", "A/1"]]]);
});

test("normalizeHref: adds https, rejects other schemes and credentials", () => {
  assert.equal(normalizeHref("example.com"), "https://example.com/");
  assert.equal(normalizeHref("http://x.lan:8080/a"), "http://x.lan:8080/a");
  assert.equal(normalizeHref("javascript:alert(1)"), null);
  assert.equal(normalizeHref("https://u:p@x.com"), null);
  assert.equal(normalizeHref("a b"), null);
});

test("sanitizeUserBookmarks: drops bad ids, duplicates and bad links", () => {
  const id = "123e4567-e89b-42d3-a456-426614174000";
  const out = sanitizeUserBookmarks([
    { id, name: "A", href: "a.com" },
    { id, name: "dup", href: "b.com" },
    { id: "nope", name: "B", href: "b.com" },
    { id: "123e4567-e89b-42d3-a456-426614174001", name: "C", href: "ftp://c" },
  ]);
  assert.deepEqual(out, [{ id, name: "A", href: "https://a.com/", icon: undefined }]);
});

test("classifyBackgroundUpload: magic bytes, not extension", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.deepEqual(classifyBackgroundUpload(png), { ok: true, kind: "png" });
  assert.equal(classifyBackgroundUpload(new TextEncoder().encode("<svg onload=x>")).ok, false);
  assert.equal(classifyBackgroundUpload(new Uint8Array()).ok, false);
});

test("user folders cannot escape users/", () => {
  assert.equal(userSlug({ username: "../../etc", displayName: "x" }), "etc");
  assert.equal(userSlug({ displayName: "José Ñ" }), "jose-n");
  assert.equal(isSafeUserSlug(".."), false);
  assert.equal(isSafeUserSlug("a/b"), false);
  assert.equal(isSafeUserSlug("alex"), true);
});

test("status: Authelia portal by redirect or by body", () => {
  assert.equal(isPortalRedirect(302, "https://auth.x/?rd=https%3A%2F%2Fapp"), true);
  assert.equal(isPortalRedirect(302, "/login"), false);
  assert.equal(isPortalRedirect(200, "https://auth.x/?rd=y"), false);
  assert.equal(isPortalRedirect(302, undefined), false);
  assert.equal(isAutheliaPortal("<!-- SPDX-FileCopyrightText: 2019 Authelia -->"), true);
  assert.equal(isAutheliaPortal("<html>ok</html>"), false);
});
