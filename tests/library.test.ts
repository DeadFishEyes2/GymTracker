import { describe, expect, it } from 'vitest';
import defaultTree from '../backend/defaultTree.json';
import { missingDefaults } from '../frontend/src/data';
import type { Bootstrap, TreeNode } from '../frontend/src/types';

const all = (defaultTree as Omit<TreeNode, 'archived'>[]).map((n) => ({ ...n, archived: false }));
const boot = (tree: TreeNode[]): Bootstrap => ({
  tree,
  treeVersion: 1,
  settings: { session_window_hours: 5, unit: 'kg', weight_step: 2.5, tree_version: 1 },
  currentSession: null,
  lastByExercise: {},
  serverTime: new Date().toISOString(),
});
const without = (...ids: string[]) => all.filter((n) => !ids.includes(n.node_id));

describe('missingDefaults (adding new built-in exercises to an existing Sheet)', () => {
  it('nothing to add when the Sheet has the whole list', () => {
    expect(missingDefaults(boot(all))).toEqual([]);
  });

  it('adds a missing category together with everything inside it, parents first', () => {
    const tree = all.filter((n) => n.node_id !== 'cat_core' && !n.node_id.startsWith('cat_core_') && !['cat_core', 'cat_core_abs', 'cat_core_lowerback'].includes(n.parent_id));
    const ids = missingDefaults(boot(tree)).map((n) => n.node_id);
    expect(ids[0]).toBe('cat_core');
    expect(ids).toContain('ex_crunch');
    expect(ids).toContain('ex_back_extension');
    expect(ids.indexOf('cat_core_abs')).toBeLessThan(ids.indexOf('ex_crunch'));
  });

  it('never touches what the Sheet already has, renamed or archived', () => {
    const tree = without('ex_single_arm_pushdown').map((n) =>
      n.node_id === 'ex_rope_pushdown' ? { ...n, label: 'Rope' } : n.node_id === 'ex_pushup' ? { ...n, archived: true } : n,
    );
    expect(missingDefaults(boot(tree)).map((n) => n.node_id)).toEqual(['ex_single_arm_pushdown']);
  });

  it('skips a button whose name is already used at the same level', () => {
    const tree = without('ex_single_arm_pushdown').concat({
      node_id: 'ex_mine', parent_id: 'cat_push_triceps_pushdown', label: 'single-arm PUSHDOWN', kind: 'exercise', sort: 99, archived: false,
    });
    expect(missingDefaults(boot(tree))).toEqual([]);
  });

  it('skips buttons whose category the Sheet no longer has as a category', () => {
    const tree = without('cat_pull_forearms', 'ex_wrist_curl', 'ex_reverse_wrist_curl', 'ex_reverse_curl', 'cat_pull');
    const ids = missingDefaults(boot(tree)).map((n) => n.node_id);
    // cat_pull itself is missing, so it is re-added first and its children can follow
    expect(ids[0]).toBe('cat_pull');
    const noParent = without('cat_pull_forearms', 'ex_wrist_curl').map((n) => (n.node_id === 'cat_pull' ? { ...n, kind: 'exercise' as const } : n));
    expect(missingDefaults(boot(noParent)).map((n) => n.node_id)).not.toContain('cat_pull_forearms');
  });
});
