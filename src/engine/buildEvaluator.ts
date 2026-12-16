import type {
  BuildArchetype,
  BuildEvaluation,
  CharacterState,
  SkillProgressionEvaluation,
  TreeGraph,
} from './types';
import { getClassInfo } from './treeGraph';
import {
  computeOptimalSteinerPath,
  estimateRespecGold,
  findShortestPath,
  solveAttributeNodes,
} from './pathfinder';

/**
 * Evaluates a build's active/spirit/support skill gem progression against the player's current level
 * and validates PoE 2's unique support gem rule (each support gem can only be socketed once).
 */
export function evaluateSkillProgression(
  build: BuildArchetype,
  character: CharacterState
): SkillProgressionEvaluation {
  const readyNow = build.skills.filter((s) => s.unlockLevel <= character.level);
  const upcoming = build.skills
    .filter((s) => s.unlockLevel > character.level)
    .sort((a, b) => a.unlockLevel - b.unlockLevel);

  // Check PoE 2's one-copy-per-support-gem constraint across all skill setups
  const supportUsage = new Map<string, string[]>();
  for (const skill of build.skills) {
    for (const sup of skill.supports) {
      const key = sup.name.trim();
      const list = supportUsage.get(key) ?? [];
      if (!list.includes(skill.name)) list.push(skill.name);
      supportUsage.set(key, list);
    }
  }

  const duplicateSupportConflicts: { supportName: string; skills: string[] }[] = [];
  for (const [supportName, skills] of supportUsage.entries()) {
    if (skills.length > 1) {
      duplicateSupportConflicts.push({ supportName, skills });
    }
  }

  const ownedLower = new Set(character.ownedSkills.map((s) => s.toLowerCase()));
  const missingReady = readyNow.filter((s) => !ownedLower.has(s.name.toLowerCase()));
  const skillReadinessScore =
    readyNow.length === 0
      ? 100
      : Math.round(((readyNow.length - missingReady.length) / readyNow.length) * 100);

  return {
    readyNow,
    upcoming,
    duplicateSupportConflicts,
    missingSkillsCount: missingReady.length,
    skillReadinessScore,
  };
}

/**
 * Evaluates how compatible and optimal a known build (curated or imported online) is
 * for the player's current character state, returning:
 * - compatibility score (0-100)
 * - shared nodes vs off-plan respec nodes + estimated gold respec cost
 * - step-by-step optimal passive path (with automatic +5 attribute recommendations)
 * - skill & support gem progression evaluation
 */
export function evaluateBuildForCharacter(
  graph: TreeGraph,
  build: BuildArchetype,
  character: CharacterState
): BuildEvaluation {
  const charClass = getClassInfo(graph, character.className);
  const buildClass = getClassInfo(graph, build.className);

  const startNodeId = charClass?.startNodeId ?? buildClass?.startNodeId ?? '54447';
  const sameClass =
    character.className.trim().toLowerCase() === build.className.trim().toLowerCase();
  const sameStartCluster = Boolean(
    charClass && buildClass && charClass.startNodeId === buildClass.startNodeId
  );

  // Filter allocated & target nodes to valid main-tree nodes
  const allocatedSet = new Set<string>([startNodeId]);
  for (const id of character.allocatedNodes) {
    const n = graph.nodes.get(id);
    if (n && !n.ascendancyId) allocatedSet.add(id);
  }

  const targetSet = new Set<string>();
  for (const id of build.targetNodes) {
    const n = graph.nodes.get(id);
    if (n && !n.ascendancyId && n.kind !== 'classStart') {
      targetSet.add(id);
    }
  }

  // Overlap & respec candidates (never count classStart as respec)
  let sharedNodeCount = 0;
  const respecNodeIds: string[] = [];
  for (const id of allocatedSet) {
    const node = graph.nodes.get(id);
    if (!node || node.kind === 'classStart') continue;
    if (targetSet.has(id)) {
      sharedNodeCount += 1;
    } else {
      respecNodeIds.push(id);
    }
  }

  // Build milestone tags map so steps carry context (e.g., "Act 1", "Core Keystone")
  const milestoneByNode = new Map<string, string>();
  for (const m of build.milestones) {
    for (const notableName of m.targetNotables) {
      const lower = notableName.toLowerCase();
      for (const id of targetSet) {
        const node = graph.nodes.get(id);
        if (node && node.name.toLowerCase() === lower) {
          milestoneByNode.set(id, `${m.name} (${m.levelRange})`);
        }
      }
    }
  }

  // Compute optimal ordered path from the player's current allocated tree to cover all build targets
  const optimalPath = computeOptimalSteinerPath(
    graph,
    allocatedSet,
    startNodeId,
    Array.from(targetSet),
    milestoneByNode
  );

  // Solve PoE 2 generic +5 attribute travel nodes along current + planned path
  const attributePlan = solveAttributeNodes(
    graph,
    character.className,
    allocatedSet,
    optimalPath,
    build.skills
  );

  // Attach recommended Str/Dex/Int directly onto each generic attribute step in the path
  for (const step of optimalPath) {
    const rec = attributePlan.recommendedAllocations[step.nodeId];
    if (rec) {
      step.recommendedAttribute = rec;
    }
  }

  // Evaluate core landmark progress (Notables & Keystones)
  const validCoreIds = build.coreNodeIds.filter((id) => graph.nodes.has(id));
  const coreNodesReached = validCoreIds.filter((id) => allocatedSet.has(id)).length;

  let nextCoreTarget: BuildEvaluation['nextCoreTarget'];
  for (const coreId of validCoreIds) {
    if (allocatedSet.has(coreId)) continue;
    const path = findShortestPath(graph, allocatedSet, coreId);
    if (!path) continue;
    if (!nextCoreTarget || path.length < nextCoreTarget.distance) {
      const node = graph.nodes.get(coreId)!;
      nextCoreTarget = {
        nodeId: coreId,
        name: node.name,
        distance: path.length,
        path,
      };
    }
  }

  const skillEvaluation = evaluateSkillProgression(build, character);
  const estimatedRespecGold = estimateRespecGold(respecNodeIds.length, character.level);

  // Compute transparent 0-100 compatibility & efficiency score:
  // - Class affinity: up to 40 pts (same class = 40, shared start cluster = 26, other = 8)
  // - Overlap / low respec penalty: up to 30 pts
  // - Path compactness / reachability: up to 20 pts
  // - Attribute & skill feasibility: up to 10 pts
  const classScore = sameClass ? 40 : sameStartCluster ? 26 : 8;

  const nonStartAllocated = Math.max(0, allocatedSet.size - 1);
  const overlapRatio =
    nonStartAllocated === 0 ? 0.75 : sharedNodeCount / nonStartAllocated;
  const respecPenalty = Math.min(18, respecNodeIds.length * 1.4);
  const treeFitScore = Math.max(0, Math.min(30, overlapRatio * 30 - respecPenalty * 0.4));

  const targetCount = Math.max(1, targetSet.size);
  const efficiencyRatio = Math.max(0, 1 - optimalPath.length / (targetCount + 25));
  const reachScore = efficiencyRatio * 20;

  const attrDeficitTotal =
    attributePlan.deficit.str + attributePlan.deficit.dex + attributePlan.deficit.int;
  const attrScore = Math.max(0, 10 - attrDeficitTotal * 0.15);

  const overallScore = Math.max(
    1,
    Math.min(100, Math.round(classScore + treeFitScore + reachScore + attrScore))
  );

  return {
    build,
    overallScore,
    sameClass,
    sameStartCluster,
    sharedNodeCount,
    respecNodeIds,
    estimatedRespecGold,
    optimalPath,
    pointsNeeded: optimalPath.length,
    coreNodesReached,
    coreNodesTotal: validCoreIds.length,
    nextCoreTarget,
    attributePlan,
    skillEvaluation,
  };
}

/**
 * Evaluates and ranks a list of known builds (curated + imported online builds)
 * from most compatible/optimal to least for the player's current character.
 */
export function rankBuildsForCharacter(
  graph: TreeGraph,
  builds: BuildArchetype[],
  character: CharacterState
): BuildEvaluation[] {
  return builds
    .map((build) => evaluateBuildForCharacter(graph, build, character))
    .sort((a, b) => {
      if (b.overallScore !== a.overallScore) return b.overallScore - a.overallScore;
      if (a.respecNodeIds.length !== b.respecNodeIds.length) {
        return a.respecNodeIds.length - b.respecNodeIds.length;
      }
      return a.pointsNeeded - b.pointsNeeded;
    });
}
