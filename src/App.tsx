import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Compass,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import type {
  BuildArchetype,
  CharacterState,
  RawTreeData,
  TreeGraph,
} from './engine/types';
import { buildTreeGraph, getClassInfo, getOrphanedIfRemoved } from './engine/treeGraph';
import { findBestNextNotables, findShortestPath } from './engine/pathfinder';
import { rankBuildsForCharacter } from './engine/buildEvaluator';
import { buildCuratedCatalog } from './engine/curatedBuilds';
import { exportEvaluationToPoe2BuildJson } from './engine/onlineBuildImporter';
import { parseClientLogLines } from './engine/clientLogParser';
import {
  isTauriRuntime,
  readClientLogTail,
  saveBuildPlannerFile,
  setOverlayMode,
} from './services/tauriBridge';
import { PassiveTreeCanvas } from './components/PassiveTreeCanvas';
import { ImportBuildModal } from './components/ImportBuildModal';
import { OverlayHud } from './components/OverlayHud';

type RightTab = 'path' | 'skills' | 'notables' | 'log';

const DEFAULT_CLIENT_LOG_PATH =
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt';

const SAMPLE_LOG_SNIPPET = `2026/12/16 18:10:12 123456 [INFO Client 9912] : You have entered Clearfell Encampment.
2026/12/16 18:24:45 123900 [INFO Client 9912] : NewExile (Sorceress) is now level 14
2026/12/16 18:27:02 124120 [INFO Client 9912] : You have entered The Red Vale.`;

export function App() {
  const [graph, setGraph] = useState<TreeGraph | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [character, setCharacter] = useState<CharacterState>({
    name: 'NewExile',
    className: 'Sorceress',
    level: 10,
    allocatedNodes: [],
    ownedSkills: ['Spark', 'Flame Wall'],
  });

  const [importedBuilds, setImportedBuilds] = useState<BuildArchetype[]>([]);
  const [selectedBuildId, setSelectedBuildId] = useState<string>('');
  const [onlyMyClass, setOnlyMyClass] = useState(false);

  const [rightTab, setRightTab] = useState<RightTab>('path');
  const [showImportModal, setShowImportModal] = useState(false);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);

  // Interactive Canvas state
  const [focusNodeId, setFocusNodeId] = useState<string | null>(null);
  const [highlightPath, setHighlightPath] = useState<string[]>([]);

  // Notable recommender state
  const [notableKeywords, setNotableKeywords] = useState('Lightning, Spell, Mana, Energy Shield');
  const [notableMaxDist, setNotableMaxDist] = useState(12);

  // Live Client.txt log state
  const [logPath, setLogPath] = useState(DEFAULT_CLIENT_LOG_PATH);
  const [logText, setLogText] = useState(SAMPLE_LOG_SNIPPET);
  const [logStatus, setLogStatus] = useState<string | null>(null);

  // HunterPie-style overlay HUD state
  const [overlayHudActive, setOverlayHudActive] = useState(false);
  const [clickThrough, setClickThrough] = useState(false);
  const [exportToast, setExportToast] = useState<string | null>(null);

  // Load official GGG passive skill tree JSON from public/data/poe2-tree.json
  useEffect(() => {
    let cancelled = false;
    fetch('/data/poe2-tree.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<RawTreeData>;
      })
      .then((raw) => {
        if (cancelled) return;
        const parsed = buildTreeGraph(raw);
        setGraph(parsed);

        const sorc = getClassInfo(parsed, 'Sorceress');
        if (sorc) {
          setCharacter((prev) => ({
            ...prev,
            allocatedNodes: [sorc.startNodeId],
          }));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(`Failed to load official PoE 2 passive tree data: ${String(err)}`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const curatedBuilds = useMemo(
    () => (graph ? buildCuratedCatalog(graph) : []),
    [graph]
  );

  const allBuilds = useMemo(
    () => [...importedBuilds, ...curatedBuilds],
    [importedBuilds, curatedBuilds]
  );

  const rankedEvaluations = useMemo(() => {
    if (!graph) return [];
    const ranked = rankBuildsForCharacter(graph, allBuilds, character);
    return onlyMyClass ? ranked.filter((r) => r.sameClass || r.sameStartCluster) : ranked;
  }, [graph, allBuilds, character, onlyMyClass]);

  const activeEvaluation = useMemo(() => {
    if (rankedEvaluations.length === 0) return undefined;
    return (
      rankedEvaluations.find((e) => e.build.id === selectedBuildId) ??
      rankedEvaluations[0]
    );
  }, [rankedEvaluations, selectedBuildId]);

  const classStartNodeId = useMemo(() => {
    if (!graph) return '54447';
    return getClassInfo(graph, character.className)?.startNodeId ?? '54447';
  }, [graph, character.className]);

  const allocatedSet = useMemo(() => {
    const s = new Set(character.allocatedNodes);
    s.add(classStartNodeId);
    return s;
  }, [character.allocatedNodes, classStartNodeId]);

  const recommendedNotables = useMemo(() => {
    if (!graph) return [];
    const kws = notableKeywords
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return findBestNextNotables(graph, allocatedSet, classStartNodeId, kws, notableMaxDist, 12);
  }, [graph, allocatedSet, classStartNodeId, notableKeywords, notableMaxDist]);

  // Handlers
  const handleClassChange = (newClassName: string) => {
    if (!graph) return;
    const info = getClassInfo(graph, newClassName);
    if (!info) return;
    setCharacter((prev) => ({
      ...prev,
      className: info.name,
      allocatedNodes: [info.startNodeId],
    }));
    setHighlightPath([]);
    // Update notable recommender keywords to match the top build for this class
    const topMatch = curatedBuilds.find((b) => b.className === info.name);
    if (topMatch) {
      setNotableKeywords(topMatch.statPriorities.slice(0, 4).join(', '));
      setSelectedBuildId(topMatch.id);
    }
  };

  const handleToggleNode = (nodeId: string) => {
    if (!graph || nodeId === classStartNodeId) return;

    if (allocatedSet.has(nodeId)) {
      const orphaned = getOrphanedIfRemoved(graph, allocatedSet, classStartNodeId, nodeId);
      const next = new Set(allocatedSet);
      next.delete(nodeId);
      for (const o of orphaned) next.delete(o);
      setCharacter((prev) => ({ ...prev, allocatedNodes: Array.from(next) }));
      return;
    }

    const path = findShortestPath(graph, allocatedSet, nodeId);
    if (!path) return;
    const next = new Set(allocatedSet);
    for (const id of path) next.add(id);
    setCharacter((prev) => ({ ...prev, allocatedNodes: Array.from(next) }));
  };

  const handleAllocateNextStep = () => {
    if (!activeEvaluation || activeEvaluation.optimalPath.length === 0) return;
    const first = activeEvaluation.optimalPath[0];
    const next = new Set(allocatedSet);
    next.add(first.nodeId);
    setCharacter((prev) => ({ ...prev, allocatedNodes: Array.from(next) }));
    setFocusNodeId(first.nodeId);
  };

  const handleExportToBuildPlanner = async () => {
    if (!activeEvaluation) return;
    try {
      const json = exportEvaluationToPoe2BuildJson(activeEvaluation);
      const filename = `${activeEvaluation.build.id}-exilepie.build`;
      const savedPath = await saveBuildPlannerFile(filename, json);
      setExportToast(`Exported PoE 2 .build file: ${savedPath}`);
      setTimeout(() => setExportToast(null), 5000);
    } catch (err) {
      setExportToast(`Export failed: ${String(err)}`);
    }
  };

  const handleSyncClientLog = async (useNativeTail: boolean) => {
    setLogStatus(null);
    try {
      const lines = useNativeTail
        ? await readClientLogTail(logPath, 500)
        : logText.split(/\r?\n/);
      const parsed = parseClientLogLines(lines);
      setCharacter((prev) => ({
        ...prev,
        name: parsed.characterName ?? prev.name,
        level: parsed.level ?? prev.level,
        zone: parsed.zone ?? prev.zone,
      }));
      setLogStatus(
        `Synced ${parsed.recentEvents.length} event(s).${
          parsed.level ? ` Level ${parsed.level}` : ''
        }${parsed.zone ? ` • ${parsed.zone}` : ''}`
      );
    } catch (err) {
      setLogStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleOverlayHud = async () => {
    const next = !overlayHudActive;
    setOverlayHudActive(next);
    if (!next) setClickThrough(false);
    await setOverlayMode(next, false).catch(() => {});
  };

  const handleToggleClickThrough = async () => {
    const next = !clickThrough;
    setClickThrough(next);
    await setOverlayMode(true, next).catch(() => {});
  };

  if (loadError) {
    return (
      <div className="loading-screen">
        <AlertTriangle size={32} color="var(--crimson)" />
        <div>{loadError}</div>
      </div>
    );
  }

  if (!graph) {
    return (
      <div className="loading-screen">
        <div className="brand-badge" style={{ width: 42, height: 42, fontSize: 18 }}>
          EP
        </div>
        <div>Loading official Grinding Gear Games Path of Exile 2 Passive Skill Tree (5,593 nodes)...</div>
      </div>
    );
  }

  if (overlayHudActive) {
    return (
      <OverlayHud
        character={character}
        evaluation={activeEvaluation}
        clickThrough={clickThrough}
        onToggleClickThrough={handleToggleClickThrough}
        onAllocateNextStep={handleAllocateNextStep}
        onExitOverlay={handleToggleOverlayHud}
      />
    );
  }

  const playableClasses = graph.classes.filter((c) => c.ascendancies.length > 0);

  return (
    <div className="app-shell">
      {/* Top Bar */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">EP</div>
          <div>
            <div className="brand-title">ExilePie</div>
            <div className="brand-sub">
              PoE 2 Build Evaluator & Optimal Tree Pathfinder • ToS-Safe
            </div>
          </div>
        </div>

        <div className="char-controls">
          <div className="control-pill">
            <label>Class</label>
            <select
              value={character.className}
              onChange={(e) => handleClassChange(e.target.value)}
            >
              {playableClasses.map((cls) => (
                <option key={cls.name} value={cls.name}>
                  {cls.name}
                </option>
              ))}
            </select>
          </div>

          <div className="control-pill">
            <label>Lvl</label>
            <input
              type="number"
              min={1}
              max={100}
              value={character.level}
              onChange={(e) =>
                setCharacter((prev) => ({
                  ...prev,
                  level: Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                }))
              }
            />
          </div>

          <div className="control-pill">
            <label>Allocated</label>
            <strong style={{ color: 'var(--gold)' }}>
              {Math.max(0, allocatedSet.size - 1)} pts
            </strong>
          </div>

          {character.zone && (
            <div className="control-pill">
              <label>Zone</label>
              <strong>{character.zone}</strong>
            </div>
          )}
        </div>

        <div className="topbar-actions">
          <button className="btn btn-primary" onClick={() => setShowImportModal(true)}>
            <Globe size={14} /> Import Online Build
          </button>
          <button
            className="btn btn-cyan"
            onClick={handleToggleOverlayHud}
            title="Switch to HunterPie-style compact always-on-top overlay HUD"
          >
            <Layers size={14} /> Overlay HUD
          </button>
        </div>
      </header>

      {/* Main 3-Column Workbench */}
      <main className="workspace">
        {/* Left Panel: Evaluated Builds */}
        <aside className="panel panel-left">
          <div className="panel-header">
            <div className="panel-title">
              <Sparkles size={14} color="var(--gold)" /> Evaluated Builds ({rankedEvaluations.length})
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={onlyMyClass}
                onChange={(e) => setOnlyMyClass(e.target.checked)}
              />
              My Cluster
            </label>
          </div>

          <div className="scroll-area">
            {importWarnings.length > 0 && (
              <div className="warning-banner">
                {importWarnings.map((w, i) => (
                  <div key={i}>• {w}</div>
                ))}
              </div>
            )}

            {rankedEvaluations.map((ev) => {
              const isSelected = activeEvaluation?.build.id === ev.build.id;
              const scoreClass =
                ev.overallScore >= 75
                  ? 'score-high'
                  : ev.overallScore >= 45
                    ? 'score-mid'
                    : 'score-low';

              return (
                <div
                  key={ev.build.id}
                  className={`build-card ${isSelected ? 'selected' : ''}`}
                  onClick={() => {
                    setSelectedBuildId(ev.build.id);
                    setHighlightPath([]);
                  }}
                >
                  <div className="build-card-top">
                    <div>
                      <div className="build-name">{ev.build.name}</div>
                      <div className="build-meta">
                        <span>
                          {ev.build.className} • {ev.build.ascendancyName}
                        </span>
                        <span className="tag tag-gold">{ev.build.source}</span>
                      </div>
                    </div>
                    <span className={`score-pill ${scoreClass}`}>{ev.overallScore}</span>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {ev.build.playstyleTags.slice(0, 4).map((t) => (
                      <span key={t} className="tag">
                        {t}
                      </span>
                    ))}
                  </div>

                  <div className="metrics-row">
                    <div className="metric-mini">
                      To Reach
                      <strong style={{ color: 'var(--cyan)' }}>{ev.pointsNeeded} pts</strong>
                    </div>
                    <div className="metric-mini">
                      Respec
                      <strong
                        style={{
                          color:
                            ev.respecNodeIds.length > 0 ? 'var(--crimson)' : 'var(--emerald)',
                        }}
                      >
                        {ev.respecNodeIds.length} pts
                      </strong>
                    </div>
                    <div className="metric-mini">
                      Core Nodes
                      <strong>
                        {ev.coreNodesReached}/{ev.coreNodesTotal}
                      </strong>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Center Viewport: Interactive Official PoE 2 Passive Tree Canvas */}
        <section style={{ position: 'relative', minWidth: 0, minHeight: 0 }}>
          <PassiveTreeCanvas
            graph={graph}
            classStartNodeId={classStartNodeId}
            allocatedNodes={allocatedSet}
            activeEvaluation={activeEvaluation}
            focusNodeId={focusNodeId}
            highlightPath={highlightPath}
            onToggleNode={handleToggleNode}
            onResetTree={() =>
              setCharacter((prev) => ({ ...prev, allocatedNodes: [classStartNodeId] }))
            }
          />
        </section>

        {/* Right Panel: Optimal Path, Skills & Smart Notable Recommender */}
        <aside className="panel panel-right">
          <div className="tabs">
            <button
              className={`tab-btn ${rightTab === 'path' ? 'active' : ''}`}
              onClick={() => setRightTab('path')}
            >
              Optimal Path
            </button>
            <button
              className={`tab-btn ${rightTab === 'skills' ? 'active' : ''}`}
              onClick={() => setRightTab('skills')}
            >
              Skills & Gems
            </button>
            <button
              className={`tab-btn ${rightTab === 'notables' ? 'active' : ''}`}
              onClick={() => setRightTab('notables')}
            >
              Next Notables
            </button>
            <button
              className={`tab-btn ${rightTab === 'log' ? 'active' : ''}`}
              onClick={() => setRightTab('log')}
            >
              Client.txt
            </button>
          </div>

          <div className="scroll-area">
            {exportToast && <div className="info-banner">{exportToast}</div>}

            {/* TAB 1: OPTIMAL PATH */}
            {rightTab === 'path' && activeEvaluation && (
              <>
                <div className="build-card" style={{ cursor: 'default' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ fontSize: 14, color: 'var(--gold)' }}>
                      {activeEvaluation.build.name}
                    </strong>
                    {activeEvaluation.build.sourceUrl && (
                      <a
                        href={activeEvaluation.build.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: 'var(--cyan)', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: 11 }}
                      >
                        Guide <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                  <div style={{ color: 'var(--text-secondary)', fontSize: 12, lineHeight: 1.45 }}>
                    {activeEvaluation.build.summary}
                  </div>
                  <div className="metrics-row">
                    <div className="metric-mini">
                      Overlap
                      <strong style={{ color: 'var(--emerald)' }}>
                        {activeEvaluation.sharedNodeCount} pts
                      </strong>
                    </div>
                    <div className="metric-mini">
                      Respec Gold
                      <strong style={{ color: 'var(--gold)' }}>
                        ~{activeEvaluation.estimatedRespecGold.toLocaleString()}g
                      </strong>
                    </div>
                    <div className="metric-mini">
                      Next Core
                      <strong style={{ color: 'var(--violet)' }}>
                        {activeEvaluation.nextCoreTarget
                          ? `${activeEvaluation.nextCoreTarget.distance} pts`
                          : 'Done!'}
                      </strong>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                    <button
                      className="btn btn-sm btn-primary"
                      style={{ flex: 1, justifyContent: 'center' }}
                      disabled={activeEvaluation.optimalPath.length === 0}
                      onClick={handleAllocateNextStep}
                    >
                      <Check size={13} /> Allocate Step #1
                    </button>
                    <button
                      className="btn btn-sm btn-cyan"
                      onClick={handleExportToBuildPlanner}
                      title="Export optimal path directly to PoE 2's native BuildPlanner (.build JSON)"
                    >
                      <Download size={13} /> .build Export
                    </button>
                  </div>
                </div>

                {/* Attribute Auto-Solver Summary */}
                <div>
                  <div className="panel-title" style={{ marginBottom: 6 }}>
                    <ShieldCheck size={13} color="var(--emerald)" /> Attribute Solver (Auto +5 Nodes)
                  </div>
                  <div className="attr-grid">
                    <div className="attr-box">
                      <div style={{ fontSize: 10, color: 'var(--str-color)', fontWeight: 700 }}>
                        STRENGTH
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 800 }}>
                        {activeEvaluation.attributePlan.currentStr}
                        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          /{activeEvaluation.attributePlan.requiredStr}
                        </span>
                      </div>
                    </div>
                    <div className="attr-box">
                      <div style={{ fontSize: 10, color: 'var(--dex-color)', fontWeight: 700 }}>
                        DEXTERITY
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 800 }}>
                        {activeEvaluation.attributePlan.currentDex}
                        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          /{activeEvaluation.attributePlan.requiredDex}
                        </span>
                      </div>
                    </div>
                    <div className="attr-box">
                      <div style={{ fontSize: 10, color: 'var(--int-color)', fontWeight: 700 }}>
                        INTELLIGENCE
                      </div>
                      <div style={{ fontSize: 14, fontWeight: 800 }}>
                        {activeEvaluation.attributePlan.currentInt}
                        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          /{activeEvaluation.attributePlan.requiredInt}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Step-by-Step Optimal Passive Order */}
                <div className="panel-title" style={{ marginTop: 4 }}>
                  <Compass size={13} color="var(--cyan)" /> Optimal Next Steps (
                  {activeEvaluation.optimalPath.length})
                </div>

                {activeEvaluation.optimalPath.length === 0 ? (
                  <div className="info-banner">
                    Every target passive node in this build is already allocated on your tree!
                  </div>
                ) : (
                  activeEvaluation.optimalPath.slice(0, 60).map((step) => (
                    <div
                      key={step.nodeId}
                      className="step-card"
                      onClick={() => setFocusNodeId(step.nodeId)}
                    >
                      <div
                        className={`step-num ${
                          step.kind === 'notable' || step.kind === 'keystone' ? 'notable' : ''
                        }`}
                      >
                        {step.order}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                          <strong
                            style={{
                              color:
                                step.kind === 'keystone'
                                  ? 'var(--violet)'
                                  : step.kind === 'notable'
                                    ? 'var(--gold)'
                                    : 'var(--text-primary)',
                            }}
                          >
                            {step.nodeName}
                          </strong>
                          {step.recommendedAttribute && (
                            <span className={`tag tag-${step.recommendedAttribute}`}>
                              +5 {step.recommendedAttribute.toUpperCase()}
                            </span>
                          )}
                        </div>
                        {step.stats[0] && (
                          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                            {step.stats[0]}
                          </div>
                        )}
                        {step.milestoneTag && (
                          <div style={{ marginTop: 4 }}>
                            <span className="tag tag-cyan">{step.milestoneTag}</span>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </>
            )}

            {/* TAB 2: SKILLS & SUPPORT GEMS */}
            {rightTab === 'skills' && activeEvaluation && (
              <>
                {activeEvaluation.skillEvaluation.duplicateSupportConflicts.length > 0 && (
                  <div className="warning-banner">
                    <strong>PoE 2 Unique Support Gem Conflict:</strong>
                    {activeEvaluation.skillEvaluation.duplicateSupportConflicts.map((c) => (
                      <div key={c.supportName} style={{ marginTop: 3 }}>
                        • <strong>{c.supportName}</strong> is used in both {c.skills.join(' & ')}.
                      </div>
                    ))}
                  </div>
                )}

                <div className="panel-title">
                  <Zap size={13} color="var(--emerald)" /> Ready at Level {character.level} (
                  {activeEvaluation.skillEvaluation.readyNow.length})
                </div>

                {activeEvaluation.skillEvaluation.readyNow.map((skill) => (
                  <div key={skill.id} className="skill-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13.5 }}>{skill.name}</strong>
                      <span className={`tag ${skill.category === 'spirit' ? 'tag-gold' : 'tag-cyan'}`}>
                        {skill.category === 'spirit' ? 'Spirit Gem' : 'Skill Gem'} • Lvl{' '}
                        {skill.unlockLevel}
                      </span>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      {skill.role}
                      {skill.weaponRequirement ? ` • Requires ${skill.weaponRequirement}` : ''}
                    </div>
                    {skill.supports.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 2 }}>
                        {skill.supports.map((sup) => (
                          <div
                            key={sup.name}
                            style={{
                              fontSize: 11.5,
                              padding: '4px 7px',
                              borderRadius: 5,
                              background: 'rgba(255,255,255,0.03)',
                              display: 'flex',
                              justifyContent: 'space-between',
                              gap: 6,
                            }}
                          >
                            <span>
                              <strong style={{ color: 'var(--text-primary)' }}>{sup.name}</strong> —{' '}
                              <span style={{ color: 'var(--text-secondary)' }}>{sup.reason}</span>
                            </span>
                            <span className={`tag tag-${sup.attribute}`}>
                              {sup.attribute.toUpperCase()}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                {activeEvaluation.skillEvaluation.upcoming.length > 0 && (
                  <>
                    <div className="panel-title" style={{ marginTop: 6 }}>
                      <Sparkles size={13} color="var(--gold)" /> Upcoming Skill Unlocks (
                      {activeEvaluation.skillEvaluation.upcoming.length})
                    </div>
                    {activeEvaluation.skillEvaluation.upcoming.map((skill) => (
                      <div key={skill.id} className="skill-card" style={{ opacity: 0.85 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <strong>{skill.name}</strong>
                          <span className="tag tag-gold">Unlocks Lvl {skill.unlockLevel}</span>
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                          {skill.role}
                        </div>
                      </div>
                    ))}
                  </>
                )}

                {activeEvaluation.build.milestones.length > 0 && (
                  <>
                    <div className="panel-title" style={{ marginTop: 6 }}>
                      Campaign & Leveling Milestones
                    </div>
                    {activeEvaluation.build.milestones.map((m) => (
                      <div key={m.name} className="skill-card">
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <strong style={{ color: 'var(--gold)' }}>{m.name}</strong>
                          <span className="tag">{m.levelRange}</span>
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{m.tip}</div>
                      </div>
                    ))}
                  </>
                )}
              </>
            )}

            {/* TAB 3: SMART NOTABLE FINDER */}
            {rightTab === 'notables' && (
              <>
                <div className="info-banner">
                  Finds the highest-efficiency Notables & Keystones reachable from your{' '}
                  <strong>current allocated tree</strong> ranked by relevance per passive point spent.
                </div>

                <div>
                  <label style={{ display: 'block', marginBottom: 4, fontSize: 11, color: 'var(--text-secondary)' }}>
                    Desired Stat Keywords (comma-separated)
                  </label>
                  <input
                    className="text-input"
                    value={notableKeywords}
                    onChange={(e) => setNotableKeywords(e.target.value)}
                    placeholder="Lightning, Spell, Mana, Critical, Armour..."
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
                  <span>Max Distance: {notableMaxDist} pts</span>
                  <input
                    type="range"
                    min={4}
                    max={24}
                    value={notableMaxDist}
                    onChange={(e) => setNotableMaxDist(Number(e.target.value))}
                  />
                </div>

                {recommendedNotables.map((rec) => (
                  <div
                    key={rec.node.id}
                    className="step-card"
                    onClick={() => {
                      setFocusNodeId(rec.node.id);
                      setHighlightPath(rec.path);
                    }}
                  >
                    <div className="step-num notable">{rec.distance}p</div>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                        <strong
                          style={{
                            color: rec.node.kind === 'keystone' ? 'var(--violet)' : 'var(--gold)',
                          }}
                        >
                          {rec.node.name}
                        </strong>
                        <span className="tag tag-cyan">Eff {rec.efficiencyScore}</span>
                      </div>
                      {rec.node.stats.slice(0, 2).map((s, i) => (
                        <div key={i} style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                          • {s}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </>
            )}

            {/* TAB 4: LIVE CLIENT.TXT LOG READER */}
            {rightTab === 'log' && (
              <>
                <div className="info-banner">
                  <strong>100% ToS-Safe:</strong> Reads PoE 2&apos;s local text log (
                  <code>logs/Client.txt</code>) to detect level-ups and zone transitions without ever
                  touching game memory.
                </div>

                <div>
                  <label style={{ display: 'block', marginBottom: 4, fontSize: 11, color: 'var(--text-secondary)' }}>
                    PoE 2 Client.txt Path (Tauri Desktop Mode)
                  </label>
                  <input
                    className="text-input"
                    value={logPath}
                    onChange={(e) => setLogPath(e.target.value)}
                  />
                  <button
                    className="btn btn-cyan"
                    style={{ marginTop: 6, width: '100%', justifyContent: 'center' }}
                    onClick={() => handleSyncClientLog(true)}
                  >
                    <FileText size={14} />{' '}
                    {isTauriRuntime() ? 'Read Live Client.txt' : 'Read Live Client.txt (Requires Tauri)'}
                  </button>
                </div>

                <div>
                  <label style={{ display: 'block', marginBottom: 4, fontSize: 11, color: 'var(--text-secondary)' }}>
                    Or Test / Paste Client.txt Lines Directly
                  </label>
                  <textarea
                    className="text-area"
                    rows={5}
                    value={logText}
                    onChange={(e) => setLogText(e.target.value)}
                  />
                  <button
                    className="btn btn-primary"
                    style={{ marginTop: 6, width: '100%', justifyContent: 'center' }}
                    onClick={() => handleSyncClientLog(false)}
                  >
                    Parse Pasted Log Lines
                  </button>
                </div>

                {logStatus && <div className="info-banner">{logStatus}</div>}
              </>
            )}
          </div>
        </aside>
      </main>

      {showImportModal && (
        <ImportBuildModal
          graph={graph}
          onClose={() => setShowImportModal(false)}
          onImported={(build, warnings) => {
            setImportedBuilds((prev) => [build, ...prev]);
            setSelectedBuildId(build.id);
            setImportWarnings(warnings);
            setRightTab('path');
          }}
        />
      )}
    </div>
  );
}

export default App;
