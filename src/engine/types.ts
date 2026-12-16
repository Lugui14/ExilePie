export interface RawAscendancy {
  id: string;
  name: string | null;
  flavourText?: string;
}

export interface RawTreeClass {
  name: string;
  base_str: number;
  base_dex: number;
  base_int: number;
  ascendancies: RawAscendancy[];
  overridePairs?: Record<string, number>;
}

export interface RawConnection {
  to: string;
  orbit?: number;
  orbitX?: number;
  orbitY?: number;
}

export interface RawTreeNode {
  id?: string | null;
  skill?: number;
  name?: string;
  icon?: string;
  stats?: string[];
  flavourText?: string[];
  group?: number;
  orbit?: number;
  orbitIndex?: number;
  x?: number;
  y?: number;
  out?: string[];
  in?: string[];
  connections?: RawConnection[];
  classStartIndex?: number[];
  ascendancyId?: string;
  isNotable?: boolean;
  isKeystone?: boolean;
  isJewelSocket?: boolean;
  isAscendancyStart?: boolean;
  isGenericAttribute?: boolean;
  isMastery?: boolean;
  hideConnection?: boolean;
  grantedStrength?: number;
  grantedDexterity?: number;
  grantedIntelligence?: number;
  grantedPassivePoints?: number;
  weaponPassivePointsGranted?: number;
  isFree?: boolean;
}

export interface RawTreeData {
  tree?: string;
  classes: RawTreeClass[];
  groups: Record<string, { x: number; y: number; orbits: number[]; nodes: string[] }>;
  nodes: Record<string, RawTreeNode>;
  min_x: number;
  min_y: number;
  max_x: number;
  max_y: number;
}

export type NodeKind =
  | 'classStart'
  | 'keystone'
  | 'notable'
  | 'jewel'
  | 'attribute'
  | 'ascendancyStart'
  | 'ascendancyNotable'
  | 'ascendancySmall'
  | 'small';

export interface TreeNode {
  id: string;
  slug: string;
  name: string;
  kind: NodeKind;
  x: number;
  y: number;
  stats: string[];
  rawStats: string[];
  flavourText?: string;
  classStartIndices: number[];
  ascendancyId?: string;
  isGenericAttribute: boolean;
  grantedStr: number;
  grantedDex: number;
  grantedInt: number;
  hideConnection: boolean;
  out: string[];
  in: string[];
}

export interface TreeEdge {
  from: string;
  to: string;
  isAscendancyEdge: boolean;
}

export interface PlayableClassInfo {
  index: number;
  name: string;
  startNodeId: string;
  baseStr: number;
  baseDex: number;
  baseInt: number;
  ascendancies: { id: string; name: string }[];
}

export interface TreeGraph {
  nodes: Map<string, TreeNode>;
  edges: TreeEdge[];
  /** Main-tree undirected adjacency (excludes ascendancy subtrees) */
  mainAdjacency: Map<string, string[]>;
  /** Full undirected adjacency including ascendancy subtrees */
  fullAdjacency: Map<string, string[]>;
  classes: PlayableClassInfo[];
  classByName: Map<string, PlayableClassInfo>;
  ascendancyByName: Map<string, { id: string; name: string; className: string }>;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export type AttributeType = 'str' | 'dex' | 'int';

export interface SkillGemSetup {
  id: string;
  name: string;
  category: 'active' | 'spirit' | 'meta';
  unlockLevel: number;
  tier: number;
  primaryAttribute: AttributeType | 'hybrid';
  requiredStr: number;
  requiredDex: number;
  requiredInt: number;
  weaponRequirement?: string;
  supports: {
    name: string;
    unlockLevel: number;
    attribute: AttributeType;
    reason: string;
  }[];
  role: string;
}

export interface BuildMilestone {
  name: string;
  levelRange: string;
  targetNotables: string[];
  tip: string;
}

export type BuildSourceType =
  | 'curated'
  | 'pob2'
  | 'pobbin'
  | 'poe2-build'
  | 'maxroll'
  | 'mobalytics';

export interface BuildArchetype {
  id: string;
  name: string;
  author: string;
  source: BuildSourceType;
  sourceUrl?: string;
  patch?: string;
  className: string;
  ascendancyName: string;
  difficulty: 'Beginner Friendly' | 'Intermediate' | 'Advanced';
  playstyleTags: string[];
  summary: string;
  /** Official PoE 2 node IDs from grindinggear/poe2-skilltree-export */
  targetNodes: string[];
  /** Key landmark node IDs (Keystones & core Notables) */
  coreNodeIds: string[];
  milestones: BuildMilestone[];
  skills: SkillGemSetup[];
  statPriorities: string[];
}

export interface CharacterState {
  name: string;
  className: string;
  ascendancyName?: string;
  level: number;
  zone?: string;
  allocatedNodes: string[];
  ownedSkills: string[];
}

export interface PathStep {
  order: number;
  nodeId: string;
  nodeName: string;
  kind: NodeKind;
  stats: string[];
  recommendedAttribute?: AttributeType;
  milestoneTag?: string;
}

export interface AttributePlan {
  currentStr: number;
  currentDex: number;
  currentInt: number;
  requiredStr: number;
  requiredDex: number;
  requiredInt: number;
  genericNodesAvailable: number;
  recommendedAllocations: Record<string, AttributeType>;
  deficit: { str: number; dex: number; int: number };
}

export interface SkillProgressionEvaluation {
  readyNow: SkillGemSetup[];
  upcoming: SkillGemSetup[];
  duplicateSupportConflicts: { supportName: string; skills: string[] }[];
  missingSkillsCount: number;
  skillReadinessScore: number;
}

export interface BuildEvaluation {
  build: BuildArchetype;
  /** Overall 0-100 compatibility & efficiency score */
  overallScore: number;
  sameClass: boolean;
  sameStartCluster: boolean;
  /** Number of currently allocated nodes that already match this build */
  sharedNodeCount: number;
  /** Currently allocated nodes that aren't in the target build */
  respecNodeIds: string[];
  /** Estimated gold needed to respec off-plan nodes at current character level */
  estimatedRespecGold: number;
  /** Ordered optimal path of remaining nodes to reach the build */
  optimalPath: PathStep[];
  /** Total additional passive points required from current state */
  pointsNeeded: number;
  /** How many core notables/keystones are already allocated */
  coreNodesReached: number;
  coreNodesTotal: number;
  /** Next immediate notable/keystone and how many points away */
  nextCoreTarget?: {
    nodeId: string;
    name: string;
    distance: number;
    path: string[];
  };
  attributePlan: AttributePlan;
  skillEvaluation: SkillProgressionEvaluation;
}

export interface NotableRecommendation {
  node: TreeNode;
  distance: number;
  path: string[];
  relevanceScore: number;
  efficiencyScore: number;
  matchedKeywords: string[];
}
