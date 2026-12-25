export type ChangedLine = { file: string; line: number; text: string };
export type TestChanges = {
  removedTests: (ChangedLine & { name: string })[];
  addedTests: number;
  marked: ChangedLine[];
  disabled: ChangedLine[];
};
export function changedLines(diff: string): { removed: ChangedLine[]; added: ChangedLine[] };
export function testName(line: string): string | null;
export function testChanges(diff: string): TestChanges;
export function changesSummary(changes: TestChanges): string;
