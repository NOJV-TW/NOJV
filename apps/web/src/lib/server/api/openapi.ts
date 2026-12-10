import { OpenAPIGenerator } from "@orpc/openapi";
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4";
import { API_PREFIX, apiOperations, CLIENT_HEADER, contract } from "@nojv/core/api";

const generator = new OpenAPIGenerator({ schemaConverters: [new ZodToJsonSchemaConverter()] });

const SESSION_ONLY =
  "Browser session only: a CLI credential is rejected with `credential_not_accepted`.";

const ANONYMOUS = "No authentication required.";

const description = [
  "Every operation of the NOJV HTTP API, generated from the contract the server implements.",
  "The supported way to use NOJV from a terminal or a script is the `nojv` CLI. Calling the API directly is allowed but carries no compatibility promise: paths, fields and status codes can change with any release.",
  `Operations marked \`x-cli-credential: true\` accept a CLI credential as \`Authorization: Bearer <credential>\` together with an \`${CLIENT_HEADER}\` header; operations whose description reads "${ANONYMOUS}" need no sign-in; the rest need a browser session. Taking an exam or a running contest is refused for credentials.`,
  "Errors are `application/problem+json` (RFC 9457) with a stable `code`.",
].join("\n\n");

type Operation = Record<string, unknown>;
type Document = Record<string, unknown> & { paths: Record<string, Record<string, Operation>> };

export async function generateContractDocument(): Promise<Document> {
  const doc = await generator.generate(contract, {
    info: { title: "NOJV API", version: "unversioned", description },
    components: {
      securitySchemes: {
        CliCredential: { type: "http", scheme: "bearer", bearerFormat: "nojv CLI credential" },
      },
    },
  });
  const paths: Document["paths"] = {};
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    const prefixed = `${API_PREFIX}${path}`;
    const operations: Record<string, Operation> = {};
    for (const [method, operation] of Object.entries(item as Record<string, Operation>)) {
      const meta = apiOperations.find(
        (op) => op.path === prefixed && op.method === method.toUpperCase(),
      )?.meta;
      const credentials = meta?.credentials ?? false;
      const anonymous = meta?.anonymous ?? false;
      operations[method] = {
        ...operation,
        "x-cli-credential": credentials,
        ...(anonymous
          ? { security: [{}], description: ANONYMOUS }
          : credentials
            ? { security: [{ CliCredential: [] }, {}] }
            : { description: SESSION_ONLY }),
      };
    }
    paths[prefixed] = operations;
  }
  return { ...doc, paths };
}
