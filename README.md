# ExilePie — Path of Exile 2 Build Evaluator & Optimal Tree Pathfinder

A **HunterPie-inspired**, **100% Grinding Gear Games Terms-of-Service-safe** companion & overlay for **Path of Exile 2**, built with **Tauri v2 + React + TypeScript**.

> **ToS Safety Notice:** ExilePie **never** reads game memory, injects DLLs, or automates inputs. It operates strictly through official open passive tree data (`grindinggear/poe2-skilltree-export`), online build imports (`pobb.in`, Path of Building 2, Maxroll/Mobalytics `.build` JSON), and read-only local `Client.txt` log tailing.

## Milestone 1 Features
- **Official PoE 2 Passive Skill Tree (5,593 nodes):** Loaded from GGG's official `poe2-skilltree-export/data.json` and rendered on a smooth zoom/pan HTML5 Canvas with shortest-path hover previews.
- **Evaluate Online & Known Builds:**
  - Built-in curated catalog of popular PoE 2 builds (Stormweaver, Deadeye, Infernalist, Invoker, Titan, Witchhunter) resolved dynamically onto real official tree nodes.
  - Import external builds from **`pobb.in` URLs**, **Path of Building 2 (PoB2) Base64+zlib share codes**, or **Maxroll / Mobalytics `.build` JSON files** (and auto-scan `Documents\My Games\Path of Exile 2\BuildPlanner\`).
  - Ranks every build against your current character's class, level, and allocated passive tree (compatibility score, points needed, respec node count & estimated Gold cost).
- **Optimal Passive Tree Pathing & Attribute Solver:**
  - Iterative Steiner-frontier pathfinder guarantees every recommended next step connects directly to your allocated tree.
  - Automatically assigns PoE 2's flexible **`+5 to any Attribute`** travel nodes to meet Skill & Support Gem Strength/Dexterity/Intelligence requirements.
  - **Native `.build` Export:** Exports your optimal step-by-step path back into PoE 2's native BuildPlanner JSON format so the game highlights it in-client.
- **Skill & Support Gem Progression:** Tracks active & spirit gems ready now vs. upcoming level unlocks and checks PoE 2's unique support gem rule.
- **HunterPie-Style Overlay HUD & `Client.txt` Sync:** Switch to compact always-on-top HUD mode (with optional click-through in Tauri desktop mode) and sync level/zone changes from `logs/Client.txt`.

## Running the Project

### 1. Frontend / Browser Mode (works immediately with Node + pnpm)
```powershell
pnpm install
pnpm test
pnpm dev
```
Open `http://localhost:1420`.

### 2. Native Tauri v2 Desktop & Overlay Mode
Requires [Rust (`rustup`)](https://rustup.rs/) + Windows C++ Build Tools (MSVC):
```powershell
winget install Rustlang.Rustup
pnpm tauri:dev
```
