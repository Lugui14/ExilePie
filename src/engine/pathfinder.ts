import type {
  AttributePlan,
  AttributeType,
  NotableRecommendation,
  PathStep,
  SkillGemSetup,
  TreeGraph,
  TreeNode,
} from './types';
import { getClassInfo } from './treeGraph';

/**
 * Multi-source BFS on the main passive tree.
 * Returns the shortest path (excluding the already-allocated starting anchor)
 * from the closest node in `sources` to `targetNodeId`.
 */
export function findShortestPath(
  graph: TreeGraph,
  sources: Iterable<string>,
  targetNodeId: string,
  blockedNodes?: Set<string>
): string[] | null {
  if (!graph.nodes.has(targetNodeId)) return null;

  const sourceSet = new Set<string>();
  const visited = new Set<string>();
  const parent = new Map<string, string | null>();
  const queue: string[] = [];

  for (const s of sources) {
    if (!graph.nodes.has(s)) continue;
    if (s === targetNodeId) return [];
    sourceSet.add(s);
    visited.add(s);
    parent.set(s, null);
    queue.push(s);
  }

  for (let head = 0; head < queue.length; head++) {
    const curr = queue[head];
    const neighbors = graph.mainAdjacency.get(curr) ?? [];

    for (const next of neighbors) {
      if (visited.has(next)) continue;
      if (blockedNodes?.has(next) && next !== targetNodeId) continue;

      const nodeObj = graph.nodes.get(next);
      // Do not path through other classes' start nodes unless they are explicitly in sources
      if (nodeObj?.kind === 'classStart' && !sourceSet.has(next) && next !== targetNodeId) {
        continue;
      }

      visited.add(next);
      parent.set(next, curr);

      if (next === targetNodeId) {
        const path: string[] = [];
        let cursor: string | null = next;
        while (cursor !== null && !sourceSet.has(cursor)) {
          path.push(cursor);
          cursor = parent.get(cursor) ?? null;
        }
        path.reverse();
        return path;
      }

      queue.push(next);
    }
  }

  return null;
}

/**
 * Computes exact BFS distance map from a set of source nodes to all reachable main-tree nodes.
 */
export function computeDistanceField(
  graph: TreeGraph,
  sources: Iterable<string>,
  maxDistance = Infinity
): { dist: Map<string, number>; parent: Map<string, string | null>; sourceSet: Set<string> } {
  const sourceSet = new Set<string>();
  const dist = new Map<string, number>();
  const parent = new Map<string, string | null>();
  const queue: string[] = [];

  for (const s of sources) {
    if (!graph.nodes.has(s)) continue;
    sourceSet.add(s);
    dist.set(s, 0);
    parent.set(s, null);
    queue.push(s);
  }

  for (let head = 0; head < queue.length; head++) {
    const curr = queue[head];
    const currDist = dist.get(curr)!;
    if (currDist >= maxDistance) continue;

    const neighbors = graph.mainAdjacency.get(curr) ?? [];
    for (const next of neighbors) {
      if (dist.has(next)) continue;
      const nodeObj = graph.nodes.get(next);
      if (nodeObj?.kind === 'classStart' && !sourceSet.has(next)) continue;

      dist.set(next, currDist + 1);
      parent.set(next, curr);
      queue.push(next);
    }
  }

  return { dist, parent, sourceSet };
}

export function reconstructPath(
  targetId: string,
  parent: Map<string, string | null>,
  sourceSet: Set<string>
): string[] {
  const path: string[] = [];
  let curr: string | null = targetId;
  while (curr !== null && !sourceSet.has(curr)) {
    path.push(curr);
    curr = parent.get(curr) ?? null;
  }
  path.reverse();
  return path;
}

/**
 * Computes an optimal ordered passive allocation plan from the player's current tree
 * to cover all requested `targetNodeIds` (using an iterative Prim/Steiner frontier expansion).
 *
 * Every step in the returned path is guaranteed to connect directly to previously allocated nodes,
 * and prioritizes shorter hops / milestone notables first so the player gains power smoothly.
 */
export function computeOptimalSteinerPath(
  graph: TreeGraph,
  currentAllocated: Iterable<string>,
  startNodeId: string,
  targetNodeIds: string[],
  milestoneLabelByNode?: Map<string, string>
): PathStep[] {
  const frontier = new Set<string>([startNodeId]);
  for (const id of currentAllocated) {
    if (graph.nodes.has(id)) frontier.add(id);
  }

  // Filter targets to valid main-tree nodes not yet allocated
  const remainingTargets = new Set<string>();
  for (const id of targetNodeIds) {
    const node = graph.nodes.get(id);
    if (!node || node.ascendancyId || frontier.has(id)) continue;
    remainingTargets.add(id);
  }

  const orderedNodeIds: string[] = [];
  const added = new Set<string>(frontier);

  // Iteratively connect the nearest unallocated target (breaking ties in favor of notables/keystones)
  while (remainingTargets.size > 0) {
    const { dist, parent, sourceSet } = computeDistanceField(graph, frontier);

    let bestTarget: string | null = null;
    let bestScore = Infinity;

    for (const targetId of remainingTargets) {
      const d = dist.get(targetId);
      if (d === undefined) continue;
      const node = graph.nodes.get(targetId);
      // Slight priority bonus for keystones/notables at equal distance
      const tieBreaker =
        node?.kind === 'keystone' ? -0.35 : node?.kind === 'notable' ? -0.2 : 0;
      const score = d + tieBreaker;
      if (score < bestScore) {
        bestScore = score;
        bestTarget = targetId;
      }
    }

    if (!bestTarget) break;

    const segment = reconstructPath(bestTarget, parent, sourceSet);
    for (const stepId of segment) {
      if (!added.has(stepId)) {
        added.add(stepId);
        frontier.add(stepId);
        orderedNodeIds.push(stepId);
      }
      remainingTargets.delete(stepId);
    }
    remainingTargets.delete(bestTarget);
  }

  return orderedNodeIds.map((nodeId, idx) => {
    const node = graph.nodes.get(nodeId)!;
    return {
      order: idx + 1,
      nodeId,
      nodeName: node.name,
      kind: node.kind,
      stats: node.stats,
      milestoneTag: milestoneLabelByNode?.get(nodeId),
    };
  });
}

/**
 * Automatically assigns PoE 2's flexible "+5 to any Attribute" travel nodes along the
 * current + planned passive path so the character satisfies Skill & Support Gem attribute requirements.
 */
export function solveAttributeNodes(
  graph: TreeGraph,
  className: string,
  allocatedNodes: Iterable<string>,
  plannedSteps: PathStep[],
  skills: SkillGemSetup[]
): AttributePlan {
  const classInfo = getClassInfo(graph, className);
  let baseStr = classInfo?.baseStr ?? 10;
  let baseDex = classInfo?.baseDex ?? 10;
  let baseInt = classInfo?.baseInt ?? 10;

  const genericNodeIds: string[] = [];
  const seen = new Set<string>();

  const collectNode = (nodeId: string) => {
    if (seen.has(nodeId)) return;
    seen.add(nodeId);
    const node = graph.nodes.get(nodeId);
    if (!node) return;
    if (node.isGenericAttribute) {
      genericNodeIds.push(nodeId);
    } else {
      baseStr += node.grantedStr;
      baseDex += node.grantedDex;
      baseInt += node.grantedInt;
    }
  };

  for (const id of allocatedNodes) collectNode(id);
  for (const step of plannedSteps) collectNode(step.nodeId);

  // Required attributes = max single-skill requirement across active/spirit skills
  // + PoE 2's 5-attribute-per-support-gem rule (each equipped support adds +5 to its attribute requirement)
  let requiredStr = 0;
  let requiredDex = 0;
  let requiredInt = 0;
  let supportStr = 0;
  let supportDex = 0;
  let supportInt = 0;

  for (const skill of skills) {
    requiredStr = Math.max(requiredStr, skill.requiredStr);
    requiredDex = Math.max(requiredDex, skill.requiredDex);
    requiredInt = Math.max(requiredInt, skill.requiredInt);
    for (const sup of skill.supports) {
      if (sup.attribute === 'str') supportStr += 5;
      else if (sup.attribute === 'dex') supportDex += 5;
      else supportInt += 5;
    }
  }

  requiredStr = Math.max(requiredStr, supportStr);
  requiredDex = Math.max(requiredDex, supportDex);
  requiredInt = Math.max(requiredInt, supportInt);

  let str = baseStr;
  let dex = baseDex;
  let int = baseInt;
  const recommendedAllocations: Record<string, AttributeType> = {};

  // Greedily assign each +5 generic attribute travel node to the attribute with the largest deficit
  for (const nodeId of genericNodeIds) {
    const strDeficit = requiredStr - str;
    const dexDeficit = requiredDex - dex;
    const intDeficit = requiredInt - int;

    let pick: AttributeType;
    if (strDeficit > 0 || dexDeficit > 0 || intDeficit > 0) {
      if (strDeficit >= dexDeficit && strDeficit >= intDeficit) pick = 'str';
      else if (dexDeficit >= strDeficit && dexDeficit >= intDeficit) pick = 'dex';
      else pick = 'int';
    } else {
      // Once requirements are met, invest in the class's primary attribute
      if (requiredInt >= requiredDex && requiredInt >= requiredStr) pick = 'int';
      else if (requiredDex >= requiredStr) pick = 'dex';
      else pick = 'str';
    }

    recommendedAllocations[nodeId] = pick;
    if (pick === 'str') str += 5;
    else if (pick === 'dex') dex += 5;
    else int += 5;
  }

  return {
    currentStr: str,
    currentDex: dex,
    currentInt: int,
    requiredStr,
    requiredDex,
    requiredInt,
    genericNodesAvailable: genericNodeIds.length,
    recommendedAllocations,
    deficit: {
      str: Math.max(0, requiredStr - str),
      dex: Math.max(0, requiredDex - dex),
      int: Math.max(0, requiredInt - int),
    },
  };
}

/**
 * Estimates PoE 2 gold cost to respec passive nodes at a given character level.
 */
export function estimateRespecGold(nodeCount: number, characterLevel: number): number {
  if (nodeCount <= 0) return 0;
  const lvl = Math.max(1, Math.min(100, characterLevel));
  // Smooth approximation of PoE 2's per-node gold respec curve
  const costPerNode = Math.round(120 + Math.pow(lvl, 1.85) * 2.2);
  return nodeCount * costPerNode;
}

/**
 * Evaluates reachable Notables & Keystones near the player's current tree
 * ranked by stat relevance per passive point spent.
 */
export function findBestNextNotables(
  graph: TreeGraph,
  allocatedNodes: Iterable<string>,
  startNodeId: string,
  statKeywords: string[],
  maxDistance = 12,
  limit = 10
): NotableRecommendation[] {
  const sources = new Set<string>([startNodeId]);
  for (const id of allocatedNodes) {
    if (graph.nodes.has(id)) sources.add(id);
  }

  const normalizedKeywords = statKeywords
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);

  if (normalizedKeywords.length === 0) return [];

  const { dist, parent, sourceSet } = computeDistanceField(graph, sources, maxDistance);
  const results: NotableRecommendation[] = [];

  for (const [nodeId, d] of dist.entries()) {
    if (d === 0) continue;
    const node = graph.nodes.get(nodeId);
    if (!node || (node.kind !== 'notable' && node.kind !== 'keystone')) continue;

    const haystack = `${node.name} ${node.stats.join(' ')}`.toLowerCase();
    const matchedKeywords: string[] = [];
    let relevanceScore = 0;

    for (const kw of normalizedKeywords) {
      if (haystack.includes(kw)) {
        matchedKeywords.push(kw);
        relevanceScore += node.name.toLowerCase().includes(kw) ? 18 : 12;
      }
    }

    if (matchedKeywords.length === 0) continue;

    // Bonus for keystones or nodes with multiple matching lines
    if (node.kind === 'keystone') relevanceScore += 10;
    relevanceScore += Math.min(12, node.stats.length * 3);

    const efficiencyScore = Number(((relevanceScore / d) * 10).toFixed(1));
    results.push({
      node,
      distance: d,
      path: reconstructPath(nodeId, parent, sourceSet),
      relevanceScore,
      efficiencyScore,
      matchedKeywords,
    });
  }

  results.sort((a, b) => b.efficiencyScore - a.efficiencyScore || a.distance - b.distance);
  return results.slice(0, limit);
}

/**
 * Helper to generate a clean connected node list connecting a class start
 * through an ordered list of notable/keystone names (used for curated builds & tests).
 */
export function resolveBuildPathFromKeywords(
  graph: TreeGraph,
  className: string,
  targetNodeNames: string[]
): { targetNodes: string[]; coreNodeIds: string[] } {
  const classInfo = getClassInfo(graph, className);
  if (!classInfo) return { targetNodes: [], coreNodeIds: [] };

  const coreNodeIds: string[] = [];
  const lowerNames = targetNodeNames.map((n) => n.toLowerCase());

  for (const want of lowerNames) {
    let best: TreeNode | undefined;
    for (const node of graph.nodes.values()) {
      if (node.ascendancyId) continue;
      if (node.name.toLowerCase() === want) {
        best = node;
        break;
      }
    }
    if (!best) {
      // Fallback partial match on notables/keystones
      for (const node of graph.nodes.values()) {
        if (node.ascendancyId) continue;
        if (
          (node.kind === 'notable' || node.kind === 'keystone') &&
          node.name.toLowerCase().includes(want)
        ) {
          best = node;
          break;
        }
      }
    }
    if (best) coreNodeIds.push(best.id);
  }

  const steps = computeOptimalSteinerPath(
    graph,
    [classInfo.startNodeId],
    classInfo.startNodeId,
    coreNodeIds
  );

  return {
    targetNodes: [classInfo.startNodeId, ...steps.map((s) => s.nodeId)],
    coreNodeIds,
  };
}
