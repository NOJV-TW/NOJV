import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/languages/definitions/cpp/register";
import "monaco-editor/languages/definitions/go/register";
import "monaco-editor/languages/definitions/java/register";
import "monaco-editor/languages/definitions/javascript/register";
import "monaco-editor/languages/definitions/typescript/register";
import "monaco-editor/languages/definitions/python/register";
import "monaco-editor/languages/definitions/rust/register";
import "monaco-editor/languages/definitions/shell/register";
import "monaco-editor/languages/definitions/markdown/register";
import "monaco-editor/languages/definitions/html/register";
import "monaco-editor/languages/definitions/css/register";
import "monaco-editor/languages/definitions/xml/register";
import "monaco-editor/languages/definitions/yaml/register";
import editorWorkerUrl from "monaco-editor/editor/editor.worker?worker&url";

export type MonacoModule = typeof monaco;

let configured = false;

function createEditorWorker(): Worker {
  const entry = new URL(editorWorkerUrl, location.href).href;
  const blob = new Blob([`import ${JSON.stringify(entry)};`], { type: "text/javascript" });
  return new Worker(URL.createObjectURL(blob), { type: "module" });
}

export function loadMonaco(): MonacoModule {
  if (!configured) {
    (self as typeof self & { MonacoEnvironment?: monaco.Environment }).MonacoEnvironment = {
      getWorker: createEditorWorker,
    };
    configured = true;
  }
  return monaco;
}
