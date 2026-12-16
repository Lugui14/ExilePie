import fs from 'node:fs';
import path from 'node:path';
import pako from 'pako';
import { describe, expect, it } from 'vitest';
import type { CharacterState, RawTreeData } from '../types';
import { buildTreeGraph, cleanStatText, getClassInfo, getConnectedComponent } from '../treeGraph';
import { findBestNextNotables, findShortestPath } from '../pathfinder';
import { evaluateBuildForCharacter, rankBuildsForCharacter } from '../buildEvaluator';
import { buildCuratedCatalog } from '../curatedBuilds';
import {
  exportEvaluationToPoe2BuildJson,
  parsePob2ShareCode,
  parsePoe2BuildJson,
  resolveOnlineBuildUrl,
} from '../onlineBuildImporter';
import { parseClientLogLines } from '../clientLogParser';

const rawTreePath = path.resolve(__dirname, '../../../public/data/poe2-tree.json');
const rawTree = JSON.parse(fs.readFileSync(rawTreePath, 'utf-8')) as RawTreeData;
const graph = buildTreeGraph(rawTree);
const curatedBuilds = buildCuratedCatalog(graph);

describe('PoE 2 Passive Tree Graph (official data.json)', () => {
  it('loads all official nodes and playable classes', () => {
    expect(graph.nodes.size).toBeGreaterThan(5000);
    expect(getClassInfo(graph, 'Sorceress')?.startNodeId).toBe('54447');
    expect(getClassInfo(graph, 'Ranger')?.startNodeId).toBe('50459');
    expect(getClassInfo(graph, 'Warrior')?.startNodeId).toBe('47175');
    expect(getClassInfo(graph, 'Monk')?.startNodeId).toBe('44683');
  });

  it('cleans PoE 2 glossary stat markup', () => {
    expect(
      cleanStatText('Excess Life Recovery applies to [EnergyShield|Energy Shield] and [Shock]')
    ).toBe('Excess Life Recovery applies to Energy Shield and Shock');
  });

  it('resolves every curated meta build into a valid connected subgraph', () => {
    expect(curatedBuilds.length).toBeGreaterThanOrEqual(5);
    for (const build of curatedBuilds) {
      const cls = getClassInfo(graph, build.className)!;
      expect(cls).toBeDefined();
      expect(build.coreNodeIds.length).toBeGreaterThanOrEqual(5);
      const targetSet = new Set(build.targetNodes);
      const connected = getConnectedComponent(graph, targetSet, cls.startNodeId);
      expect(connected.size).toBe(targetSet.size);
    }
  });
});

describe('Pathfinder & Build Evaluator', () => {
  it('computes shortest path from Sorceress start to Raw Power (51184)', () => {
    const pathToRawPower = findShortestPath(graph, ['54447'], '51184');
    expect(pathToRawPower).not.toBeNull();
    expect(pathToRawPower!.length).toBe(5);
    expect(pathToRawPower![pathToRawPower!.length - 1]).toBe('51184');
  });

  it('ranks same-class builds highest and updates overlap/respec metrics dynamically', () => {
    const sorcPath = findShortestPath(graph, ['54447'], '51184')!;
    const character: CharacterState = {
      name: 'TestSorc',
      className: 'Sorceress',
      level: 16,
      allocatedNodes: ['54447', ...sorcPath],
      ownedSkills: ['Spark', 'Flame Wall'],
    };

    const ranked = rankBuildsForCharacter(graph, curatedBuilds, character);
    expect(ranked[0].build.id).toBe('spark-archmage-stormweaver');
    expect(ranked[0].sameClass).toBe(true);
    expect(ranked[0].sharedNodeCount).toBeGreaterThan(0);
    expect(ranked[0].optimalPath.length).toBeGreaterThan(0);

    // Every step in optimalPath must connect step-by-step from the allocated tree
    const simulated = new Set(character.allocatedNodes);
    for (const step of ranked[0].optimalPath) {
      const neighbors = graph.mainAdjacency.get(step.nodeId) ?? [];
      expect(neighbors.some((n) => simulated.has(n))).toBe(true);
      simulated.add(step.nodeId);
    }
  });

  it('finds high-efficiency reachable notables for stat keywords', () => {
    const recs = findBestNextNotables(
      graph,
      ['54447'],
      '54447',
      ['Lightning', 'Mana', 'Spell'],
      12,
      8
    );
    expect(recs.length).toBeGreaterThan(0);
    expect(recs[0].distance).toBeLessThanOrEqual(12);
    expect(recs[0].efficiencyScore).toBeGreaterThan(0);
  });
});

describe('Online Build Importer & Exporter', () => {
  it('decodes compressed PoB2 share codes (Base64 + zlib + XML)', () => {
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Sorceress" ascendClassName="Stormweaver" level="42" />
  <Tree activeSpec="1">
    <Spec title="Online Spark Test" nodes="54447,51184,59636,61027" />
  </Tree>
  <Skills>
    <Skill enabled="true">
      <Gem nameSpec="Spark" level="10" enabled="true" />
      <Gem nameSpec="Pierce" level="10" enabled="true" />
      <Gem nameSpec="Arcane Tempo" level="10" enabled="true" />
    </Skill>
  </Skills>
</PathOfBuilding>`;

    const compressed = pako.deflate(sampleXml);
    const b64url = Buffer.from(compressed)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    const { build, warnings } = parsePob2ShareCode(b64url, graph, { source: 'pobbin' });
    expect(warnings).toHaveLength(0);
    expect(build.className).toBe('Sorceress');
    expect(build.ascendancyName).toBe('Stormweaver');
    expect(build.name).toBe('Online Spark Test');
    expect(build.targetNodes).toContain('51184');
    expect(build.skills[0].name).toBe('Spark');
    expect(build.skills[0].supports.map((s) => s.name)).toEqual(['Pierce', 'Arcane Tempo']);
  });

  it('parses native PoE 2 .build JSON and exports optimal path back to .build JSON', () => {
    const sampleDotBuild = JSON.stringify({
      name: 'Maxroll LA Starter',
      author: 'Maxroll',
      link: 'https://maxroll.gg/poe2/build-guides/lightning-arrow-deadeye',
      ascendancy: 'Deadeye',
      passives: ['35987', { id: '28992', note: 'Early attack speed' }],
      skills: ['Lightning Arrow', 'Lightning Rod'],
    });

    const { build } = parsePoe2BuildJson(sampleDotBuild, graph);
    expect(build.className).toBe('Ranger');
    expect(build.source).toBe('maxroll');
    expect(build.targetNodes.length).toBeGreaterThan(2); // auto-connected from Ranger start

    const evaluation = evaluateBuildForCharacter(graph, build, {
      name: 'NewRanger',
      className: 'Ranger',
      level: 8,
      allocatedNodes: ['50459'],
      ownedSkills: [],
    });

    const exported = JSON.parse(exportEvaluationToPoe2BuildJson(evaluation));
    expect(exported.ascendancy).toBe('Deadeye');
    expect(exported.passives.length).toBe(evaluation.optimalPath.length);
    expect(exported.passives[0].note).toContain('Step 1');
  });

  it('resolves pobb.in links to their /raw endpoint', () => {
    const resolved = resolveOnlineBuildUrl('https://pobb.in/AbCd1234');
    expect(resolved?.fetchUrl).toBe('https://pobb.in/AbCd1234/raw');
    expect(resolved?.source).toBe('pobbin');
  });
});

describe('ToS-Safe Client.txt Log Parser', () => {
  it('extracts level-ups and zone changes while ignoring chat spam', () => {
    const state = parseClientLogLines([
      '2026/12/16 18:10:00 100 [INFO Client 1] : You have entered Clearfell Encampment.',
      '2026/12/16 18:11:00 101 [INFO Client 1] : #GlobalTroll: FakeChar (Witch) is now level 99',
      '2026/12/16 18:12:00 102 [INFO Client 1] : @From Whisper: You have entered Fake Zone.',
      '2026/12/16 18:15:00 103 [INFO Client 1] : ExileHero (Sorceress) is now level 18',
      '2026/12/16 18:16:00 104 [INFO Client 1] : You have entered The Grim Tangle.',
    ]);

    expect(state.characterName).toBe('ExileHero');
    expect(state.level).toBe(18);
    expect(state.zone).toBe('The Grim Tangle');
    expect(state.recentEvents).toHaveLength(3);
  });
});
