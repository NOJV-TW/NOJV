export interface GradebookCsvInput {
  columns: readonly {
    contextType: string;
    contextId: string;
    contextTitle: string;
    problems: readonly { problemId: string; ordinal: number; maxScore: number }[];
  }[];
  rows: readonly {
    name: string;
    username: string | null;
    cells: Readonly<Record<string, number | null>>;
    total: number;
  }[];
  maxTotal: number;
}

export interface GradebookCsvLabels {
  student: string;
  maxScore: string;
  total: string;
  problem: (ordinal: number) => string;
}

export const gradebookCsvEnglishLabels: GradebookCsvLabels = {
  student: "Student",
  maxScore: "Max score",
  total: "Total",
  problem: (ordinal) => `P${String(ordinal)}`,
};

export function neutralizeCsvFormula(text: string): string {
  return /^\s*[=+@-]/u.test(text) ? `'${text}` : text;
}

export function csvEscape(value: string | number): string {
  const text = typeof value === "string" ? neutralizeCsvFormula(value) : String(value);
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function buildGradebookCsv(
  gradebook: GradebookCsvInput,
  labels: GradebookCsvLabels = gradebookCsvEnglishLabels,
): string {
  const contextRow = [labels.student, ""];
  const problemRow = ["", ""];
  const maxRow = [labels.maxScore, ""];
  for (const column of gradebook.columns) {
    for (const [index, problem] of column.problems.entries()) {
      contextRow.push(index === 0 ? column.contextTitle : "");
      problemRow.push(labels.problem(problem.ordinal));
      maxRow.push(String(problem.maxScore));
    }
  }
  contextRow.push(labels.total);
  problemRow.push("");
  maxRow.push(String(gradebook.maxTotal));

  const lines = [contextRow, problemRow, maxRow].map((r) => r.map(csvEscape).join(","));
  for (const row of gradebook.rows) {
    const cells = gradebook.columns.flatMap((column) =>
      column.problems.map(
        (p) => row.cells[`${column.contextType}:${column.contextId}:${p.problemId}`] ?? "",
      ),
    );
    lines.push([row.name, row.username ?? "", ...cells, row.total].map(csvEscape).join(","));
  }
  return lines.join("\n");
}
