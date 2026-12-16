import { invoke } from '@tauri-apps/api/core';

export interface LocalBuildFile {
  filename: string;
  content: string;
}

/**
 * Detects whether the app is running inside the native Tauri v2 desktop container
 * vs standard browser dev mode (`pnpm dev`).
 */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function setOverlayMode(
  alwaysOnTop: boolean,
  clickThrough: boolean
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  await invoke('set_overlay_mode', {
    alwaysOnTop,
    clickThrough,
  });
  return true;
}

/**
 * Fetches an online URL (e.g. pobb.in/<id>/raw or hosted .build JSON).
 * Uses Tauri's Rust HTTP client when running in desktop mode (bypassing browser CORS),
 * and falls back to `fetch()` in browser mode.
 */
export async function fetchOnlineText(url: string): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>('fetch_text_url', { url });
  }
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} while fetching ${url}`);
  }
  return resp.text();
}

export async function readClientLogTail(
  path: string,
  maxLines = 400
): Promise<string[]> {
  if (!isTauriRuntime()) {
    throw new Error(
      'Direct Client.txt file watching requires running inside the Tauri desktop app (pnpm tauri:dev). In browser mode, you can upload or paste Client.txt lines directly.'
    );
  }
  return invoke<string[]>('read_client_log_tail', { path, maxLines });
}

export async function listLocalBuildPlannerFiles(): Promise<LocalBuildFile[]> {
  if (!isTauriRuntime()) return [];
  return invoke<LocalBuildFile[]>('list_local_build_planner_files');
}

export async function saveBuildPlannerFile(
  filename: string,
  content: string
): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>('save_build_planner_file', { filename, content });
  }
  // Browser fallback: trigger a standard `.build` file download
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.build') ? filename : `${filename}.build`;
  a.click();
  URL.revokeObjectURL(url);
  return a.download;
}
