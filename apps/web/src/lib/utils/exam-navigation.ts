import type { BeforeNavigate } from "$app/navigation";

import { api } from "#lib/services/api.js";

export function recordExamNavigationAttempt(navigation: BeforeNavigate): void {
  const target = navigation.to;
  if (
    navigation.shallow ||
    navigation.willUnload ||
    !target?.params?.examId ||
    !target.route.id?.startsWith("/(app)/exams/[examId]")
  )
    return;
  void api.exams.entryAttempt({ examId: target.params.examId }).catch(() => undefined);
}
