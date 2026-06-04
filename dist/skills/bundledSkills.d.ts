/**
 * Bundled Skills System for Cray Code.
 *
 * Skills extend agent capabilities with specialized knowledge and instructions.
 * They can restrict tool access, set preferred models, and provide reference files.
 *
 * Two types:
 * - Bundled skills: compiled into the framework (defined here)
 * - Disk-based skills: loaded from .cray/skills/ directories at runtime
 */
import type { SkillInfo } from '../Tool.js';
/** Register a bundled skill */
export declare function registerBundledSkill(skill: SkillInfo): void;
/** Get all registered bundled skills */
export declare function getBundledSkills(): SkillInfo[];
/** Get a specific bundled skill by name */
export declare function getBundledSkill(name: string): SkillInfo | undefined;
//# sourceMappingURL=bundledSkills.d.ts.map