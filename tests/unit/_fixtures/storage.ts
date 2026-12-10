import { vi } from "vitest";

export function createInMemoryStorage() {
  const store = new Map<string, string>();
  const fails: ((commandName: string) => boolean)[] = [];

  const send = vi.fn(async (command: { constructor: { name: string }; input: unknown }) => {
    const name = command.constructor.name;
    const input = command.input as Record<string, unknown>;

    for (let i = 0; i < fails.length; i += 1) {
      const pred = fails[i];
      if (pred?.(name)) {
        fails.splice(i, 1);
        const err = new Error(`Simulated storage failure on ${name}`);
        (err as Error & { name: string }).name = "SimulatedError";
        throw err;
      }
    }

    if (name === "PutObjectCommand") {
      const key = input.Key as string;
      const body = input.Body;
      const bodyAsString = typeof body === "string" ? body : String(body);
      const text = body instanceof Buffer ? body.toString("utf-8") : bodyAsString;
      store.set(key, text);
      return {};
    }
    if (name === "GetObjectCommand") {
      const key = input.Key as string;
      if (!store.has(key)) {
        const err = new Error("NoSuchKey");
        (err as Error & { name: string }).name = "NoSuchKey";
        throw err;
      }
      const content = store.get(key) ?? "";
      const bytes = Buffer.from(content, "utf-8");
      const body = Object.assign(
        (async function* () {
          yield bytes;
        })(),
        {
          transformToByteArray: () => Promise.resolve(new Uint8Array(bytes)),
          transformToString: () => Promise.resolve(content),
        },
      );
      return { Body: body };
    }
    if (name === "CopyObjectCommand") {
      const sourceKey = decodeCopySource(input.CopySource as string);
      const targetKey = input.Key as string;
      if (!store.has(sourceKey)) {
        const err = new Error("NoSuchKey");
        (err as Error & { name: string }).name = "NoSuchKey";
        throw err;
      }
      store.set(targetKey, store.get(sourceKey) ?? "");
      return {};
    }
    if (name === "DeleteObjectCommand") {
      store.delete(input.Key as string);
      return {};
    }
    if (name === "ListObjectsV2Command") {
      const prefix = (input.Prefix as string) ?? "";
      const contents = [...store.keys()]
        .filter((key) => key.startsWith(prefix))
        .sort((a, b) => Number(a > b) - Number(a < b))
        .map((key) => ({ Key: key }));
      return { Contents: contents, IsTruncated: false };
    }
    if (name === "DeleteObjectsCommand") {
      const del = input.Delete as { Objects: { Key: string }[] };
      for (const { Key } of del.Objects) {
        store.delete(Key);
      }
      return {};
    }
    throw new Error(`unexpected command ${name}`);
  });

  return {
    send,
    store,
    failNext(predicate: (commandName: string) => boolean) {
      fails.push(predicate);
    },
    failOnPut(occurrence: number) {
      let seen = -1;
      fails.push((name) => {
        if (name !== "PutObjectCommand") return false;
        seen += 1;
        return seen === occurrence;
      });
    },
    get client() {
      return this as unknown as { send: typeof send };
    },
  };
}

export type InMemoryStorage = ReturnType<typeof createInMemoryStorage>;

function decodeCopySource(copySource: string): string {
  const slash = copySource.indexOf("/");
  const encodedKey = slash >= 0 ? copySource.slice(slash + 1) : copySource;
  return encodedKey.split("/").map(decodeURIComponent).join("/");
}
