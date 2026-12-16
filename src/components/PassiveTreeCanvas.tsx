import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Maximize2, RotateCcw, Search } from 'lucide-react';
import type { BuildEvaluation, TreeGraph, TreeNode } from '../engine/types';
import { findShortestPath } from '../engine/pathfinder';
import { searchTreeNodes } from '../engine/treeGraph';

interface PassiveTreeCanvasProps {
  graph: TreeGraph;
  classStartNodeId: string;
  allocatedNodes: Set<string>;
  activeEvaluation?: BuildEvaluation;
  focusNodeId?: string | null;
  highlightPath?: string[];
  onToggleNode: (nodeId: string) => void;
  onResetTree: () => void;
}

interface Camera {
  x: number;
  y: number;
  scale: number;
}

export const PassiveTreeCanvas: React.FC<PassiveTreeCanvasProps> = ({
  graph,
  classStartNodeId,
  allocatedNodes,
  activeEvaluation,
  focusNodeId,
  highlightPath,
  onToggleNode,
  onResetTree,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 0.055 });
  const [hoveredNode, setHoveredNode] = useState<{
    node: TreeNode;
    screenX: number;
    screenY: number;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [size, setSize] = useState({ width: 800, height: 600 });

  const isDraggingRef = useRef(false);
  const dragMovedRef = useRef(false);
  const lastMouseRef = useRef({ x: 0, y: 0 });

  // Main-tree nodes only (keep ascendancy islands out of main graph view for clarity)
  const mainNodes = useMemo(() => {
    const list: TreeNode[] = [];
    for (const node of graph.nodes.values()) {
      if (!node.ascendancyId) list.push(node);
    }
    return list;
  }, [graph]);

  const mainEdges = useMemo(
    () => graph.edges.filter((e) => !e.isAscendancyEdge),
    [graph]
  );

  // Build quick lookup sets for visual styling
  const optimalStepMap = useMemo(() => {
    const map = new Map<string, number>();
    if (activeEvaluation) {
      for (const step of activeEvaluation.optimalPath) {
        map.set(step.nodeId, step.order);
      }
    }
    return map;
  }, [activeEvaluation]);

  const respecSet = useMemo(
    () => new Set(activeEvaluation?.respecNodeIds ?? []),
    [activeEvaluation]
  );

  const coreSet = useMemo(
    () => new Set(activeEvaluation?.build.coreNodeIds ?? []),
    [activeEvaluation]
  );

  const highlightSet = useMemo(() => new Set(highlightPath ?? []), [highlightPath]);

  // Shortest path preview when hovering an unallocated node
  const hoverPath = useMemo(() => {
    if (!hoveredNode) return null;
    if (allocatedNodes.has(hoveredNode.node.id)) return null;
    return findShortestPath(graph, allocatedNodes, hoveredNode.node.id);
  }, [graph, allocatedNodes, hoveredNode]);

  const hoverPathSet = useMemo(() => new Set(hoverPath ?? []), [hoverPath]);

  const searchResults = useMemo(
    () => searchTreeNodes(graph, searchQuery, 12),
    [graph, searchQuery]
  );

  // Track container resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Center on class start node when class changes
  const centerOnNode = (nodeId: string, zoom = 0.085) => {
    const node = graph.nodes.get(nodeId);
    if (!node) return;
    setCamera({ x: node.x, y: node.y, scale: zoom });
  };

  useEffect(() => {
    centerOnNode(classStartNodeId, 0.075);
  }, [classStartNodeId]);

  useEffect(() => {
    if (focusNodeId) {
      centerOnNode(focusNodeId, 0.12);
    }
  }, [focusNodeId]);

  const fitOptimalPath = () => {
    const pts: TreeNode[] = [];
    for (const id of allocatedNodes) {
      const n = graph.nodes.get(id);
      if (n && !n.ascendancyId) pts.push(n);
    }
    if (activeEvaluation) {
      for (const s of activeEvaluation.optimalPath) {
        const n = graph.nodes.get(s.nodeId);
        if (n) pts.push(n);
      }
    }
    if (pts.length === 0) {
      centerOnNode(classStartNodeId, 0.075);
      return;
    }
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const pad = 1200;
    const spanX = Math.max(2000, maxX - minX + pad * 2);
    const spanY = Math.max(2000, maxY - minY + pad * 2);
    const scale = Math.min(size.width / spanX, size.height / spanY, 0.14);
    setCamera({
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      scale: Math.max(0.025, scale),
    });
  };

  // Coordinate conversions
  const worldToScreen = (wx: number, wy: number) => ({
    x: (wx - camera.x) * camera.scale + size.width / 2,
    y: (wy - camera.y) * camera.scale + size.height / 2,
  });

  const screenToWorld = (sx: number, sy: number) => ({
    x: (sx - size.width / 2) / camera.scale + camera.x,
    y: (sy - size.height / 2) / camera.scale + camera.y,
  });

  // Render full passive skill tree on HTML5 Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = size.width * dpr;
    canvas.height = size.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, size.width, size.height);

    // Subtle radial rings at tree origin (0,0) for spatial orientation
    const origin = worldToScreen(0, 0);
    ctx.save();
    ctx.strokeStyle = 'rgba(212, 168, 83, 0.05)';
    ctx.lineWidth = 1;
    for (const r of [1600, 4800, 8600, 12800]) {
      ctx.beginPath();
      ctx.arc(origin.x, origin.y, r * camera.scale, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // 1. Draw base edges (fast batched pass)
    ctx.save();
    ctx.strokeStyle = 'rgba(110, 130, 165, 0.22)';
    ctx.lineWidth = Math.max(0.8, 22 * camera.scale);
    ctx.beginPath();
    for (const edge of mainEdges) {
      const a = graph.nodes.get(edge.from);
      const b = graph.nodes.get(edge.to);
      if (!a || !b) continue;
      const sa = worldToScreen(a.x, a.y);
      const sb = worldToScreen(b.x, b.y);
      if (
        (sa.x < -50 && sb.x < -50) ||
        (sa.x > size.width + 50 && sb.x > size.width + 50) ||
        (sa.y < -50 && sb.y < -50) ||
        (sa.y > size.height + 50 && sb.y > size.height + 50)
      ) {
        continue;
      }
      ctx.moveTo(sa.x, sa.y);
      ctx.lineTo(sb.x, sb.y);
    }
    ctx.stroke();
    ctx.restore();

    // 2. Highlighted edges (allocated gold, optimal path cyan, hover preview amber)
    const drawHighlightedEdge = (
      fromId: string,
      toId: string,
      color: string,
      widthMult: number
    ) => {
      const a = graph.nodes.get(fromId);
      const b = graph.nodes.get(toId);
      if (!a || !b) return;
      const sa = worldToScreen(a.x, a.y);
      const sb = worldToScreen(b.x, b.y);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.8, 42 * camera.scale * widthMult);
      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.lineTo(sb.x, sb.y);
      ctx.stroke();
    };

    for (const edge of mainEdges) {
      const aAlloc = allocatedNodes.has(edge.from);
      const bAlloc = allocatedNodes.has(edge.to);
      if (aAlloc && bAlloc) {
        drawHighlightedEdge(edge.from, edge.to, '#d4a853', 1.15);
        continue;
      }
      const aOpt = optimalStepMap.has(edge.from) || aAlloc;
      const bOpt = optimalStepMap.has(edge.to) || bAlloc;
      if (aOpt && bOpt && (optimalStepMap.has(edge.from) || optimalStepMap.has(edge.to))) {
        drawHighlightedEdge(edge.from, edge.to, 'rgba(56, 189, 248, 0.85)', 1.1);
      }
      if (
        (hoverPathSet.has(edge.from) || aAlloc) &&
        (hoverPathSet.has(edge.to) || bAlloc) &&
        (hoverPathSet.has(edge.from) || hoverPathSet.has(edge.to))
      ) {
        drawHighlightedEdge(edge.from, edge.to, 'rgba(251, 191, 36, 0.9)', 1.25);
      }
      if (
        (highlightSet.has(edge.from) || aAlloc) &&
        (highlightSet.has(edge.to) || bAlloc) &&
        (highlightSet.has(edge.from) || highlightSet.has(edge.to))
      ) {
        drawHighlightedEdge(edge.from, edge.to, 'rgba(167, 139, 250, 0.95)', 1.3);
      }
    }

    // 3. Draw nodes
    for (const node of mainNodes) {
      const pos = worldToScreen(node.x, node.y);
      if (
        pos.x < -30 ||
        pos.x > size.width + 30 ||
        pos.y < -30 ||
        pos.y > size.height + 30
      ) {
        continue;
      }

      const isAllocated = allocatedNodes.has(node.id);
      const stepNum = optimalStepMap.get(node.id);
      const isOptimal = stepNum !== undefined;
      const isRespec = respecSet.has(node.id);
      const isCore = coreSet.has(node.id);
      const isHoverPath = hoverPathSet.has(node.id);
      const isHighlight = highlightSet.has(node.id);
      const isHovered = hoveredNode?.node.id === node.id;

      let baseRadius = 38;
      if (node.kind === 'classStart') baseRadius = 115;
      else if (node.kind === 'keystone') baseRadius = 86;
      else if (node.kind === 'notable') baseRadius = 64;
      else if (node.kind === 'jewel') baseRadius = 60;
      else if (node.kind === 'attribute') baseRadius = 36;

      const r = Math.max(2.2, baseRadius * camera.scale);

      let fill = '#1a2234';
      let stroke = '#4b5b78';
      let lineWidth = 1.2;

      if (node.kind === 'keystone') {
        fill = '#2a1f36';
        stroke = '#a78bfa';
      } else if (node.kind === 'notable') {
        fill = '#252119';
        stroke = '#9f8249';
      } else if (node.kind === 'jewel') {
        fill = '#172936';
        stroke = '#38bdf8';
      } else if (node.kind === 'classStart') {
        fill = node.id === classStartNodeId ? '#3c2d13' : '#1b202e';
        stroke = node.id === classStartNodeId ? '#f3c668' : '#586680';
      }

      if (isOptimal) {
        fill = '#0f334a';
        stroke = '#38bdf8';
        lineWidth = 2;
      }
      if (isCore && !isAllocated) {
        fill = '#2c1f4a';
        stroke = '#c084fc';
        lineWidth = 2.2;
      }
      if (isHighlight) {
        fill = '#3b2466';
        stroke = '#c084fc';
        lineWidth = 2.4;
      }
      if (isHoverPath) {
        fill = '#4a3210';
        stroke = '#fbbf24';
        lineWidth = 2.2;
      }
      if (isAllocated) {
        fill = isRespec ? '#4a1c21' : '#b8862d';
        stroke = isRespec ? '#f87171' : '#fde08d';
        lineWidth = 2.2;
      }
      if (isHovered) {
        stroke = '#ffffff';
        lineWidth = 2.8;
      }

      ctx.beginPath();
      if (node.kind === 'keystone') {
        // Diamond for Keystones
        ctx.moveTo(pos.x, pos.y - r * 1.15);
        ctx.lineTo(pos.x + r * 1.15, pos.y);
        ctx.lineTo(pos.x, pos.y + r * 1.15);
        ctx.lineTo(pos.x - r * 1.15, pos.y);
        ctx.closePath();
      } else {
        ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
      }
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();

      // Draw step order badge on optimal path nodes when zoomed in enough
      if (isOptimal && camera.scale >= 0.065) {
        ctx.fillStyle = '#e0f2fe';
        ctx.font = `700 ${Math.max(9, Math.min(13, r * 1.05))}px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(stepNum), pos.x, pos.y);
      }

      // Draw labels for keystones / core notables when zoomed in
      if (
        (node.kind === 'classStart' && camera.scale >= 0.04) ||
        (node.kind === 'keystone' && camera.scale >= 0.055) ||
        ((isCore || node.kind === 'notable') && camera.scale >= 0.1)
      ) {
        ctx.fillStyle = isAllocated
          ? '#fde08d'
          : isCore
            ? '#e9d5ff'
            : 'rgba(226, 232, 240, 0.85)';
        ctx.font = `${node.kind === 'keystone' || isCore ? '700' : '500'} ${Math.max(10, Math.min(13, 120 * camera.scale))}px Inter, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(node.name, pos.x, pos.y + r + 4);
      }
    }
  }, [
    graph,
    mainNodes,
    mainEdges,
    size,
    camera,
    allocatedNodes,
    optimalStepMap,
    respecSet,
    coreSet,
    hoverPathSet,
    highlightSet,
    hoveredNode,
    classStartNodeId,
  ]);

  const findNodeAtScreenPos = (sx: number, sy: number): TreeNode | null => {
    const world = screenToWorld(sx, sy);
    let closest: TreeNode | null = null;
    let bestDist = Infinity;
    const hitRadius = Math.max(90, 14 / camera.scale);

    for (const node of mainNodes) {
      const dx = node.x - world.x;
      const dy = node.y - world.y;
      const d = Math.hypot(dx, dy);
      if (d < hitRadius && d < bestDist) {
        bestDist = d;
        closest = node;
      }
    }
    return closest;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const before = screenToWorld(mx, my);

    const factor = e.deltaY < 0 ? 1.18 : 0.85;
    const nextScale = Math.max(0.018, Math.min(0.28, camera.scale * factor));
    setCamera({
      scale: nextScale,
      x: before.x - (mx - size.width / 2) / nextScale,
      y: before.y - (my - size.height / 2) / nextScale,
    });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    isDraggingRef.current = true;
    dragMovedRef.current = false;
    lastMouseRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (isDraggingRef.current) {
      const dx = e.clientX - lastMouseRef.current.x;
      const dy = e.clientY - lastMouseRef.current.y;
      if (Math.hypot(dx, dy) > 3) dragMovedRef.current = true;
      lastMouseRef.current = { x: e.clientX, y: e.clientY };
      setCamera((prev) => ({
        ...prev,
        x: prev.x - dx / prev.scale,
        y: prev.y - dy / prev.scale,
      }));
      return;
    }

    const hit = findNodeAtScreenPos(sx, sy);
    if (hit) {
      setHoveredNode({ node: hit, screenX: sx, screenY: sy });
    } else if (hoveredNode) {
      setHoveredNode(null);
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasMoved = dragMovedRef.current;
    isDraggingRef.current = false;
    if (wasMoved) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const hit = findNodeAtScreenPos(e.clientX - rect.left, e.clientY - rect.top);
    if (hit && hit.kind !== 'classStart') {
      onToggleNode(hit.id);
    }
  };

  const hoveredAttrRec = hoveredNode
    ? activeEvaluation?.attributePlan.recommendedAllocations[hoveredNode.node.id]
    : undefined;

  return (
    <div ref={containerRef} className="canvas-stage">
      {/* Floating Toolbar */}
      <div className="canvas-toolbar">
        <div className="search-box">
          <Search
            size={14}
            style={{
              position: 'absolute',
              left: 9,
              top: 8,
              color: 'var(--text-muted)',
              pointerEvents: 'none',
            }}
          />
          <input
            className="search-input"
            placeholder="Search passive node or stat (e.g. Shock, Mana)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchResults.length > 0 && (
            <div className="search-dropdown">
              {searchResults.map((node) => (
                <div
                  key={node.id}
                  className="search-item"
                  onClick={() => {
                    centerOnNode(node.id, 0.13);
                    setSearchQuery('');
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong>{node.name}</strong>
                    <span className="tag">{node.kind}</span>
                  </div>
                  {node.stats[0] && (
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                      {node.stats[0]}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className="btn btn-sm"
            onClick={() => centerOnNode(classStartNodeId, 0.085)}
            title="Center camera on your Class Start node"
          >
            <Crosshair size={13} /> Class Start
          </button>
          <button
            className="btn btn-sm btn-cyan"
            onClick={fitOptimalPath}
            title="Zoom to fit your current tree and optimal build path"
          >
            <Maximize2 size={13} /> Fit Path
          </button>
          <button
            className="btn btn-sm"
            onClick={onResetTree}
            title="Reset allocated passives back to Class Start"
          >
            <RotateCcw size={13} /> Reset Tree
          </button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        style={{ width: '100%', height: '100%', display: 'block', cursor: 'grab' }}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          isDraggingRef.current = false;
          setHoveredNode(null);
        }}
      />

      {/* Legend */}
      <div className="canvas-legend">
        <span>
          <i className="legend-dot" style={{ background: '#d4a853' }} />
          Allocated ({Math.max(0, allocatedNodes.size - 1)} pts)
        </span>
        <span>
          <i className="legend-dot" style={{ background: '#38bdf8' }} />
          Optimal Path ({activeEvaluation?.pointsNeeded ?? 0} pts)
        </span>
        <span>
          <i className="legend-dot" style={{ background: '#c084fc' }} />
          Core Notable / Keystone
        </span>
        <span>
          <i className="legend-dot" style={{ background: '#f87171' }} />
          Respec Candidate
        </span>
        <span style={{ color: 'var(--text-muted)' }}>Click any node to allocate/refund shortest path</span>
      </div>

      {/* Hover Tooltip */}
      {hoveredNode && (
        <div
          className="node-tooltip"
          style={{
            left: Math.min(size.width - 325, hoveredNode.screenX + 18),
            top: Math.min(size.height - 190, Math.max(54, hoveredNode.screenY - 12)),
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: 13.5, color: 'var(--gold)' }}>
              {hoveredNode.node.name}
            </strong>
            <span className="tag">{hoveredNode.node.kind}</span>
          </div>

          <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 3 }}>
            {hoveredNode.node.stats.length > 0 ? (
              hoveredNode.node.stats.map((s, idx) => (
                <div key={idx} style={{ color: '#dbeafe', fontSize: 12 }}>
                  • {s}
                </div>
              ))
            ) : (
              <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>Starting Origin Node</div>
            )}
          </div>

          {hoveredAttrRec && (
            <div style={{ marginTop: 6 }}>
              <span className={`tag tag-${hoveredAttrRec}`}>
                Recommended choice: +5 {hoveredAttrRec.toUpperCase()}
              </span>
            </div>
          )}

          <div
            style={{
              marginTop: 7,
              paddingTop: 6,
              borderTop: '1px solid rgba(255,255,255,0.08)',
              fontSize: 11,
              color: 'var(--text-secondary)',
              display: 'flex',
              justifyContent: 'space-between',
            }}
          >
            <span>ID: {hoveredNode.node.id}</span>
            {allocatedNodes.has(hoveredNode.node.id) ? (
              <span style={{ color: 'var(--emerald)' }}>Allocated (click to refund)</span>
            ) : hoverPath ? (
              <span style={{ color: '#fbbf24' }}>
                {hoverPath.length} pt{hoverPath.length === 1 ? '' : 's'} away (click to allocate)
              </span>
            ) : (
              <span>Unreachable</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
