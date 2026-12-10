export interface DesignTokenViolation {
  line: number;
  message: string;
}

export function checkDesignTokens(source: string): DesignTokenViolation[];

export function scanDesignTokens(root: string): (DesignTokenViolation & { file: string })[];
