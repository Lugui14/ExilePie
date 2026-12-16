import pako from 'pako';
import type {
  BuildArchetype,
  BuildEvaluation,
  BuildSourceType,
  SkillGemSetup,
  TreeGraph,
} from './types';
import { getClassInfo } from './treeGraph';
import { computeOptimalSteinerPath } from './pathfinder';

export interface ImportBuildResult {
  build: BuildArchetype;
  warnings: string[];
}

/**
 * Decodes URL-safe Base64 string into Uint8Array (works in both Browser and Node.js).
 */
function decodeBase64Url(input: string): Uint8Array {
  const normalized = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);

  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function extractXmlAttr(tag: string, attrName: string): string | undefined {
  const regex = new RegExp(`${attrName}\\s*=\\s*"([^"]*)"`, 'i');
  return tag.match(regex)?.[1];
}

/**
 * Parses a Path of Building 2 (PoB2) XML document (or Base64+Zlib share code)
 * into an ExilePie BuildArchetype ready for evaluation against the official passive tree.
 */
export function parsePob2ShareCode(
  rawCodeOrXml: string,
  graph: TreeGraph,
  meta?: { source?: BuildSourceType; sourceUrl?: string; fallbackName?: string }
): ImportBuildResult {
  const warnings: string[] = [];
  const trimmed = rawCodeOrXml.trim();
  let xml = trimmed;

  if (!trimmed.startsWith('<')) {
    try {
      const compressed = decodeBase64Url(trimmed);
      xml = pako.inflate(compressed, { to: 'string' });
    } catch (err) {
      throw new Error(
        `Invalid PoB2 share code (failed Base64/zlib decode): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  // Extract <Build ...> attributes
  const buildTagMatch = xml.match(/<Build\b[^>]*>/i);
  const buildTag = buildTagMatch?.[0] ?? '';
  const className = extractXmlAttr(buildTag, 'className') || 'Sorceress';
  const ascendancyName = extractXmlAttr(buildTag, 'ascendClassName') || 'Unascended';
  const levelStr = extractXmlAttr(buildTag, 'level');

  // Extract <Spec ... nodes="123,456,..."> from <Tree>
  const specTags = [...xml.matchAll(/<Spec\b[^>]*>/gi)].map((m) => m[0]);
  const activeSpecAttr = extractXmlAttr(xml.match(/<Tree\b[^>]*>/i)?.[0] ?? '', 'activeSpec');
  const activeIdx = activeSpecAttr ? Math.max(0, Number(activeSpecAttr) - 1) : 0;
  const chosenSpec = specTags[activeIdx] ?? specTags[0] ?? '';
  const nodesAttr = extractXmlAttr(chosenSpec, 'nodes') ?? '';
  const specTitle = extractXmlAttr(chosenSpec, 'title');

  const rawNodeIds = nodesAttr
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const validTargetNodes: string[] = [];
  const coreNodeIds: string[] = [];
  let unknownNodes = 0;

  for (const id of rawNodeIds) {
    const node = graph.nodes.get(id);
    if (!node) {
      unknownNodes += 1;
      continue;
    }
    if (node.ascendancyId) continue;
    validTargetNodes.push(id);
    if (node.kind === 'keystone' || node.kind === 'notable') {
      coreNodeIds.push(id);
    }
  }

  if (unknownNodes > 0) {
    warnings.push(
      `${unknownNodes} node ID(s) from the PoB2 export were not found in the current PoE 2 tree snapshot.`
    );
  }

  // Extract <Skill> blocks and their <Gem nameSpec="..." .../> children
  const skills: SkillGemSetup[] = [];
  const skillBlocks = [...xml.matchAll(/<Skill\b([^>]*)>([\s\S]*?)<\/Skill>/gi)];
  skillBlocks.forEach((match, idx) => {
    const skillAttrs = match[1];
    if (extractXmlAttr(skillAttrs, 'enabled') === 'false') return;

    const body = match[2];
    const gemTags = [...body.matchAll(/<Gem\b[^>]*>/gi)].map((m) => m[0]);
    const enabledGems = gemTags
      .filter((t) => extractXmlAttr(t, 'enabled') !== 'false')
      .map((t) => ({
        name: extractXmlAttr(t, 'nameSpec') || extractXmlAttr(t, 'skillId') || 'Unknown Gem',
        level: Number(extractXmlAttr(t, 'level') || 1),
      }));

    if (enabledGems.length === 0) return;
    const [primary, ...supports] = enabledGems;
    const isSpirit = /herald|archmage|cast on|blasphemy|grim feast|ghost dance|raging spirits|clarity|vitality/i.test(
      primary.name
    );

    skills.push({
      id: `pob-skill-${idx + 1}`,
      name: primary.name,
      category: isSpirit ? 'spirit' : 'active',
      unlockLevel: Math.min(65, Math.max(1, primary.level * 3)),
      tier: Math.max(1, Math.min(13, Math.ceil(primary.level / 2))),
      primaryAttribute: inferAttributeFromClass(className),
      requiredStr: 0,
      requiredDex: 0,
      requiredInt: 0,
      supports: supports.map((s) => ({
        name: s.name,
        unlockLevel: Math.min(65, Math.max(1, s.level * 2)),
        attribute: inferAttributeFromClass(className),
        reason: 'Imported from PoB2 build setup',
      })),
      role: idx === 0 ? 'Main Damage Skill' : isSpirit ? 'Persistent Spirit Buff' : 'Utility / Secondary',
    });
  });

  // Extract optional <Notes>
  const notesMatch = xml.match(/<Notes>([\s\S]*?)<\/Notes>/i);
  const notes = notesMatch?.[1]?.trim();

  const buildName =
    meta?.fallbackName ||
    specTitle ||
    `${ascendancyName !== 'Unascended' ? ascendancyName : className} (${skills[0]?.name ?? 'Imported PoB2'})`;

  const build: BuildArchetype = {
    id: `imported-pob2-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: buildName,
    author: meta?.source === 'pobbin' ? 'pobb.in Community' : 'Path of Building 2',
    source: meta?.source ?? 'pob2',
    sourceUrl: meta?.sourceUrl,
    className,
    ascendancyName,
    difficulty: 'Intermediate',
    playstyleTags: [className, ascendancyName, levelStr ? `Lvl ${levelStr}` : 'Imported'].filter(
      Boolean
    ),
    summary:
      notes?.slice(0, 220) ||
      `Imported online build with ${validTargetNodes.length} passive nodes and ${skills.length} skill setups.`,
    targetNodes: validTargetNodes,
    coreNodeIds,
    milestones: [],
    skills,
    statPriorities: inferStatKeywords(graph, coreNodeIds),
  };

  return { build, warnings };
}

/**
 * Parses official Grinding Gear Games `.build` JSON files
 * (used by Maxroll, Mobalytics, and PoE 2's native BuildPlanner folder).
 */
export function parsePoe2BuildJson(
  jsonText: string,
  graph: TreeGraph,
  meta?: { source?: BuildSourceType; sourceUrl?: string }
): ImportBuildResult {
  const warnings: string[] = [];
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonText) as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `Invalid .build JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'Imported PoE 2 Build';
  const author = typeof parsed.author === 'string' && parsed.author.trim() ? parsed.author.trim() : 'Community Guide';
  const link = typeof parsed.link === 'string' ? parsed.link : meta?.sourceUrl;
  const description = typeof parsed.description === 'string' ? parsed.description : '';
  const rawAsc = typeof parsed.ascendancy === 'string' ? parsed.ascendancy.trim() : '';

  // Infer class from ascendancy name or explicit `class` field
  let className = typeof parsed.class === 'string' ? parsed.class : '';
  let ascendancyName = rawAsc || 'Unascended';
  if (!className && rawAsc) {
    const ascInfo = graph.ascendancyByName.get(rawAsc.toLowerCase());
    if (ascInfo) {
      className = ascInfo.className;
      ascendancyName = ascInfo.name;
    }
  }

  const rawPassives = Array.isArray(parsed.passives) ? parsed.passives : [];
  const targetNodes: string[] = [];
  const coreNodeIds: string[] = [];
  let unknownNodes = 0;

  for (const entry of rawPassives) {
    const id =
      typeof entry === 'string' || typeof entry === 'number'
        ? String(entry)
        : entry && typeof entry === 'object' && 'id' in entry
          ? String((entry as { id: string | number }).id)
          : '';
    if (!id) continue;

    const node = graph.nodes.get(id);
    if (!node) {
      unknownNodes += 1;
      continue;
    }
    if (node.ascendancyId) continue;
    targetNodes.push(id);
    if (node.kind === 'keystone' || node.kind === 'notable') {
      coreNodeIds.push(id);
    }
  }

  // If class still unknown, infer from the closest class start node to the passive cluster
  if (!className) {
    className = inferClassFromNodes(graph, targetNodes);
  }

  if (unknownNodes > 0) {
    warnings.push(`${unknownNodes} passive ID(s) in the .build file were not found in the tree.`);
  }

  // If the .build file only listed key notables/keystones (disconnected), auto-connect them
  const classInfo = getClassInfo(graph, className);
  let resolvedNodes = targetNodes;
  if (classInfo && targetNodes.length > 0 && targetNodes.length <= 20) {
    const steps = computeOptimalSteinerPath(
      graph,
      [classInfo.startNodeId],
      classInfo.startNodeId,
      targetNodes
    );
    if (steps.length > targetNodes.length) {
      resolvedNodes = [classInfo.startNodeId, ...steps.map((s) => s.nodeId)];
      warnings.push(
        `Auto-connected sparse notable list into a full ${resolvedNodes.length}-node path from ${className} start.`
      );
    }
  }

  const rawSkills = Array.isArray(parsed.skills) ? parsed.skills : [];
  const skills: SkillGemSetup[] = rawSkills
    .map((entry, idx): SkillGemSetup | null => {
      if (typeof entry === 'string') {
        return {
          id: `json-skill-${idx}`,
          name: entry,
          category: 'active',
          unlockLevel: 1,
          tier: 1,
          primaryAttribute: inferAttributeFromClass(className),
          requiredStr: 0,
          requiredDex: 0,
          requiredInt: 0,
          supports: [],
          role: idx === 0 ? 'Primary Skill' : 'Secondary Skill',
        };
      }
      if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const skillName = String(obj.name ?? obj.id ?? `Skill ${idx + 1}`);
        const supportsRaw = Array.isArray(obj.supports) ? obj.supports : [];
        return {
          id: `json-skill-${idx}`,
          name: skillName,
          category: obj.category === 'spirit' ? 'spirit' : 'active',
          unlockLevel: Number(obj.unlockLevel ?? 1),
          tier: Number(obj.tier ?? 1),
          primaryAttribute: inferAttributeFromClass(className),
          requiredStr: Number(obj.requiredStr ?? 0),
          requiredDex: Number(obj.requiredDex ?? 0),
          requiredInt: Number(obj.requiredInt ?? 0),
          supports: supportsRaw.map((sup) => ({
            name: typeof sup === 'string' ? sup : String((sup as { name?: string }).name ?? sup),
            unlockLevel: 1,
            attribute: inferAttributeFromClass(className),
            reason: 'From .build guide',
          })),
          role: String(obj.role ?? (idx === 0 ? 'Primary Skill' : 'Support / Utility')),
        };
      }
      return null;
    })
    .filter((s): s is SkillGemSetup => s !== null);

  const inferredSource: BuildSourceType =
    meta?.source ??
    (link?.includes('maxroll')
      ? 'maxroll'
      : link?.includes('mobalytics')
        ? 'mobalytics'
        : 'poe2-build');

  const build: BuildArchetype = {
    id: `imported-json-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    author,
    source: inferredSource,
    sourceUrl: link,
    className,
    ascendancyName,
    difficulty: 'Intermediate',
    playstyleTags: [className, ascendancyName, inferredSource].filter(Boolean),
    summary:
      description ||
      `Imported PoE 2 .build file with ${resolvedNodes.length} passive nodes and ${skills.length} skills.`,
    targetNodes: resolvedNodes,
    coreNodeIds,
    milestones: [],
    skills,
    statPriorities: inferStatKeywords(graph, coreNodeIds),
  };

  return { build, warnings };
}

/**
 * Converts a pobb.in URL into its raw PoB share code endpoint.
 */
export function resolveOnlineBuildUrl(inputUrl: string): {
  fetchUrl: string;
  source: BuildSourceType;
  displayUrl: string;
} | null {
  const trimmed = inputUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;

  // pobb.in/<id> -> https://pobb.in/<id>/raw
  const pobbinMatch = trimmed.match(/^https?:\/\/(?:www\.)?pobb\.in\/([A-Za-z0-9_-]+)/i);
  if (pobbinMatch) {
    return {
      fetchUrl: `https://pobb.in/${pobbinMatch[1]}/raw`,
      source: 'pobbin',
      displayUrl: `https://pobb.in/${pobbinMatch[1]}`,
    };
  }

  // Raw JSON or Pastebin/GitHub raw URLs (e.g. .build files hosted online)
  return {
    fetchUrl: trimmed,
    source: trimmed.includes('maxroll')
      ? 'maxroll'
      : trimmed.includes('mobalytics')
        ? 'mobalytics'
        : 'poe2-build',
    displayUrl: trimmed,
  };
}

/**
 * Auto-detects format (PoE 2 `.build` JSON vs PoB2 XML/Base64 share code) and imports it.
 */
export function parseAnyOnlineBuildPayload(
  payload: string,
  graph: TreeGraph,
  meta?: { source?: BuildSourceType; sourceUrl?: string; fallbackName?: string }
): ImportBuildResult {
  const trimmed = payload.trim();
  if (trimmed.startsWith('{')) {
    return parsePoe2BuildJson(trimmed, graph, meta);
  }
  return parsePob2ShareCode(trimmed, graph, meta);
}

/**
 * Exports an ExilePie evaluation (including the optimal step-by-step passive path &
 * recommended +5 Attribute choices) to PoE 2's native `.build` JSON format!
 * Players can save this directly into `Documents/My Games/Path of Exile 2/BuildPlanner/`.
 */
export function exportEvaluationToPoe2BuildJson(evaluation: BuildEvaluation): string {
  const { build, optimalPath } = evaluation;
  const passives = optimalPath.map((step) => {
    const attrNote = step.recommendedAttribute
      ? ` — Pick +5 ${step.recommendedAttribute.toUpperCase()}`
      : '';
    const milestoneNote = step.milestoneTag ? ` [${step.milestoneTag}]` : '';
    return {
      id: step.nodeId,
      note: `Step ${step.order}${attrNote}${milestoneNote}`,
    };
  });

  const doc = {
    name: `${build.name} (ExilePie Optimal Path)`,
    author: `${build.author} via ExilePie`,
    link: build.sourceUrl ?? 'https://github.com/grindinggear/poe2-skilltree-export',
    description: `${build.summary}\nPoints remaining: ${evaluation.pointsNeeded} | Compatibility: ${evaluation.overallScore}/100`,
    ascendancy: build.ascendancyName,
    passives,
    skills: build.skills.map((s) => ({
      name: s.name,
      category: s.category,
      supports: s.supports.map((sup) => sup.name),
    })),
    inventory_slots: [],
  };

  return JSON.stringify(doc, null, 2);
}

function inferAttributeFromClass(className: string): 'str' | 'dex' | 'int' {
  const lower = className.toLowerCase();
  if (lower.includes('witch') || lower.includes('sorc')) return 'int';
  if (lower.includes('ranger') || lower.includes('hunt') || lower.includes('monk') || lower.includes('shadow')) {
    return 'dex';
  }
  return 'str';
}

function inferClassFromNodes(graph: TreeGraph, nodeIds: string[]): string {
  if (nodeIds.length === 0) return 'Sorceress';
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (const id of nodeIds) {
    const n = graph.nodes.get(id);
    if (n) {
      sumX += n.x;
      sumY += n.y;
      count += 1;
    }
  }
  if (count === 0) return 'Sorceress';
  const cx = sumX / count;
  const cy = sumY / count;

  let closest = 'Sorceress';
  let bestDist = Infinity;
  for (const cls of graph.classes) {
    const start = graph.nodes.get(cls.startNodeId);
    if (!start) continue;
    const d = Math.hypot(start.x - cx, start.y - cy);
    if (d < bestDist) {
      bestDist = d;
      closest = cls.name;
    }
  }
  return closest;
}

function inferStatKeywords(graph: TreeGraph, coreNodeIds: string[]): string[] {
  const candidates = [
    'Lightning',
    'Cold',
    'Fire',
    'Chaos',
    'Physical',
    'Spell',
    'Attack',
    'Projectile',
    'Minion',
    'Energy Shield',
    'Mana',
    'Evasion',
    'Armour',
    'Critical',
    'Melee',
    'Bow',
    'Crossbow',
    'Stun',
  ];
  const counts = new Map<string, number>();
  for (const id of coreNodeIds) {
    const node = graph.nodes.get(id);
    if (!node) continue;
    const text = `${node.name} ${node.stats.join(' ')}`.toLowerCase();
    for (const kw of candidates) {
      if (text.includes(kw.toLowerCase())) {
        counts.set(kw, (counts.get(kw) ?? 0) + 1);
      }
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([kw]) => kw);
}
