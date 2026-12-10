import type { TreeNode } from './types';

export interface TreeIndex {
  byId: Map<string, TreeNode>;
  children: Map<string, TreeNode[]>;
}

const ROOT = '';

/** Index the visible (non-archived) tree. Archiving a category hides its whole subtree. */
export function indexTree(nodes: TreeNode[]): TreeIndex {
  const byId = new Map(nodes.map((n) => [n.node_id, n]));
  const children = new Map<string, TreeNode[]>();
  for (const n of nodes) {
    if (n.archived) continue;
    const parent = n.parent_id && byId.has(n.parent_id) ? n.parent_id : ROOT;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(n);
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label));
  }
  return { byId, children };
}

export function childrenOf(ix: TreeIndex, id: string = ROOT): TreeNode[] {
  return ix.children.get(id) ?? [];
}

/** Ancestors from the top level down, not including the node itself. */
export function ancestors(ix: TreeIndex, id: string): TreeNode[] {
  const out: TreeNode[] = [];
  const seen = new Set<string>();
  let cur = ix.byId.get(ix.byId.get(id)?.parent_id ?? '');
  while (cur && !seen.has(cur.node_id)) {
    seen.add(cur.node_id);
    out.unshift(cur);
    cur = ix.byId.get(cur.parent_id);
  }
  return out;
}

/** Visible = exists, not archived, and no archived ancestor. */
export function isVisible(ix: TreeIndex, id: string): boolean {
  const n = ix.byId.get(id);
  if (!n || n.archived) return false;
  return ancestors(ix, id).every((a) => !a.archived);
}
