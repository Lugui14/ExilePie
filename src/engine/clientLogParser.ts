export interface ParsedClientLogState {
  characterName?: string;
  level?: number;
  zone?: string;
  recentEvents: { timestamp: string; type: 'level' | 'zone'; message: string }[];
}

/**
 * Parses Path of Exile 2 `logs/Client.txt` lines (100% ToS-safe read-only log parsing).
 * Filters out chat lines (`@From`, `#`, `%`, `$`, `&`) so player chat cannot spoof level/zone events.
 */
export function parseClientLogLines(lines: string[]): ParsedClientLogState {
  let characterName: string | undefined;
  let level: number | undefined;
  let zone: string | undefined;
  const recentEvents: ParsedClientLogState['recentEvents'] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Extract timestamp & message after `[INFO Client ...]`
    const infoMatch = line.match(/^(\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}).*?\]\s+:(.*)$/);
    const timestamp = infoMatch?.[1] ?? '';
    const message = (infoMatch?.[2] ?? line).trim();

    // Ignore player chat channels
    if (/^[@#%$&]/.test(message)) continue;

    // Level up pattern: "<CharName> (<ClassName>) is now level <N>"
    const levelMatch = message.match(/^(.+?)\s+\(([^)]+)\)\s+is now level\s+(\d+)/i);
    if (levelMatch) {
      characterName = levelMatch[1].trim();
      level = Number(levelMatch[3]);
      recentEvents.push({
        timestamp,
        type: 'level',
        message: `${characterName} reached Level ${level}`,
      });
      continue;
    }

    // Zone transition pattern: "You have entered <Zone Name>."
    const zoneMatch = message.match(/^You have entered\s+(.+?)\.?$/i);
    if (zoneMatch) {
      zone = zoneMatch[1].trim();
      recentEvents.push({
        timestamp,
        type: 'zone',
        message: `Entered ${zone}`,
      });
    }
  }

  return {
    characterName,
    level,
    zone,
    recentEvents: recentEvents.slice(-10).reverse(),
  };
}
