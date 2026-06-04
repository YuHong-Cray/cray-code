/**
 * Disk-based Skill Loader for Cray Code.
 *
 * Skills are markdown files in .cray/skills/ directories.
 * Supports install, create, and auto-discovery.
 */
import type { SkillInfo } from '../Tool.js';
export interface DiskSkill {
    name: string;
    description: string;
    whenToUse?: string;
    path: string;
    content: string;
    baseDir?: string;
    allowedTools?: string[];
    model?: string;
    context?: 'inline' | 'fork';
}
export declare function getSkillDirectories(projectRoot?: string): string[];
export declare function loadAllSkills(projectRoot?: string): Promise<SkillInfo[]>;
/** Backward-compat alias */
export declare const loadDiskSkills: typeof loadAllSkills;
export declare function loadSkillsFromDir(dir: string): Promise<SkillInfo[]>;
export declare function installSkill(source: string, projectRoot?: string): Promise<{
    success: boolean;
    message: string;
    skillName?: string;
}>;
export declare function createSkill(name: string, destDir?: string): {
    success: boolean;
    message: string;
};
interface SkillRegistryEntry {
    name: string;
    description: string;
    author: string;
    url: string;
    version: string;
}
/** Fetch the Cray Skills registry (offline cache = built-in list). */
export declare function getBuiltInSkillRegistry(): SkillRegistryEntry[];
export declare function fetchSkillRegistry(): Promise<SkillRegistryEntry[]>;
export declare function discoverSkillDirsForPaths(paths: string[], projectRoot?: string): string[];
export {};
//# sourceMappingURL=loadSkillsDir.d.ts.map