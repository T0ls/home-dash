import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { usersDir, type ServiceGroup } from "@/lib/config";
import { backgroundYamlFields, type UserBackground } from "@/lib/background";
import { sanitizeUserBookmarks, type UserBookmark } from "@/lib/user-bookmarks";
import type { CurrentUser } from "@/lib/users";
import { log } from "@/lib/log";
import { clamp, norm, strList } from "@/lib/utils";

export { userSlug } from "@/lib/users";

export type UserHome = {
  hiddenServices?: string[];
  orderServices?: string[];
  orderGroups?: string[];
  customBookmarks?: UserBookmark[];
  backgroundImage?: string;
  backgroundBlur?: number;
  backgroundOpacity?: number;
  updatedAt?: string;
  /** @deprecated old whitelist, converted on read */
  services?: string[];
};

export type ResolvedHome = {
  hiddenServices: string[];
  orderServices: string[];
  orderGroups: string[];
  customized: boolean;
};

const HOME_FILE = "home.yaml";

export function userDir(slug: string) {
  const root = usersDir();
  const dir = path.join(root, slug);
  if (path.dirname(dir) !== root) throw new Error("Invalid user folder");
  return dir;
}

export async function ensureUserDir(slug: string) {
  try {
    const created = await fs.mkdir(/*turbopackIgnore: true*/ userDir(slug), { recursive: true });
    if (created) log.info("users", `created folder ${userDir(slug)}`, false);
  } catch (err) {
    log.error("users", `can't create ${userDir(slug)}: ${(err as Error).message}`);
    throw err;
  }
}

function optionalClamped(v: unknown, min: number, max: number) {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, min, max) : undefined;
}

type Restricted = { users?: string[]; groups?: string[] };

export function canAccess(item: Restricted, user: CurrentUser | null): boolean {
  if (user?.singleUser) return true;
  if (user?.role && norm(user.role) === "admin") return true;
  const hasUsers = Boolean(item.users?.length);
  const hasGroups = Boolean(item.groups?.length);
  if (!hasUsers && !hasGroups) return true;
  if (!user) return false;
  if (hasUsers) {
    const names = [user.username, user.displayName].filter(Boolean).map((s) => norm(s!));
    if (item.users!.some((u) => names.includes(norm(u)))) return true;
  }
  if (hasGroups) {
    const ug = new Set(user.groups.map(norm));
    if (item.groups!.some((g) => ug.has(norm(g)))) return true;
  }
  return false;
}

export function filterByAccess(groups: ServiceGroup[], user: CurrentUser | null): ServiceGroup[] {
  return groups
    .map((g) => ({ ...g, services: g.services.filter((s) => canAccess(s, user)) }))
    .filter((g) => g.services.length > 0);
}

export async function readUserHome(slug: string): Promise<UserHome> {
  try {
    const raw = YAML.parse(await fs.readFile(/*turbopackIgnore: true*/ path.join(userDir(slug), HOME_FILE), "utf8"));
    if (typeof raw !== "object" || raw === null) return {};
    return {
      hiddenServices: strList(raw.hiddenServices),
      orderServices: strList(raw.orderServices),
      orderGroups: strList(raw.orderGroups),
      customBookmarks: sanitizeUserBookmarks(raw.customBookmarks),
      backgroundImage:
        typeof raw.backgroundImage === "string" && raw.backgroundImage.trim() ? raw.backgroundImage.trim() : undefined,
      backgroundBlur: optionalClamped(raw.backgroundBlur, 0, 40),
      backgroundOpacity: optionalClamped(raw.backgroundOpacity, 0, 1),
      services: strList(raw.services),
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
    };
  } catch {
    return {};
  }
}

type NamedGroup = { name: string; ids: string[] };

function orderNames(saved: string[] | undefined, catalog: string[]) {
  const known = new Set(catalog);
  const preferred = (saved ?? []).filter((name) => known.has(name));
  return [...preferred, ...catalog.filter((name) => !preferred.includes(name))];
}

function groupOrderFromItems(groups: NamedGroup[], itemOrder: string[]) {
  const catalog = groups.map((g) => g.name);
  const score = (name: string) => {
    const ids = groups.find((g) => g.name === name)?.ids ?? [];
    let best = Number.MAX_SAFE_INTEGER;
    for (const id of ids) {
      const i = itemOrder.indexOf(id);
      if (i >= 0 && i < best) best = i;
    }
    return best;
  };
  return [...catalog].sort((a, b) => score(a) - score(b) || catalog.indexOf(a) - catalog.indexOf(b));
}

export function resolveHome(home: UserHome, serviceIds: string[], serviceGroups: NamedGroup[] = []): ResolvedHome {
  const customized =
    home.updatedAt !== undefined ||
    home.hiddenServices !== undefined ||
    home.orderServices !== undefined ||
    home.orderGroups !== undefined ||
    (home.customBookmarks?.length ?? 0) > 0 ||
    home.backgroundImage !== undefined ||
    home.backgroundBlur !== undefined ||
    home.backgroundOpacity !== undefined ||
    home.services !== undefined;

  const available = new Set(serviceIds);

  let hiddenServices: string[];
  let orderServices: string[];
  if (home.hiddenServices !== undefined || home.orderServices !== undefined) {
    hiddenServices = (home.hiddenServices ?? []).filter((id) => available.has(id));
    const preferred = (home.orderServices ?? []).filter((id) => available.has(id));
    orderServices = [...preferred, ...serviceIds.filter((id) => !preferred.includes(id))];
  } else if (home.services !== undefined) {
    // Older files listed the services to show, not the ones to hide.
    const shown = home.services.filter((id) => available.has(id));
    hiddenServices = serviceIds.filter((id) => !shown.includes(id));
    orderServices = [...shown, ...serviceIds.filter((id) => !shown.includes(id))];
  } else {
    hiddenServices = [];
    orderServices = serviceIds;
  }

  const orderGroups =
    home.orderGroups !== undefined
      ? orderNames(home.orderGroups, serviceGroups.map((g) => g.name))
      : groupOrderFromItems(serviceGroups, orderServices);

  return { hiddenServices, orderServices, orderGroups, customized };
}

export async function writeUserHome(
  slug: string,
  home: {
    hiddenServices: string[];
    orderServices: string[];
    orderGroups: string[];
    customBookmarks: UserBookmark[];
    background: UserBackground;
  },
) {
  await ensureUserDir(slug);
  const body = YAML.stringify({
    hiddenServices: home.hiddenServices,
    orderServices: home.orderServices,
    orderGroups: home.orderGroups,
    ...(home.customBookmarks.length > 0 ? { customBookmarks: home.customBookmarks } : {}),
    ...backgroundYamlFields(home.background),
    updatedAt: new Date().toISOString(),
  });
  const header =
    "# Personal home. Edited from Customize home.\n" +
    "# hiddenServices: services turned off. Ones not listed here show up.\n" +
    "# orderServices: Group/Name order.\n" +
    "# orderGroups: section order. New sections go at the end.\n" +
    "# customBookmarks: this user's links, in order.\n" +
    "# backgroundImage, backgroundBlur (0-40), backgroundOpacity (0-1).\n" +
    "# An uploaded image is a file in this folder, served only for this user.\n" +
    "# No image means the dark page.\n";
  const file = path.join(userDir(slug), HOME_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(/*turbopackIgnore: true*/ tmp, header + body);
  await fs.rename(/*turbopackIgnore: true*/ tmp, file);
  log.info(
    "users",
    `${slug} saved personal home: ${home.orderServices.length - home.hiddenServices.length} services visible, ` +
      `${home.hiddenServices.length} hidden, ${home.customBookmarks.length} bookmarks, ` +
      `background ${home.background.image ? "set" : "off"}`,
    false,
  );
}

export async function deleteUserHome(slug: string) {
  await fs.rm(/*turbopackIgnore: true*/ path.join(userDir(slug), HOME_FILE), { force: true });
  log.info("users", `${slug} reset personal home to default`, false);
}

function applyOrder<T extends { id: string }>(items: T[], order: string[], hidden: Set<string>) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const out: T[] = [];
  for (const id of order) {
    const item = byId.get(id);
    if (item && !hidden.has(id)) {
      out.push(item);
      byId.delete(id);
    }
  }
  for (const item of byId.values()) {
    if (!hidden.has(item.id)) out.push(item);
  }
  return out;
}

export function applyUserHome(groups: ServiceGroup[], resolved: ResolvedHome): ServiceGroup[] {
  const hidden = new Set(resolved.hiddenServices);
  const next = groups
    .map((g) => ({ ...g, services: applyOrder(g.services, resolved.orderServices, hidden) }))
    .filter((g) => g.services.length > 0);
  return bySavedOrder(next, resolved.orderGroups);
}

function bySavedOrder<T extends { name: string }>(items: T[], order: string[]) {
  const rank = new Map(order.map((name, index) => [name, index]));
  return [...items].sort((a, b) => {
    const ia = rank.has(a.name) ? rank.get(a.name)! : order.length;
    const ib = rank.has(b.name) ? rank.get(b.name)! : order.length;
    return ia - ib;
  });
}
