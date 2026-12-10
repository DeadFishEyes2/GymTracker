/* eslint-disable @typescript-eslint/no-explicit-any */
export const BACKEND_FILES: string[];

export interface FakeSheet {
  name: string;
  data: any[][];
  writes: number;
  maxRows: number;
  getLastRow(): number;
  rows(): Record<string, any>[];
}

export class FakeSpreadsheet {
  getSheetByName(name: string): FakeSheet | null;
  toJSON(): unknown;
  static fromJSON(obj: unknown): FakeSpreadsheet;
}

export interface FakeBackend {
  ctx: any;
  ss: FakeSpreadsheet;
  props: Map<string, string>;
  logs: string[];
  lockState: { held: boolean; waits: number };
  sheet(name: string): FakeSheet;
  setNow(ms: number): void;
  setup(): { seeded: number; tokenCreated: boolean };
  get(params: Record<string, unknown>): any;
  post(body: unknown): any;
}

export function createBackend(opts?: { token?: string | null; spreadsheet?: FakeSpreadsheet; quiet?: boolean }): FakeBackend;
