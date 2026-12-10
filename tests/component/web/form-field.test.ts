// @vitest-environment jsdom

import { createRawSnippet, mount, unmount } from "svelte";
import { afterEach, expect, it } from "vitest";

import FormField from "#lib/components/primitives/ui/FormField.svelte";

let component: ReturnType<typeof mount> | null = null;

afterEach(() => {
  if (component) unmount(component);
  component = null;
  document.body.replaceChildren();
});

const input = createRawSnippet(() => ({ render: () => `<input id="title" />` }));

it("labels the control, shows a help button beside the label and ids the hint", () => {
  component = mount(FormField, {
    target: document.body,
    props: {
      label: "Title",
      for: "title",
      help: "Shown on the list",
      hint: "Max 80",
      children: input,
    },
  });

  const label = document.body.querySelector("label");
  expect(label?.getAttribute("for")).toBe("title");
  expect(document.body.querySelector('button[aria-label="Shown on the list"]')).not.toBeNull();
  expect(document.getElementById("title-hint")?.textContent.trim()).toBe("Max 80");
});

it("shows the error instead of the hint and puts the control in a second column when inline", () => {
  component = mount(FormField, {
    target: document.body,
    props: {
      label: "Title",
      for: "title",
      hint: "Max 80",
      error: "Required",
      layout: "inline",
      children: input,
    },
  });

  const root = document.body.firstElementChild;
  expect(root?.className).toContain("md:grid-cols-[220px_1fr]");
  expect(document.getElementById("title-error")?.getAttribute("role")).toBe("alert");
  expect(document.getElementById("title-hint")).toBeNull();
});

it("renders a group label as plain text when no control id is given", () => {
  component = mount(FormField, {
    target: document.body,
    props: { label: "Term", children: input },
  });

  expect(document.body.querySelector("label")).toBeNull();
  expect(document.body.textContent).toContain("Term");
});
