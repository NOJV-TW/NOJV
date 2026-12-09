const HTTP_METHODS = new Set([
  "delete",
  "get",
  "head",
  "options",
  "patch",
  "post",
  "put",
  "trace",
]);
const READ_METHODS = new Set(["get", "head", "options"]);

type PathItem = Record<string, unknown>;
type PathsObject = Record<string, PathItem>;

export function withInternalAuthMetadata<TPaths extends PathsObject>(paths: TPaths): TPaths {
  return Object.fromEntries(
    Object.entries(paths).map(([path, pathItem]) => [
      path,
      Object.fromEntries(
        Object.entries(pathItem).map(([method, operation]) => {
          if (
            !HTTP_METHODS.has(method) ||
            typeof operation !== "object" ||
            operation === null
          ) {
            return [method, operation];
          }
          return [
            method,
            {
              ...(operation as Record<string, unknown>),
              "x-browser-session-auth": {
                required: true,
                csrfHeaderRequired: !READ_METHODS.has(method),
              },
              "x-cli-credential": false,
            },
          ];
        }),
      ),
    ]),
  ) as TPaths;
}
