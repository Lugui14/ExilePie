import React from 'react';
import { Check, Eye, Layers, Sparkles, X } from 'lucide-react';
import type { BuildEvaluation, CharacterState } from '../engine/types';

interface OverlayHudProps {
  character: CharacterState;
  evaluation?: BuildEvaluation;
  clickThrough: boolean;
  onToggleClickThrough: () => void;
  onAllocateNextStep: () => void;
  onExitOverlay: () => void;
}

/**
 * HunterPie-inspired compact always-on-top HUD widget.
 * Shows your immediate next 5 passive skill points (with +5 Str/Dex/Int callouts)
 * and upcoming Skill/Support Gem unlocks without blocking gameplay.
 */
export const OverlayHud: React.FC<OverlayHudProps> = ({
  character,
  evaluation,
  clickThrough,
  onToggleClickThrough,
  onAllocateNextStep,
  onExitOverlay,
}) => {
  const nextSteps = evaluation?.optimalPath.slice(0, 5) ?? [];
  const nextSkill = evaluation?.skillEvaluation.upcoming[0];

  return (
    <div className="overlay-hud-shell">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="brand-badge" style={{ width: 24, height: 24, fontSize: 11 }}>
            EP
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 13 }}>
              {character.name} • Lvl {character.level} {character.className}
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {character.zone ? `Zone: ${character.zone}` : 'HunterPie-style Companion HUD (ToS-Safe)'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className={`btn btn-sm ${clickThrough ? 'btn-cyan' : ''}`}
            onClick={onToggleClickThrough}
            title="Enable click-through in Tauri desktop mode"
          >
            <Eye size={12} /> {clickThrough ? 'Click-Through ON' : 'Interactive'}
          </button>
          <button className="btn btn-sm" onClick={onExitOverlay}>
            <X size={12} /> Full Workbench
          </button>
        </div>
      </div>

      {evaluation ? (
        <>
          <div className="hud-widget">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                  Active Target Build
                </div>
                <strong style={{ color: 'var(--gold)', fontSize: 14 }}>
                  {evaluation.build.name}
                </strong>
              </div>
              <span className="score-pill score-high">{evaluation.overallScore}/100</span>
            </div>

            <div style={{ display: 'flex', gap: 12, marginTop: 6, fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <span>
                Remaining: <strong style={{ color: 'var(--cyan)' }}>{evaluation.pointsNeeded} pts</strong>
              </span>
              <span>
                Respec: <strong style={{ color: evaluation.respecNodeIds.length ? 'var(--crimson)' : 'var(--emerald)' }}>
                  {evaluation.respecNodeIds.length} pts
                </strong>
              </span>
              {evaluation.nextCoreTarget && (
                <span>
                  Next Notable: <strong style={{ color: 'var(--violet)' }}>{evaluation.nextCoreTarget.name}</strong> (
                  {evaluation.nextCoreTarget.distance} pts)
                </span>
              )}
            </div>
          </div>

          <div className="hud-widget">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <span className="panel-title">
                <Layers size={13} color="var(--cyan)" /> Next Passive Steps
              </span>
              {nextSteps.length > 0 && (
                <button className="btn btn-sm btn-primary" onClick={onAllocateNextStep}>
                  <Check size={12} /> Mark Step #1 Allocated
                </button>
              )}
            </div>

            {nextSteps.length === 0 ? (
              <div style={{ color: 'var(--emerald)', fontSize: 12 }}>
                All passive nodes in this target build are allocated!
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {nextSteps.map((step) => (
                  <div
                    key={step.nodeId}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: 'rgba(255,255,255,0.03)',
                      border: '1px solid rgba(255,255,255,0.06)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        className={`step-num ${step.kind === 'notable' || step.kind === 'keystone' ? 'notable' : ''}`}
                      >
                        {step.order}
                      </span>
                      <div>
                        <div style={{ fontWeight: 600 }}>{step.nodeName}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                          {step.stats[0] ?? step.kind}
                        </div>
                      </div>
                    </div>
                    {step.recommendedAttribute && (
                      <span className={`tag tag-${step.recommendedAttribute}`}>
                        +5 {step.recommendedAttribute.toUpperCase()}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="hud-widget">
            <div className="panel-title" style={{ marginBottom: 6 }}>
              <Sparkles size={13} color="var(--gold)" /> Skill & Attribute Checkpoint
            </div>
            <div style={{ display: 'flex', gap: 8, fontSize: 12, marginBottom: 6 }}>
              <span className="tag tag-str">
                STR {evaluation.attributePlan.currentStr}/{evaluation.attributePlan.requiredStr}
              </span>
              <span className="tag tag-dex">
                DEX {evaluation.attributePlan.currentDex}/{evaluation.attributePlan.requiredDex}
              </span>
              <span className="tag tag-int">
                INT {evaluation.attributePlan.currentInt}/{evaluation.attributePlan.requiredInt}
              </span>
            </div>
            {nextSkill ? (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Next Gem Unlock at <strong>Lvl {nextSkill.unlockLevel}</strong>:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>{nextSkill.name}</strong> ({nextSkill.role})
              </div>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--emerald)' }}>
                All core Skill & Spirit Gems for this build are unlocked at your current level!
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
};
