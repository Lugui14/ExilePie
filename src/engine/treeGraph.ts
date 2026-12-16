import type {
  NodeKind,
  PlayableClassInfo,
  RawTreeData,
  RawTreeNode,
  TreeEdge,
  TreeGraph,
  TreeNode,
} from './types';

/**
 * Cleans PoE 2 glossary stat markup:
 * e.g. "Excess Life Recovery from Regeneration is applied to [EnergyShield|Energy Shield]"
 * -> "Excess Life Recovery from Regeneration is applied to Energy Shield"
 */
export function cleanStatText(stat: string): string {
  return stat
    .replace(/\[[^\]|]+\|([^\]]+)\]/g, '$1')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyNode(raw: RawTreeNode): NodeKind {
  if (raw.classStartIndex && raw.classStartIndex.length > 0) return 'classStart';
  if (raw.isAscendancyStart) return 'ascendancyStart';
  if (raw.ascendancyId) {
    return raw.isNotable ? 'ascendancyNotable' : 'ascendancySmall';
  }
  if (raw.isKeystone) return 'keystone';
  if (raw.isNotable) return 'notable';
  if (raw.isJewelSocket) return 'jewel';
  if (raw.isGenericAttribute) return 'attribute';
  return 'small';
}

function parseAttributeBonusFromStats(stats: string[]): {
  str: number;
  dex: number;
  int: number;
} {
  let str = 0;
  let dex = 0;
  let int = 0;
  for (const line of stats) {
    const allMatch = line.match(/\+(\d+) to all Attributes/i);
    if (allMatch) {
      const val = Number(allMatch[1]);
      str += val;
      dex += val;
      int += val;
      continue;
    }
    const strMatch = line.match(/\+(\d+) to Strength/i);
    if (strMatch) str += Number(strMatch[1]);
    const dexMatch = line.match(/\+(\d+) to Dexterity/i);
    if (dexMatch) dex += Number(dexMatch[1]);
    const intMatch = line.match(/\+(\d+) to Intelligence/i);
    if (intMatch) int += Number(intMatch[1]);
  }
  return { str, dex, int };
}

/**
 * Parses official Grinding Gear Games `data.json` (from grindinggear/poe2-skilltree-export)
 * into a fast, normalized TreeGraph suitable for canvas rendering and graph pathfinding.
 */
export function buildTreeGraph(raw: RawTreeData): TreeGraph {
  const nodes = new Map<string, TreeNode>();
  const mainAdjacency = new Map<string, string[]>();
  const fullAdjacency = new Map<string, string[]>();
  const edges: TreeEdge[] = [];

  // 1. Parse all valid positioned nodes (skip synthetic "root")
  for (const [key, rawNode] of Object.entries(raw.nodes)) {
    if (key === 'root' || rawNode.x === undefined || rawNode.y === undefined) {
      continue;
    }

    const rawStats = rawNode.stats ?? [];
    const cleanedStats = rawStats
      .flatMap((s) => s.split('\n'))
      .map(cleanStatText)
      .filter(Boolean);

    const statAttrs = parseAttributeBonusFromStats(cleanedStats);
    const kind = classifyNode(rawNode);

    const node: TreeNode = {
      id: key,
      slug: rawNode.id ?? key,
      name: rawNode.name?.trim() || (kind === 'attribute' ? 'Attribute' : `Node ${key}`),
      kind,
      x: rawNode.x,
      y: rawNode.y,
      stats: cleanedStats,
      rawStats,
      flavourText: rawNode.flavourText?.join(' '),
      classStartIndices: rawNode.classStartIndex ?? [],
      ascendancyId: rawNode.ascendancyId,
      isGenericAttribute: Boolean(rawNode.isGenericAttribute),
      grantedStr: (rawNode.grantedStrength ?? 0) + statAttrs.str,
      grantedDex: (rawNode.grantedDexterity ?? 0) + statAttrs.dex,
      grantedInt: (rawNode.grantedIntelligence ?? 0) + statAttrs.int,
      hideConnection: Boolean(rawNode.hideConnection),
      out: rawNode.out ?? [],
      in: rawNode.in ?? [],
    };

    nodes.set(key, node);
    mainAdjacency.set(key, []);
    fullAdjacency.set(key, []);
  }

  // 2. Build undirected adjacency lists & deduplicated edge list
  const seenEdges = new Set<string>();
  const addLink = (aId: string, bId: string) => {
    const a = nodes.get(aId);
    const b = nodes.get(bId);
    if (!a || !b || aId === bId) return;

    const edgeKey = aId < bId ? `${aId}:${bId}` : `${bId}:${aId}`;
    if (seenEdges.has(edgeKey)) return;
    seenEdges.add(edgeKey);

    const isAscendancyEdge = Boolean(a.ascendancyId || b.ascendancyId);
    const linksClassStartToAscendancy =
      (a.kind === 'classStart' && Boolean(b.ascendancyId)) ||
      (b.kind === 'classStart' && Boolean(a.ascendancyId));

    // Full adjacency includes ascendancy connections
    fullAdjacency.get(aId)!.push(bId);
    fullAdjacency.get(bId)!.push(aId);

    // Main tree adjacency excludes ascendancy subtrees so shortest paths never teleport across ascendancy panels
    if (!isAscendancyEdge) {
      mainAdjacency.get(aId)!.push(bId);
      mainAdjacency.get(bId)!.push(aId);
    }

    // Do not draw huge cross-map connector lines from class starts to far-away ascendancy islands
    if (!linksClassStartToAscendancy && !a.hideConnection && !b.hideConnection) {
      edges.push({ from: aId, to: bId, isAscendancyEdge });
    }
  };

  for (const node of nodes.values()) {
    for (const target of node.out) {
      addLink(node.id, target);
    }
    for (const source of node.in) {
      addLink(source, node.id);
    }
  }

  // 3. Map playable classes & ascendancies to their exact start node IDs
  const classStartByIndex = new Map<number, string>();
  for (const node of nodes.values()) {
    for (const idx of node.classStartIndices) {
      classStartByIndex.set(idx, node.id);
    }
  }

  const classes: PlayableClassInfo[] = [];
  const classByName = new Map<string, PlayableClassInfo>();
  const ascendancyByName = new Map<string, { id: string; name: string; className: string }>();

  raw.classes.forEach((rawClass, index) => {
    const startNodeId = classStartByIndex.get(index);
    if (!startNodeId) return;

    const ascendancies = rawClass.ascendancies
      .filter((a): a is { id: string; name: string } => Boolean(a.name))
      .map((a) => ({ id: a.id, name: a.name }));

    const info: PlayableClassInfo = {
      index,
      name: rawClass.name,
      startNodeId,
      baseStr: rawClass.base_str,
      baseDex: rawClass.base_dex,
      baseInt: rawClass.base_int,
      ascendancies,
    };

    classes.push(info);
    classByName.set(info.name.toLowerCase(), info);

    for (const asc of ascendancies) {
      ascendancyByName.set(asc.name.toLowerCase(), {
        id: asc.id,
        name: asc.name,
        className: info.name,
      });
    }
  });

  // Compute main-tree bounds (excluding distant ascendancy islands if desired, keeping full bounds too)
  let minX = raw.min_x;
  let minY = raw.min_y;
  let maxX = raw.max_x;
  let maxY = raw.max_y;
  if (!Number.isFinite(minX)) {
    minX = Infinity;
    minY = Infinity;
    maxX = -Infinity;
    maxY = -Infinity;
    for (const n of nodes.values()) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x > maxX) maxX = n.x;
      if (n.y > maxY) maxY = n.y;
    }
  }

  return {
    nodes,
    edges,
    mainAdjacency,
    fullAdjacency,
    classes,
    classByName,
    ascendancyByName,
    bounds: { minX, minY, maxX, maxY },
  };
}

export function getClassInfo(graph: TreeGraph, className: string): PlayableClassInfo | undefined {
  return graph.classByName.get(className.trim().toLowerCase());
}

/**
 * Searches main-tree nodes by name or stat text.
 */
export function searchTreeNodes(graph: TreeGraph, query: string, limit = 25): TreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const scored: { node: TreeNode; score: number }[] = [];
  for (const node of graph.nodes.values()) {
    if (node.kind === 'classStart' || node.ascendancyId) continue;
    const nameLower = node.name.toLowerCase();
    const statsJoined = node.stats.join(' ').toLowerCase();

    let score = 0;
    if (nameLower === q) score += 100;
    else if (nameLower.startsWith(q)) score += 60;
    else if (nameLower.includes(q)) score += 35;

    if (statsJoined.includes(q)) score += 20;
    if (score === 0) continue;

    if (node.kind === 'keystone') score += 18;
    else if (node.kind === 'notable') score += 10;

    scored.push({ node, score });
  }

  scored.sort((a, b) => b.score - a.score || a.node.name.localeCompare(b.node.name));
  return scored.slice(0, limit).map((s) => s.node);
}

/**
 * Checks whether all allocated nodes form a single connected component anchored at `startNodeId`.
 */
export function getConnectedComponent(
  graph: TreeGraph,
  allocated: Set<string>,
  startNodeId: string
): Set<string> {
  const visited = new Set<string>();
  if (!allocated.has(startNodeId)) return visited;

  const queue: string[] = [startNodeId];
  visited.add(startNodeId);

  for (let head = 0; head < queue.length; head++) {
    const curr = queue[head];
    const neighbors = graph.mainAdjacency.get(curr) ?? [];
    for (const next of neighbors) {
      if (allocated.has(next) && !visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited;
}

/**
 * Returns nodes that would become disconnected if `candidateToRemove` were unallocated.
 */
export function getOrphanedIfRemoved(
  graph: TreeGraph,
  allocated: Set<string>,
  startNodeId: string,
  candidateToRemove: string
): string[] {
  if (candidateToRemove === startNodeId) return [];
  const nextSet = new Set(allocated);
  nextSet.delete(candidateToRemove);
  const stillConnected = getConnectedComponent(graph, nextSet, startNodeId);

  const orphaned: string[] = [];
  for (const id of nextSet) {
    if (!stillConnected.has(id)) {
      orphaned.push(id);
    }
  }
  return orphaned;
}
