import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export interface Profile {
  url: string;
  token: string;
  username?: string | undefined;
  expiresAt?: string | null | undefined;
}

interface CredentialsFile {
  profiles: Record<string, Profile>;
}

export function configDir(): string {
  if (process.env.NOJV_CONFIG_DIR) return process.env.NOJV_CONFIG_DIR;
  if (process.platform === "win32" && process.env.APPDATA) {
    return path.join(process.env.APPDATA, "nojv");
  }
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "nojv");
}

export function cacheDir(): string {
  if (process.env.NOJV_CACHE_DIR) return process.env.NOJV_CACHE_DIR;
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "nojv", "cache");
  }
  return path.join(process.env.XDG_CACHE_HOME ?? path.join(homedir(), ".cache"), "nojv");
}

const credentialsPath = () => path.join(configDir(), "credentials.json");

async function readCredentials(): Promise<CredentialsFile> {
  try {
    const parsed = JSON.parse(
      await readFile(credentialsPath(), "utf8"),
    ) as Partial<CredentialsFile>;
    return { profiles: parsed.profiles ?? {} };
  } catch {
    return { profiles: {} };
  }
}

async function writeCredentials(file: CredentialsFile): Promise<void> {
  await mkdir(configDir(), { recursive: true, mode: 0o700 });
  const target = credentialsPath();
  await writeFile(target, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  await chmod(target, 0o600);
}

export async function loadProfile(name: string): Promise<Profile | null> {
  return (await readCredentials()).profiles[name] ?? null;
}

export async function saveProfile(name: string, profile: Profile): Promise<void> {
  const file = await readCredentials();
  file.profiles[name] = profile;
  await writeCredentials(file);
}

export async function removeProfile(name: string): Promise<boolean> {
  const file = await readCredentials();
  if (!(name in file.profiles)) return false;
  file.profiles = Object.fromEntries(
    Object.entries(file.profiles).filter(([key]) => key !== name),
  );
  if (Object.keys(file.profiles).length === 0) await rm(credentialsPath(), { force: true });
  else await writeCredentials(file);
  return true;
}
