import React, { useState } from 'react';
import { Download, FileJson, Globe, Upload, X } from 'lucide-react';
import type { BuildArchetype, TreeGraph } from '../engine/types';
import {
  parseAnyOnlineBuildPayload,
  resolveOnlineBuildUrl,
} from '../engine/onlineBuildImporter';
import {
  fetchOnlineText,
  isTauriRuntime,
  listLocalBuildPlannerFiles,
} from '../services/tauriBridge';

interface ImportBuildModalProps {
  graph: TreeGraph;
  onClose: () => void;
  onImported: (build: BuildArchetype, warnings: string[]) => void;
}

export const ImportBuildModal: React.FC<ImportBuildModalProps> = ({
  graph,
  onClose,
  onImported,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [rawInput, setRawInput] = useState('');
  const [customName, setCustomName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFetchUrl = async () => {
    setError(null);
    const resolved = resolveOnlineBuildUrl(urlInput);
    if (!resolved) {
      setError('Enter a valid https:// URL (e.g. https://pobb.in/XXXX or a raw .build JSON URL).');
      return;
    }

    setLoading(true);
    try {
      const payload = await fetchOnlineText(resolved.fetchUrl);
      const result = parseAnyOnlineBuildPayload(payload, graph, {
        source: resolved.source,
        sourceUrl: resolved.displayUrl,
        fallbackName: customName.trim() || undefined,
      });
      onImported(result.build, result.warnings);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(
        `Could not fetch URL (${msg}). ${
          !isTauriRuntime()
            ? 'Note: In browser dev mode, some hosts block CORS — paste the raw PoB2 code or .build JSON below, or run inside Tauri (`pnpm tauri:dev`).'
            : ''
        }`
      );
    } finally {
      setLoading(false);
    }
  };

  const handleParsePasted = () => {
    setError(null);
    if (!rawInput.trim()) {
      setError('Paste a PoB2 Base64 share code, XML export, or PoE 2 .build JSON first.');
      return;
    }
    try {
      const result = parseAnyOnlineBuildPayload(rawInput, graph, {
        fallbackName: customName.trim() || undefined,
      });
      onImported(result.build, result.warnings);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const result = parseAnyOnlineBuildPayload(text, graph, {
        fallbackName: customName.trim() || file.name.replace(/\.(build|json|xml|txt)$/i, ''),
      });
      onImported(result.build, result.warnings);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLoadLocalBuildPlanner = async () => {
    setError(null);
    setLoading(true);
    try {
      const files = await listLocalBuildPlannerFiles();
      if (files.length === 0) {
        setError(
          isTauriRuntime()
            ? 'No .build files found in Documents\\My Games\\Path of Exile 2\\BuildPlanner.'
            : 'Auto-scanning Documents\\My Games\\Path of Exile 2\\BuildPlanner requires Tauri desktop mode. Use "Upload .build File" above in browser mode.'
        );
        return;
      }
      const first = files[0];
      const result = parseAnyOnlineBuildPayload(first.content, graph, {
        source: 'poe2-build',
        fallbackName: first.filename.replace(/\.build$/i, ''),
      });
      onImported(result.build, result.warnings);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header">
          <div className="panel-title">
            <Globe size={15} color="var(--gold)" /> Import & Evaluate Online Build
          </div>
          <button className="btn btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="modal-body">
          <div className="info-banner">
            Import any online Path of Exile 2 build from <strong>pobb.in</strong>,{' '}
            <strong>Path of Building 2</strong>, or <strong>Maxroll / Mobalytics (.build JSON)</strong>.
            ExilePie immediately evaluates its compatibility, respec cost, and shortest passive path from
            your current character tree.
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: 4, color: 'var(--text-secondary)' }}>
              Optional Build Label
            </label>
            <input
              className="text-input"
              placeholder="e.g. Fubgun Lightning Arrow Endgame"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
            />
          </div>

          {/* 1. Online URL Fetch */}
          <div>
            <label style={{ display: 'block', marginBottom: 4, color: 'var(--text-secondary)' }}>
              1. Fetch Online Link (pobb.in URL or raw .build JSON URL)
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="text-input"
                placeholder="https://pobb.in/..."
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
              />
              <button className="btn btn-primary" disabled={loading} onClick={handleFetchUrl}>
                <Download size={14} /> {loading ? 'Fetching...' : 'Fetch'}
              </button>
            </div>
          </div>

          {/* 2. Upload .build File or Scan PoE 2 BuildPlanner */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <label className="btn" style={{ cursor: 'pointer' }}>
              <Upload size={14} /> Upload Maxroll / Mobalytics .build File
              <input
                type="file"
                accept=".build,.json,.xml,.txt"
                style={{ display: 'none' }}
                onChange={handleFileUpload}
              />
            </label>
            <button className="btn btn-cyan" disabled={loading} onClick={handleLoadLocalBuildPlanner}>
              <FileJson size={14} /> Scan PoE 2 BuildPlanner Folder
            </button>
          </div>

          {/* 3. Paste Raw PoB2 Code or JSON */}
          <div>
            <label style={{ display: 'block', marginBottom: 4, color: 'var(--text-secondary)' }}>
              2. Or Paste PoB2 Share Code (Base64) / PoE 2 `.build` JSON Directly
            </label>
            <textarea
              className="text-area"
              rows={5}
              placeholder='Paste eNrt... (PoB2 code) or {"name": "...", "passives": [...]}'
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
            />
            <div style={{ marginTop: 8, display: 'flex', justifyContent: 'flex-end' }}>
              <button className="btn btn-primary" onClick={handleParsePasted}>
                Evaluate Pasted Build
              </button>
            </div>
          </div>

          {error && <div className="warning-banner">{error}</div>}
        </div>
      </div>
    </div>
  );
};
