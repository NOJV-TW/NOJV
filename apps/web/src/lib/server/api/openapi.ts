import { OpenAPIGenerator } from "@orpc/openapi";
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4";
import { API_PREFIX, apiOperations, contract } from "@nojv/core/api";

const generator = new OpenAPIGenerator({ schemaConverters: [new ZodToJsonSchemaConverter()] });

type OperationObject = Record<string, unknown>;
type Document = { paths?: Record<string, Record<string, OperationObject>> } & Record<
  string,
  unknown
>;

export async function generateContractDocument(): Promise<Document> {
  const doc = (await generator.generate(contract, {
    info: { title: "NOJV API", version: "contract" },
  })) as unknown as Document;
  const paths: Record<string, Record<string, OperationObject>> = {};
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    const prefixed = `${API_PREFIX}${path}`;
    paths[prefixed] = {};
    for (const [method, operation] of Object.entries(item)) {
      const meta = apiOperations.find(
        (op) => op.path === prefixed && op.method === method.toUpperCase(),
      )?.meta;
      paths[prefixed][method] = {
        ...operation,
        "x-cli-credential": meta?.credentials ?? false,
        "x-public": meta?.public ?? false,
        ...(meta?.credentials ? { security: [{ CliCredential: [] }, {}] } : {}),
      };
    }
  }
  return { ...doc, paths };
}
