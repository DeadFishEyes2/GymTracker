export type NodeKind = 'category' | 'exercise';

export interface TreeNode {
  node_id: string;
  parent_id: string;
  label: string;
  kind: NodeKind;
  sort: number;
  archived: boolean;
}

export interface Settings {
  session_window_hours: number;
  unit: 'kg';
  weight_step: number;
  tree_version: number;
}

export interface LogRow {
  log_id: string;
  logged_at_utc: string;
  date: string;
  time: string;
  session_id: string;
  exercise_id: string;
  exercise_name: string;
  path: string;
  weight_kg: number;
  reps: number;
  set_no: number;
}

export interface LastSet {
  log_id: string;
  weight_kg: number;
  reps: number;
  set_no: number;
  logged_at_utc: string;
}

export interface CurrentSession {
  id: string;
  start: string;
  sets: number;
  logs: LogRow[];
}

export interface Bootstrap {
  tree: TreeNode[];
  treeVersion: number;
  settings: Settings;
  currentSession: CurrentSession | null;
  lastByExercise: Record<string, { session_id: string; date: string; sets: LastSet[] }>;
  serverTime: string;
  /** Backend features: 2 = editLog accepts exercise_id. Missing on older deployments. */
  apiVersion?: number;
}
