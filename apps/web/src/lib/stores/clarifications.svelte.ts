import { browser } from "$app/env";
import type { ClarificationSSEEvent } from "@nojv/core";

import { api } from "#lib/services/api.js";

export interface ClarificationItem {
  id: string;
  contextType: "contest" | "exam" | "assignment";
  contextId: string;
  problemId: string | null;
  questionText: string;
  answerText: string | null;
  state: "pending" | "answered" | "dismissed";
  askedBy: { id: string; username: string; name: string } | null;
  answeredBy: { id: string; username: string; name: string } | null;
  answeredAt: string | null;
  createdAt: string;
  isPublic: boolean;
  isMine: boolean;
}

export interface ClarificationsStore {
  readonly items: ClarificationItem[];
  readonly unreadCount: number;
  init(signal?: AbortSignal): Promise<void>;
  handleSse(event: ClarificationSSEEvent): void;
  ask(questionText: string, problemId: string | null): Promise<void>;
  answer(id: string, answerText: string, isPublic: boolean): Promise<void>;
  dismiss(id: string): Promise<void>;
  delete(id: string): Promise<void>;
  canned(id: string, templateKey: "noComment" | "readProblem" | "yes" | "no"): Promise<void>;
  markTabVisited(): void;
}

async function answer(id: string, answerText: string, isPublic: boolean): Promise<void> {
  await api.clarifications.answer({ id, answerText, isPublic });
}

async function dismiss(id: string): Promise<void> {
  await api.clarifications.dismiss({ id, state: "dismissed" });
}

async function canned(
  id: string,
  templateKey: "noComment" | "readProblem" | "yes" | "no",
): Promise<void> {
  await api.clarifications.answer({ id, template: templateKey });
}

export function createClarificationsStore(
  contextType: "contest" | "exam" | "assignment",
  contextId: string,
): ClarificationsStore {
  let items = $state<ClarificationItem[]>([]);
  let lastSeenAt = $state<string | null>(null);
  let revision = 0;

  const storageKey = `clarifications-lastSeen-${contextType}-${contextId}`;
  if (browser) {
    lastSeenAt = localStorage.getItem(storageKey);
  }

  async function init(signal?: AbortSignal): Promise<void> {
    if (!browser) return;
    const initialRevision = revision;
    const data = await api.clarifications.list(
      { [`${contextType}Id`]: contextId },
      signal ? { signal } : {},
    );
    if (signal?.aborted || revision !== initialRevision) return;
    items = data.items;
  }

  function handleSse(event: ClarificationSSEEvent): void {
    if (event.payload.contextType !== contextType || event.payload.contextId !== contextId) {
      return;
    }
    revision++;
    const payload = event.payload;
    if (event.action === "deleted") {
      items = items.filter((i) => i.id !== payload.id);
      return;
    }
    const idx = items.findIndex((i) => i.id === payload.id);
    const incoming = {
      ...payload,
      isMine: idx >= 0 ? (items[idx]?.isMine ?? false) : false,
    } as ClarificationItem;
    if (idx >= 0) {
      items[idx] = incoming;
    } else {
      items = [...items, incoming];
    }
  }

  function buildAskContext() {
    if (contextType === "assignment") return { type: contextType, assignmentId: contextId };
    if (contextType === "exam") return { type: contextType, examId: contextId };
    return { type: contextType, contestId: contextId };
  }

  async function ask(questionText: string, problemId: string | null): Promise<void> {
    const context = buildAskContext();
    const { body: created } = await api.clarifications.create({
      context,
      problemId,
      questionText,
    });
    if (!items.some((i) => i.id === created.id)) {
      items = [...items, created];
    }
  }

  async function remove(id: string): Promise<void> {
    await api.clarifications.delete({ id });
    items = items.filter((i) => i.id !== id);
  }

  function markTabVisited(): void {
    const now = new Date().toISOString();
    lastSeenAt = now;
    if (browser) localStorage.setItem(storageKey, now);
  }

  const unreadCount = $derived.by(() => {
    const seen = lastSeenAt;
    if (!seen) return items.length;
    return items.filter((i) => i.createdAt > seen).length;
  });

  return {
    get items() {
      return items;
    },
    get unreadCount() {
      return unreadCount;
    },
    init,
    handleSse,
    ask,
    answer,
    dismiss,
    delete: remove,
    canned,
    markTabVisited,
  };
}
